"""Moved from apps/api/test/sync.test.ts and demo.test.ts."""
from math import inf

import pytest
from helpers import HOUR, FakeStore

from basketwise_api.demo import EMAIL, PriceKeeper, seed
from basketwise_api.js import iso, now

BEANS = {"id": "b1", "name": "Heinz Beanz 415g", "brand": "Heinz", "gtin": "5000157024671", "price_pence": 140, "category": "food-cupboard"}
KETCHUP = [
    {"id": "t", "name": "Heinz Tomato Ketchup 460g", "brand": "Heinz", "price_pence": 330},
    {"id": "s", "name": "Heinz Squeezy Tomato Ketchup 460g", "brand": "Heinz", "price_pence": 315},
]


@pytest.fixture
def tesco():
    return FakeStore("tesco")


@pytest.fixture
def sains():
    return FakeStore("sainsburys")


@pytest.fixture
def api(start_api, tesco, sains):
    return start_api([tesco, sains])


@pytest.fixture
def search(api):
    return lambda q: api.client().get(f"/products?q={q}").body["items"]


def test_joins_the_same_barcode_into_one_product_with_two_prices(api, tesco, sains, search):
    tesco.rows = [BEANS]
    sains.rows = [{**BEANS, "id": "s1", "name": "Heinz Baked Beans in Tomato Sauce 415g", "price_pence": 130}]
    api.sync.sync_all()
    [item] = search("heinz")
    assert [(o["storeId"], o["pricePence"]) for o in item["offers"]] == [("sainsburys", 130), ("tesco", 140)]
    assert (item["cheapest"]["storeId"], item["cheapest"]["pence"]) == ("sainsburys", 130)


def test_links_own_label_goods_both_ways_without_merging_them(api, tesco, sains, search):
    tesco.rows = [{"id": "t", "name": "Tesco Penne Pasta 500g", "brand": "Tesco", "own_label": True, "price_pence": 75}]
    sains.rows = [{"id": "s", "name": "Sainsbury's Penne Pasta 500g", "brand": "Sainsbury's", "own_label": True, "price_pence": 70}]
    api.sync.sync_all()
    assert [sorted(o["tier"] for o in i["offers"]) for i in search("penne")] == [["equivalent", "exact"]] * 2


def test_records_history_only_when_something_changes_and_ignores_older_prices(api, tesco, search):
    tesco.rows = [BEANS]
    api.sync.sync("tesco")
    api.sync.sync("tesco")
    tesco.rows = [{**BEANS, "price_pence": 150}]
    assert api.sync.sync("tesco")["priceChanges"] == 1
    tesco.rows = [{**BEANS, "price_pence": 99, "checked_at": "2020-01-01T00:00:00Z"}]
    assert api.sync.sync("tesco")["priceChanges"] == 0
    history = api.client().get(f"/products/{search('heinz')[0]['id']}").body["history"]
    assert [h["pricePence"] for h in history] == [150, 140]


def test_skips_bad_rows_keeps_good_ones_and_reports_it(api, tesco):
    tesco.rows = [BEANS, {"id": "x", "name": "Free lunch", "price_pence": 0}, BEANS, {"name": "No id", "price_pence": 5}]
    run = api.sync.sync("tesco")
    # A row without an id is saved under the id "undefined", as in the old API.
    assert (run["status"], run["received"], run["created"] + run["skipped"]) == ("partial", 4, 4)


def test_marks_missing_products_unavailable_unless_the_feed_looks_broken(api, tesco, search):
    def make(n):
        return [{"id": f"p{i}", "name": f"Item {'abcdefghij'[i]} 100g", "brand": f"B{i}", "price_pence": 100} for i in range(n)]
    tesco.rows = make(10)
    api.sync.sync("tesco")
    tesco.rows = make(2)
    run = api.sync.sync("tesco")
    assert run["status"] == "partial" and "8 of 10" in run["error"]
    assert all(i["offers"][0]["available"] for i in search("item"))
    tesco.rows = make(9)
    assert api.sync.sync("tesco")["status"] == "succeeded"
    assert [i["offers"][0]["available"] for i in search("item")].count(False) == 1


def test_keeps_existing_prices_when_a_run_fails(api, tesco, search):
    tesco.rows = [BEANS]
    api.sync.sync("tesco")
    tesco.fail_after = 0
    run = api.sync.sync("tesco")
    assert (run["status"], run["error"]) == ("failed", "Connection lost")
    assert search("heinz")[0]["offers"][0]["available"]


def test_flags_prices_that_are_too_old_and_leaves_them_out_of_cheapest(api, tesco, search):
    tesco.rows = [{**BEANS, "checked_at": iso(now() - 72 * HOUR)}]
    api.sync.sync("tesco")
    [item] = search("heinz")
    assert item["offers"][0]["stale"] and item["cheapest"] is None


def test_sends_uncertain_matches_to_review_and_merging_keeps_saved_lists(api, tesco, sains, search):
    tesco.rows, sains.rows = KETCHUP[:1], KETCHUP[1:]
    api.sync.sync_all()
    items = search("ketchup")
    assert len(items) == 2
    shopper = api.sign_up("shopper@example.com")
    saved = shopper.post("/lists", {"name": "Both", "items": [{"productId": i["id"], "quantity": 2} for i in items]}).body

    admin = api.sign_up("admin@example.com")
    queue = admin.get("/admin/matches").body
    assert queue["total"] == 1
    review = f"/admin/matches/{queue['items'][0]['id']}/review"
    assert admin.post(review, {"decision": "accept"}).status == 204
    assert admin.post(review, {"decision": "accept"}).status >= 400

    [merged] = search("ketchup")
    assert len(merged["offers"]) == 2
    assert [i["quantity"] for i in shopper.get(f"/lists/{saved['id']}").body["items"]] == [4]


def test_does_not_ask_again_after_a_match_is_rejected(api, tesco, sains, search):
    tesco.rows, sains.rows = KETCHUP[:1], KETCHUP[1:]
    api.sync.sync_all()
    admin = api.sign_up("admin@example.com")
    match = admin.get("/admin/matches").body["items"][0]["id"]
    admin.post(f"/admin/matches/{match}/review", {"decision": "reject"})
    api.sync.sync_all()
    assert admin.get("/admin/matches").body["total"] == 0
    assert len(search("ketchup")) == 2


def test_demo_catalogue_loads_cleanly_is_labelled_and_pairs_the_supermarkets(start_api):
    api = start_api()
    api.sync.sync_all()
    c = api.client()
    assert c.get("/catalogue").body["demo"] is True
    overview = api.sign_up("admin@example.com").get("/admin/overview").body
    assert [r["status"] for r in overview["runs"]] == ["succeeded", "succeeded"]
    assert overview["pendingMatches"] == 1
    assert len(c.get("/products?q=semi skimmed").body["items"][0]["offers"]) == 2
    assert len(c.get("/products?q=hovis").body["items"]) == 1
    assert len(c.get("/products?q=kelloggs").body["items"]) == 1
    prices = [i["cheapest"]["pence"] if i["cheapest"] else inf for i in c.get("/products?sort=price&perPage=50").body["items"]]
    assert prices == sorted(prices)


def test_demo_account_has_a_sample_list_and_a_new_password_replaces_the_old(start_api):
    api = start_api(SKIP_EMAIL_CONFIRMATION="true")
    PriceKeeper(api.services, None).catch_up()
    seed(api.services, "first password")
    seed(api.services, "second password")
    c = api.client()
    assert c.post("/auth/login", {"email": EMAIL, "password": "first password"}).status == 401
    assert c.post("/auth/login", {"email": EMAIL, "password": "second password"}).status == 200
    assert [(x["name"], x["itemCount"]) for x in c.get("/lists").body["lists"]] == [("Weekly shop", 5)]


def test_prices_are_refreshed_on_waking_only_when_they_are_old(start_api):
    api = start_api()
    keeper = PriceKeeper(api.services, 12 * HOUR)

    def runs():
        return api.db.value("select count(*) from integration_runs")
    keeper.catch_up()
    assert runs() == 2
    keeper.catch_up()
    assert runs() == 2
    api.db.run("update supermarket_products set price_checked_at = :old where supermarket_id = 'tesco'", old=now() - 49 * HOUR)
    keeper.catch_up()
    assert runs() == 4
    assert now() - api.sync.oldest_update() < HOUR
