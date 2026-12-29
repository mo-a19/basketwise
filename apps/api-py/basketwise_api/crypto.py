"""Passwords, tokens and codes. The formats are shared with every account already in the database."""
import base64
import hashlib
import hmac
import secrets
import threading
import unicodedata

_N, _R, _P = 2**16, 8, 1
_MAX_MEMORY = 128 * 1024 * 1024
# Each hash needs 64 MB while it runs, and a free server has 512 MB in all.
_turns = threading.BoundedSemaphore(2)


def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    data = unicodedata.normalize("NFKC", password).encode("utf-8", "replace")
    with _turns:
        return hashlib.scrypt(data, salt=salt, n=n, r=r, p=p, maxmem=_MAX_MEMORY, dklen=32)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    key = _derive(password, salt, _N, _R, _P)
    return f"scrypt${_N}${_R}${_P}${base64.b64encode(salt).decode()}${base64.b64encode(key).decode()}"


def verify_password(password: str, stored: str) -> bool:
    parts = stored.split("$")
    if len(parts) != 6 or parts[0] != "scrypt" or not parts[4] or not parts[5]:
        return False
    actual = _derive(password, base64.b64decode(parts[4]), int(parts[1]), int(parts[2]), int(parts[3]))
    return hmac.compare_digest(actual, base64.b64decode(parts[5]))


# Compared against when an account does not exist, so both cases take equal time.
# No password produces an all-zero key, so this never matches.
DUMMY_HASH = f"scrypt${_N}${_R}${_P}${base64.b64encode(bytes(16)).decode()}${base64.b64encode(bytes(32)).decode()}"


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8", "replace")).hexdigest()


def new_pairing_code() -> str:
    """Short code typed by hand. Leaves out characters that look alike."""
    return "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(10))
