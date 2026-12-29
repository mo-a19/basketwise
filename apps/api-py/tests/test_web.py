"""What every request goes through, and the database. New with the Python API."""
import threading

import pytest
from helpers import FakeStore

from basketwise_api.db import Database, DatabaseUnavailable, connection_settings, migrate
from basketwise_api.web import SECRET_HEADER, VISITOR_HEADER

SECRET = "only-the-website-knows-this-value"


@pytest.fixture(scope="module")
def guarded(start_shared):
    return start_shared([FakeStore("tesco")], API_SHARED_SECRET=SECRET, WEB_ORIGIN="https://shop.example")


def test_only_answers_the_website(guarded):
    for headers in ({}, {SECRET_HEADER: "wrong"}, {SECRET_HEADER: SECRET + "x"}):
        for path in ("/catalogue", "/extension/plans", "/nothing-here"):
            assert guarded.client(headers).get(path).status == 403
    assert guarded.client({SECRET_HEADER: SECRET}).get("/catalogue").status == 200


def test_a_secret_pasted_with_a_line_break_still_works(start_shared):
    api = start_shared([FakeStore("tesco")], API_SHARED_SECRET=f" {SECRET}\r\n")
    assert api.client({SECRET_HEADER: SECRET}).get("/catalogue").status == 200
    assert api.client({SECRET_HEADER: "wrong"}).get("/catalogue").status == 403


def test_health_check_is_open_and_says_nothing_private(guarded):
    r = guarded.client().get("/health")
    assert (r.status, r.body) == (200, {"status": "ok"})
    assert "server" not in r.headers


def test_limits_each_visitor_separately(guarded):
    def attempt(visitor):
        c = guarded.client({SECRET_HEADER: SECRET, VISITOR_HEADER: visitor, "origin": "https://shop.example"})
        # A forwarded address is not trusted: only the website's own header counts.
        return c.post("/extension/pair", {"code": "WRONG"}, {"x-forwarded-for": "9.9.9.9"}).status
    assert [attempt("1.1.1.1") for _ in range(11)] == [400] * 10 + [429]
    assert attempt("2.2.2.2") == 400


def test_cookie_is_secure_on_an_https_site(guarded):
    c = guarded.client({SECRET_HEADER: SECRET, "origin": "https://shop.example"})
    assert "secure" in c.post("/auth/logout").headers["set-cookie"].lower()


@pytest.fixture(scope="module")
def api(start_shared):
    return start_shared([FakeStore("tesco")])


def test_errors_keep_their_shape(api):
    c = api.client()
    for method, path in (("GET", "/nope"), ("DELETE", "/catalogue")):
        r = c.call(method, path)
        assert (r.status, r.body) == (404, {"error": {"code": "not_found", "message": "Not found"}})
    for content in (b"{broken", b'"text"', b'{"a": NaN}'):
        r = c.call("POST", "/optimise", headers={"content-type": "application/json"}, content=content)
        assert (r.status, r.code) == (400, "bad_request")
    assert c.call("POST", "/optimise", {"x": "y" * 200_000}).status == 413
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["cache-control"] == "no-store"
    assert c.get("/products/not-an-id").body["error"]["details"] == [{"field": "", "message": "Not a valid id"}]
    assert c.get("/docs").status == c.get("/openapi.json").status == 404


def test_an_unexpected_failure_tells_the_visitor_nothing(api, monkeypatch):
    def fail():
        raise RuntimeError("secret detail")
    monkeypatch.setattr(api.services.catalogue, "stores", fail)
    r = api.client().get("/catalogue")
    assert (r.status, r.code) == (500, "internal") and "secret" not in str(r.body)


def test_reconnects_after_the_database_drops_the_connection(api):
    # What a free database does when nobody has used it for a while.
    api.db._check_after = 0
    assert api.db.value("select 1") == 1
    api.db._free[0][1]._usock.close()
    assert api.db.value("select 1") == 1


def test_a_failed_transaction_leaves_nothing_behind(api):
    with pytest.raises(ZeroDivisionError), api.db.transaction() as tx:
        tx.run("insert into categories (id, name) values ('gone', 'Gone')")
        raise ZeroDivisionError
    assert api.db.value("select count(*) from categories where id = 'gone'") == 0


def test_starting_again_keeps_the_tables_and_the_old_apis_record(api):
    migrate(api.db)
    assert api.db.value("select count(*) from drizzle.__drizzle_migrations") == 1
    assert api.db.value("select created_at from drizzle.__drizzle_migrations") == 1798231290610


def test_connection_errors_do_not_show_the_address():
    with pytest.raises(DatabaseUnavailable) as err:
        Database("postgres://someone:hunter2@127.0.0.1:1/private").value("select 1")
    assert not any(secret in str(err.value) for secret in ("someone", "hunter2", "127.0.0.1", "private"))
    assert err.value.__suppress_context__


def test_reads_the_database_address():
    s = connection_settings("postgresql://us%40er:p%2Fw@db.example:6543/shop?sslmode=require")
    assert (s["user"], s["password"], s["host"], s["port"], s["database"]) == ("us@er", "p/w", "db.example", 6543, "shop")
    assert s["ssl_context"].check_hostname
    assert connection_settings("postgres://u@h/d")["ssl_context"] is None
    assert connection_settings("postgres://u@h/d", use_ssl=True)["ssl_context"].check_hostname


def test_one_visitor_cannot_use_all_the_memory_for_passwords(api):
    """Many sign-ins at once must queue, because each needs 64 MB."""
    results = []

    def attempt(n):
        results.append(api.client({"x-forwarded-for": f"10.0.0.{n}"}).post("/auth/login", {"email": f"p{n}@example.com", "password": "x"}).status)
    threads = [threading.Thread(target=attempt, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results == [401] * 8
