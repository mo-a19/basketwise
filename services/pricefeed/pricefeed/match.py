"""Finds the same product in two shops' files.

A shared barcode settles it. Without one, the brand and pack size must agree and
the names must be close. Anything less certain goes to a person to review.
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, replace
from difflib import SequenceMatcher
from functools import lru_cache

from .clean import Size

ACCEPT = 0.85
REVIEW = 0.6

_NOISE = {"the", "and", "of", "in", "with", "a", "our", "by", "for", "fresh", "british", "pack", "x"}
# Only one word from each group can describe a product. A clash means a different product.
_ONE_OF = [
    {"skimmed", "semi", "whole"}, {"salted", "unsalted"}, {"smooth", "crunchy"}, {"white", "brown", "wholemeal"},
    {"mild", "medium", "mature"}, {"small", "large"},
]  # fmt: skip
# On one side only, these mean a different product.
_DEFINING = {"organic", "decaf", "gluten", "lactose", "vegan", "free", "reduced", "zero", "diet", "light", "smoked", "unsalted"}


@dataclass(frozen=True)
class Item:
    shop: str
    id: str
    name: str
    brand: str | None
    own_label: bool
    barcode: str | None
    size: Size | None
    category: str | None


@dataclass(frozen=True)
class Match:
    a: Item
    b: Item
    kind: str  # barcode, brand or own_label
    score: float
    accepted: bool
    reason: str


def words(item: Item) -> frozenset[str]:
    return _words(item.name, item.brand)


@lru_cache(maxsize=200_000)
def _words(name: str, brand: str | None) -> frozenset[str]:
    text = re.sub(r"['’]", "", name.lower())
    text = re.sub(r"\d+(?:\.\d+)?\s*(?:kg|g|ml|cl|l|pack|x)\b", " ", text)
    skip = _NOISE | set(re.findall(r"[^\W_]+", re.sub(r"['’]", "", (brand or "").lower())))
    found = set(re.findall(r"[^\W_]+", text)) - skip
    return frozenset(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in found)


@lru_cache(maxsize=200_000)
def _alike(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b).ratio()


def similarity(a: frozenset[str], b: frozenset[str]) -> float:
    """1 for the same words in any order. A near miss such as a typo counts in part."""
    if not a or not b:
        return 1.0 if a == b else 0.0
    shared = len(a & b)
    left = sorted(b - a)
    for word in sorted(a - b):
        close = max(left, key=lambda w: _alike(word, w), default=None)
        if close is not None and len(word) > 3 and (ratio := _alike(word, close)) >= 0.8:
            shared += ratio
            left.remove(close)
    return 2 * shared / (len(a) + len(b))


def clash(a: frozenset[str], b: frozenset[str]) -> str | None:
    for group in _ONE_OF:
        x, y = a & group, b & group
        # "Semi skimmed" holds two words from its group.
        if x and y and x != y:
            return f"{' '.join(sorted(x))} is not {' '.join(sorted(y))}"
    for word in sorted(_DEFINING):
        if (word in a) != (word in b):
            return f'only one is "{word}"'
    return None


def _brand(item: Item) -> str | None:
    if item.own_label:
        return "(own label)"
    return re.sub(r"[^a-z0-9]+", "", item.brand.lower()) if item.brand else None


def _step(size: Size) -> int:
    return round(math.log(size.amount) / math.log(1.02))


def compare(a: Item, b: Item) -> Match | None:
    """Judges two items of the same brand, or two own-label items."""
    if a.size and b.size and not a.size.same_as(b.size):
        return None
    aw, bw = words(a), words(b)
    if clash(aw, bw):
        return None
    if a.category and b.category and a.category != b.category:
        return None
    score = round(similarity(aw, bw), 3)
    if score < REVIEW:
        return None
    kind = "own_label" if a.own_label else "brand"
    doubts = []
    if score < ACCEPT:
        doubts.append("names differ")
    if not (a.size and b.size):
        doubts.append("pack size unknown")
    if a.barcode and b.barcode and not a.own_label:
        doubts.append("barcodes differ")
    return Match(a, b, kind, score, not doubts, ", ".join(doubts) or "same brand, size and name")


def match(left: Iterable[Item], right: Iterable[Item]) -> list[Match]:
    """Pairs each item with at most one from the other shop, best pairs first."""
    left, right = list(left), list(right)
    used_a: set[str] = set()
    used_b: set[str] = set()
    out: list[Match] = []

    by_barcode = {i.barcode.zfill(14): i for i in right if i.barcode}
    for a in left:
        b = by_barcode.get(a.barcode.zfill(14)) if a.barcode else None
        if b is None or b.id in used_b:
            continue
        problem = "pack sizes differ" if a.size and b.size and not a.size.same_as(b.size) else clash(words(a), words(b))
        out.append(Match(a, b, "barcode", 1.0, problem is None, f"same barcode, but {problem}" if problem else "same barcode"))
        used_a.add(a.id)
        used_b.add(b.id)

    # Only items of one brand and about one size are compared, so large files stay quick.
    sized: dict[tuple, list[Item]] = defaultdict(list)
    unsized: dict[str, list[Item]] = defaultdict(list)
    brand_items: dict[str, list[Item]] = defaultdict(list)
    for b in right:
        if b.id in used_b or not (brand := _brand(b)):
            continue
        brand_items[brand].append(b)
        if b.size:
            sized[brand, b.size.unit, b.size.count, _step(b.size)].append(b)
        else:
            unsized[brand].append(b)

    pairs = []
    for a in left:
        if a.id in used_a or not (brand := _brand(a)):
            continue
        if a.size:
            step = _step(a.size)
            near = [b for s in (step - 1, step, step + 1) for b in sized.get((brand, a.size.unit, a.size.count, s), ())]
            near += unsized.get(brand, [])
        else:
            near = brand_items.get(brand, [])
        pairs += [m for b in near if (m := compare(a, b))]
    pairs.sort(key=lambda m: (not m.accepted, -m.score, m.a.id, m.b.id))
    ties: Counter[tuple[str, str, float]] = Counter()
    for m in pairs:
        if m.accepted:
            ties["a", m.a.id, m.score] += 1
            ties["b", m.b.id, m.score] += 1
    for m in pairs:
        if m.a.id in used_a or m.b.id in used_b:
            continue
        # Two equally good partners means we cannot tell which one is right.
        if m.accepted and (ties["a", m.a.id, m.score] > 1 or ties["b", m.b.id, m.score] > 1):
            m = replace(m, accepted=False, reason="another product fits equally well")
        used_a.add(m.a.id)
        used_b.add(m.b.id)
        out.append(m)
    return out
