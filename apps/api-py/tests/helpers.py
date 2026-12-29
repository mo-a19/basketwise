"""Starts the real API on a free port with a clean database, and talks to it over HTTP."""
import re
import threading
import time
from datetime import timedelta
from types import SimpleNamespace

import httpx
import uvicorn

from basketwise_api.adapters import map_feed_row
from basketwise_api.app import create_app, create_services
from basketwise_api.db import Database, migrate
from basketwise_api.env import load_env
from basketwise_api.js import iso, now

ORIGIN = "http://localhost:3000"
PASSWORD = "correct horse battery"
HOUR = timedelta(hours=1)


class FakeStore:
    """Serves whatever rows the test sets, in the feed format."""

    source = "test"

    def __init__(self, store_id):
        self.store_id, self.rows, self.fail_after = store_id, [], None

    def fetch_listings(self):
        for i, row in enumerate(self.rows):
            if self.fail_after == i:
                raise RuntimeError("Connection lost")
            yield map_feed_row(self.store_id, {"checked_at": iso(now()), **row})
        if self.fail_after == len(self.rows):
            raise RuntimeError("Connection lost")


class Reply(SimpleNamespace):
    @property
    def code(self):
        return self.body["error"]["code"] if self.body and "error" in self.body else None


class Client:
    """One visitor, with their own cookie."""

    def __init__(self, base, headers=None):
        self._http = httpx.Client(base_url=base, timeout=30, trust_env=False)
        self._headers = {"origin": ORIGIN, **(headers or {})}
        self.cookie = ""

    def call(self, method, path, body=None, headers=None, **options):
        cookie = {"cookie": self.cookie} if self.cookie else {}
        sent = {k: v for k, v in {**self._headers, **cookie, **(headers or {})}.items() if v is not None}
        res = self._http.request(method, path, json=body, headers=sent, **options)
        self._http.cookies.clear()
        if "set-cookie" in res.headers:
            self.cookie = res.headers["set-cookie"].split(";")[0]
        return Reply(status=res.status_code, headers=res.headers, body=res.json() if res.content else None)

    def get(self, path, headers=None):
        return self.call("GET", path, headers=headers)

    def post(self, path, body=None, headers=None):
        return self.call("POST", path, {} if body is None else body, headers)

    def put(self, path, body):
        return self.call("PUT", path, body)

    def patch(self, path, body):
        return self.call("PATCH", path, body)

    def delete(self, path, body=None, headers=None):
        return self.call("DELETE", path, body, headers)


class Api:
    def __init__(self, database_url, adapters=None, **settings):
        self.env = load_env({"NODE_ENV": "test", "DATABASE_URL": database_url, "WEB_ORIGIN": ORIGIN, "ADMIN_EMAILS": "admin@example.com", **settings})
        self.db = Database(database_url, size=1)
        migrate(self.db)
        self.services = create_services(self.env, self.db, adapters)
        self.sync = self.services.sync
        self.mails = []
        self.services.mailer.send = lambda to, subject, text: self.mails.append(SimpleNamespace(to=to, subject=subject, text=text))
        self._server = uvicorn.Server(uvicorn.Config(create_app(self.services), port=0, log_level="error", server_header=False, proxy_headers=False))
        self._thread = threading.Thread(target=self._server.run, daemon=True)
        self._thread.start()
        while not self._server.started:
            time.sleep(0.01)
        self.base = f"http://127.0.0.1:{self._server.servers[0].sockets[0].getsockname()[1]}/api"

    def client(self, headers=None):
        return Client(self.base, headers)

    def link_token(self, to):
        mail = next(m for m in reversed(self.mails) if m.to == to)
        return re.search(r"token=([\w-]+)", mail.text)[1]

    def sign_up(self, email, password=PASSWORD):
        c = self.client()
        c.post("/auth/register", {"email": email, "name": "Test Person", "password": password})
        c.post("/auth/verify-email", {"token": self.link_token(email)})
        res = c.post("/auth/login", {"email": email, "password": password})
        assert res.status == 200, res.body
        return c

    def stop(self):
        self._server.should_exit = True
        self._thread.join(10)
        self.db.close()
