"""Reads one shop's raw file and turns its rows into Basketwise feed rows."""

from __future__ import annotations

import csv
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .clean import BadValue, clean_name, parse_barcode, parse_checked, parse_offer, parse_price, parse_size, parse_stock
from .match import Item, Match

REQUIRED = ("id", "name", "price", "checked_at")
OPTIONAL = ("brand", "barcode", "category", "stock", "offer", "url", "image_url")


@dataclass
class Note:
    """Something a person should know about a row."""

    shop: str
    line: int
    id: str
    dropped: bool
    problem: str


@dataclass
class ShopFile:
    shop: str
    rows: dict[str, dict] = field(default_factory=dict)
    items: dict[str, Item] = field(default_factory=dict)
    notes: list[Note] = field(default_factory=list)
    read: int = 0


class ConfigError(ValueError):
    """The shops file does not describe its data properly."""


def read_shop(shop: str, config: Mapping, folder: Path, now: datetime | None = None) -> ShopFile:
    out = ShopFile(shop)
    now = now or datetime.now(timezone.utc)
    columns = config.get("columns") or {}
    if unknown := set(columns) - set(REQUIRED) - set(OPTIONAL):
        raise ConfigError(f"{shop}: unknown column settings {sorted(unknown)}")
    if missing := [c for c in REQUIRED if c not in columns]:
        raise ConfigError(f"{shop}: say which column holds {missing}")

    with open(folder / config["file"], encoding=config.get("encoding", "utf-8-sig"), newline="") as f:
        reader = csv.DictReader(f, delimiter=config.get("delimiter", ","))
        if absent := [c for c in columns.values() if c not in (reader.fieldnames or [])]:
            raise ConfigError(f"{shop}: {config['file']} has no column named {absent}")
        for raw in reader:
            out.read += 1
            row = {key: (raw.get(column) or "").strip() for key, column in columns.items()}
            note = lambda problem, dropped=False: out.notes.append(Note(shop, reader.line_num, row["id"], dropped, problem))  # noqa: E731
            try:
                tidy, item, problems = _clean_row(shop, row, config, now)
            except BadValue as err:
                note(str(err), dropped=True)
                continue
            for problem in problems:
                note(problem)
            if old := out.rows.get(tidy["id"]):
                note("the same id appears twice, so the newer price was kept")
                if old["checked_at"] >= tidy["checked_at"]:
                    continue
            out.rows[tidy["id"]] = tidy
            out.items[tidy["id"]] = item
    return out


def _clean_row(shop: str, row: dict[str, str], config: Mapping, now: datetime) -> tuple[dict, Item, list[str]]:
    if not row["id"]:
        raise BadValue("id is empty")
    problems: list[str] = []
    name = clean_name(row["name"])
    price = parse_price(row["price"], config.get("price_unit", "pounds"))
    available = parse_stock(row.get("stock"))
    checked = parse_checked(row["checked_at"], config.get("date_format"))
    if checked > now + timedelta(hours=1):
        raise BadValue("the price was checked in the future")

    barcode, problem = parse_barcode(row.get("barcode"))
    problems += [problem] if problem else []
    offer, problem = parse_offer(row.get("offer"), price)
    problems += [problem] if problem else []

    own_brands = config.get("own_brands", [])
    brand = _brand(row.get("brand", ""), name, [*own_brands, *config.get("known_brands", [])])
    own_label = bool(brand) and brand.casefold() in {b.casefold() for b in own_brands}
    if own_label and not name.casefold().startswith(brand.casefold()):
        name = f"{brand} {name}"

    category = None
    if department := row.get("category"):
        category = {k.casefold(): v for k, v in config.get("categories", {}).items()}.get(department.casefold())
        if not category:
            problems.append(f"department {department!r} has no aisle")

    size = parse_size(name)
    if not size:
        problems.append("no pack size in the name")

    tidy = {
        "id": row["id"], "name": name, "brand": brand, "own_label": own_label, "gtin": barcode, "category": category,
        "url": row.get("url") or None, "image_url": row.get("image_url") or None, "price_pence": price, "available": available,
        "checked_at": checked.strftime("%Y-%m-%dT%H:%M:%SZ"), "promotions": [offer] if offer else [],
    }  # fmt: skip
    return tidy, Item(shop, row["id"], name, brand, own_label, barcode, size, category), problems


def _brand(raw: str, name: str, known: list[str]) -> str | None:
    """Uses the spelling we know for a brand. Falls back to the start of the name."""
    text = clean_name(raw) if raw else ""
    key = lambda s: re.sub(r"[^a-z0-9]+", "", s.casefold())  # noqa: E731
    for brand in known:
        if (text and key(text) == key(brand)) or (not text and re.match(rf"{re.escape(brand)}\b", name, re.I)):
            return brand
    return text or None


def share_barcodes(shops: Mapping[str, ShopFile], matches: list[Match]) -> int:
    """
    Copies a barcode to the matched row that has none, so the app pairs the two for certain.
    Own-label goods are never given one: each shop's version is a different product.
    """
    shared = 0
    for m in matches:
        if not m.accepted or m.kind != "brand":
            continue
        a, b = shops[m.a.shop].rows[m.a.id], shops[m.b.shop].rows[m.b.id]
        if bool(a["gtin"]) != bool(b["gtin"]):
            a["gtin"] = b["gtin"] = a["gtin"] or b["gtin"]
            shared += 1
    return shared
