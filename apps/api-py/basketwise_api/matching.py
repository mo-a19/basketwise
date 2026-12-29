"""Decides which product a supermarket's listing belongs to."""
from typing import Any

from .adapters import Listing
from .core import match_items, tokens
from .core.size import PackSize
from .db import Database, Row, Session, columns
from .errors import ApiError, not_found
from .js import now, stringify

_CANDIDATES = 100
_MAX_SIMILAR = 5
_ADD_MATCH = """
    insert into product_matches (product_id, supermarket_product_id, tier, status, confidence, reasons)
    values (:product, :listing, :tier, :status, :confidence, :reasons::jsonb)"""


def to_size(row: Row) -> PackSize | None:
    if not row["sizeAmount"] or not row["sizeUnit"]:
        return None
    return {"amount": row["sizeAmount"], "unit": row["sizeUnit"], "count": 1 if row["sizeCount"] is None else row["sizeCount"]}


def from_size(size: PackSize | None) -> Row:
    size = size or {}
    return {"size_amount": size.get("amount"), "size_unit": size.get("unit"), "size_count": size.get("count")}


class MatchingService:
    def __init__(self, db: Database):
        self._db = db

    def place(self, tx: Session, store_id: str, listing: Listing) -> Row:
        """
        Finds or creates the canonical product for a new listing. Pass the result
        to `link` once the listing row exists.
        """
        item = {**listing, "category": listing["categoryId"]}
        candidates = self._candidates(tx, listing)
        taken = {r["productId"] for r in tx.all(
            "select product_id from supermarket_products where supermarket_id = :store and product_id = any(:ids::uuid[])",
            store=store_id, ids=[c["id"] for c in candidates],
        )} if candidates else set()

        scored = []
        for c in candidates:
            # Comparisons are between supermarkets, so skip products this store already sells.
            if c["id"] in taken:
                continue
            match = match_items(item, {**c, "size": to_size(c), "category": c["categoryId"]})
            if match["tier"] != "none":
                scored.append((c["id"], match))
        scored.sort(key=lambda s: -s[1]["confidence"])

        exact = [s for s in scored if s[1]["tier"] == "exact" and s[1]["decision"] == "accept"]
        # Two equally good candidates means we cannot tell which is right.
        ambiguous = len(exact) > 1 and exact[0][1]["confidence"] - exact[1][1]["confidence"] < 0.01
        if exact and not ambiguous:
            product_id, match = exact[0]
            return {"productId": product_id, "confidence": match["confidence"], "reasons": match["reasons"], "others": []}

        gtin_taken = listing["gtin"] is not None and any(c["gtin"] == listing["gtin"] for c in candidates)
        created = tx.insert("products", [{
            "name": listing["name"],
            "brand": listing["brand"],
            "own_label": listing["ownLabel"],
            "gtin": None if gtin_taken else listing["gtin"],
            "category_id": listing["categoryId"],
            "image_url": listing["imageUrl"],
            **from_size(listing["size"]),
        }], "returning id")
        others = [{
            "productId": product_id,
            "tier": match["tier"],
            "accepted": match["tier"] == "similar" or (match["decision"] == "accept" and match["tier"] != "exact"),
            "confidence": match["confidence"],
            "reasons": match["reasons"],
        } for product_id, match in scored]
        return {"productId": created[0]["id"], "confidence": 1, "reasons": ["Product created from this listing"], "others": others}

    def link(self, tx: Session, listing_id: str, plan: Row) -> None:
        self._add(tx, plan["productId"], listing_id, "exact", "accepted", plan)
        similar = 0
        for o in plan["others"]:
            if o["tier"] == "similar":
                similar += 1
                if similar > _MAX_SIMILAR:
                    continue
            self._add(tx, o["productId"], listing_id, o["tier"], "accepted" if o["accepted"] else "pending", o)
            if o["accepted"]:
                self._mirror(tx, plan["productId"], o["productId"], o["tier"], o)

    def _add(self, tx: Session, product_id: str, listing_id: str, tier: str, status: str, why: Row) -> None:
        tx.run(
            f"{_ADD_MATCH} on conflict do nothing",
            product=product_id, listing=listing_id, tier=tier, status=status, confidence=why["confidence"], reasons=stringify(why["reasons"]),
        )

    def _mirror(self, tx: Session, product_id: str, other_id: str, tier: str, why: Row) -> None:
        """"A's listing suits product B" also means "B's listing suits product A"."""
        listings = tx.all(
            """select id from supermarket_products where product_id = :other and supermarket_id not in
               (select supermarket_id from supermarket_products where product_id = :product)""",
            other=other_id, product=product_id,
        )
        for listing in listings:
            self._add(tx, product_id, listing["id"], tier, "accepted", why)

    def _candidates(self, tx: Session, listing: Listing) -> list[Row]:
        by_gtin = tx.all(f"select {columns('products', 'p')} from products p where gtin = :gtin", gtin=listing["gtin"]) if listing["gtin"] else []
        words = tokens(listing["name"], listing["brand"])[:12]
        if not words:
            return by_gtin
        text = "to_tsvector('simple', p.name || ' ' || coalesce(p.brand, ''))"
        by_name = tx.all(
            f"""select {columns('products', 'p')} from products p where {text} @@ to_tsquery('simple', :query)
                order by ts_rank({text}, to_tsquery('simple', :query)) desc, p.id limit {_CANDIDATES}""",
            query=" | ".join(f"{w}:*" for w in words),
        )
        return by_gtin + [p for p in by_name if all(g["id"] != p["id"] for g in by_gtin)]

    def review(self, match_id: str, decision: str, reviewer_id: str) -> None:
        """Applies an administrator's decision on an uncertain match."""
        with self._db.transaction() as tx:
            match = tx.one("select * from product_matches where id = :id for update", id=match_id)
            if not match:
                raise not_found("Match")
            if match["status"] != "pending":
                raise ApiError(409, "already_reviewed", "This match has already been reviewed")
            tx.run(
                "update product_matches set status = :status, reviewed_by = :reviewer, reviewed_at = :now where id = :id",
                status="accepted" if decision == "accept" else "rejected", reviewer=reviewer_id, now=now(), id=match_id,
            )
            if decision == "reject":
                return
            own = tx.value("select product_id from supermarket_products where id = :id", id=match["supermarketProductId"])
            if match["tier"] == "exact":
                self._merge(tx, own, match["productId"])
            else:
                self._mirror(tx, own, match["productId"], match["tier"], match)

    def _merge(self, tx: Session, source: str, into: str) -> None:
        """Folds product `source` into `into`, keeping shoppers' lists intact."""
        if source == into:
            return
        stores = tx.all("select supermarket_id from supermarket_products where product_id in (:source, :into)", source=source, into=into)
        if len({s["supermarketId"] for s in stores}) != len(stores):
            raise ApiError(409, "store_conflict", "Both products already have a listing at the same supermarket")
        ids: dict[str, Any] = {"source": source, "into": into}
        tx.run("""
            insert into shopping_list_items (list_id, product_id, quantity, added_at)
            select list_id, :into::uuid, quantity, added_at from shopping_list_items where product_id = :source::uuid
            on conflict (list_id, product_id)
            do update set quantity = least(99, shopping_list_items.quantity + excluded.quantity)""", **ids)
        tx.run("delete from shopping_list_items where product_id = :source", source=source)
        for listing in tx.all("update supermarket_products set product_id = :into where product_id = :source returning id", **ids):
            tx.run(
                f"{_ADD_MATCH} on conflict (product_id, supermarket_product_id) do update set tier = 'exact', status = 'accepted'",
                product=into, listing=listing["id"], tier="exact", status="accepted", confidence=1, reasons='["Confirmed by an administrator"]',
            )
        gtin = tx.value("delete from products where id = :source returning gtin", source=source)
        if gtin:
            tx.run("update products set gtin = :gtin where id = :into and gtin is null", gtin=gtin, into=into)
