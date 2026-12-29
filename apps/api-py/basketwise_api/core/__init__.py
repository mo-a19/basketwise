"""
Matching, pricing and the basket optimiser, with no database or network.

This is the Python copy of packages/core, which the website still uses. Change
both together: `tests/test_parity.py` fails if their answers differ.
"""
from .gtin import check_digit, normalise_gtin
from .matching import attribute_conflict, match_items, name_similarity, tokens
from .optimiser import optimise
from .pricing import format_pence, line_cost
from .size import compare_sizes, parse_size, unit_price

__all__ = [
    "attribute_conflict", "check_digit", "compare_sizes", "format_pence", "line_cost", "match_items",
    "name_similarity", "normalise_gtin", "optimise", "parse_size", "tokens", "unit_price",
]
