"""What every request goes through: the shared secret, headers, rate limits, sign-in and errors."""
import hashlib
import hmac
import json
import logging
import math
import re
import threading
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Annotated, Any
from urllib.parse import parse_qsl

from fastapi import Depends, Request, Response
from starlette.exceptions import HTTPException

from .crypto import hash_token
from .db import Row, columns
from .env import Env
from .errors import ApiError
from .js import now, stringify
from .validate import Check, parse

if TYPE_CHECKING:
    from .app import Services

log = logging.getLogger("basketwise.http")
SESSION_COOKIE = "bw_session"
# Sent by the website's server only. It removes both from anything a visitor sends.
SECRET_HEADER = "x-basketwise-secret"
VISITOR_HEADER = "x-basketwise-visitor"
HEALTH = "/api/health"
_MAX_BODY = 100 * 1024


class Json(Response):
    media_type = "application/json; charset=utf-8"

    def __init__(self, content: Any, status_code: int = 200):
        super().__init__(stringify(content), status_code)


def nothing() -> Response:
    return Response(status_code=204)


def error_response(err: ApiError) -> Json:
    error = {"code": err.code, "message": err.message}
    if err.details is not None:
        error["details"] = err.details
    return Json({"error": error}, err.status)


def on_api_error(_: Request, err: ApiError) -> Json:
    return error_response(err)


def on_http_error(_: Request, err: HTTPException) -> Json:
    if err.status_code in (404, 405):
        return error_response(ApiError(404, "not_found", "Not found"))
    return error_response(ApiError(err.status_code, "bad_request", "The request could not be read"))


def on_unexpected_error(_: Request, __: Exception) -> Json:
    return error_response(ApiError(500, "internal", "Something went wrong. Please try again."))


class RateLimiter:
    """Fixed-window counter held in memory. Correct for a single API process."""

    def __init__(self) -> None:
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, seconds: float) -> None:
        moment = time.monotonic()
        with self._lock:
            if len(self._hits) > 50_000:
                self._hits = {k: v for k, v in self._hits.items() if v[1] > moment}
            entry = self._hits.get(key)
            if not entry or entry[1] <= moment:
                self._hits[key] = [1, moment + seconds]
                return
            entry[0] += 1
            if entry[0] <= limit:
                return
        raise ApiError(429, "rate_limited", f"Too many attempts. Try again in {math.ceil(entry[1] - moment)} seconds.")


class Gate:
    """
    The outermost layer. Refuses requests that did not come through the website,
    adds the headers every reply needs, and logs unexpected errors.
    """

    def __init__(self, app: Any, secret: str):
        self._app = app
        self._secret = hashlib.sha256(secret.encode()).digest() if secret else None

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            return await self._app(scope, receive, send)

        async def reply(message: Any) -> None:
            # The last header tells the website that the API itself answered, and not a host that is still waking it.
            if message["type"] == "http.response.start":
                message["headers"] = [*message["headers"], (b"x-content-type-options", b"nosniff"), (b"cache-control", b"no-store"), (b"x-basketwise-api", b"1")]
            await send(message)

        # Express treated /api/lists/ and /api/lists alike, and answered HEAD like GET.
        path = scope["path"].rstrip("/") or "/"
        method = "GET" if scope["method"] == "HEAD" else scope["method"]
        inner = {**scope, "path": path, "method": method}
        if path != HEALTH and not self._from_website(scope):
            await error_response(ApiError(403, "forbidden", "This API only answers its own website"))(inner, receive, reply)
            return
        try:
            await self._app(inner, receive, reply)
        except Exception:
            # on_unexpected_error has already answered the visitor.
            log.exception("%s %s", method, path)

    def _from_website(self, scope: Any) -> bool:
        if self._secret is None:
            return True
        given = next((v for k, v in scope["headers"] if k == SECRET_HEADER.encode()), b"")
        return hmac.compare_digest(hashlib.sha256(given).digest(), self._secret)


def visitor_ip(request: Request, env: Env) -> str:
    """The visitor's own address, so that rate limits do not treat everyone as one person."""
    if env.API_SHARED_SECRET:
        # Only the website knows the secret, so only it can have set this.
        return request.headers.get(VISITOR_HEADER) or "unknown"
    near = request.client.host if request.client else "unknown"
    forwarded = [part.strip() for part in request.headers.get("x-forwarded-for", "").split(",") if part.strip()]
    chain = [near, *reversed(forwarded)]
    return chain[min(env.TRUST_PROXY, len(chain) - 1)]


async def _read_body(request: Request) -> Any:
    """The JSON body, or an empty object when there is none."""
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        return {}
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > _MAX_BODY:
            raise HTTPException(413)
    if not data:
        return {}
    try:
        body = json.loads(data.decode("utf-8-sig", "replace"), parse_constant=_refuse)
    except (ValueError, RecursionError):
        raise HTTPException(400) from None
    if not isinstance(body, (dict, list)):
        raise HTTPException(400)
    return body


def _refuse(_: str) -> None:
    raise ValueError("NaN and Infinity are not JSON")


@dataclass
class Call:
    """One request, as the routes see it."""
    services: "Services"
    request: Request
    ip: str
    raw_body: Any
    session_token: str | None
    _user: Row | None = None
    extension_token_hash: str = ""

    @property
    def user(self) -> Row:
        assert self._user is not None
        return self._user

    @property
    def visitor(self) -> Row | None:
        """The signed-in user, on routes that also work without one."""
        return self._user

    def body(self, check: Check) -> Any:
        return parse(check, self.raw_body)

    def query(self, check: Check) -> Any:
        values: dict[str, Any] = {}
        for name, value in parse_qsl(self.request.url.query, keep_blank_values=True, errors="replace"):
            values[name] = [*_as_list(values[name]), value] if name in values else value
        return parse(check, values)

    def limit(self, key: str, limit: int, seconds: float) -> None:
        self.services.limiter.check(key, limit, seconds)


def _as_list(value: Any) -> list:
    return value if isinstance(value, list) else [value]


def _read_cookie(request: Request, name: str) -> str | None:
    for part in request.headers.get("cookie", "").split(";"):
        key, _, value = part.strip().partition("=")
        if key == name:
            return value
    return None


# ---- Who may call a route. Each route takes exactly one of these. ----


async def _call(request: Request) -> Call:
    services = request.app.state.services
    body = await _read_body(request)
    ip = visitor_ip(request, services.env)
    # General limit for every route. Auth routes add tighter ones.
    services.limiter.check(f"all:{ip}", 600, 60)
    return Call(services, request, ip, body, _read_cookie(request, SESSION_COOKIE))


def _public(call: Annotated[Call, Depends(_call)]) -> Call:
    request, db = call.request, call.services.db
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        _check_origin(request.headers.get("origin"), call.session_token is not None, call.services.env)
    if call.session_token:
        call._user = db.one(
            f"select {columns('users', 'u')} from sessions s join users u on u.id = s.user_id where s.token_hash = :hash and s.expires_at > :now",
            hash=hash_token(call.session_token), now=now(),
        )
    return call


def _check_origin(origin: str | None, has_cookie: bool, env: Env) -> None:
    """Stops other sites from using a visitor's cookie or signing them in."""
    if origin == env.WEB_ORIGIN:
        return
    # Scripts and the extension send no cookie, so there is nothing to abuse.
    if has_cookie or (origin and not origin.startswith("chrome-extension://")):
        raise ApiError(403, "bad_origin", "This request came from an unexpected site")


def _signed_in(call: Annotated[Call, Depends(_public)]) -> Call:
    if not call.visitor:
        raise ApiError(401, "signed_out", "Please sign in")
    return call


def _admin(call: Annotated[Call, Depends(_signed_in)]) -> Call:
    if call.user["role"] != "admin":
        raise ApiError(403, "forbidden", "Administrators only")
    return call


def _extension(call: Annotated[Call, Depends(_call)]) -> Call:
    bearer = re.match(r"Bearer (.+)$", call.request.headers.get("authorization", ""))
    hashed = hash_token(bearer[1]) if bearer else ""
    user = bearer and call.services.db.one(
        f"""with used as (update extension_sessions set last_used_at = :now::timestamptz where token_hash = :hash and expires_at > :now::timestamptz returning user_id)
            select {columns('users', 'u')} from users u join used on used.user_id = u.id""", now=now(), hash=hashed,
    )
    if not user:
        raise ApiError(401, "not_paired", "Connect the extension to your account")
    call._user, call.extension_token_hash = user, hashed
    return call


Public = Annotated[Call, Depends(_public)]
SignedIn = Annotated[Call, Depends(_signed_in)]
Admin = Annotated[Call, Depends(_admin)]
Extension = Annotated[Call, Depends(_extension)]
