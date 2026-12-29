"""Moved from apps/api/test/feed.test.ts and pricefeed.test.ts."""
import csv
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from basketwise_api.adapters import FeedAdapter, Skipped, map_feed_row, safe_store_url
from basketwise_api.core import match_items
from basketwise_api.js import iso, now

BEANS = {"id": "b1", "name": "Heinz Beanz 415g", "brand": "Heinz", "gtin": "5000157024671", "price_pence": 140, "category": "food-cupboard"}


@pytest.fixture
def provider():
    """A feed provider that gives the prepared answers in turn."""
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            server.auth = self.headers["authorization"]
            status, body = server.answers.pop(0)
            self.send_response(status)
            self.end_headers()
            self.wfile.write(body.encode())

        def log_message(self, *_):
            pass
    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    server.read = lambda: list(FeedAdapter("tesco", f"http://127.0.0.1:{server.server_port}/feed", "secret").fetch_listings())
    yield server
    server.shutdown()
    server.server_close()


def test_retries_a_busy_server_sends_the_token_and_reports_unreadable_lines(provider):
    provider.answers = [(503, ""), (200, json.dumps({**BEANS, "checked_at": iso(now())}) + "\nnot json\n\n")]
    assert [isinstance(i, Skipped) for i in provider.read()] == [False, True]
    assert provider.auth == "Bearer secret"


def test_gives_up_at_once_when_access_is_refused(provider):
    provider.answers = [(401, ""), (200, "{}")]
    with pytest.raises(RuntimeError, match="HTTP 401"):
        provider.read()
    assert len(provider.answers) == 1


def test_only_keeps_links_to_the_supermarket_itself():
    assert "tesco.com" in safe_store_url("tesco", "https://www.tesco.com/groceries/en-GB/products/1")
    for bad in [
        "http://www.tesco.com/x", "https://tesco.com.evil.example/x", "https://eviltesco.com", "javascript:alert(1)", "nonsense",
        "https://evil.example\\@tesco.com/", "https://evil.example\\.tesco.com/", "https://tesco.com:x/", None,
    ]:
        assert safe_store_url("tesco", bad) is None, bad


# The answers below were recorded from the old API.
@pytest.mark.parametrize("change,reason", [
    ({"price_pence": 0}, "price_pence Too small: expected number to be >0"),
    ({"price_pence": 1.5}, "price_pence Invalid input: expected int, received number"),
    ({"price_pence": "5"}, "price_pence Invalid input: expected number, received string"),
    ({"checked_at": "x"}, "checked_at Invalid input: expected date, received Date"),
    ({"own_label": None}, "own_label Invalid input: expected boolean, received null"),
    ({"name": " "}, "name Too small: expected string to have >=1 characters"),
    ({"brand": 5}, "brand Invalid input: expected string, received number"),
    ({"promotions": [{"kind": "z", "pence": 0, "label": ""}]}, 'promotions.0.kind Invalid option: expected one of "multibuy"|"price"'),
    ({"checked_at": "2999-01-01"}, None),
])
def test_refuses_bad_rows_in_the_same_words_as_before(change, reason):
    row = map_feed_row("tesco", {**BEANS, "checked_at": iso(now()), **change})
    assert row == Skipped(f"Row b1: {reason or 'checked_at is in the future'}")


CLEAN = Path(__file__).parents[3] / "services/pricefeed/samples/clean"


def load(shop):
    return [map_feed_row(shop, json.loads(line)) for line in (CLEAN / f"{shop}.ndjson").read_text("utf-8").splitlines()]


def test_files_from_the_price_cleaner_are_read_without_a_rejected_row():
    for shop in ("tesco", "sainsburys"):
        rows = load(shop)
        assert len(rows) == 20 and not any(isinstance(r, Skipped) for r in rows)


def test_the_app_agrees_with_every_pair_the_cleaner_accepted():
    tesco, sains = ({r["externalId"]: {**r, "category": r["categoryId"]} for r in load(shop)} for shop in ("tesco", "sainsburys"))
    with (CLEAN / "matches.csv").open(encoding="utf-8", newline="") as f:
        rows = list(csv.reader(f))[1:]
    accepted = [r for r in rows if r[0] == "accept"]
    assert accepted
    for r in accepted:
        result = match_items(tesco[r[5]], sains[r[8]])
        assert (result["tier"], result["decision"]) == ("equivalent" if r[1] == "own_label" else "exact", "accept"), r
