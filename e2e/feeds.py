"""Writes the demo catalogue as provider feeds. Tesco rows get links, Sainsbury's rows do not."""
import sys
from pathlib import Path

from basketwise_api.demo_data import DemoAdapter
from basketwise_api.js import stringify

for store in ("tesco", "sainsburys"):
    rows = [{
        "id": x["externalId"], "name": x["name"], "brand": x["brand"], "own_label": x["ownLabel"], "gtin": x["gtin"], "category": x["categoryId"],
        "price_pence": x["pricePence"], "available": x["available"], "checked_at": x["priceCheckedAt"],
        "url": f"https://www.tesco.com/groceries/en-GB/products/{x['externalId']}" if store == "tesco" else None,
        "promotions": [
            {"kind": p["kind"], "quantity": p.get("quantity", 1), "pence": p.get("totalPence") or p.get("pricePence"), "loyalty_only": p["loyaltyOnly"], "label": p["label"]}
            for p in x["promotions"]
        ],
    } for x in DemoAdapter(store).fetch_listings()]
    Path(sys.argv[1], f"{store}.ndjson").write_text("\n".join(map(stringify, rows)), "utf-8")
