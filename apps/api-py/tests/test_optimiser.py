"""Moved from packages/core/test/optimiser.test.ts."""
from math import inf
from time import perf_counter

from basketwise_api.core import line_cost, optimise


def store(id, **over):
    return {"id": id, "name": id.upper(), "deliveryPence": 0, "minimumPence": 0, "smallBasketThresholdPence": 0, "smallBasketFeePence": 0, **over}


def option(store_id, shelf_pence, **over):
    return {
        "storeId": store_id, "listingId": f"{store_id}-{shelf_pence}", "name": "thing", "url": None, "tier": "exact", "confidence": 1,
        "shelfPence": shelf_pence, "promotions": [], "available": True, "stale": False, **over,
    }


def line(id, options, quantity=1):
    return {"id": id, "name": id, "quantity": quantity, "options": options}


def settings(**over):
    return {"loyaltyStoreIds": [], "allowEquivalents": True, "delivery": True, "maxStores": 2, **over}


LINES = [line("a", [option("t", 100), option("s", 200)]), line("b", [option("t", 300), option("s", 100)])]


def test_splits_when_there_are_no_fees():
    r = optimise(LINES, [store("t"), store("s")], settings())
    assert r["best"]["totalPence"] == 200
    assert len(r["best"]["orders"]) == 2
    assert r["cheapestSingleStoreId"] == "s"
    assert r["savingPence"] == 100
    assert r["savingVsDearestPence"] == 200
    assert r["provenOptimal"] is True


def test_stays_at_one_store_when_delivery_costs_more_than_the_split_saves():
    r = optimise(LINES, [store("t", deliveryPence=300), store("s", deliveryPence=300)], settings())
    assert [o["storeId"] for o in r["best"]["orders"]] == ["s"]
    assert r["savingPence"] == 0


def test_ignores_delivery_fees_when_shopping_in_person():
    r = optimise(LINES, [store("t", deliveryPence=300), store("s", deliveryPence=300)], settings(delivery=False))
    assert r["best"]["totalPence"] == 200


def test_moves_an_item_to_the_dearer_store_to_avoid_a_small_basket_fee():
    rules = {"smallBasketThresholdPence": 1000, "smallBasketFeePence": 500}
    r = optimise(
        [line("big", [option("t", 900), option("s", 2000)]), line("mid", [option("t", 150), option("s", 100)]), line("huge", [option("s", 1500)])],
        [store("t", **rules), store("s", **rules)], settings(),
    )
    t = next(o for o in r["best"]["orders"] if o["storeId"] == "t")
    assert sorted(x["lineId"] for x in t["lines"]) == ["big", "mid"]
    assert r["best"]["totalPence"] == 900 + 150 + 1500


def test_never_recommends_an_order_under_the_hard_minimum():
    r = optimise(LINES, [store("t", minimumPence=2500), store("s")], settings())
    assert [o["storeId"] for o in r["best"]["orders"]] == ["s"]
    t = next(x for x in r["singleStores"] if x["storeId"] == "t")
    assert (t["complete"], t["belowMinimumPence"]) == (False, 2100)


def test_returns_no_plan_when_every_order_is_under_its_minimum():
    r = optimise(LINES, [store("t", minimumPence=2500), store("s", minimumPence=2500)], settings())
    assert r["best"] is None
    assert r["provenOptimal"] is False


def test_does_not_rank_an_incomplete_store_as_cheapest_or_claim_a_saving():
    r = optimise([line("a", [option("t", 100)]), line("b", [option("s", 100)])], [store("t"), store("s")], settings())
    assert r["cheapestSingleStoreId"] is None
    assert r["savingPence"] is None
    assert r["best"]["totalPence"] == 200
    assert r["singleStores"][0]["missing"] == [{"lineId": "b", "name": "b", "reason": "not_sold"}]


def test_reports_lines_nobody_can_supply_and_drops_the_optimal_claim():
    r = optimise([*LINES, line("c", [option("t", 5, stale=True)]), line("d", [option("t", 5, available=False)])], [store("t"), store("s")], settings())
    assert [(u["lineId"], u["reason"]) for u in r["uncovered"]] == [("c", "stale"), ("d", "unavailable")]
    assert r["provenOptimal"] is False
    assert r["savingPence"] is None


def test_uses_equivalents_only_when_allowed_and_prefers_exact_at_the_same_store():
    basket = [line("a", [option("t", 100), option("t", 50, tier="equivalent"), option("s", 40, tier="equivalent")])]
    both = [store("t"), store("s")]
    assert optimise(basket, both, settings())["best"]["totalPence"] == 40
    assert optimise(basket, both, settings())["singleStores"][0]["plan"]["totalPence"] == 100
    strict = optimise(basket, both, settings(allowEquivalents=False))
    assert strict["best"]["totalPence"] == 100
    assert strict["singleStores"][1]["missing"][0]["reason"] == "only_equivalent"


def test_respects_the_store_limit():
    assert len(optimise(LINES, [store("t"), store("s")], settings(maxStores=1))["best"]["orders"]) == 1


def test_handles_an_empty_basket():
    r = optimise([], [store("t")], settings())
    assert (r["best"], r["cheapestSingleStoreId"], r["provenOptimal"]) == (None, None, False)


def test_admits_when_it_ran_out_of_steps():
    assert optimise(LINES, [store("t"), store("s")], settings(stepLimit=4))["provenOptimal"] is False


def test_agrees_with_brute_force_on_400_random_baskets():
    seed = 42

    def rand(n):
        nonlocal seed
        seed = (seed * 1103515245 + 12345) % 2147483648
        return seed % n

    for _ in range(400):
        stores = [
            store(id, deliveryPence=rand(5) * 100, minimumPence=rand(3) * 500, smallBasketThresholdPence=rand(4) * 500, smallBasketFeePence=rand(6) * 100)
            for id in ["t", "s", "m"][:2 + rand(2)]
        ]
        basket = []
        for i in range(1 + rand(6)):
            options = []
            for s in stores:
                if rand(5) == 0:
                    continue
                price = 50 + rand(900)
                promotions = []
                if rand(3) == 0:
                    promotions = [{"kind": "multibuy", "quantity": 2, "totalPence": 100 + rand(900), "loyaltyOnly": rand(2) == 0, "label": "x"}]
                options.append(option(s["id"], price, promotions=promotions))
            basket.append(line(f"l{i}", options, 1 + rand(3)))
        cfg = settings(maxStores=1 + rand(3), loyaltyStoreIds=["t"] if rand(2) else [])
        best = optimise(basket, stores, cfg)["best"]
        assert (best["totalPence"] if best else None) == brute_force(basket, stores, cfg)


def test_proves_a_60_line_two_store_basket_quickly():
    rules = {"deliveryPence": 400, "smallBasketThresholdPence": 5000, "smallBasketFeePence": 500}
    basket = [line(f"l{i}", [option("t", 100 + i * 37 % 200), option("s", 100 + i * 53 % 200)]) for i in range(60)]
    started = perf_counter()
    r = optimise(basket, [store("t", **rules), store("s", **rules)], settings())
    assert r["best"] is not None
    assert perf_counter() - started < 2


def brute_force(lines, stores, cfg):
    rows = [r for r in (
        [(o["storeId"], line_cost(o["shelfPence"], x["quantity"], o["promotions"], o["storeId"] in cfg["loyaltyStoreIds"])["totalPence"]) for o in x["options"]]
        for x in lines
    ) if r]
    rules = {s["id"]: s for s in stores}
    best = inf

    def go(i, goods):
        nonlocal best
        if i < len(rows):
            for s, cost in rows[i]:
                go(i + 1, {**goods, s: goods.get(s, 0) + cost})
            return
        if not goods or len(goods) > cfg["maxStores"]:
            return
        total = 0
        for id, spent in goods.items():
            s = rules[id]
            if spent < s["minimumPence"]:
                return
            total += spent + s["deliveryPence"] + (s["smallBasketFeePence"] if spent < s["smallBasketThresholdPence"] else 0)
        best = min(best, total)

    go(0, {})
    return None if best == inf else best
