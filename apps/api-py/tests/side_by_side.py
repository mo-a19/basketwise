"""
Runs the old API (apps/api) and the new one next to each other, gives both the
same requests on copies of the same data, and lists every difference.

    python tests/side_by_side.py postgres://user:password@127.0.0.1:5432/postgres

It creates its own databases on that server and drops them afterwards. Use a
test server, never the live one. It goes when the old API goes.
"""
import json
import os
import random
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx

from basketwise_api.db import Database

ROOT = Path(__file__).parents[3]
ORIGIN = "http://localhost:3000"
PASSWORD = "correct horse battery"
NOBODY = "00000000-0000-4000-8000-000000000000"
START = time.strftime("%Y-%m-%dT%H:%M", time.gmtime())
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z")
OLD, NEW = "old", "new"


class Side:
    """One of the two APIs, with its database, its emails and everything it answered."""

    def __init__(self, kind, database, port, **settings):
        self.kind, self.database = kind, database
        self.log, self.names, self._ids = [], [], {}
        self._folder = tempfile.TemporaryDirectory()
        self.outbox = Path(self._folder.name)
        self.visitor = 0
        env = {
            "PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", ""), "NODE_ENV": "test", "DATABASE_URL": database, "PORT": str(port),
            "WEB_ORIGIN": ORIGIN, "ADMIN_EMAILS": "admin@example.com", "MAIL_OUTBOX_DIR": str(self.outbox), "TRUST_PROXY": "1", **settings,
        }
        command = ["node", str(ROOT / "apps/api/dist/main.js")] if kind == OLD else [sys.executable, "-m", "basketwise_api"]
        self._out = open(self.outbox / "log.txt", "w")  # noqa: SIM115
        self._process = subprocess.Popen(command, cwd=self.outbox, env=env, stdout=self._out, stderr=subprocess.STDOUT)
        self.http = httpx.Client(base_url=f"http://127.0.0.1:{port}/api", timeout=60, trust_env=False)
        for _ in range(600):
            try:
                if self.http.get("/catalogue").status_code == 200:
                    return
            except httpx.TransportError:
                time.sleep(0.05)
        raise RuntimeError(f"The {kind} API did not start: {(self.outbox / 'log.txt').read_text()[-2000:]}")

    def stop(self):
        if self._process.poll() is not None:
            return
        self._process.send_signal(signal.SIGTERM)
        self._process.wait(15)
        self._out.close()
        if keep := os.environ.get("KEEP_LOGS"):
            shutil.copy(self.outbox / "log.txt", Path(keep) / f"{self.database.rsplit('/', 1)[1]}.txt")
        self._folder.cleanup()

    def call(self, method, path, body=None, *, cookie=None, raw=None, visitor=None, **headers):
        """Sends one request and keeps the answer. Each call comes from a new visitor unless one is named."""
        self.visitor += 1
        sent = {"origin": ORIGIN, "x-forwarded-for": visitor or f"10.{self.visitor >> 16}.{self.visitor >> 8 & 255}.{self.visitor & 255}"}
        sent |= {"cookie": cookie} if cookie else {}
        sent |= {k.replace("_", "-"): v for k, v in headers.items()}
        content = raw if raw is not None else None if body is None else json.dumps(body).encode()
        if content is not None:
            sent.setdefault("content-type", "application/json")
        res = self.http.request(method, path, content=content, headers={k: v for k, v in sent.items() if v is not None})
        self.http.cookies.clear()
        text = res.content.decode()
        parsed = json.loads(text) if text else None
        kept = {k: res.headers.get(k) for k in ("content-type", "cache-control", "x-content-type-options") if text or k == "cache-control"}
        cookies = re.sub(r"expires=[^;]*;? ?", "", res.headers.get("set-cookie", ""), flags=re.I)
        # Both remove the cookie, in other words.
        cookies = cookies.replace('=""', "=").replace("Max-Age=0; ", "")
        self.names.append(f"{method} {path} {(content or b'')[:200]!r}")
        self.log.append(self.plain([res.status_code, parsed, kept, sorted(p.strip().lower() for p in cookies.split(";"))]))
        self.set_cookie = res.headers.get("set-cookie", "").split(";")[0]
        self.status = res.status_code
        return parsed

    def note(self, name, value):
        self.names.append(name)
        self.log.append(self.plain(value))

    def plain(self, value):
        """The same text for both sides: ids are numbered as they appear, and moments during this run are blanked."""
        text = json.dumps(value, sort_keys=True, ensure_ascii=False)
        text = UUID.sub(lambda m: m[0] if m[0] == NOBODY else self._ids.setdefault(m[0], f"id-{len(self._ids)}"), text)
        text = TIME.sub(lambda m: "(now)" if m[0] >= START else m[0], text)
        text = re.sub(r"bw_session=[\w-]{43}", "bw_session=(token)", text, flags=re.I)
        text = re.sub(r"in \d+ seconds", "in N seconds", text)
        return re.sub(r'("(?:token|code)": )"([\w-]{43}|[A-Z2-9]{10})"', r'\1"(secret)"', text)

    def mail(self, to):
        files = sorted(self.outbox.glob("*-*.json"))
        return [m for m in (json.loads(f.read_text("utf-8")) for f in files) if m["to"] == to][-1]

    def sign_up(self, email):
        self.call("POST", "/auth/register", {"email": email, "name": "Test Person", "password": PASSWORD})
        mail = self.mail(email)
        token = re.search(r"token=([\w-]+)", mail["text"])[1]
        self.note(f"email to {email}", {**mail, "text": mail["text"].replace(token, "(token)")})
        self.call("POST", "/auth/verify-email", {"token": token})
        return self.sign_in(email)

    def sign_in(self, email):
        self.call("POST", "/auth/login", {"email": email, "password": PASSWORD})
        return self.set_cookie


# ---- What is sent. Both sides get the same, so nothing here may depend on chance alone. ----

ODD = [None, "", "  ", "x", "5", 0, 1, -1, 1.5, 100, 1e21, True, False, [], {}, [None], [1], {"a": 1}, "é" * 70, "x" * 2100, "a\u0000b", "😀", "a@b.co", NOBODY.upper()]


def odd_bodies(valid):
    """Each field in turn missing, wrong, or alone."""
    yield from ([], {}, [1])
    yield {**valid, "unknown": 1}
    for name in valid:
        yield {k: v for k, v in valid.items() if k != name}
        for value in ODD:
            yield {**valid, name: value}


def find_products(side):
    seen = {}
    for query in ["", "?perPage=50", "?perPage=50&page=2", "?perPage=50&page=3", "?page=99"]:
        for p in side.call("GET", f"/products{query}")["items"]:
            seen[p["name"]] = p["id"]
    side.products = dict(sorted(seen.items()))


def browse(side):
    for category in [c["id"] for c in side.call("GET", "/catalogue")["categories"]] + ["", "nope"]:
        for sort in ("relevance", "price", "unit_price", "name"):
            side.call("GET", f"/products?category={category}&sort={sort}&perPage=50")
    for q in [
        "milk", "MILK", " semi  skimmed ", "eggs", "beans heinz", "heinz beans", "tomatoes", "berries", "5000157024671", "05000157024671", "50001", "%", "_", "\\",
        "caf%C3%A9", "kellogg's", "kelloggs", "kellogg%E2%80%99s", "sainsbury's", "tesco", "500g", "2l", "a", "of", "the", "%00", "%FF", "%F0%9F%98%80", "x" * 100, "x" * 101,
        "coca-cola", "coca cola", "7up", "b%26j", "tea+bags", "glass", "gas", "ies", "es", "s",
    ]:
        for sort in ("relevance", "unit_price"):
            side.call("GET", f"/products?q={q}&sort={sort}&perPage=50")
    for query in [
        "page=0", "page=501", "page=1.5", "page=x", "page=", "page=1&page=2", "page=0x2", "page=1e1", "page=%202%20", "perPage=51", "perPage=0", "perPage=-1", "sort=", "sort=x",
        "sort=name&sort=price", "q=a&q=b", "q", "category=a&category=b", "unknown=1", "q=%zz", "q=a%20b&", "category=" + "x" * 61, "page=true", "perPage=null", "q[a]=1", "q[]=1",
    ]:
        side.call("GET", f"/products?{query}")
    for id in side.products.values():
        side.call("GET", f"/products/{id}")
    for id in ["x", NOBODY, "%20", "a%2Fb"]:
        side.call("GET", f"/products/{id}")
    side.call("GET", f"/products/{next(iter(side.products.values())).upper()}")
    side.names[-1] = "GET /products/(id in capitals)"


def rough_requests(side):
    for method, path in [
        ("GET", "/"), ("GET", ""), ("GET", "/nope"), ("POST", "/products"), ("DELETE", "/catalogue"), ("GET", "/products/"), ("GET", "/catalogue/"), ("GET", "/auth/login"),
        ("PUT", "/lists"), ("PATCH", "/auth/me"), ("GET", "/admin"), ("GET", "/admin/nope"), ("GET", "/extension/plans"), ("DELETE", "/extension/session"),
        ("POST", "/extension/transfers"), ("POST", "/assistant/list"),
    ]:
        side.call(method, path, None if method in ("GET", "DELETE") else {})
    for raw in [b"", b"{", b"[]", b"null", b"1", b'"x"', b" {} ", b"\xff", b'{"a":NaN}', b'{"a":1,"a":2}', b"{'a':1}", b"[" * 5000, b'{"x":"' + b"y" * 200_000 + b'"}', b"{}{}", b"\xef\xbb\xbf{}"]:
        side.call("POST", "/optimise", raw=raw)
        side.call("POST", "/auth/login", raw=raw)
    for kind in ["text/plain", "application/json; charset=utf-8", "APPLICATION/JSON", "application/x-www-form-urlencoded", "application/vnd.api+json", None]:
        side.call("POST", "/auth/login", {"email": "a@b.co", "password": "x"}, content_type=kind or "")
    for origin in [None, "https://evil.example", "null", ORIGIN + "/", "chrome-extension://abc", "http://localhost:3001", ORIGIN.upper()]:
        for cookie in [None, "bw_session=x", "bw_session=", "other=1; bw_session=abc; bw_session=def", "xbw_session=1"]:
            side.call("POST", "/auth/logout", {}, cookie=cookie, origin=origin)
            side.call("GET", "/auth/me", cookie=cookie, origin=origin)
    for value in ["Bearer x", "bearer x", "Bearer  x", "Bearer", "Basic x", ""]:
        side.call("GET", "/extension/plans", authorization=value)


def accounts(side):
    register = {"email": "fuzz@example.com", "name": "Fuzz", "password": PASSWORD}
    for body in odd_bodies(register):
        side.call("POST", "/auth/register", body)
    for email in [
        "A@B.CO", " a@b.co ", "a..b@b.co", ".a@b.co", "a.@b.co", "a@b", "a@b.c", "a@-b.co", "a b@c.co", "a@b..co", "a+t@b.co.uk", "a'b@c.co", "a@b_c.co", "é@b.co", "a@é.co", "a@1.co",
        "a@b.c1", "x" * 64 + "@b.co", "x" * 250 + "@b.co", '"a"@b.co', "a@[1.2.3.4]", "a@b.co\n",
    ]:
        side.call("POST", "/auth/forgot-password", {"email": email})
        side.call("POST", "/auth/resend-verification", {"email": email})
    for body in odd_bodies({"email": "nobody@example.com", "password": PASSWORD}):
        side.call("POST", "/auth/login", body)
    for body in odd_bodies({"token": "x"}):
        side.call("POST", "/auth/verify-email", body)
    for body in odd_bodies({"token": "x", "password": PASSWORD}):
        side.call("POST", "/auth/reset-password", body)

    me = side.sign_up("one@example.com")
    side.call("GET", "/auth/me", cookie=me)
    side.call("GET", "/auth/me", cookie=f"a=b; {me}; c=d")
    for body in odd_bodies({"name": "New name", "loyaltyStoreIds": ["tesco", "tesco"]}):
        side.call("PATCH", "/auth/me", body, cookie=me)
    side.call("PATCH", "/auth/me", {"loyaltyStoreIds": ["sainsburys", "tesco"]}, cookie=me)
    for n, body in enumerate(odd_bodies({"currentPassword": "wrong", "newPassword": "the next password"})):
        side.call("POST", "/auth/change-password", body, cookie=me)
        if side.status == 429:
            side.note("password limit reached at", n)
            break
    two = side.sign_up("two@example.com")
    again = side.sign_in("two@example.com")
    side.call("POST", "/auth/change-password", {"currentPassword": PASSWORD, "newPassword": "the next password"}, cookie=two)
    side.call("GET", "/auth/me", cookie=again)
    side.call("GET", "/auth/me", cookie=two)
    side.call("POST", "/auth/forgot-password", {"email": "two@example.com"})
    mail = side.mail("two@example.com")
    token = re.search(r"token=([\w-]+)", mail["text"])[1]
    side.note("reset email", {**mail, "text": mail["text"].replace(token, "(token)")})
    side.call("POST", "/auth/verify-email", {"token": token})
    side.call("POST", "/auth/reset-password", {"token": token, "password": PASSWORD})
    side.call("POST", "/auth/reset-password", {"token": token, "password": PASSWORD})
    side.call("GET", "/auth/me", cookie=two)
    two = side.sign_in("two@example.com")
    side.call("DELETE", "/auth/me", {"password": "wrong"}, cookie=two)
    side.call("DELETE", "/auth/me", {}, cookie=two)
    side.call("POST", "/auth/logout", {}, cookie=two)
    side.call("GET", "/auth/me", cookie=two)
    two = side.sign_in("two@example.com")
    side.call("DELETE", "/auth/me", {"password": PASSWORD}, cookie=two)
    side.call("POST", "/auth/register", {"email": "one@example.com", "name": "x", "password": "another password"})
    side.note("already registered email", side.mail("one@example.com"))
    side.me = side.sign_in("one@example.com")


def limits(side):
    login = {"email": "nobody2@example.com", "password": "x"}
    side.note("sign-in, one address", [side.call("POST", "/auth/login", login)["error"]["code"] for _ in range(12)])
    side.note("sign-in, one visitor", [
        side.call("POST", "/auth/login", {**login, "email": f"n{i}@example.com"}, visitor="7.7.7.7")["error"]["code"] for i in range(32)])
    for path, body, count in [
        ("/auth/register", {"email": "limit@example.com", "name": "x", "password": PASSWORD}, 12), ("/auth/forgot-password", {"email": "limit2@example.com"}, 7),
        ("/auth/reset-password", {"token": "x", "password": PASSWORD}, 22), ("/extension/pair", {"code": "x"}, 12), ("/optimise", {"items": [{"productId": NOBODY, "quantity": 1}]}, 62),
    ]:
        for _ in range(count):
            side.call("POST", path, body, visitor="8.8.8.8")
    for _ in range(610):
        side.call("GET", "/auth/me", visitor="9.9.9.9")


def basket_totals(side):
    """Hundreds of baskets, with every setting."""
    chance, ids = random.Random(5), list(side.products.values())
    for _ in range(400):
        items = [{"productId": chance.choice(ids), "quantity": chance.choice([1, 1, 2, 3, 4, 6, 12, 99])} for _ in range(chance.choice([1, 2, 3, 5, 8, 15, 30, 60]))]
        settings = {
            "loyaltyStoreIds": chance.choice([[], ["tesco"], ["sainsburys"], ["tesco", "sainsburys"], ["nope"]]), "allowEquivalents": chance.random() < 0.6,
            "delivery": chance.random() < 0.6, "maxStores": chance.choice([1, 2, 2, 3, 4]),
        }
        for k in list(settings):
            if chance.random() < 0.15:
                del settings[k]
        side.call("POST", "/optimise", {"items": items, "settings": settings})
    one = {"productId": ids[0], "quantity": 1}
    settings = {"loyaltyStoreIds": [], "allowEquivalents": True, "delivery": True, "maxStores": 2}
    for body in odd_bodies({"items": [one], "settings": settings}):
        side.call("POST", "/optimise", body)
    for item in odd_bodies(one):
        side.call("POST", "/optimise", {"items": [one, item]})
    for body in odd_bodies(settings):
        side.call("POST", "/optimise", {"items": [one], "settings": body})
    side.call("POST", "/optimise", {"items": [one] * 150})
    side.call("POST", "/optimise", {"items": [one] * 151})
    side.call("POST", "/optimise", {"items": [one, {"productId": NOBODY, "quantity": 1}]})


def lists(side):
    me, ids = side.me, list(side.products.values())
    one = {"productId": ids[0], "quantity": 1}
    for body in odd_bodies({"name": "Weekly", "items": [one]}):
        made = side.call("POST", "/lists", body, cookie=me)
        if side.status == 201:
            side.call("DELETE", f"/lists/{made['id']}", cookie=me)
    side.call("POST", "/lists", {"name": "x", "items": [{"productId": NOBODY, "quantity": 1}]}, cookie=me)
    made = side.call("POST", "/lists", {"name": " Big shop ", "items": [{"productId": i, "quantity": 60} for i in ids[:12] + ids[:3]]}, cookie=me)
    path = f"/lists/{made['id']}"
    for body in odd_bodies({"name": "Renamed"}):
        side.call("PATCH", path, body, cookie=me)
    for body in odd_bodies({"quantity": 2}):
        side.call("PUT", f"{path}/items/{ids[20]}", body, cookie=me)
    for wrong in ["/lists/x", f"/lists/{NOBODY}"]:
        side.call("GET", wrong, cookie=me)
        side.call("PATCH", wrong, {}, cookie=me)
        side.call("PATCH", wrong, {"name": "x"}, cookie=me)
        side.call("DELETE", wrong, cookie=me)
        side.call("PUT", f"{wrong}/items/x", {"quantity": 1}, cookie=me)
        side.call("PUT", f"{wrong}/items/{ids[0]}", {"quantity": 1}, cookie=me)
        side.call("POST", f"{wrong}/optimise", {}, cookie=me)
    side.call("PUT", f"{path}/items/{NOBODY}", {"quantity": 1}, cookie=me)
    side.call("PUT", f"{path}/items/{NOBODY}", {"quantity": 0}, cookie=me)
    side.call("GET", path, cookie=me)
    side.call("GET", path)
    other = side.sign_up("three@example.com")
    for method, body in [("GET", None), ("PATCH", {"name": "x"}), ("DELETE", None)]:
        side.call(method, path, body, cookie=other)
    empty = side.call("POST", "/lists", {"name": "Empty"}, cookie=me)
    side.call("POST", f"/lists/{empty['id']}/optimise", {}, cookie=me)
    for body in [{}, {"maxStores": 1}, {"delivery": False, "loyaltyStoreIds": ["tesco", "sainsburys"]}, {"maxStores": 9}]:
        side.call("POST", f"{path}/optimise", body, cookie=me)
    side.call("GET", "/lists", cookie=me)

    side.call("POST", "/auth/extension-code", {})
    code = side.call("POST", "/auth/extension-code", {}, cookie=me)["code"]
    for body in odd_bodies({"code": "ABCD2345"}):
        side.call("POST", "/extension/pair", body)
    token = side.call("POST", "/extension/pair", {"code": f" {code.lower()[:4]}-{code[4:]} "}, origin="chrome-extension://abc")["token"]
    side.token = {"authorization": f"Bearer {token}", "origin": "chrome-extension://abc"}
    plan = side.call("GET", "/extension/plans", **side.token)["plans"][0]
    order = plan["orders"][0]
    done = {"planId": plan["id"], "storeId": order["storeId"], "items": [{"listingId": order["items"][0]["listingId"], "status": "failed", "note": "out"}]}
    for body in odd_bodies(done):
        side.call("POST", "/extension/transfers", body, **side.token)
    for item in odd_bodies(done["items"][0]):
        side.call("POST", "/extension/transfers", {**done, "items": [item]}, **side.token)
    side.call("GET", "/lists", **side.token)
    for n in range(50):
        side.call("POST", "/lists", {"name": f"List {n}"}, cookie=other)
    side.call("POST", "/lists", {"name": "One too many"}, cookie=other)


def admin(side):
    boss, ids = side.sign_up("admin@example.com"), list(side.products.values())
    side.boss = boss
    side.call("GET", "/admin/overview", cookie=side.me)
    side.call("GET", "/admin/overview", cookie=boss)
    for path in ("products", "users", "logs", "matches"):
        for query in ["", "?page=2", "?page=0", "?page=x", "?q=milk", "?q=example", "?q=%25", "?q=5000157024671", "?level=info", "?level=warn", "?level=x", "?page=10001", "?q=" + "x" * 101]:
            side.call("GET", f"/admin/{path}{query}", cookie=boss)
    store = {"deliveryPence": 350, "minimumPence": 0, "smallBasketThresholdPence": 5000, "smallBasketFeePence": 500, "enabled": True}
    for body in odd_bodies(store):
        side.call("PATCH", "/admin/stores/tesco", body, cookie=boss)
    side.call("PATCH", "/admin/stores/tesco", store, cookie=boss)
    side.call("PATCH", "/admin/stores/nope", store, cookie=boss)
    product = f"/admin/products/{ids[3]}"
    for body in odd_bodies({"name": "New name", "description": "Text", "categoryId": "drinks"}):
        side.call("PATCH", product, body, cookie=boss)
    side.call("PATCH", f"/admin/products/{NOBODY}", {"name": "x"}, cookie=boss)
    side.call("PATCH", "/admin/products/x", {"name": "x"}, cookie=boss)
    for body in odd_bodies({"name": "World", "sortOrder": 5}):
        side.call("PUT", "/admin/categories/world-foods", body, cookie=boss)
    for method, path in [("PATCH", "products/x"), ("PUT", "categories/A B"), ("POST", "matches/x/review")]:
        side.call(method, f"/admin/{path}", {}, cookie=boss)
    for slug in ["World", "a--b", "-a", "x" * 61, "a b", "a%0A"]:
        side.call("PUT", f"/admin/categories/{slug}", {"name": "x"}, cookie=boss)
    for body in odd_bodies({"decision": "maybe"}):
        side.call("POST", f"/admin/matches/{NOBODY}/review", body, cookie=boss)
    side.call("POST", f"/admin/matches/{NOBODY}/review", {"decision": "accept"}, cookie=boss)
    match = side.call("GET", "/admin/matches", cookie=boss)["items"][0]["id"]
    side.call("POST", f"/admin/matches/{match}/review", {"decision": "accept"}, cookie=boss)
    side.call("POST", f"/admin/matches/{match}/review", {"decision": "accept"}, cookie=boss)
    for store in ("tesco", "sainsburys", "nope"):
        side.call("POST", f"/admin/stores/{store}/sync", {}, cookie=boss)
    side.call("PATCH", "/admin/stores/sainsburys", {"enabled": False}, cookie=boss)
    side.call("GET", "/catalogue")
    side.call("GET", "/products?perPage=50")
    side.call("POST", "/optimise", {"items": [{"productId": ids[0], "quantity": 1}]})
    side.call("PATCH", "/admin/stores/sainsburys", {"enabled": True}, cookie=boss)
    side.call("GET", "/admin/overview", cookie=boss)
    side.call("GET", "/admin/logs", cookie=boss)


def after_swap(side):
    """The other API takes over the database: sign-ins, passwords, lists and plans must still work."""
    for path in ("/auth/me", "/lists"):
        side.call("GET", path, cookie=side.me)
    for x in side.call("GET", "/lists", cookie=side.me)["lists"]:
        side.call("GET", f"/lists/{x['id']}", cookie=side.me)
        side.call("POST", f"/lists/{x['id']}/optimise", {}, cookie=side.me)
    side.call("GET", "/extension/plans", **side.token)
    side.sign_in("one@example.com")
    side.sign_up("late@example.com")
    side.call("GET", "/admin/overview", cookie=side.boss)
    side.call("GET", "/products?perPage=50")
    # Last, because it moves rows: with equal prices, the first row decides which store is named the cheapest.
    for store in ("tesco", "sainsburys"):
        side.call("POST", f"/admin/stores/{store}/sync", {}, cookie=side.boss)


# ---- A provider feed with awkward rows, read from an empty database ----

def feed_rounds():
    """Three days of prices for both supermarkets. The products repeat in slightly different words, so matching has work to do."""
    chance = random.Random(11)
    brands = ["Heinz", "Kellogg's", "Cadbury", "Lurpak", "Birds Eye", None]
    goods = ["Baked Beans", "Tomato Ketchup", "Corn Flakes", "Salted Butter", "Garden Peas", "Dairy Milk", "Penne Pasta", "Basmati Rice", "Cola", "Green Tea"]
    sizes = ["415g", "460g", "4 x 415g", "500g", "1kg", "2L", "80 Bags", "6x330ml", "1.5 litre", "12 Pack", ""]
    extras = ["", "Reduced Sugar ", "Organic ", "Squeezy ", "Family "]
    own = {"tesco": "Tesco", "sainsburys": "Sainsbury's"}
    catalogue = []
    for n in range(260):
        brand = chance.choice(brands)
        code = None if chance.random() < 0.4 else f"50001570{n:04d}"
        if code:
            code += str(-sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(code)) % 10)
        catalogue.append((n, brand, f"{chance.choice(extras)}{chance.choice(goods)} {chance.choice(sizes)}".strip(), code, chance.randint(40, 900)))
    rounds = []
    for day in ("2026-12-20", "2026-12-21", "2026-12-22"):
        feeds = {}
        for store in ("tesco", "sainsburys"):
            rows = []
            for n, brand, what, code, pence in catalogue:
                if chance.random() < 0.08:
                    continue
                words = what.split(" ")
                if chance.random() < 0.15:
                    words.insert(0, chance.choice(["New", "British", "Classic"]))
                row = {
                    "id": f"{store[0]}{n}", "name": f"{brand or own[store]} {' '.join(words)}", "brand": brand or own[store], "own_label": brand is None,
                    "price_pence": max(1, pence + chance.choice([0, 0, 0, 5, -5, 40])), "checked_at": f"{day}T0{chance.randint(0, 9)}:00:00Z",
                    "category": chance.choice(["food-cupboard", "dairy-eggs", "nope", None]), "url": chance.choice(["https://www.tesco.com/p/1", "http://x", None]),
                }
                if code and chance.random() < 0.9:
                    row["gtin"] = chance.choice([code, "0" + code, int(code), code[:-1] + "x"] if chance.random() < 0.2 else [code])
                if chance.random() < 0.2:
                    row["promotions"] = [chance.choice([
                        {"kind": "price", "pence": 30, "loyalty_only": True, "label": "Card price", "ends_at": "2027-01-01T00:00:00Z"},
                        {"kind": "multibuy", "quantity": 3, "pence": 100, "label": "3 for £1", "starts_at": "2026-12-01"}, {"kind": "price", "pence": 0, "label": "x"}, {},
                    ])]
                if chance.random() < 0.06:
                    key = chance.choice(["id", "name", "price_pence", "checked_at", "brand", "gtin", "own_label", "category", "url", "promotions", "available", "size", "image_url"])
                    # A null character makes the old API give up on the whole update. The new one skips the row.
                    row[key] = chance.choice([v for v in ODD if v != "a\u0000b"])
                rows.append(json.dumps(row))
            rows += ["not json", "", "[]", "null", '"text"', rows[0], '{"id":"nan","name":"x","price_pence":NaN}']
            feeds[store] = "\n".join(rows)
        rounds.append(feeds)
    return rounds


TABLES = [
    "supermarkets", "categories", "products", "supermarket_products", "product_matches", "price_history", "product_prices", "promotions", "integration_runs", "integration_logs", "users",
]


def dump(side):
    """Every catalogue row, sorted by its content. Ids are replaced by what they point to."""
    db = Database(side.database)
    names = {r["id"]: f"listing {r['supermarketId']} {r['externalId']}" for r in db.all("select id, supermarket_id, external_id from supermarket_products")}
    first = db.all("select product_id, min(supermarket_id || ' ' || external_id) as key from supermarket_products group by product_id")
    names |= {r["productId"]: f"product of {r['key']}" for r in first}
    present = [r["tableName"] for r in db.all("select table_name from information_schema.tables where table_schema = 'public'")]
    for table in sorted(present):
        if table in ("sessions", "auth_tokens", "extension_sessions", "users"):
            continue
        rows = []
        for row in db.all(f'select * from "{table}"'):
            text = UUID.sub(lambda m: names.get(m[0], "(id)"), json.dumps(row, sort_keys=True, default=lambda v: v.isoformat() if hasattr(v, "isoformat") else str(v)))
            rows.append(re.sub(r"2026-12-2[4-9]T[\d:.+]+|20(?!26-12)\d\d-\d\d-\d\dT[\d:.+]+", "(now)", text))
        side.names.append(f"table {table}")
        side.log.append(sorted(rows))
    db.close()


class Feed(ThreadingHTTPServer):
    day: dict = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            data = self.server.day.get(self.path.strip("/"), "").encode()
            self.send_response(200)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass


# ---- Running and comparing ----

def both(sides, *steps):
    with ThreadPoolExecutor(2) as pool:
        for step in steps:
            for future in [pool.submit(step, s) for s in sides]:
                future.result()


# Differences that were looked at and kept.
KNOWN = {
    "GET /products/(id in capitals)": "the old API found the product but lost its prices",
    "GET /products/a%2Fb": "the old API said 400, not 404, for an id with a slash in it",
}


def compare(title, old, new):
    """Prints what differs, and returns how much did."""
    different = [(name, a, b) for name, a, b in zip(old.names, old.log, new.log, strict=False) if a != b]
    known = {name.split(" b'")[0] for name, _, _ in different} & KNOWN.keys()
    out = [f"Known: {name}: {KNOWN[name]}" for name in known]
    different = [d for d in different if d[0].split(" b'")[0] not in known]
    out.append(f"{title}: {len(old.log)} answers compared, {len(different)} different" + ("" if len(old.log) == len(new.log) else f" (and {len(new.log)} from the new API)"))
    groups = Counter()
    for name, a, b in [d for d in different if isinstance(d[1], list)]:
        a, b = Counter(a), Counter(b)
        lines = [f"    {kind}: {row[:600]}" for kind, rows in (("old", a - b), ("new", b - a)) for row in list(rows)[:3]]
        out.append(f"- {name}: {(a & b).total()} rows the same, {(a - b).total()} only in the old, {(b - a).total()} only in the new\n" + "\n".join(lines))
    for name, a, b in [d for d in different if isinstance(d[1], str)]:
        kind = re.sub(r"[0-9a-f-]{36}", "ID", name.split(" b'")[0].split("?")[0])
        groups[kind] += 1
        if groups[kind] <= 3:
            at = next((i for i, (x, y) in enumerate(zip(a, b, strict=False)) if x != y), min(len(a), len(b)))
            out.append(f"- {name[:230]}\n    old: {a[max(0, at - 80):at + 160]}\n    new: {b[max(0, at - 80):at + 160]}")
    for kind, n in groups.items():
        if n > 3:
            out.append(f"  ... {kind}: {n} in all")
    print("\n".join(out), flush=True)
    return len(different) + abs(len(old.log) - len(new.log))


class Runner:
    """Starts pairs of APIs on databases of their own, and clears everything up."""

    def __init__(self, server):
        self._base, self._run = server.rsplit("/", 1)[0], secrets.token_hex(4)
        self._server, self._made, self._running = Database(server, size=1), [], []
        self._ports = iter(range(4700, 4800))

    def create(self, name, template=None):
        database = f"basketwise_compare_{self._run}_{name}"
        self._made.append(database)
        self._server.run(f"create database {database}" + (f" template basketwise_compare_{self._run}_{template}" if template else ""))
        return f"{self._base}/{database}"

    def start(self, kind, database, **settings):
        side = Side(kind, database, next(self._ports), **settings)
        self._running.append(side)
        return side

    def pair(self, name):
        sides = [self.start(kind, self.create(f"{name}_{kind}", "start")) for kind in (OLD, NEW)]
        both(sides, find_products)
        return sides

    def close(self):
        for s in self._running:
            s.stop()
        for name in self._made:
            self._server.run(f"drop database if exists {name} with (force)")
        self._server.close()


def compare_browsing(run):
    sides = run.pair("browse")
    both(sides, browse, rough_requests, limits)
    return compare("Browsing, unusual requests and rate limits", *sides)


def compare_baskets(run):
    sides = run.pair("baskets")
    both(sides, basket_totals)
    return compare("Basket totals", *sides)


def compare_accounts(run):
    sides = run.pair("accounts")
    both(sides, accounts, lists, admin)
    failures = compare("Accounts, lists, extension and admin", *sides)
    swapped = []
    for s, kind in zip(sides, (NEW, OLD), strict=True):
        s.stop()
        t = run.start(kind, s.database)
        t.me, t.boss, t.token = s.me, s.boss, s.token
        swapped.append(t)
    both(swapped, after_swap)
    return failures + compare("After each API took over the other's database", swapped[1], swapped[0])


def compare_feed(run):
    feed = Feed(("127.0.0.1", 0), Feed.Handler)
    threading.Thread(target=feed.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{feed.server_port}"
    settings = {"CATALOGUE_SOURCE": "feed", "FEED_URL_TESCO": f"{url}/tesco", "FEED_URL_SAINSBURYS": f"{url}/sainsburys", "PRICE_STALE_HOURS": "100000"}
    sides = [run.start(kind, run.create(f"feed_{kind}"), **settings) for kind in (OLD, NEW)]
    time.sleep(2)

    def prepare(side):
        # Equally similar products are ordered by id, and ids are random. Counting ids give both sides the same order.
        db = Database(side.database)
        db.run("create sequence test_ids")
        db.run("alter table products alter column id set default ('00000000-0000-4000-8000-' || lpad(nextval('test_ids')::text, 12, '0'))::uuid")
        db.close()
        side.boss = side.sign_up("admin@example.com")

    def read_feed(side):
        for store in ("tesco", "sainsburys"):
            side.call("POST", f"/admin/stores/{store}/sync", {}, cookie=side.boss)
    both(sides, prepare)
    for day in feed_rounds():
        feed.day = day
        both(sides, read_feed, dump)
    return compare("Prices read from a feed into an empty database", *sides)


def main(server, *only):
    subprocess.run(["npm", "run", "-s", "build", "-w", "@basketwise/api"], cwd=ROOT, check=True, stderr=subprocess.DEVNULL)
    run, failures = Runner(server), 1
    try:
        first = run.start(OLD, run.create("start"))
        db = Database(first.database)
        while db.value("select count(*) from integration_runs where status = 'succeeded'") < 2:
            time.sleep(0.1)
        db.close()
        first.stop()
        # The parts share nothing, so they run at the same time.
        parts = [p for p in (compare_browsing, compare_baskets, compare_accounts, compare_feed) if not only or p.__name__.removeprefix("compare_") in only]
        with ThreadPoolExecutor(len(parts)) as pool:
            failures = sum(pool.map(lambda part: part(run), parts))
    finally:
        run.close()
    print("Everything matches." if not failures else f"{failures} differences.")
    sys.exit(bool(failures))


if __name__ == "__main__":
    main(*sys.argv[1:])
