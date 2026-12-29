"""Turns the values found in raw price files into tidy, checked ones.

Every function either returns a value we can stand behind or says why it cannot.
A wrong price is worse than a missing one, so nothing is guessed.
"""

from __future__ import annotations

import html
import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

MAX_PENCE = 100_000


class BadValue(ValueError):
    """A value that cannot be used. The message is shown in the rejects file."""


# ---- Names ----

_ABBREVIATIONS = {
    "s/skim": "semi skimmed", "s/skimmed": "semi skimmed", "choc": "chocolate", "toms": "tomatoes",
    "wht": "white", "wmeal": "wholemeal", "w/meal": "wholemeal", "lrg": "large", "sml": "small",
    "chkn": "chicken", "brst": "breast", "veg": "vegetable", "bisc": "biscuits", "f/range": "free range",
    "chedd": "cheddar", "slcd": "sliced", "unslt": "unsalted", "beanz": "beans",
}  # fmt: skip
_FLAGS = re.compile(r"\*[^*]*\*|\[[^\]]*\]|\b(?:new|special offer|price drop)\s*!+", re.I)
_UNITS = {
    "g": "g", "gm": "g", "gms": "g", "gram": "g", "grams": "g", "kg": "kg", "kgs": "kg", "kilo": "kg",
    "ml": "ml", "cl": "cl", "l": "L", "lt": "L", "ltr": "L", "ltrs": "L", "litre": "L", "litres": "L",
}  # fmt: skip
_UNIT = "|".join(sorted(_UNITS, key=len, reverse=True))
_MULTIPACK = re.compile(rf"(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*({_UNIT})\b", re.I)
_SINGLE = re.compile(rf"(?<![\w.])(\d+(?:\.\d+)?)\s*({_UNIT})\b", re.I)
_COUNT = re.compile(r"\b(\d+)\s*(?:pk|pck|pack)\b|\bpack of (\d+)\b|\bx\s*(\d+)\b(?!\s*x)", re.I)
_SMALL_WORDS = {"in", "of", "and", "with", "the", "a", "for"}


def clean_name(raw: str) -> str:
    """'HEINZ BEANZ IN TOM SCE  4X415G *NEW*' style labels become readable names."""
    text = unicodedata.normalize("NFC", html.unescape(raw or ""))
    text = _FLAGS.sub(" ", text).replace("’", "'")
    text = _MULTIPACK.sub(lambda m: f"{m[1]} x {m[2]}{_UNITS[m[3].lower()]}", text)
    text = _SINGLE.sub(lambda m: f"{m[1]}{_UNITS[m[2].lower()]}", text)
    text = _COUNT.sub(lambda m: f"{m[1] or m[2] or m[3]} Pack", text)
    shouting = sum(c.isupper() for c in text) > sum(c.islower() for c in text)
    words = []
    for word in text.split():
        full = _ABBREVIATIONS.get(word.lower().strip(".,"))
        if full:
            words.extend(w.capitalize() for w in full.split())
        elif re.match(r"\d", word) or word == "x":
            words.append(word)
        elif shouting:
            words.append(word.lower() if words and word.lower() in _SMALL_WORDS else _title(word))
        else:
            words.append(word)
    name = " ".join(words).strip(" ,-")
    if not name:
        raise BadValue("name is empty")
    return name[:300]


def _title(word: str) -> str:
    # str.title() would turn MCVITIE'S into Mcvitie'S.
    return "-".join(p[:1].upper() + p[1:].lower() for p in word.split("-"))


# ---- Sizes ----


@dataclass(frozen=True)
class Size:
    """The whole pack in grams, millilitres or items, and how many are in it."""

    amount: float
    unit: str
    count: int = 1

    def same_as(self, other: Size) -> bool:
        close = abs(self.amount - other.amount) <= max(self.amount, other.amount) * 0.01
        return self.unit == other.unit and self.count == other.count and close


_FACTORS = {"g": ("g", 1), "kg": ("g", 1000), "ml": ("ml", 1), "cl": ("ml", 10), "L": ("ml", 1000)}


def parse_size(name: str) -> Size | None:
    """Reads the size from a cleaned name."""
    if m := _MULTIPACK.search(name):
        unit, factor = _FACTORS[_UNITS[m[3].lower()]]
        return Size(round(int(m[1]) * float(m[2]) * factor, 2), unit, int(m[1]))
    if m := _SINGLE.search(name):
        unit, factor = _FACTORS[_UNITS[m[2].lower()]]
        return Size(round(float(m[1]) * factor, 2), unit)
    if m := re.search(r"\b(\d+) (?:Pack|Rolls?|Bags?)\b", name, re.I):
        return Size(int(m[1]), "each", int(m[1]))
    return None


# ---- Prices, stock and dates ----


def parse_price(raw: str, unit: str = "pounds") -> int:
    """Returns whole pence. `unit` says what a bare number means in this shop's file."""
    text = (raw or "").strip().replace("GBP", "").replace(" ", "")
    if not text:
        raise BadValue("price is empty")
    pence = unit == "pence"
    if text.startswith("£"):
        text, pence = text[1:], False
    elif text.lower().endswith("p"):
        text, pence = text[:-1], True
    try:
        # A comma is only accepted as a thousands separator. "1,40" could mean two things.
        if "," in text and not re.fullmatch(r"\d{1,3}(,\d{3})+(\.\d+)?", text):
            raise InvalidOperation
        if not re.fullmatch(r"-?\d+(\.\d+)?", text.replace(",", "")):
            raise InvalidOperation
        amount = Decimal(text.replace(",", "")) * (1 if pence else 100)
        whole = int(amount)
    except InvalidOperation:
        raise BadValue(f"price {raw!r} is not a number") from None
    if amount != whole:
        raise BadValue(f"price {raw!r} is not a whole number of pence")
    if not 0 < whole <= MAX_PENCE:
        raise BadValue(f"price {raw!r} is out of range")
    return whole


_YES = {"y", "yes", "true", "1", "in stock", "available"}
_NO = {"n", "no", "false", "0", "out of stock", "oos", "unavailable"}


def parse_stock(raw: str | None) -> bool:
    text = (raw or "").strip().lower()
    if text in _YES or not text:
        return True
    if text in _NO:
        return False
    raise BadValue(f"stock {raw!r} is not a yes or no")


def parse_checked(raw: str, fmt: str | None) -> datetime:
    """When the price was confirmed. A time without a zone is read as UTC."""
    text = (raw or "").strip()
    try:
        when = datetime.strptime(text, fmt) if fmt else datetime.fromisoformat(text)
    except ValueError:
        raise BadValue(f"date {raw!r} is not in the expected format") from None
    return (when if when.tzinfo else when.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)


# ---- Barcodes ----


def parse_barcode(raw: str | None) -> tuple[str | None, str | None]:
    """Returns (barcode, problem). A bad barcode is dropped, but its row is kept."""
    text = re.sub(r"[\s'\"=-]", "", raw or "")
    if not text:
        return None, None
    if re.fullmatch(r"\d+(\.\d+)?E\+?\d+", text, re.I):
        return None, f"barcode {raw} was rounded by a spreadsheet"
    text = text.removesuffix(".0")
    if not text.isdigit() or len(text) not in (8, 12, 13, 14) or not text.strip("0"):
        return None, f"barcode {raw} is not a valid length"
    if check_digit(text[:-1]) != int(text[-1]):
        return None, f"barcode {raw} fails its check digit"
    if len(text) == 13 and text.startswith(("2", "02")):
        return None, f"barcode {raw} is a shop's internal code"
    return text, None


def check_digit(body: str) -> int:
    total = sum(int(d) * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(body)))
    return -total % 10


# ---- Offers ----

_FOR_PRICE = re.compile(r"(?:any\s+)?(\d+)\s+for\s+(£\d+(?:\.\d{1,2})?|\d+p)(?!\S)", re.I)
_FOR_COUNT = re.compile(r"(?:any\s+)?(\d+)\s+for\s+(?:the price of\s+)?(\d+)(?![\d.p])", re.I)
_BOGOF = re.compile(r"\bbuy (?:one|1) get (?:one|1) free\b|\bbogof\b", re.I)
_CARD = re.compile(r"\b(clubcard|nectar)\b", re.I)
_PRICE = re.compile(r"£\d+(?:\.\d{1,2})?|\b\d+p\b", re.I)


def pounds(pence: int) -> str:
    return f"£{pence // 100}.{pence % 100:02d}"


def parse_offer(raw: str | None, shelf_pence: int) -> tuple[dict | None, str | None]:
    """Returns (offer, problem). Wording we do not understand is reported, never guessed."""
    text = " ".join((raw or "").split())
    if not text:
        return None, None
    card = _CARD.search(text)
    loyalty = {"loyalty_only": True} if card else {}
    suffix = f" with {card[1].capitalize()}" if card else ""

    if m := _FOR_PRICE.search(text):
        quantity, total = int(m[1]), parse_price(m[2])
    elif _BOGOF.search(text):
        quantity, total = 2, shelf_pence
    elif (m := _FOR_COUNT.search(text)) and 0 < int(m[2]) < int(m[1]):
        quantity, total = int(m[1]), int(m[2]) * shelf_pence
    elif card and (m := _PRICE.search(text)):
        pence = parse_price(m[0])
        if pence >= shelf_pence:
            return None, f"offer {text!r} is not cheaper than the shelf price"
        return {"kind": "price", "pence": pence, "label": f"{card[1].capitalize()} Price {pounds(pence)}", **loyalty}, None
    else:
        return None, f"offer {text!r} was not understood"

    if not 2 <= quantity <= 50 or total >= quantity * shelf_pence:
        return None, f"offer {text!r} is not cheaper than the shelf price"
    return {"kind": "multibuy", "quantity": quantity, "pence": total, "label": f"{quantity} for {pounds(total)}{suffix}", **loyalty}, None
