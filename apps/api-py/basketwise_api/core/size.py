"""Pack sizes in a base unit, so they can be compared."""
import re
from typing import Literal, TypedDict

from ..js import S, round_half_up, whole


class PackSize(TypedDict):
    amount: float
    """Total across the whole pack, in the base unit."""
    unit: Literal["g", "ml", "each"]
    count: int
    """Items in a multipack. 1 for a single item."""


class UnitPrice(TypedDict):
    pence: float
    per: Literal["kg", "litre", "each"]


_FACTORS: dict[str, tuple[str, float]] = {
    "g": ("g", 1), "gram": ("g", 1), "grams": ("g", 1), "kg": ("g", 1000),
    "ml": ("ml", 1), "cl": ("ml", 10), "l": ("ml", 1000), "lt": ("ml", 1000), "ltr": ("ml", 1000), "litre": ("ml", 1000), "litres": ("ml", 1000),
    "pint": ("ml", 568.26), "pints": ("ml", 568.26), "pt": ("ml", 568.26),
}
_UNIT = "(kg|grams?|g|ml|cl|litres?|ltr|lt|l|pints?|pt)"
# ASCII, so that \d, \b and ignoring case mean the same as in JavaScript.
_FLAGS = re.I | re.A
_MULTI = re.compile(rf"(\d+){S}*x{S}*(\d+(?:\.\d+)?){S}*{_UNIT}\b", _FLAGS)
_SINGLE = re.compile(rf"(\d+(?:\.\d+)?){S}*{_UNIT}\b", _FLAGS)
_COUNT = re.compile(
    rf"(\d+){S}*(?:pack|pk|pieces?|rolls?|bags?|tablets?|capsules?|s\b|eggs?)\b|\bx{S}*(\d+)\b|\bpack of (\d+)\b", _FLAGS
)


def parse_size(text: str) -> PackSize | None:
    """Reads a pack size from free text such as "4 x 415g" or "2.272L / 4 pints"."""
    clean = text.replace(",", "")

    if multi := _MULTI.search(clean):
        count = int(multi[1])
        unit, factor = _FACTORS[multi[3].lower()]
        return _size(count * float(multi[2]) * factor, unit, count)

    # Prefer metric over pints when both appear, because pints are rounded.
    singles = list(_SINGLE.finditer(clean))
    if singles:
        pick = next((m for m in singles if m[2][0] not in "pP"), singles[0])
        unit, factor = _FACTORS[pick[2].lower()]
        return _size(float(pick[1]) * factor, unit, 1)

    if each := _COUNT.search(clean):
        amount = int(each[1] or each[2] or each[3])
        return {"amount": amount, "unit": "each", "count": amount} if amount > 0 else None
    return None


def _size(amount: float, unit: str, count: int) -> PackSize | None:
    amount = whole(round_half_up(amount * 100) / 100)
    return {"amount": amount, "unit": unit, "count": count} if amount > 0 else None


def compare_sizes(a: PackSize | None, b: PackSize | None) -> Literal["same", "different", "unknown"]:
    """Sizes within 1% are the same: 4 pints (2273ml) equals 2.272L."""
    if not a or not b:
        return "unknown"
    if a["unit"] != b["unit"]:
        return "different"
    if abs(a["amount"] - b["amount"]) > max(a["amount"], b["amount"]) * 0.01:
        return "different"
    # 4 x 415g and one 1660g pack weigh the same but are not the same product.
    return "same" if a["count"] == b["count"] else "different"


def unit_price(price_pence: int, size: PackSize | None) -> UnitPrice | None:
    """Pence per kg, per litre, or per item. May be fractional."""
    if not size or size["amount"] <= 0:
        return None
    if size["unit"] == "each":
        return {"pence": whole(price_pence / size["amount"]), "per": "each"}
    return {"pence": whole(price_pence / size["amount"] * 1000), "per": "kg" if size["unit"] == "g" else "litre"}
