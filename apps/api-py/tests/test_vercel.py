"""The private demo as Vercel runs it: started for a visitor, paused, and started again."""
import threading
import time
from datetime import timedelta

import pytest
import uvicorn
from helpers import ORIGIN, Client

from basketwise_api.db import Database
from basketwise_api.js import now
from basketwise_api.vercel import OnDemand

SECRET = "a-secret-that-is-only-used-in-tests"
PASSWORD = "demo-password-1"


@pytest.fixture
def settings(monkeypatch, new_database):
    url = new_database()
    for name, value in {"DEMO_MODE": "true", "DEMO_PASSWORD": PASSWORD, "API_SHARED_SECRET": SECRET, "DATABASE_URL": url, "DATABASE_POOL": "1", "WEB_ORIGIN": ORIGIN}.items():
        monkeypatch.setenv(name, value)
    return url


class Host:
    """Starts a new copy of the API, as the host does for a visitor."""

    def __enter__(self):
        self.server = uvicorn.Server(uvicorn.Config(OnDemand(), port=0, log_level="critical", server_header=False, proxy_headers=False))
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        while self.thread.is_alive() and not self.server.started:
            time.sleep(0.01)
        return self

    def _run(self):
        try:
            self.server.run()
        except SystemExit:
            pass  # uvicorn's way of saying that the API did not start.

    def __exit__(self, *_):
        self.server.should_exit = True
        self.thread.join(10)
        assert not self.thread.is_alive()

    def client(self, **headers):
        return Client(f"http://127.0.0.1:{self.server.servers[0].sockets[0].getsockname()[1]}/api", headers)


def database(url, sql, **values):
    db = Database(url, size=1)
    try:
        return db.all(sql, **values)
    finally:
        db.close()


def test_a_visitor_gets_prices_and_the_sample_account(settings):
    with Host() as host:
        assert host.client().get("/health").status == 200
        assert host.client().get("/catalogue").status == 403
        website = host.client(**{"x-basketwise-secret": SECRET})
        assert website.get("/products?q=milk").body["items"]
        assert website.post("/auth/login", {"email": "demo@example.com", "password": PASSWORD}).status == 200
        assert website.get("/lists").body


def test_starting_again_refreshes_only_old_prices(settings):
    runs = "select count(*)::int as n from integration_runs"
    with Host():
        pass
    first = database(settings, runs)[0]["n"]
    with Host():
        pass
    assert database(settings, runs)[0]["n"] == first

    database(settings, "update supermarket_products set price_checked_at = :old::timestamptz returning id", old=now() - timedelta(hours=13))
    with Host() as host:
        assert host.client().get("/health").status == 200
    assert database(settings, runs)[0]["n"] == first + 2


@pytest.mark.parametrize("name", ["DEMO_MODE", "DEMO_PASSWORD", "DATABASE_URL"])
def test_it_does_not_start_without_its_settings(settings, monkeypatch, name):
    monkeypatch.delenv(name)
    with Host() as host:
        assert not host.server.started
