"""Price updates: reads each supermarket's source and saves what changed."""
import logging
import threading
from collections.abc import Sequence
from datetime import datetime, timedelta

from .adapters import CATEGORIES, STORES, Listing, Skipped, StoreAdapter
from .db import Database, DatabaseUnavailable, Row, assign, pg8000
from .errors import ApiError, not_found
from .js import now
from .matching import MatchingService, from_size

_MAX_LOGGED_SKIPS = 20


class SystemLog:
    """Writes to the console and to the log table shown in the admin dashboard."""

    _console = logging.getLogger("basketwise")

    def __init__(self, db: Database):
        self._db = db

    def write(self, level: str, area: str, message: str, run_id: str | None = None) -> None:
        self._console.log({"info": logging.INFO, "warn": logging.WARNING, "error": logging.ERROR}[level], "[%s] %s", area, message)
        self._db.run(
            "insert into integration_logs (level, area, message, run_id) values (:level, :area, :message, :run)",
            level=level, area=area, message=message[:2000], run=run_id,
        )


def _message(err: Exception) -> str:
    if isinstance(err, pg8000.native.DatabaseError) and err.args and isinstance(err.args[0], dict):
        return err.args[0].get("M", "Database error")
    return str(err)


class SyncService:
    def __init__(self, db: Database, adapters: Sequence[StoreAdapter], matching: MatchingService, log: SystemLog):
        self._db, self._adapters, self._matching, self._log = db, adapters, matching, log
        self._running: set[str] = set()
        self._lock = threading.Lock()

    def prepare(self) -> None:
        """Adds the launch supermarkets and categories without overwriting admin changes."""
        with self._db.transaction() as tx:
            tx.insert("supermarkets", STORES, "on conflict do nothing")
            tx.insert("categories", CATEGORIES, "on conflict do nothing")
            # A run still marked as running belongs to a process that stopped.
            tx.run(
                "update integration_runs set status = 'failed', error = :error, finished_at = :now where status = 'running'",
                error="The server stopped during this run", now=now(),
            )

    def oldest_update(self) -> datetime | None:
        """When the store that has waited longest was last updated. None if one has no prices at all."""
        latest = self._db.all("select supermarket_id, max(price_checked_at) as at from supermarket_products group by supermarket_id")
        times = {r["supermarketId"]: r["at"] for r in latest}
        return min(times[a.store_id] for a in self._adapters) if all(a.store_id in times for a in self._adapters) else None

    def sync_all(self) -> None:
        for adapter in self._adapters:
            self.sync(adapter.store_id)
        self._tidy()

    def sync(self, store_id: str) -> Row:
        adapter = next((a for a in self._adapters if a.store_id == store_id), None)
        if not adapter:
            raise not_found("Supermarket integration")
        with self._lock:
            if store_id in self._running:
                raise ApiError(409, "already_running", "An update is already running for this supermarket")
            self._running.add(store_id)
        try:
            return self._run(adapter)
        finally:
            with self._lock:
                self._running.discard(store_id)

    def _run(self, adapter: StoreAdapter) -> Row:
        store_id = adapter.store_id
        run_id = self._db.value(
            "insert into integration_runs (supermarket_id, source, status) values (:store, :source, 'running') returning id",
            store=store_id, source=adapter.source,
        )
        known = {c["id"] for c in self._db.all("select id from categories")}
        seen: set[str] = set()
        n = {"received": 0, "created": 0, "price_changes": 0, "skipped": 0}

        def skip(reason: str) -> None:
            n["skipped"] += 1
            if n["skipped"] <= _MAX_LOGGED_SKIPS:
                self._log.write("warn", "sync", f"{store_id}: {reason}", run_id)

        def finish(status: str, error: str | None) -> Row:
            values = {"status": status, "error": error, **n, "finished_at": now()}
            return self._db.one(f"update integration_runs set {assign(values)} where id = :id returning *", id=run_id, **values)

        try:
            for item in adapter.fetch_listings():
                n["received"] += 1
                if isinstance(item, Skipped):
                    skip(item.reason)
                    continue
                external_id = item["externalId"]
                if external_id in seen:
                    skip(f"Row {external_id}: repeated")
                    continue
                # Counted as seen even if saving fails, so it is not retired below.
                seen.add(external_id)
                if item["categoryId"] not in known:
                    item = {**item, "categoryId": None}
                try:
                    created, price_changed = self._save(store_id, adapter.source, item)
                    n["created"] += created
                    n["price_changes"] += price_changed
                except DatabaseUnavailable:
                    raise
                except Exception as err:
                    skip(f"Row {external_id}: {_message(err)}")
            if not seen:
                raise RuntimeError("The source returned no usable rows")
            warning = self._retire_missing(store_id, seen)
        except Exception as err:
            self._log.write("error", "sync", f"{store_id}: {_message(err)}", run_id)
            return finish("partial" if seen else "failed", _message(err))
        if warning:
            self._log.write("warn", "sync", f"{store_id}: {warning}", run_id)
        summary = f"{len(seen)} products, {n['created']} new, {n['price_changes']} price changes, {n['skipped']} skipped"
        self._log.write("info", "sync", f"{store_id}: {summary}", run_id)
        return finish("partial" if warning or n["skipped"] else "succeeded", warning)

    def _save(self, store_id: str, source: str, listing: Listing) -> tuple[bool, bool]:
        """Saves one listing. Returns whether it is new and whether its price changed."""
        values = {
            "name": listing["name"], "brand": listing["brand"], "own_label": listing["ownLabel"], "gtin": listing["gtin"],
            "url": listing["url"], "image_url": listing["imageUrl"], **from_size(listing["size"]), "price_pence": listing["pricePence"],
            "available": listing["available"], "price_checked_at": listing["priceCheckedAt"], "source": source,
        }
        with self._db.transaction() as tx:
            existing = tx.one(
                """select id, source, price_checked_at, price_pence, available from supermarket_products
                   where supermarket_id = :store and external_id = :external""", store=store_id, external=listing["externalId"],
            )
            if existing:
                # Feeds can arrive out of order. Never replace a price with an older one.
                if existing["source"] == source and listing["priceCheckedAt"] < existing["priceCheckedAt"]:
                    return False, False
                id = existing["id"]
                tx.run(f"update supermarket_products set {assign(values)} where id = :id", id=id, **values)
            else:
                plan = self._matching.place(tx, store_id, listing)
                row = {"supermarket_id": store_id, "external_id": listing["externalId"], "product_id": plan["productId"], **values}
                id = tx.insert("supermarket_products", [row], "returning id")[0]["id"]
                self._matching.link(tx, id, plan)

            price_changed = existing is not None and existing["pricePence"] != listing["pricePence"]
            if not existing or price_changed or existing["available"] != listing["available"]:
                tx.insert("price_history", [{
                    "supermarket_product_id": id, "price_pence": listing["pricePence"], "available": listing["available"],
                    "recorded_at": listing["priceCheckedAt"],
                }])
            tx.run("delete from promotions where supermarket_product_id = :id", id=id)
            if listing["promotions"]:
                tx.insert("promotions", [{
                    "supermarket_product_id": id,
                    "kind": p["kind"],
                    "quantity": p["quantity"] if p["kind"] == "multibuy" else 1,
                    "pence": p["totalPence"] if p["kind"] == "multibuy" else p["pricePence"],
                    "loyalty_only": p["loyaltyOnly"],
                    "label": p["label"],
                    "ends_at": p.get("endsAt"),
                } for p in listing["promotions"]])
        return existing is None, price_changed

    def _retire_missing(self, store_id: str, seen: set[str]) -> str | None:
        """
        Marks items the source no longer lists as unavailable. Skipped when far
        fewer items arrive than expected, because that points to a broken feed.
        """
        current = self._db.all("select id, external_id from supermarket_products where supermarket_id = :store and available", store=store_id)
        gone = [c["id"] for c in current if c["externalId"] not in seen]
        if len(gone) > len(current) / 2:
            return f"{len(gone)} of {len(current)} products were missing from the source, so none were marked unavailable"
        if gone:
            self._db.run(
                """with retired as (update supermarket_products set available = false where id = any(:ids::uuid[]) returning id, price_pence)
                   insert into price_history (supermarket_product_id, price_pence, available, recorded_at)
                   select id, price_pence, false, :now::timestamptz from retired""", ids=gone, now=now(),
            )
        return None

    def _tidy(self) -> None:
        """Deletes old operational records so the tables do not grow for ever."""
        cutoff = now() - timedelta(days=90)
        self._db.run("delete from integration_runs where started_at < :cutoff", cutoff=cutoff)
        self._db.run("delete from integration_logs where created_at < :cutoff", cutoff=cutoff)
