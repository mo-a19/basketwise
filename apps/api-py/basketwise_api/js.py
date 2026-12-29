"""
JavaScript behaviour that visitors can see.

The website uses the TypeScript copy of the matching and pricing code, and the
data was written by a JavaScript API. Both must agree with this one, so the few
places where the two languages differ are handled here.
"""
import json
import math
import re
import unicodedata
from datetime import date, datetime, timezone
from typing import Any
from uuid import UUID

# What String.trim and \s cover. Python's own sets are slightly different.
SPACES = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
S = "[" + SPACES + "]"


def trim(text: str) -> str:
    return text.strip(SPACES)


def length(text: str) -> int:
    """String.length counts UTF-16 units, so an emoji is 2."""
    return len(text) + sum(c > "\uffff" for c in text)


def round_half_up(n: float) -> int:
    """Math.round. Python's round() sends halves to the even number."""
    whole = math.floor(n)
    return whole + 1 if n - whole >= 0.5 else whole


def whole(n: Any) -> Any:
    """JavaScript has one number type, so 350.0 is written as 350."""
    return int(n) if isinstance(n, float) and n.is_integer() else n


def to_number(raw: Any) -> float | int:
    """Number(x) for the text found in addresses and settings."""
    if isinstance(raw, bool):
        return int(raw)
    if isinstance(raw, (int, float)):
        return raw
    if raw is None:
        return 0
    if not isinstance(raw, str):
        return math.nan
    text = trim(raw)
    if not text:
        return 0
    if re.fullmatch(r"0[xX][0-9a-fA-F]+|0[oO][0-7]+|0[bB][01]+", text):
        return int(text, 0)
    if re.fullmatch(r"[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", text):
        return whole(float(text))
    return math.nan


def iso(when: datetime) -> str:
    """Date.toJSON: always UTC, always three decimals."""
    when = when.astimezone(timezone.utc)
    return f"{when:%Y-%m-%dT%H:%M:%S}.{when.microsecond // 1000:03d}Z"


def now() -> datetime:
    """The current time to the millisecond, like a JavaScript Date."""
    return milliseconds(datetime.now(timezone.utc))


def milliseconds(when: datetime) -> datetime:
    return when.replace(microsecond=when.microsecond // 1000 * 1000)


def _plain(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    if isinstance(value, float):
        return whole(value) if math.isfinite(value) else None
    if isinstance(value, datetime):
        return iso(value)
    if isinstance(value, (UUID, date)):
        return str(value)
    return value


def stringify(value: Any) -> str:
    return json.dumps(_plain(value), ensure_ascii=False, separators=(",", ":"))


# The order in which localeCompare puts marks that are not letters or digits.
_MARKS = {c: i for i, c in enumerate("_-‐‑‒–—,;:!¡?¿.…·'‘’\"“”«»()[]{}@*/\\&#%`´^¨°©®+±÷×<=>|¬~¤¢$£¥€")}


def collation_key(text: str) -> tuple:
    """
    Sorts names the way localeCompare does in English: accents and capitals only
    matter when everything else is equal. Python has no built-in for this.
    """
    first, accents, capitals = [], [], []
    for char in unicodedata.normalize("NFD", text.replace("ß", "ss").replace("æ", "ae").replace("Æ", "AE")):
        if unicodedata.combining(char):
            if accents:
                accents[-1] += char
            continue
        if char.isspace():
            rank = (0, 0, "")
        elif char in _MARKS:
            rank = (1, _MARKS[char], "")
        elif char.isdecimal():
            rank = (3, unicodedata.decimal(char), "")
        elif char.isalpha():
            rank = (4, 0, char.lower())
        else:
            rank = (2, ord(char), "")
        first.append(rank)
        accents.append("")
        capitals.append(char.isupper())
    return first, accents, capitals
