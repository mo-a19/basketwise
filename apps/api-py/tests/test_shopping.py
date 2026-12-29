"""Moved from apps/api/test/shopping.test.ts."""
import json

import pytest
from helpers import FakeStore


def row(id, name, gtin, price, **extra):
    return {"id": id, "name": name, "brand": name.split(" ")[0], "gtin": gtin, "price_pence": price, **extra}


@pytest.fixture(scope="module")
def api(start_shared):
    tesco, sains = FakeStore("tesco"), FakeStore("sainsburys")
    club = {"kind": "price", "pence": 2500, "loyalty_only": True, "label": "Clubcard Price £25"}
    tesco.rows = [
        row("1", "Alpha Rice 1kg", "5000157024671", 3000, url="https://www.tesco.com/groceries/en-GB/products/1"),
        row("2", "Bravo Tea 80 bags", "5000157076410", 3500, promotions=[club]),
    ]
    sains.rows = [
        row("1", "Alpha Rice 1kg", "5000157024671", 5200), row("2", "Bravo Tea 80 bags", "5000157076410", 3000),
        row("3", "Charlie Jam 454g", "5010044000268", 200),
    ]
    api = start_shared([tesco, sains])
    api.sync.sync_all()
    return api


@pytest.fixture(scope="module")
def ids(api):
    return {i["brand"]: i["id"] for i in api.client().get("/products").body["items"]}


@pytest.fixture
def run(api, ids):
    return lambda names, **settings: api.client().post("/optimise", {"items": [{"productId": ids[n], "quantity": 1} for n in names], "settings": settings})


def test_includes_delivery_and_small_basket_fees(run):
    r = run(["Alpha", "Bravo"])
    assert r.status == 200
    result = r.body["result"]
    # Tesco £65 + £4 = £69. Splitting: £30 + £30, plus £4 + £5 and £4 + £3.50 = £76.50.
    assert result["best"]["totalPence"] == 6900
    assert [o["storeId"] for o in result["best"]["orders"]] == ["tesco"]
    assert (result["provenOptimal"], result["cheapestSingleStoreId"], result["savingPence"]) == (True, "tesco", 0)


def test_splits_when_shopping_in_person(run):
    result = run(["Alpha", "Bravo"], delivery=False).body["result"]
    assert (result["best"]["totalPence"], result["savingPence"]) == (6000, 500)


def test_uses_loyalty_prices_only_for_card_holders(run):
    assert run(["Alpha", "Bravo"], delivery=False, loyaltyStoreIds=["tesco"]).body["result"]["best"]["totalPence"] == 5500


def test_does_not_claim_a_store_is_cheapest_when_it_lacks_an_item(run):
    result = run(["Alpha", "Charlie"], delivery=False).body["result"]
    assert result["cheapestSingleStoreId"] == "sainsburys"
    assert not next(s for s in result["singleStores"] if s["storeId"] == "tesco")["complete"]


def test_rejects_bad_baskets(api, ids, run):
    assert run([]).status == 400
    c = api.client()
    assert c.post("/optimise", {"items": [{"productId": ids["Alpha"], "quantity": 0}]}).status == 400
    assert c.post("/optimise", {"items": [{"productId": "00000000-0000-4000-8000-000000000000", "quantity": 1}]}).code == "unknown_product"


def test_whole_journey_and_lists_stay_private(api, ids):
    c = api.sign_up("lists@example.com")
    assert api.client().get("/lists").status == 401
    created = c.post("/lists", {"name": "Weekly", "items": [{"productId": ids["Alpha"], "quantity": 1}]})
    assert created.status == 201
    path = f"/lists/{created.body['id']}"
    assert len(c.put(f"{path}/items/{ids['Bravo']}", {"quantity": 3}).body["items"]) == 2
    assert len(c.put(f"{path}/items/{ids['Bravo']}", {"quantity": 0}).body["items"]) == 1
    assert c.patch(path, {"name": "Big shop"}).body["name"] == "Big shop"
    assert [(x["name"], x["itemCount"]) for x in c.get("/lists").body["lists"]] == [("Big shop", 1)]

    other = api.sign_up("other@example.com")
    assert other.get(path).status == 404
    assert other.put(f"{path}/items/{ids['Bravo']}", {"quantity": 1}).status == 404
    assert other.delete(path).status == 404

    plan = c.post(f"{path}/optimise", {"delivery": False}).body
    assert plan["result"]["best"]["orders"][0]["storeId"] == "tesco"

    # Pair the extension, collect the plan, report the outcome, disconnect.
    code = c.post("/auth/extension-code").body["code"]
    ext = api.client({"origin": "chrome-extension://abcdef"})
    paired = ext.post("/extension/pair", {"code": code.lower()})
    assert paired.status == 200
    assert ext.post("/extension/pair", {"code": code}).status == 400
    bearer = {"authorization": f"Bearer {paired.body['token']}"}
    assert ext.get("/extension/plans").status == 401
    found = ext.get("/extension/plans", bearer).body["plans"][0]
    assert (found["id"], found["listName"]) == (plan["id"], "Big shop")
    item = found["orders"][0]["items"][0]
    assert item["quantity"] == 1 and "tesco.com" in item["url"]
    report = ext.post("/extension/transfers", {"planId": plan["id"], "storeId": "tesco", "items": [{"listingId": item["listingId"], "status": "added"}]}, bearer)
    assert (report.status, report.body["added"], report.body["failed"], report.body["skipped"]) == (201, 1, 0, 0)
    # The extension token must not work as a sign-in.
    assert ext.get("/lists", bearer).status == 401
    assert ext.delete("/extension/session", headers=bearer).status == 204
    assert ext.get("/extension/plans", bearer).status == 401

    assert c.delete(path).status == 204
    assert c.get("/lists").body["lists"] == []


def test_admin_changes_stores_products_and_categories_and_writes_a_log(api, ids):
    a = api.sign_up("admin@example.com")
    assert a.patch("/admin/stores/tesco", {"deliveryPence": 250}).body["deliveryPence"] == 250
    assert a.patch("/admin/stores/tesco", {"deliveryPence": -1}).status == 400
    assert a.put("/admin/categories/world-foods", {"name": "World foods"}).status == 200
    assert a.patch(f"/admin/products/{ids['Alpha']}", {"categoryId": "world-foods"}).body["categoryId"] == "world-foods"
    assert a.patch(f"/admin/products/{ids['Alpha']}", {"categoryId": "nope"}).status == 400
    assert a.get("/admin/users?q=lists@").body["total"] == 1
    assert "scrypt" not in json.dumps(a.get("/admin/users").body)
    assert a.get("/admin/products?q=rice").body["total"] == 1
    assert a.get("/admin/logs?level=info").body["items"][0]["area"] == "admin"
    assert a.post("/admin/stores/tesco/sync").body["status"] == "succeeded"
