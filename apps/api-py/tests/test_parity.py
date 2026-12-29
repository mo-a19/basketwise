"""
The website uses packages/core (TypeScript) and the API uses basketwise_api.core.
This sends thousands of made-up cases through both and expects the same answers.
"""
import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

from basketwise_api import core
from basketwise_api.js import collation_key, stringify

HERE = Path(__file__).parent
CALLS = {
    "parseSize": core.parse_size, "normaliseGtin": core.normalise_gtin, "unitPrice": core.unit_price, "matchItems": core.match_items,
    "tokens": core.tokens, "lineCost": core.line_cost, "formatPence": core.format_pence, "optimise": core.optimise,
    "sorted": lambda names: sorted(names, key=collation_key),
}
WORDS = (
    "Heinz Baked Beans Beanz in Tomato Sauce Semi Skimmed Whole Milk Organic Decaf Gluten-Free gluten free Lactose Free Sugar-free No Added Sugar "
    "Extra Mature Medium Mild Cheddar White Brown Wholemeal Bread Kellogg's Sainsbury’s Tesco Finest Müller Crème Fraîche Nescafé Free-Range Eggs "
    "Unsalted Salted Butter Diet Zero Cola Smooth Crunchy Smoked Bacon Glass Swiss Peas & Carrots (Large) Decaffeinated Reduced Fat Light x X"
).split(" ")
SIZES = ["415g", "4 x 415g", "4x415G", "2.272L", "4 pints", "4 Pints 2.272L", "1,500g", "1kg", "75cl", "0g", "12 Pack", "9 rolls", "pack of 6", "x 24",
         "6 eggs", "1.005 l", "3 x 1.115kg", "2 pt", "330 ml", "10 s", "500\u00a0g", "0.125 litre", "7 bags", "12.5g", "1 pint", "", "", ""]


def cases(seed):
    r = random.Random(seed)

    def name():
        return " ".join(r.choices(WORDS, k=r.randint(1, 6)) + [r.choice(SIZES)])

    def item(base=None):
        text = base or name()
        if base and r.random() < 0.6:
            words = text.split(" ")
            r.shuffle(words)
            text = " ".join(words[r.randint(0, 1):])
        return {
            "name": text, "brand": r.choice([None, "", "Heinz", "HEINZ", "Kellogg's", "Kelloggs", "Tesco"]), "ownLabel": r.random() < 0.4,
            "gtin": r.choice([None, None, "05000157024671", "05000157076410"]), "size": core.parse_size(text), "category": r.choice([None, "a", "a", "b"]),
        }

    def promotion():
        extra = {"loyaltyOnly": r.random() < 0.5, "label": r.choice(["one", "two", "three"])}
        if r.random() < 0.6:
            return {"kind": "multibuy", "quantity": r.randint(1, 5), "totalPence": r.randint(50, 1500), **extra}
        return {"kind": "price", "pricePence": r.randint(30, 900), **extra}

    def basket(lines, step=None):
        stores = [
            {"id": id, "name": id, "deliveryPence": r.randrange(0, 700, 50), "minimumPence": r.choice([0, 0, 2500]),
             "smallBasketThresholdPence": r.choice([0, 4000, 5000]), "smallBasketFeePence": r.choice([0, 350, 500])}
            for id in ["tesco", "sainsburys", "third"][:r.randint(1, 3)]
        ]
        rows = [{
            "id": f"l{i}", "name": f"Line {i}", "quantity": r.randint(1, 9),
            "options": [
                {"storeId": s["id"], "listingId": f"{i}-{s['id']}-{n}", "name": "x", "url": None, "tier": r.choice(["exact", "exact", "equivalent"]),
                 "confidence": 1, "shelfPence": r.randint(20, 900), "promotions": [promotion() for _ in range(r.randint(0, 2))],
                 "available": r.random() < 0.93, "stale": r.random() < 0.05}
                for s in stores for n in range(r.choice([0, 1, 1, 1, 2]))
            ],
        } for i in range(lines)]
        cfg = {"loyaltyStoreIds": r.choice([[], ["tesco"], ["tesco", "sainsburys"]]), "allowEquivalents": r.random() < 0.7,
               "delivery": r.random() < 0.7, "maxStores": r.randint(1, 4)}
        return ["optimise", rows, stores, cfg if step is None else {**cfg, "stepLimit": step}]

    for _ in range(1500):
        a = name()
        first = item(a)
        yield ["parseSize", a]
        yield ["tokens", a, r.choice([None, "Heinz", "Kellogg's"])]
        yield ["matchItems", first, item(a) if r.random() < 0.7 else item()]
        yield ["unitPrice", r.randint(1, 5000), first["size"]]
        yield ["lineCost", r.randint(1, 900), r.randint(0, 30), [promotion() for _ in range(r.randint(0, 4))], r.random() < 0.5]
        yield ["formatPence", r.randint(-5000, 50000)]
        code = "".join(r.choices("0123456789", k=r.choice([7, 11, 12, 13])))
        yield ["normaliseGtin", f"{code}{core.check_digit(code)}" if r.random() < 0.8 else code]
    for _ in range(300):
        yield basket(r.randint(0, 12))
        # Running out of steps must happen at exactly the same point.
        yield basket(r.randint(5, 14), step=r.randint(1, 60))
    for _ in range(200):
        yield ["sorted", [name() for _ in range(12)] + ["~", "kg", "each", "litre"]]


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is not installed")
@pytest.mark.parametrize("seed", [1, 2, 3])
def test_python_and_typescript_agree(seed):
    sent = list(cases(seed))
    done = subprocess.run(["node", "--no-warnings", str(HERE / "parity.mjs")], input=stringify(sent), capture_output=True, text=True, encoding="utf-8")
    assert done.returncode == 0, done.stderr
    theirs = json.loads(done.stdout)
    assert len(theirs) == len(sent)
    for case, expected in zip(sent, theirs):
        assert json.loads(stringify(CALLS[case[0]](*case[1:]))) == expected, case
