"""Where prices come from. An adapter reads an authorised source and never touches the database."""
import json
import re
import time
from collections.abc import Iterator
from datetime import timedelta
from pathlib import Path
from typing import Any, NamedTuple, Protocol
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from . import js
from .core import normalise_gtin, parse_size
from .validate import Fields, Flag, Issues, Items, Number, OneOf, Text, When

# Launch supermarkets. Delivery rules were read from the retailers' own pages in
# December 2026 (see docs/IMPLEMENTATION_REPORT.md). `delivery_pence` is a
# placeholder estimate, because slot prices vary. Administrators can change it.
STORES = [
    {"id": "tesco", "name": "Tesco", "loyalty_scheme": "Clubcard", "delivery_pence": 400, "minimum_pence": 0,
     "small_basket_threshold_pence": 5000, "small_basket_fee_pence": 500},
    # Under £50 the delivery fee is up to £7.50: the £4 estimate plus £3.50.
    {"id": "sainsburys", "name": "Sainsbury's", "loyalty_scheme": "Nectar", "delivery_pence": 400, "minimum_pence": 2500,
     "small_basket_threshold_pence": 5000, "small_basket_fee_pence": 350},
]

# Product links may only point at the supermarket's own site.
STORE_HOSTS = {"tesco": "tesco.com", "sainsburys": "sainsburys.co.uk"}

CATEGORIES = [{"id": id, "name": name, "sort_order": i} for i, (id, name) in enumerate([
    ("fruit-vegetables", "Fruit & vegetables"),
    ("bakery", "Bakery"),
    ("dairy-eggs", "Dairy & eggs"),
    ("meat-fish", "Meat & fish"),
    ("frozen", "Frozen"),
    ("food-cupboard", "Food cupboard"),
    ("snacks-treats", "Snacks & treats"),
    ("drinks", "Drinks"),
    ("household", "Household"),
    ("baby-toddler", "Baby & toddler"),
    ("pets", "Pets"),
    ("health-beauty", "Health & beauty"),
])]

# One supermarket item in our own format, whatever the provider sent. Keys:
# externalId, name, brand, ownLabel, gtin, size, categoryId, url, imageUrl,
# pricePence, available, priceCheckedAt, promotions.
Listing = dict[str, Any]


class Skipped(NamedTuple):
    """A row that could not be used."""
    reason: str


class StoreAdapter(Protocol):
    store_id: str
    source: str
    """Recorded on each listing. 'demo' marks invented prices."""

    def fetch_listings(self) -> Iterator[Listing | Skipped]:
        """Yields the full current range. Raises if the source cannot be read to the end."""
        ...


# The row format a provider's data must be delivered in, or mapped to. See docs/FEED_FORMAT.md.
FEED_ROW = Fields(
    id=Text(coerce=True, min=1, max=200),
    name=Text(trim=True, min=1, max=300),
    brand=Text(trim=True, max=120).nullable().optional(),
    own_label=Flag().default(False),
    gtin=Text(coerce=True).nullable().optional(),
    size=Text(max=100).nullable().optional(),
    category=Text(max=60).nullable().optional(),
    url=Text().nullable().optional(),
    image_url=Text().nullable().optional(),
    price_pence=Number(integer=True, positive=True, max=100_000),
    available=Flag().default(True),
    checked_at=When(),
    promotions=Items(Fields(
        kind=OneOf("multibuy", "price"),
        quantity=Number(integer=True, min=1, max=50).default(1),
        pence=Number(integer=True, positive=True),
        loyalty_only=Flag().default(False),
        label=Text(trim=True, min=1, max=200),
        ends_at=When().nullable().optional(),
    ), max=10).default([]),
)


def _https_host(raw: str | None) -> str | None:
    """The host of a complete https address, or None."""
    try:
        url = urlsplit(js.trim(raw or ""))
        url.port  # Raises when it is not a number.
        return url.hostname if url.scheme == "https" and not re.search(r"[\s\\]", url.netloc) else None
    except ValueError:
        return None


def safe_store_url(store_id: str, raw: str | None) -> str | None:
    """Links are shown to shoppers and opened by the extension, so only the store's own site is allowed."""
    host, allowed = _https_host(raw), STORE_HOSTS.get(store_id)
    if not host or not allowed or not (host == allowed or host.endswith(f".{allowed}")):
        return None
    url = urlsplit(js.trim(raw))
    netloc = url.netloc.lower().removesuffix(":443")
    return url._replace(netloc=netloc, path=url.path or "/").geturl()


def map_feed_row(store_id: str, raw: Any) -> Listing | Skipped:
    issues: Issues = []
    row = FEED_ROW.run(raw, (), issues)
    if issues:
        path, message = issues[0]
        id = raw.get("id") if isinstance(raw, dict) else None
        known = isinstance(id, (str, int, float)) and not isinstance(id, bool)
        return Skipped(f"Row {js.whole(id) if known else '(no id)'}: {'.'.join(map(str, path))} {message}")
    if row["checked_at"] > js.now() + timedelta(hours=1):
        return Skipped(f"Row {row['id']}: checked_at is in the future")
    size, image = row.get("size"), row.get("image_url")
    return {
        "externalId": row["id"],
        "name": row["name"],
        "brand": row.get("brand") or None,
        "ownLabel": row["own_label"],
        "gtin": normalise_gtin(row.get("gtin")),
        "size": (parse_size(size) if size else None) or parse_size(row["name"]),
        "categoryId": row.get("category"),
        "url": safe_store_url(store_id, row.get("url")),
        "imageUrl": image if image and image.startswith("https://") and _https_host(image) else None,
        "pricePence": row["price_pence"],
        "available": row["available"],
        "priceCheckedAt": row["checked_at"],
        "promotions": [
            {
                "kind": p["kind"],
                **({"quantity": p["quantity"], "totalPence": p["pence"]} if p["kind"] == "multibuy" else {"pricePence": p["pence"]}),
                "loyaltyOnly": p["loyalty_only"], "label": p["label"], "endsAt": p.get("ends_at"),
            }
            for p in row["promotions"]
        ],
    }


class FeedAdapter:
    """Reads newline-delimited JSON from a licensed provider, over HTTPS or from a file."""

    source = "feed"

    def __init__(self, store_id: str, location: str, token: str):
        self.store_id, self._location, self._token = store_id, location, token

    def fetch_listings(self) -> Iterator[Listing | Skipped]:
        if not self._location:
            raise RuntimeError(f"No feed is configured for {self.store_id}")
        remote = re.match(r"https?:", self._location)
        data = self._download() if remote else Path(self._location).read_bytes()
        for line in data.decode("utf-8", "replace").removeprefix("\ufeff").split("\n"):
            if not js.trim(line):
                continue
            try:
                raw = json.loads(line)
            except (ValueError, RecursionError):
                yield Skipped(f"Unreadable line: {line[:80]}")
                continue
            yield map_feed_row(self.store_id, raw)

    def _download(self) -> bytes:
        url = urlsplit(self._location)
        if url.scheme != "https" and url.hostname not in ("localhost", "127.0.0.1"):
            raise RuntimeError("Feed URL must use https")
        headers = {"Authorization": f"Bearer {self._token}"} if self._token else {}
        for attempt in (1, 2, 3):
            retry = True
            try:
                with urlopen(Request(self._location, headers=headers), timeout=120) as response:
                    return response.read()
            except HTTPError as err:
                failure = f"Feed returned HTTP {err.code}"
                retry = err.code == 429 or err.code >= 500
            except OSError as err:
                failure = f"Feed could not be reached: {getattr(err, 'reason', None) or type(err).__name__}"
            if not retry or attempt == 3:
                raise RuntimeError(failure)
            time.sleep(0.5 * 2**attempt)
        raise AssertionError("unreachable")
