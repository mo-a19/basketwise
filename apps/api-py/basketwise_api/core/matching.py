import re
from typing import Literal, TypedDict

from ..js import S, round_half_up, whole
from .size import PackSize, compare_sizes


class MatchItem(TypedDict):
    name: str
    brand: str | None
    ownLabel: bool
    """True when the brand is the store's own label."""
    gtin: str | None
    """Normalised, see normalise_gtin."""
    size: PackSize | None
    category: str | None


class MatchResult(TypedDict):
    tier: Literal["exact", "equivalent", "similar", "none"]
    confidence: float
    """0 to 1. How sure we are that the tier is right."""
    decision: Literal["accept", "review", "reject"]
    reasons: list[str]


# Words that say nothing about which product it is.
_NOISE = {
    "the", "and", "of", "in", "with", "a", "our", "by", "for", "fresh", "british", "pack", "x",
    "tesco", "sainsbury", "sainsburys", "asda", "morrisons", "pints", "pint", "finest", "taste", "difference",
}

# Only one value from each group can describe a product. A clash means a different product.
_ATTRIBUTE_GROUPS: list[dict[str, list[str]]] = [
    {"skimmed": ["skimmed"], "semi": ["semi"], "whole": ["whole"]},
    {"unsalted": ["unsalted"], "salted": ["salted"]},
    {"smooth": ["smooth"], "crunchy": ["crunchy"]},
    {"white": ["white"], "brown": ["brown"], "wholemeal": ["wholemeal", "wholewheat"]},
    {"mild": ["mild"], "medium": ["medium"], "mature": ["mature"], "extraMature": ["extramature"]},
    {"diet": ["diet", "zero", "nosugar"], "regular": ["regular"]},
]

# Present on one side only means a different product, for example organic milk.
_DEFINING = ["organic", "decaf", "glutenfree", "lactosefree", "vegan", "free", "reduced", "nosugar", "zero", "diet", "light", "smoked", "unsalted"]

_REWRITES = [(re.compile(pattern, re.A), new) for pattern, new in [
    (r"['’]", ""),
    (r"\bno added sugar\b", "nosugar"),
    (r"\bsugar[- ]free\b", "nosugar"),
    (r"\bextra mature\b", "extramature"),
    (r"\bgluten[- ]free\b", "glutenfree"),
    (r"\blactose[- ]free\b", "lactosefree"),
    (r"\bdecaffeinated\b", "decaf"),
    (r"\bfree[- ]range\b", "freerange"),
    (r"\bbeanz\b", "beans"),
    (rf"\d+(?:\.\d+)?{S}*(?:x|kg|g|ml|cl|l|ltr|litres?|pints?|pt|pack|pk)\b", " "),
    (r"[^a-z0-9]+", " "),
]]


def _normalise(text: str) -> str:
    text = text.lower()
    for pattern, new in _REWRITES:
        text = pattern.sub(new, text)
    return text.strip(" ")


def _brand_key(brand: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", re.sub(r"['’]", "", (brand or "").lower())).strip(" ")


def tokens(name: str, brand: str | None) -> list[str]:
    """The words that identify a product, without repeats, in the order they appear."""
    skip = set(_normalise(brand or "").split(" "))
    out: dict[str, None] = {}
    for word in _normalise(name).split(" "):
        if not word or word in _NOISE or word in skip:
            continue
        plural = len(word) > 3 and word.endswith("s") and not word.endswith("ss")
        out[word[:-1] if plural else word] = None
    return list(out)


def name_similarity(a: list[str], b: list[str]) -> float:
    """Dice coefficient on words: 1 is identical, 0 is nothing in common."""
    if not a and not b:
        return 1
    return 2 * len(set(a) & set(b)) / (len(a) + len(b))


def attribute_conflict(a_name: str, b_name: str) -> str | None:
    a = set(_normalise(a_name).split(" "))
    b = set(_normalise(b_name).split(" "))

    def pick(words: set[str], group: dict[str, list[str]]) -> str | None:
        # "semi skimmed" contains "skimmed", so semi wins.
        if "semi" in group and "semi" in words:
            return "semi"
        return next((key for key, values in group.items() if any(v in words for v in values)), None)

    for group in _ATTRIBUTE_GROUPS:
        x = pick(a, group)
        y = pick(b, group)
        if x and y and x != y:
            return f"{x} is not {y}"
    for word in _DEFINING:
        if (word in a) != (word in b):
            return f'only one is "{word}"'
    return None


def _result(tier: str, confidence: float, decision: str, reasons: list[str]) -> MatchResult:
    return {"tier": tier, "confidence": whole(round_half_up(confidence * 100) / 100), "decision": decision, "reasons": reasons}


def match_items(a: MatchItem, b: MatchItem) -> MatchResult:
    size = compare_sizes(a["size"], b["size"])
    similarity = name_similarity(tokens(a["name"], a["brand"]), tokens(b["name"], b["brand"]))
    conflict = attribute_conflict(a["name"], b["name"])
    pct = f"{round_half_up(similarity * 100)}% name similarity"

    if a["gtin"] and a["gtin"] == b["gtin"]:
        # Trust the barcode, unless the listing visibly describes something else.
        if size == "different":
            return _result("exact", 0.6, "review", ["Same barcode", "Pack sizes differ"])
        if conflict:
            return _result("exact", 0.7, "review", ["Same barcode", conflict])
        return _result("exact", 1 if size == "same" else 0.97, "accept", ["Same barcode"])

    same_category = a["category"] is not None and a["category"] == b["category"]
    if a["category"] and b["category"] and not same_category and similarity < 0.8:
        return _result("none", 0.9, "reject", ["Different categories", pct])
    if similarity < 0.4:
        return _result("none", 1 - similarity, "reject", [pct])

    def similar(why: str) -> MatchResult:
        if similarity >= 0.5:
            return _result("similar", similarity * 0.8, "reject", [why, pct])
        return _result("none", 0.8, "reject", [why, pct])

    if conflict:
        return similar(conflict)
    if size == "different":
        return similar("Different pack sizes")

    size_reason = "Same pack size" if size == "same" else "Pack size unknown"
    if a["ownLabel"] and b["ownLabel"]:
        reasons = ["Both are own-label", pct, size_reason]
        if size == "same" and similarity >= 0.8:
            return _result("equivalent", 0.75 + similarity * 0.2, "accept", reasons)
        if similarity >= 0.6:
            return _result("equivalent", similarity * 0.8, "review", reasons)
        return similar("Names differ too much")

    brand_a = _brand_key(a["brand"])
    brand_b = _brand_key(b["brand"])
    if a["ownLabel"] != b["ownLabel"] or not brand_a or not brand_b or brand_a != brand_b:
        return similar("Different brands" if brand_a and brand_b else "Brand unknown")

    # Same brand. Two different valid barcodes argue against an exact match.
    different_gtins = a["gtin"] is not None and b["gtin"] is not None
    reasons = ["Same brand", pct, size_reason]
    if different_gtins:
        reasons.append("Barcodes differ")
    if size == "same" and similarity >= 0.85 and not different_gtins:
        return _result("exact", 0.7 + similarity * 0.25, "accept", reasons)
    if similarity >= 0.6:
        return _result("exact", similarity * 0.8, "review", reasons)
    return similar("Names differ too much")
