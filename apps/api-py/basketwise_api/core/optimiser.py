"""Finds the cheapest way to buy a basket across supermarkets, including fees."""
from math import inf
from typing import Any, Literal, NotRequired, TypedDict

from .pricing import Promotion, line_cost


class StoreRules(TypedDict):
    id: str
    name: str
    deliveryPence: int
    """Estimated slot price."""
    minimumPence: int
    """Orders below this are refused. 0 means no minimum."""
    smallBasketThresholdPence: int
    """Orders below this pay `smallBasketFeePence` on top of delivery. 0 means never."""
    smallBasketFeePence: int


class StoreOption(TypedDict):
    storeId: str
    listingId: str
    name: str
    url: str | None
    tier: Literal["exact", "equivalent"]
    confidence: float
    shelfPence: int
    promotions: list[Promotion]
    available: bool
    stale: bool
    """Price is too old to rely on."""


class BasketLine(TypedDict):
    id: str
    name: str
    quantity: int
    options: list[StoreOption]


class OptimiseSettings(TypedDict):
    loyaltyStoreIds: list[str]
    allowEquivalents: bool
    delivery: bool
    """Include delivery and small-basket fees and minimum orders. False for shopping in person."""
    maxStores: int
    stepLimit: NotRequired[int]
    """Search steps before giving up on proving the result."""


# A choice is {"store": index, "cost": pence, "line": plan line}, or {"reason": why not}.
Choice = dict[str, Any]


def optimise(lines: list[BasketLine], stores: list[StoreRules], settings: OptimiseSettings) -> dict[str, Any]:
    loyalty = set(settings["loyaltyStoreIds"])
    choices = [[_best_choice(line, store, s, store["id"] in loyalty, settings) for s, store in enumerate(stores)] for line in lines]

    single_stores = []
    for s, store in enumerate(stores):
        missing = []
        picked = []
        for line, row in zip(lines, choices):
            if "reason" in row[s]:
                missing.append({"lineId": line["id"], "name": line["name"], "reason": row[s]["reason"]})
            else:
                picked.append(row[s])
        goods = sum(c["cost"] for c in picked)
        below_minimum = max(0, store["minimumPence"] - goods) if settings["delivery"] else 0
        single_stores.append({
            "storeId": store["id"],
            "storeName": store["name"],
            "missing": missing,
            "belowMinimumPence": below_minimum if picked else 0,
            "complete": bool(lines) and not missing and below_minimum == 0,
            "plan": _build_plan(picked, stores, settings) if picked else None,
        })

    uncovered = []
    coverable = []
    for line, row in zip(lines, choices):
        usable = [c for c in row if "reason" not in c]
        if usable:
            coverable.append(usable)
        else:
            uncovered.append({"lineId": line["id"], "name": line["name"], "reason": _worst_reason(row)})

    picks, finished = _search(coverable, stores, settings) if coverable else (None, True)
    best = _build_plan(picks, stores, settings) if picks else None

    complete = sorted((s for s in single_stores if s["complete"]), key=lambda s: s["plan"]["totalPence"])
    comparable = best is not None and not uncovered and bool(complete)
    return {
        "singleStores": single_stores,
        # Cheapest store that can supply the whole list, or None.
        "cheapestSingleStoreId": complete[0]["storeId"] if complete else None,
        # Best plan for every line that can be bought at all.
        "best": best,
        # Lines that no store can supply.
        "uncovered": uncovered,
        # True only when `best` covers every line and the search was completed.
        "provenOptimal": best is not None and not uncovered and finished,
        # Against the cheapest and the dearest complete single store. None if not comparable.
        "savingPence": complete[0]["plan"]["totalPence"] - best["totalPence"] if comparable else None,
        "savingVsDearestPence": complete[-1]["plan"]["totalPence"] - best["totalPence"] if comparable else None,
    }


def _best_choice(line: BasketLine, store: StoreRules, s: int, has_loyalty: bool, settings: OptimiseSettings) -> Choice:
    sold = [o for o in line["options"] if o["storeId"] == store["id"]]
    if not sold:
        return {"reason": "not_sold"}
    allowed = [o for o in sold if o["tier"] == "exact" or settings["allowEquivalents"]]
    if not allowed:
        return {"reason": "only_equivalent"}
    in_stock = [o for o in allowed if o["available"]]
    if not in_stock:
        return {"reason": "unavailable"}
    fresh = [o for o in in_stock if not o["stale"]]
    if not fresh:
        return {"reason": "stale"}

    # An exact match always beats an equivalent at the same store.
    pool = [o for o in fresh if o["tier"] == "exact"] or fresh
    priced = [(line_cost(o["shelfPence"], line["quantity"], o["promotions"], has_loyalty), o) for o in pool]
    cost, option = min(priced, key=lambda p: p[0]["totalPence"])
    return {
        "store": s,
        "cost": cost["totalPence"],
        "line": {
            "lineId": line["id"],
            "listingId": option["listingId"],
            "name": option["name"],
            "url": option["url"],
            "tier": option["tier"],
            "confidence": option["confidence"],
            "quantity": line["quantity"],
            "totalPence": cost["totalPence"],
            "shelfPence": cost["shelfPence"],
            "offers": cost["applied"],
        },
    }


_REASON_ORDER = ["only_equivalent", "stale", "unavailable", "not_sold"]


def _worst_reason(row: list[Choice]) -> str:
    reasons = {c["reason"] for c in row if "reason" in c}
    return next((r for r in _REASON_ORDER if r in reasons), "not_sold")


def _fees(store: StoreRules, goods: int, settings: OptimiseSettings) -> tuple[int, int]:
    """Delivery fee and small-basket fee."""
    if not settings["delivery"]:
        return 0, 0
    return store["deliveryPence"], store["smallBasketFeePence"] if goods < store["smallBasketThresholdPence"] else 0


def _search(rows: list[list[Choice]], stores: list[StoreRules], settings: OptimiseSettings) -> tuple[list[Choice] | None, bool]:
    """
    Exact search: for every allowed set of stores, assign lines to stores with
    branch and bound. Fees depend on each order's total, so picking the cheapest
    store per line is not enough.
    """
    steps = settings.get("stepLimit", 400_000)
    best_cost: float = inf
    best_picks: list[Choice] | None = None
    finished = True
    delivery = settings["delivery"]

    for subset in _subsets(len(stores), max(1, settings["maxStores"])):
        table = [sorted((c for c in r if c["store"] in subset), key=lambda c: c["cost"]) for r in rows]
        if not all(table):
            continue
        # Decide the most consequential lines first, so bad branches are cut early.
        table.sort(key=lambda r: r[0]["cost"] - r[1]["cost"] if len(r) > 1 else -inf)

        n = len(table)
        # From line i on: the least that can be spent, and the most each store could sell (None: nothing).
        rest_min = [0] * (n + 1)
        rest_store: list[list[int | None]] = [[None] * len(stores) for _ in range(n + 1)]
        for i in range(n - 1, -1, -1):
            rest_min[i] = rest_min[i + 1] + table[i][0]["cost"]
            rest_store[i] = list(rest_store[i + 1])
            for c in table[i]:
                rest_store[i][c["store"]] = (rest_store[i][c["store"]] or 0) + c["cost"]

        rules = [
            (s, stores[s]["minimumPence"], stores[s]["deliveryPence"], stores[s]["smallBasketThresholdPence"], stores[s]["smallBasketFeePence"])
            for s in subset
        ]
        moves = [[(c["store"], c["cost"], c) for c in r] for r in table]
        goods = [0] * len(stores)
        used = [0] * len(stores)
        picks: list[Choice] = []

        def visit(i: int, spent: int) -> None:
            nonlocal steps, best_cost, best_picks, finished
            steps -= 1
            if steps < 0:
                finished = False
                return
            # Lower bound: goods so far, cheapest price for the rest, fees that can't be avoided.
            bound = spent + rest_min[i]
            rest = rest_store[i]
            for s, minimum, fee, threshold, small in rules:
                more = rest[s]
                if more is None:
                    # Every store in the subset must be used; smaller sets are searched separately.
                    if not used[s]:
                        return
                    more = 0
                if delivery:
                    most = goods[s] + more
                    if most < minimum:
                        return
                    bound += fee + small if most < threshold else fee
            if bound >= best_cost:
                return
            if i == n:
                best_cost = bound
                best_picks = list(picks)
                return
            for s, cost, choice in moves[i]:
                goods[s] += cost
                used[s] += 1
                picks.append(choice)
                visit(i + 1, spent + cost)
                picks.pop()
                used[s] -= 1
                goods[s] -= cost

        visit(0, 0)
    return best_picks, finished


def _subsets(n: int, largest: int) -> list[list[int]]:
    sets = [[i for i in range(n) if mask & (1 << i)] for mask in range(1, 1 << n)]
    # Fewer stores first: on a tie, the simpler shop wins.
    return sorted((s for s in sets if len(s) <= largest), key=len)


def _build_plan(picks: list[Choice], stores: list[StoreRules], settings: OptimiseSettings) -> dict[str, Any]:
    orders = []
    for s, store in enumerate(stores):
        mine = [p for p in picks if p["store"] == s]
        if not mine:
            continue
        goods = sum(p["cost"] for p in mine)
        delivery, small = _fees(store, goods, settings)
        orders.append({
            "storeId": store["id"],
            "storeName": store["name"],
            "lines": [p["line"] for p in mine],
            "goodsPence": goods,
            "deliveryPence": delivery,
            "smallBasketFeePence": small,
            "totalPence": goods + delivery + small,
        })
    goods = sum(o["goodsPence"] for o in orders)
    total = sum(o["totalPence"] for o in orders)
    return {"orders": orders, "goodsPence": goods, "feesPence": total - goods, "totalPence": total}
