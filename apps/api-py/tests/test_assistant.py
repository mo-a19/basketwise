"""Moved from apps/api/test/assistant.test.ts. No AI runs: a stand-in gives fixed replies."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

pytest.importorskip("anthropic", reason="Optional: pip install anthropic")
KEY = "test-key-not-real"


class FakeAi(HTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), Handler)
        self.requests, self.next = [], {}
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def reply(self, status=200, stop="end_turn", text=None, items=()):
        self.next = {"status": status, "stop": stop, "text": json.dumps({"items": list(items)}) if text is None else text}


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        self.server.requests.append((self.headers, body))
        r = self.server.next
        reply = {"type": "error", "error": {"type": "api_error", "message": "stand-in error"}} if r["status"] != 200 else {
            "id": "msg_test", "type": "message", "role": "assistant", "model": "claude-opus-5-6", "stop_reason": r["stop"], "stop_sequence": None,
            "content": [{"type": "thinking", "thinking": "", "signature": "x"}, {"type": "text", "text": r["text"]}],
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }
        data = json.dumps(reply).encode()
        self.send_response(r["status"])
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


@pytest.fixture(scope="module")
def ai():
    server = FakeAi()
    yield server
    server.shutdown()
    server.server_close()


@pytest.fixture(scope="module")
def api(start_shared, ai):
    api = start_shared(ANTHROPIC_API_KEY=KEY, ANTHROPIC_BASE_URL=f"http://127.0.0.1:{ai.server_port}", AI_DAILY_LIMIT="14")
    api.sync.sync_all()
    return api


@pytest.fixture(scope="module")
def ask(api):
    return lambda text: api.client().post("/assistant/list", {"text": text})


def item(name, packs, *searches):
    return {"name": name, "packs": packs, "searches": list(searches)}


def test_finds_products_trying_broader_terms_and_leaving_gaps(ai, ask):
    ai.reply(items=[item("Spaghetti", 1, "spaghetti", "pasta"), item("Beans", 3, "heinz baked beans"), item("Tea", 1, "tea"), item("Saffron", 1, "saffron")])
    note = "spag bol, 3 tins of heinz beans, tea and saffron"
    r = ask(note)
    assert r.status == 200
    pasta, beans, tea, saffron = r.body["items"]
    assert len(pasta["options"]) > 1 and all("pasta" in o["name"].lower() for o in pasta["options"])
    assert beans["quantity"] == 3 and all(o["name"].startswith("Heinz") for o in beans["options"])
    # Search alone would also return steak.
    assert [o["name"] for o in tea["options"]] == ["Yorkshire Tea Tea Bags 160 Pack"]
    assert tea["options"][0]["cheapest"]["pence"] > 0
    assert saffron["options"] == []

    headers, body = ai.requests[-1]
    assert headers["authorization"] == f"Bearer {KEY}"
    assert (body["model"], body["fallbacks"], body["max_tokens"]) == ("claude-opus-5-6", "default", 6000)
    assert body["output_config"]["effort"] == "low" and body["output_config"]["format"]["type"] == "json_schema"
    assert body["messages"] == [{"role": "user", "content": note}]


def test_keeps_odd_quantities_within_what_a_basket_accepts(ai, ask):
    ai.reply(items=[item("Milk", 0, "milk"), item("Eggs", 5000, "eggs")])
    assert [i["quantity"] for i in ask("milk eggs").body["items"]] == [1, 99]


def test_explains_when_there_is_nothing_to_list(ai, ask):
    ai.reply()
    assert ask("write me a poem").code == "no_items"


@pytest.mark.parametrize("reply,codes", [
    ({"stop": "refusal", "text": ""}, ("not_understood", "ai_unavailable")),
    ({"stop": "schema_enforcement_failed", "text": '{"items":[]}'}, ("not_understood",)),
    ({"text": '{"items":[{"na'}, ("ai_unavailable",)),
    ({"status": 401}, ("ai_unavailable",)),
    ({"status": 400}, ("ai_unavailable",)),
    ({"status": 529}, ("ai_busy",)),
])
def test_turns_every_kind_of_failure_into_a_plain_message(ai, ask, reply, codes, caplog):
    ai.reply(**reply)
    r = ask("a very private note")
    assert r.status >= 422 and r.code in codes
    assert not any(word in r.body["error"]["message"].lower() for word in ("stand-in", "key", "anthropic"))
    assert "private note" not in caplog.text


def test_checks_the_text_before_calling_the_ai(ai, ask):
    before = len(ai.requests)
    assert ask(" a ").status == 400
    assert ask("x" * 1001).status == 400
    assert len(ai.requests) == before


def test_stops_at_the_daily_limit_then_at_the_limit_for_one_visitor(ai, ask):
    ai.reply(items=[item("Milk", 1, "milk")])
    codes = [ask("milk please").code for _ in range(12)]
    assert "ai_limit" in codes and codes[-1] == "rate_limited"
    before = len(ai.requests)
    ask("milk please")
    assert len(ai.requests) == before


def test_says_whether_it_is_on(api):
    assert api.client().get("/catalogue").body["aiList"] is True


def test_is_absent_without_a_key(start_api):
    off = start_api()
    assert off.client().get("/catalogue").body["aiList"] is False
    assert off.client().post("/assistant/list", {"text": "milk and eggs"}).status == 404
