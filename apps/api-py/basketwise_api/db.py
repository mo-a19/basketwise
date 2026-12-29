"""
PostgreSQL, through pg8000. It is written in Python only, so nothing has to be
compiled or trusted by Windows Smart App Control.
"""
import hashlib
import json
import logging
import ssl
import threading
import time
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import UUID

import pg8000.native

from .js import milliseconds

log = logging.getLogger("basketwise.db")
MIGRATIONS = Path(__file__).parent.parent / "migrations"
# Started by `npm run dev:db`. Nothing outside this computer can reach it.
DEVELOPMENT_URL = "postgres://postgres:postgres@127.0.0.1:54329/postgres"

# Column names as they are in the tables. The API uses the same names in camelCase.
COLUMNS = {
    "categories": "id name sort_order",
    "integration_logs": "id run_id level area message created_at",
    "integration_runs": "id supermarket_id source status received created price_changes skipped error started_at finished_at",
    "products": "id name brand own_label description gtin category_id image_url attributes size_amount size_unit size_count created_at updated_at",
    "promotions": "id supermarket_product_id kind quantity pence loyalty_only label ends_at",
    "supermarket_products": "id supermarket_id external_id product_id name brand own_label gtin url image_url size_amount size_unit size_count "
                            "price_pence available price_checked_at source created_at",
    "supermarkets": "id name loyalty_scheme delivery_pence minimum_pence small_basket_threshold_pence small_basket_fee_pence enabled",
    "users": "id email name password_hash role email_verified_at loyalty_store_ids created_at",
}
Row = dict[str, Any]


def camel(name: str) -> str:
    first, *rest = name.split("_")
    return first + "".join(w.capitalize() for w in rest)


def columns(table: str, alias: str, group: str | None = None) -> str:
    """The table's columns for a select. With `group`, they arrive as one nested object."""
    return ", ".join(f'{alias}.{c} as "{group}.{c}"' if group else f"{alias}.{c}" for c in COLUMNS[table].split())


# Reading a query's :names takes time, and there are few different queries.
_statement = lru_cache(maxsize=512)(pg8000.native.to_statement)


class Session:
    """One connection. Values are always sent apart from the statement, never pasted into it."""

    def __init__(self, connection: pg8000.native.Connection):
        self._connection = connection

    def all(self, sql: str, **values: Any) -> list[Row]:
        return _rows(self._execute(sql, values))

    def one(self, sql: str, **values: Any) -> Row | None:
        rows = self.all(sql, **values)
        return rows[0] if rows else None

    def value(self, sql: str, **values: Any) -> Any:
        rows = self._execute(sql, values).rows
        return _value(rows[0][0]) if rows else None

    def run(self, sql: str, **values: Any) -> None:
        self._execute(sql, values)

    def insert(self, table: str, rows: Iterable[Row], tail: str = "") -> list[Row]:
        """Adds rows given as {column: value}. `tail` holds "on conflict" and "returning"."""
        rows = list(rows)
        names = list(rows[0])
        groups = ", ".join("(" + ", ".join(f":{n}_{i}" for n in names) + ")" for i in range(len(rows)))
        values = {f"{n}_{i}": row[n] for i, row in enumerate(rows) for n in names}
        return self.all(f"insert into {table} ({', '.join(names)}) values {groups} {tail}", **values)

    def script(self, sql: str) -> None:
        self._connection.run(sql)

    def _execute(self, sql: str, values: Row):
        statement, order = _statement(sql)
        return self._connection.execute_unnamed(statement, vals=order(values))


def assign(values: Row) -> str:
    """The "set" part of an update. The names come from our own code, never from a request."""
    return ", ".join(f"{name} = :{name}" for name in values)


def _value(v: Any) -> Any:
    if isinstance(v, UUID):
        return str(v)
    return milliseconds(v) if isinstance(v, datetime) else v


def _rows(context: Any) -> list[Row]:
    if not context.columns:
        return []
    paths = [[camel(part) for part in c["name"].split(".")] for c in context.columns]
    out = []
    for values in context.rows:
        row: Row = {}
        for path, v in zip(paths, values):
            target = row if len(path) == 1 else row.setdefault(path[0], {})
            target[path[-1]] = _value(v)
        out.append(row)
    return out


class DatabaseUnavailable(Exception):
    """The connection failed. The text never says where the database is, because it is logged."""


_BROKEN = (pg8000.native.InterfaceError, OSError)


class Database:
    """A small pool. Connections that the database closed while the API was quiet are replaced."""

    def __init__(self, url: str, use_ssl: bool = False, size: int = 5, check_after: float = 20):
        self._settings = connection_settings(url, use_ssl)
        self._check_after = check_after
        self._free: list[tuple[float, pg8000.native.Connection]] = []
        self._turns = threading.BoundedSemaphore(size)
        self._lock = threading.Lock()

    @contextmanager
    def session(self) -> Iterator[Session]:
        if not self._turns.acquire(timeout=30):
            raise DatabaseUnavailable("All database connections are busy")
        try:
            connection = self._take()
            try:
                yield Session(connection)
            except _BROKEN as err:
                _close(connection)
                raise DatabaseUnavailable(f"The database connection was lost: {err}") from None
            except Exception:
                # The statement or the caller failed, but the connection is still good.
                self._give(connection)
                raise
            except BaseException:
                _close(connection)
                raise
            self._give(connection)
        finally:
            self._turns.release()

    @contextmanager
    def transaction(self) -> Iterator[Session]:
        with self.session() as s:
            s.script("begin")
            try:
                yield s
            except _BROKEN:
                raise
            except BaseException:
                s.script("rollback")
                raise
            s.script("commit")

    def all(self, sql: str, **values: Any) -> list[Row]:
        with self.session() as s:
            return s.all(sql, **values)

    def one(self, sql: str, **values: Any) -> Row | None:
        with self.session() as s:
            return s.one(sql, **values)

    def value(self, sql: str, **values: Any) -> Any:
        with self.session() as s:
            return s.value(sql, **values)

    def run(self, sql: str, **values: Any) -> None:
        with self.session() as s:
            s.run(sql, **values)

    def close(self) -> None:
        with self._lock:
            free, self._free = self._free, []
        for _, connection in free:
            _close(connection)

    def _take(self) -> pg8000.native.Connection:
        while True:
            with self._lock:
                since, connection = self._free.pop() if self._free else (0.0, None)
            if connection is None:
                break
            if time.monotonic() - since < self._check_after:
                return connection
            try:
                connection.run("select 1")
                return connection
            except Exception:
                _close(connection)
        try:
            return pg8000.native.Connection(**self._settings)
        except _BROKEN as err:
            raise DatabaseUnavailable(f"The database could not be reached ({type(err).__name__})") from None
        except pg8000.native.DatabaseError as err:
            # For example a wrong password. The code says which, without details.
            code = err.args[0].get("C", "unknown") if err.args and isinstance(err.args[0], dict) else "unknown"
            raise DatabaseUnavailable(f"The database refused the connection (code {code})") from None

    def _give(self, connection: pg8000.native.Connection) -> None:
        with self._lock:
            self._free.append((time.monotonic(), connection))


def _close(connection: pg8000.native.Connection) -> None:
    try:
        connection.close()
    except Exception:
        pass


def connection_settings(url: str, use_ssl: bool = False) -> dict[str, Any]:
    """Splits a postgres:// address. `sslmode` in the address works as it did in the old API."""
    parts = urlsplit(url)
    if parts.scheme not in ("postgres", "postgresql") or not parts.hostname:
        raise ValueError("DATABASE_URL must look like postgres://user:password@host:5432/name")
    options = {k: v[-1] for k, v in parse_qs(parts.query).items()}
    mode = options.get("sslmode", "require" if use_ssl else "disable")
    context = None
    if mode != "disable":
        context = ssl.create_default_context(cafile=options.get("sslrootcert"))
        if mode == "no-verify":
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
    return {
        "user": unquote(parts.username or "postgres"),
        "password": unquote(parts.password) if parts.password else None,
        "host": parts.hostname,
        "port": parts.port or 5432,
        "database": unquote(parts.path.lstrip("/")) or None,
        "ssl_context": context,
        "timeout": 30,
        "application_name": "basketwise-api",
    }


def migrate(db: Database) -> None:
    """
    Creates or updates the tables. It keeps the record that the old API's library
    (Drizzle) kept, in the same table, so either API can run on the same database.
    """
    journal = json.loads((MIGRATIONS / "meta" / "_journal.json").read_text("utf-8"))
    with db.transaction() as tx:
        # Two copies of the API may start together during an update.
        tx.run("select pg_advisory_xact_lock(7203115)")
        tx.script("create schema if not exists drizzle")
        tx.script("create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)")
        last = tx.value("select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1")
        for entry in journal["entries"]:
            if last is not None and last >= entry["when"]:
                continue
            sql = (MIGRATIONS / f"{entry['tag']}.sql").read_text("utf-8")
            for statement in sql.split("--> statement-breakpoint"):
                tx.script(statement)
            digest = hashlib.sha256(sql.encode()).hexdigest()
            tx.run("insert into drizzle.__drizzle_migrations (hash, created_at) values (:hash, :at)", hash=digest, at=entry["when"])
            log.info("Database updated: %s", entry["tag"])


def connect(url: str, use_ssl: bool, size: int, patience: float = 60, check_after: float = 20) -> Database:
    """Opens the database and brings it up to date. Free databases may need a moment to wake up."""
    # The development database handles one connection's transaction at a time.
    db = Database(url, use_ssl, size, check_after) if url else Database(DEVELOPMENT_URL, size=1)
    give_up = time.monotonic() + patience
    while True:
        try:
            migrate(db)
            return db
        except DatabaseUnavailable as err:
            if time.monotonic() > give_up:
                raise
            log.warning("%s. Trying again.", err)
            time.sleep(2)
