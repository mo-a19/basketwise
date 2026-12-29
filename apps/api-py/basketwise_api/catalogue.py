"""Search, product pages and current offers."""
import re
from datetime import timedelta
from math import inf
from typing import Any

from .core import line_cost, unit_price
from .db import Database, Row, columns
from .env import Env
from .errors import not_found
from .js import collation_key, now
from .matching import to_size

# Sorting by price needs every match in memory, so broad searches are capped.
MAX_RESULTS = 500


def words_of(text: str) -> list[str]:
    """Lower-case words. Apostrophes are dropped, so "Kellogg's" gives "kelloggs"."""
    return [w for w in re.split(r"(?:[^\w.]|_)+", re.sub("['’]", "", text.lower())) if w]


def singular(word: str) -> str:
    return re.sub(r"(?<=[^\W\d_]{3})s\Z", "", word)


def like(text: str) -> str:
    """A pattern that finds the text anywhere, with its own % and _ taken literally."""
    return "%" + re.sub(r"[\\%_]", r"\\\g<0>", text) + "%"


def product_view(p: Row) -> Row:
    fields = ("id", "name", "brand", "ownLabel", "description", "gtin", "categoryId", "imageUrl", "attributes")
    return {**{f: p[f] for f in fields}, "size": to_size(p)}


class CatalogueService:
    def __init__(self, db: Database, env: Env):
        self._db, self._env = db, env
        # Demo listings left over from development never appear beside real ones.
        self._visible = "" if env.CATALOGUE_SOURCE == "demo" else "and l.source <> 'demo'"

    def stores(self) -> list[Row]:
        return self._db.all("select * from supermarkets where enabled order by name")

    def categories(self) -> list[Row]:
        return self._db.all("""
            select c.id, c.name, count(p.id) as product_count from categories c left join products p on p.category_id = c.id
            group by c.id order by c.sort_order, c.name""")

    def search(self, q: str = "", category: str | None = None, sort: str = "relevance", page: int = 1, perPage: int = 24) -> Row:
        values: dict[str, Any] = {f"word{i}": like(singular(w)) for i, w in enumerate(words_of(q)[:10])}
        # Apostrophes are dropped on both sides, so "kelloggs" finds "Kellogg's".
        haystack = "lower(replace(replace(p.name || ' ' || coalesce(p.brand, ''), '''', ''), '’', ''))"
        conditions = [f"{haystack} like :{name}" for name in values]
        if category:
            conditions.append("p.category_id = :category")
            values["category"] = category
        # Hide products that no supermarket currently lists.
        conditions.append(f"""exists (select 1 from supermarket_products l join supermarkets s on s.id = l.supermarket_id
                              where l.product_id = p.id and s.enabled {self._visible})""")
        rows = self._db.all(
            f"""select {columns('products', 'p')} from products p where {' and '.join(conditions)}
                order by length(p.name), p.name limit {MAX_RESULTS + 1}""", **values,
        )
        capped = len(rows) > MAX_RESULTS
        rows = rows[:MAX_RESULTS]
        offers = self.offers([r["id"] for r in rows], ["exact", "equivalent"])

        items = []
        for p in rows:
            mine = offers.get(p["id"], [])
            cheapest = min((o for o in mine if o["available"] and not o["stale"]), key=lambda o: o["bestPence"], default=None)
            items.append({
                **product_view(p), "offers": mine,
                "cheapest": cheapest and {"storeId": cheapest["storeId"], "pence": cheapest["bestPence"], "unitPrice": cheapest["unitPrice"]},
            })
        if sort == "price":
            # Unpriced products go last.
            items.sort(key=lambda i: i["cheapest"]["pence"] if i["cheapest"] else inf)
        elif sort == "unit_price":
            # Unit prices only compare within the same unit.
            def by_unit(i: Row) -> tuple:
                price = i["cheapest"] and i["cheapest"]["unitPrice"]
                return (collation_key(price["per"]), price["pence"]) if price else (collation_key("~"), inf)
            items.sort(key=by_unit)
        elif sort == "name":
            items.sort(key=lambda i: collation_key(i["name"]))

        start = (page - 1) * perPage
        return {"items": items[start:start + perPage], "total": len(items), "capped": capped, "page": page, "perPage": perPage}

    def product(self, id: str) -> Row:
        p = self._db.one("select * from products where id = :id", id=id)
        if not p:
            raise not_found("Product")
        # The database gives ids in lower case, however they were typed.
        offers = self.offers([p["id"]], ["exact", "equivalent", "similar"]).get(p["id"], [])
        own = [o["listingId"] for o in offers if o["tier"] == "exact"]
        history = self._db.all("""
            select l.supermarket_id as store_id, h.price_pence, h.available, h.recorded_at
            from price_history h join supermarket_products l on l.id = h.supermarket_product_id
            where h.supermarket_product_id = any(:own::uuid[]) order by h.recorded_at desc limit 200""", own=own) if own else []
        return {
            **product_view(p), "offers": [o for o in offers if o["tier"] != "similar"],
            "similar": [o for o in offers if o["tier"] == "similar"], "history": history,
        }

    def offers(self, product_ids: list[str], tiers: list[str]) -> dict[str, list[Row]]:
        """Current offers for each product, cheapest first."""
        if not product_ids:
            return {}
        rows = self._db.all(
            f"""select m.product_id, m.tier, m.confidence, {columns('supermarket_products', 'l', 'listing')}, s.id as store_id, s.name as store_name
                from product_matches m
                join supermarket_products l on l.id = m.supermarket_product_id
                join supermarkets s on s.id = l.supermarket_id
                where m.product_id = any(:ids::uuid[]) and m.status = 'accepted' and m.tier = any(:tiers::match_tier[]) and s.enabled {self._visible}""",
            ids=product_ids, tiers=tiers,
        )
        promotions: dict[str, list[Row]] = {}
        moment = now()
        if rows:
            listing_ids = list({r["listing"]["id"] for r in rows})
            for p in self._db.all("select * from promotions where supermarket_product_id = any(:ids::uuid[])", ids=listing_ids):
                if not p["endsAt"] or p["endsAt"] > moment:
                    price = {"quantity": p["quantity"], "totalPence": p["pence"]} if p["kind"] == "multibuy" else {"pricePence": p["pence"]}
                    promotions.setdefault(p["supermarketProductId"], []).append(
                        {"kind": p["kind"], **price, "loyaltyOnly": p["loyaltyOnly"], "label": p["label"], "endsAt": p["endsAt"]}
                    )
        stale_before = moment - timedelta(hours=self._env.PRICE_STALE_HOURS)

        out: dict[str, list[Row]] = {}
        for r in rows:
            listing = r["listing"]
            live = promotions.get(listing["id"], [])
            best = line_cost(listing["pricePence"], 1, live, False)["totalPence"]
            out.setdefault(r["productId"], []).append({
                "listingId": listing["id"], "storeId": r["storeId"], "storeName": r["storeName"], "name": listing["name"], "brand": listing["brand"],
                "tier": r["tier"], "confidence": r["confidence"], "pricePence": listing["pricePence"],
                # Lowest single-item price open to everyone / to loyalty card holders.
                "bestPence": best, "loyaltyPence": line_cost(listing["pricePence"], 1, live, True)["totalPence"],
                "unitPrice": unit_price(best, to_size(listing)), "promotions": live, "available": listing["available"],
                "stale": listing["priceCheckedAt"] < stale_before, "checkedAt": listing["priceCheckedAt"], "url": listing["url"],
            })
        for offers in out.values():
            offers.sort(key=lambda o: (not o["available"], o["bestPence"]))
        return out

    def options(self, product_ids: list[str]) -> dict[str, list[Row]]:
        """The same offers in the shape the optimiser takes."""
        same = ("storeId", "listingId", "name", "url", "tier", "confidence", "promotions", "available", "stale")
        offers = self.offers(product_ids, ["exact", "equivalent"])
        return {id: [{**{k: o[k] for k in same}, "shelfPence": o["pricePence"]} for o in mine] for id, mine in offers.items()}
