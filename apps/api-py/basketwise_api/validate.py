"""
Checks and converts input. The error wording is part of the API: the website
shows `message` to visitors, and the old API's wording came from the zod library.
"""
import math
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from .errors import ApiError
from .js import length, to_number, whole
from .js import trim as trim_text


class _Missing:
    def __repr__(self) -> str:
        return "undefined"


MISSING = _Missing()
Issues = list[tuple[tuple[str | int, ...], str]]
Path = tuple[str | int, ...]


def type_name(value: Any) -> str:
    if value is MISSING:
        return "undefined"
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "NaN" if value != value else "number" if math.isfinite(value) else "Infinity"
    return {str: "string", list: "array", dict: "object"}.get(type(value), "Date")


def expected(what: str, value: Any) -> str:
    return f"Invalid input: expected {what}, received {type_name(value)}"


class Check:
    """One value. `run` returns the converted value, and adds to `issues` when it is wrong."""

    def __init__(self) -> None:
        self._default: Any = MISSING
        self._empty: tuple = ()
        self._after: list[tuple[Callable[[Any], bool], str]] = []

    def default(self, value: Any) -> "Check":
        self._default = value
        return self

    def optional(self) -> "Check":
        self._empty = (*self._empty, MISSING)
        return self

    def nullable(self) -> "Check":
        self._empty = (*self._empty, None)
        return self

    def refine(self, test: Callable[[Any], bool], message: str) -> "Check":
        """An extra test, made only when everything else is right."""
        self._after.append((test, message))
        return self

    def run(self, value: Any, path: Path, issues: Issues) -> Any:
        if value is MISSING and self._default is not MISSING:
            return self._default
        if any(value is e for e in self._empty):
            return value
        before = len(issues)
        out = self.convert(value, path, issues)
        if len(issues) == before:
            issues.extend((path, message) for test, message in self._after if not test(out))
        return out

    def convert(self, value: Any, path: Path, issues: Issues) -> Any:
        raise NotImplementedError


class Text(Check):
    def __init__(self, *, trim: bool = False, lower: bool = False, min: tuple[int, str | None] | int = 0, max: int | None = None, max_message: str | None = None,
                 pattern: tuple[re.Pattern, str] | None = None, then: tuple[re.Pattern, str] | None = None, coerce: bool = False, message: str | None = None):
        super().__init__()
        self.trim, self.lower, self.max, self.max_message = trim, lower, max, max_message
        self.pattern, self.then, self.coerce, self.message = pattern, then, coerce, message
        self.min, self.min_message = min if isinstance(min, tuple) else (min, None)

    def convert(self, value, path, issues):
        if self.coerce and not isinstance(value, str):
            value = _to_text(value)
        if not isinstance(value, str):
            issues.append((path, self.message or expected("string", value)))
            if isinstance(value, list):
                # zod still counts what it was given: a list here, and a text in Items below.
                _check_size("array", "items", len(value), self, path, issues)
            return value
        # Half of an emoji cannot be stored. JavaScript replaces it in the same way.
        value = re.sub("[\ud800-\udfff]", "\ufffd", value)
        before = len(issues)
        if self.trim:
            value = trim_text(value)
        if self.lower:
            value = value.lower()
        if self.pattern and not self.pattern[0].fullmatch(value):
            issues.append((path, self.pattern[1]))
        _check_size("string", "characters", length(value), self, path, issues)
        if self.then and len(issues) == before and not self.then[0].fullmatch(value):
            issues.append((path, self.then[1]))
        return value


def _check_size(kind: str, unit: str, size: int, check: "Text | Items", path: Path, issues: Issues) -> None:
    if size < check.min:
        issues.append((path, check.min_message or f"Too small: expected {kind} to have >={check.min} {unit}"))
    if check.max is not None and size > check.max:
        issues.append((path, check.max_message or f"Too big: expected {kind} to have <={check.max} {unit}"))


def _to_text(value: Any) -> str:
    if value is MISSING:
        return "undefined"
    if value is None:
        return "null"
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, list):
        return ",".join("" if v is None else _to_text(v) for v in value)
    return "[object Object]" if isinstance(value, dict) else str(whole(value))


class Number(Check):
    def __init__(self, *, integer: bool = False, min: int | None = None, max: int | None = None, positive: bool = False, coerce: bool = False):
        super().__init__()
        self.integer, self.min, self.max, self.positive, self.coerce = integer, min, max, positive, coerce

    def convert(self, value, path, issues):
        if self.coerce:
            value = math.nan if value is MISSING else to_number(value[0] if isinstance(value, list) and len(value) == 1 else value)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            issues.append((path, expected("number", value)))
            return value
        value = whole(value)
        if self.integer:
            if isinstance(value, float):
                issues.append((path, "Invalid input: expected int, received number"))
                return value
            if abs(value) > 2**53 - 1:
                big = value > 0
                issues.append((path, f"Too {'big' if big else 'small'}: expected int to be {'<=' if big else '>='}{'' if big else '-'}{2**53 - 1}"))
        if self.positive and value <= 0:
            issues.append((path, "Too small: expected number to be >0"))
        if self.min is not None and value < self.min:
            issues.append((path, f"Too small: expected number to be >={self.min}"))
        if self.max is not None and value > self.max:
            issues.append((path, f"Too big: expected number to be <={self.max}"))
        return value


class Flag(Check):
    def convert(self, value, path, issues):
        if not isinstance(value, bool):
            issues.append((path, expected("boolean", value)))
        return value


class OneOf(Check):
    def __init__(self, *options: str):
        super().__init__()
        self.options = options

    def convert(self, value, path, issues):
        if not isinstance(value, str) or value not in self.options:
            issues.append((path, "Invalid option: expected one of " + "|".join(f'"{o}"' for o in self.options)))
        return value


class When(Check):
    """A date and time in ISO 8601, or milliseconds since 1970."""

    def convert(self, value, path, issues):
        parsed = _to_date(value)
        if parsed is None:
            issues.append((path, "Invalid input: expected date, received Date"))
        return parsed


_ISO = re.compile(r"(\d{4})-(\d\d)(?:-(\d\d))?(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?\s?(Z|[+-]\d\d:?\d\d)?)?", re.A | re.I)


def _to_date(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    try:
        if value is None or isinstance(value, (int, float)):
            return datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=int(value or 0))
        match = _ISO.fullmatch(trim_text(value)) if isinstance(value, str) else None
        if not match:
            return None
        year, month, day, hour, minute, second, fraction, zone = match.groups()
        when = datetime(
            int(year), int(month), int(day or 1), int(hour or 0), int(minute or 0), int(second or 0),
            int((fraction or "0").ljust(3, "0")[:3]) * 1000, timezone.utc,
        )
        if zone and zone not in "zZ":
            offset = timedelta(hours=int(zone[1:3]), minutes=int(zone[-2:]))
            when += offset if zone[0] == "-" else -offset
        return when
    except (ValueError, OverflowError):
        return None


class Items(Check):
    def __init__(self, item: Check, *, min: tuple[int, str | None] | int = 0, max: tuple[int, str | None] | int):
        super().__init__()
        self.item = item
        self.min, self.min_message = min if isinstance(min, tuple) else (min, None)
        self.max, self.max_message = max if isinstance(max, tuple) else (max, None)

    def convert(self, value, path, issues):
        if not isinstance(value, list):
            issues.append((path, expected("array", value)))
            if isinstance(value, str):
                _check_size("string", "characters", length(value), self, path, issues)
            return value
        out = [self.item.run(v, (*path, i), issues) for i, v in enumerate(value)]
        _check_size("array", "items", len(value), self, path, issues)
        return out


class Fields(Check):
    """An object. Unknown fields are dropped, and fields left out stay out."""

    def __init__(self, **fields: Check):
        super().__init__()
        self.fields = fields

    def convert(self, value, path, issues):
        if not isinstance(value, dict):
            issues.append((path, expected("object", value)))
            return value
        out = {}
        for name, check in self.fields.items():
            result = check.run(value.get(name, MISSING), (*path, name), issues)
            if result is not MISSING:
                out[name] = result
        return out


class Prefilled(Check):
    """A group of settings that can be left out: each one then takes its own default."""

    def __init__(self, inner: Check):
        super().__init__()
        self.inner = inner

    def convert(self, value, path, issues):
        return self.inner.run({} if value is MISSING else value, path, issues)


def parse(check: Check, value: Any) -> Any:
    """Returns the converted value, or raises the error the website expects."""
    issues: Issues = []
    out = check.run(value, (), issues)
    if issues:
        details = [{"field": ".".join(map(str, path)), "message": message} for path, message in issues]
        raise ApiError(400, "invalid_input", details[0]["message"], details)
    return out


_UUID = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}"
    r"|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff"
)
_EMAIL = re.compile(r"(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}")


def Id() -> Text:
    return Text(pattern=(_UUID, "Not a valid id"), message="Not a valid id")


def Email() -> Text:
    return Text(trim=True, lower=True, max=254, then=(_EMAIL, "Enter a valid email address"))
