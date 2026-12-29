from typing import Literal, NotRequired, TypedDict


class Promotion(TypedDict):
    kind: Literal["multibuy", "price"]
    """`multibuy`: buy `quantity` for `totalPence`. `price`: a lower price per item."""
    quantity: NotRequired[int]
    totalPence: NotRequired[int]
    pricePence: NotRequired[int]
    loyaltyOnly: bool
    label: str


class LineCost(TypedDict):
    totalPence: int
    shelfPence: int
    """What the same quantity costs at the shelf price."""
    applied: list[str]


def line_cost(shelf_pence: int, quantity: int, promotions: list[Promotion], has_loyalty: bool) -> LineCost:
    """Lowest cost of buying `quantity` of one item, using only offers the shopper can get."""
    usable = [p for p in promotions if has_loyalty or not p["loyaltyOnly"]]
    single = shelf_pence
    single_label = None
    for p in usable:
        if p["kind"] == "price" and p["pricePence"] < single:
            single = p["pricePence"]
            single_label = p["label"]
    bundles = [p for p in usable if p["kind"] == "multibuy" and p["quantity"] > 1]

    # best[n] = cheapest way to buy exactly n, mixing singles and bundles.
    best = [0]
    step: list[Promotion | None] = [None]
    for n in range(1, quantity + 1):
        cost = best[n - 1] + single
        used = None
        for b in bundles:
            if b["quantity"] <= n and best[n - b["quantity"]] + b["totalPence"] < cost:
                cost = best[n - b["quantity"]] + b["totalPence"]
                used = b
        best.append(cost)
        step.append(used)

    applied: dict[str, None] = {}
    n = quantity
    while n > 0:
        b = step[n]
        if b:
            applied[b["label"]] = None
            n -= b["quantity"]
        else:
            if single_label:
                applied[single_label] = None
            n -= 1
    return {"totalPence": best[quantity], "shelfPence": shelf_pence * quantity, "applied": list(applied)}


def format_pence(pence: int) -> str:
    return f"{'-' if pence < 0 else ''}£{abs(pence) / 100:.2f}"
