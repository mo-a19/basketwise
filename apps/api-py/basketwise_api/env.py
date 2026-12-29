"""Settings, read from environment variables. See .env.example."""
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, fields
from pathlib import Path
from tempfile import gettempdir
from urllib.parse import urlsplit

from .js import to_number, trim, whole

SECRET_LENGTH = 32


@dataclass(frozen=True)
class Env:
    NODE_ENV: str = "development"
    """development, test or production. The name is kept from the old API so that settings carry over."""
    DEMO_MODE: bool = False
    """The private demo: invented prices, no email, and a sample account. Only behind the site password."""
    DEMO_PASSWORD: str = ""
    """Password for the demo's sample account. The same as the site password."""
    API_SHARED_SECRET: str = ""
    """Proves that a request came through the website. Empty turns the check off, for an API that only the website can reach anyway."""
    PORT: int = 4000
    HOST: str = "127.0.0.1"
    DATABASE_URL: str = ""
    """PostgreSQL URL. Empty means the development database started by `npm run dev:db`."""
    DATABASE_SSL: bool = False
    DATABASE_POOL: int = 5
    """Most database connections at once. Free databases allow few."""
    WEB_ORIGIN: str = "http://localhost:3000"
    """Public address of the web app. Used in emails and for the origin check."""
    TRUST_PROXY: int = 1
    """Trusted proxies in front of the API when there is no shared secret, so rate limits see the real client."""
    ADMIN_EMAILS: tuple[str, ...] = ()
    """Verified accounts with these addresses become administrators."""
    CATALOGUE_SOURCE: str = "demo"
    """'demo' uses invented prices. 'feed' reads a licensed provider feed."""
    FEED_URL_TESCO: str = ""
    FEED_URL_SAINSBURYS: str = ""
    FEED_TOKEN: str = ""
    FEED_LICENCE_CONFIRMED: bool = False
    """Set to true only once the data licence allows public price comparison."""
    SYNC_INTERVAL_MINUTES: int = 0
    """0 turns scheduled updates off."""
    PRICE_STALE_HOURS: float = 48
    ANTHROPIC_API_KEY: str = ""
    """Turns on the AI shopping list. Empty hides it."""
    ANTHROPIC_BASE_URL: str = "https://api.anthropic.com"
    AI_MODEL: str = "claude-opus-5-6"
    AI_DAILY_LIMIT: int = 200
    """Most AI lists per day, for all visitors together. Caps the bill."""
    SMTP_URL: str = ""
    MAIL_FROM: str = "Basketwise <no-reply@localhost>"
    SKIP_EMAIL_CONFIRMATION: bool = False
    """Private demo only, where no email is sent: new accounts can sign in without confirming their address."""
    MAIL_OUTBOX_DIR: str = "../../.data/outbox"


_CHOICES = {
    "NODE_ENV": ("development", "test", "production"),
    "CATALOGUE_SOURCE": ("demo", "feed"),
    "AI_MODEL": ("claude-opus-5-6", "claude-haiku-5-5"),
}
_LEAST = {"TRUST_PROXY": 0, "SYNC_INTERVAL_MINUTES": 0, "AI_DAILY_LIMIT": 1, "DATABASE_POOL": 1}
_ADDRESSES = ("WEB_ORIGIN", "ANTHROPIC_BASE_URL")


def load_env(source: Mapping[str, str] | None = None) -> Env:
    source = os.environ if source is None else source
    values: dict = {}
    problems: list[str] = []
    for field in fields(Env):
        name, raw = field.name, source.get(field.name)
        # An empty value in a .env file means "not set".
        if raw is None or raw == "":
            continue
        try:
            values[name] = _convert(name, field.type, raw)
        except ValueError as err:
            # The value itself is never repeated: it could be a password.
            problems.append(f"  {name}: {err}")
    if values.get("DEMO_MODE"):
        # What makes it a demo is not left to be typed in correctly.
        values = {"MAIL_OUTBOX_DIR": str(Path(gettempdir()) / "basketwise-outbox"), **values, "SKIP_EMAIL_CONFIRMATION": True, "CATALOGUE_SOURCE": "demo"}
    env = Env(**values) if not problems else None
    if env:
        problems = [f"  {name}: {message}" for name, message in _rules(env)]
    if problems:
        raise ValueError("Invalid configuration:\n" + "\n".join(problems))
    return env


def _convert(name: str, kind: type, raw: str):
    if name == "ADMIN_EMAILS":
        return tuple(e for e in (trim(part).lower() for part in raw.split(",")) if e)
    if name in _CHOICES and raw not in _CHOICES[name]:
        raise ValueError("must be one of " + ", ".join(_CHOICES[name]))
    if kind is bool:
        if raw not in ("true", "false"):
            raise ValueError("must be true or false")
        return raw == "true"
    if kind in (int, float):
        number = whole(to_number(raw))
        if number != number or (kind is int and not isinstance(number, int)):
            raise ValueError("must be a whole number" if kind is int else "must be a number")
        if number < _LEAST.get(name, number) or (name == "PRICE_STALE_HOURS" and number <= 0):
            raise ValueError("is too small")
        return number
    if name in _ADDRESSES and not (urlsplit(raw).scheme and urlsplit(raw).netloc):
        raise ValueError("must be a full address")
    # A browser sends the address without a slash at the end, and the origin check compares the two.
    if name == "WEB_ORIGIN":
        return raw.rstrip("/")
    # A pasted secret can end in a space or a line break. HTTP drops those from a header, so the two would never match.
    return trim(raw) if name in ("ANTHROPIC_API_KEY", "API_SHARED_SECRET") else raw


def _rules(env: Env):
    if env.API_SHARED_SECRET and len(env.API_SHARED_SECRET) < SECRET_LENGTH:
        yield "API_SHARED_SECRET", f"Must be {SECRET_LENGTH} characters or more"
    if env.DEMO_MODE:
        if env.NODE_ENV == "production":
            yield "DEMO_MODE", "The demo has invented prices and no email, so it cannot run in production"
        if not env.API_SHARED_SECRET:
            yield "API_SHARED_SECRET", "Required for the demo, so that only the website can use the API"
        if len(env.DEMO_PASSWORD) < 12:
            yield "DEMO_PASSWORD", "Must be 12 characters or more"
        if not env.DATABASE_URL:
            yield "DATABASE_URL", "PostgreSQL is required for the demo"
    if env.NODE_ENV != "production":
        return
    if not env.DATABASE_URL:
        yield "DATABASE_URL", "PostgreSQL is required in production"
    if env.CATALOGUE_SOURCE == "demo":
        yield "CATALOGUE_SOURCE", "Demo prices are invented and must not be used in production"
    if not env.FEED_LICENCE_CONFIRMED:
        yield "FEED_LICENCE_CONFIRMED", "Confirm the data licence before going live"
    if not env.SMTP_URL:
        yield "SMTP_URL", "Email delivery is required in production"
    if env.SKIP_EMAIL_CONFIRMATION:
        yield "SKIP_EMAIL_CONFIRMATION", "Email addresses must be confirmed in production"
    if not env.WEB_ORIGIN.startswith("https://"):
        yield "WEB_ORIGIN", "Must use https in production"


def read_env_file(path: Path = Path(".env")) -> None:
    """Adds the settings in a .env file. Real environment variables win."""
    if not path.exists():
        return
    for line in path.read_text("utf-8").splitlines():
        match = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$", line)
        if not match:
            continue
        value = match[2].strip()
        if value[:1] in "\"'" and value[:1] and value[0] in value[1:]:
            value = value[1:value.index(value[0], 1)]
        else:
            value = re.sub(r"(^|\s)#.*$", "", value).strip()
        os.environ.setdefault(match[1], value)
