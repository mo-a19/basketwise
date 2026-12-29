"""Saved lists, the basket comparison, and what the browser extension collects."""
from .catalogue import CatalogueService, product_view
from .core import optimise
from .db import Database, Row, columns
from .errors import ApiError, not_found
from .js import iso, now, stringify

MAX_LISTS = 50
MAX_LINES = 150
_KEEP_RESULTS = 20
# {"productId": id, "quantity": 1 to 99}
BasketItem = Row


class ShoppingService:
    def __init__(self, db: Database, catalogue: CatalogueService):
        self._db, self._catalogue = db, catalogue

    # ---- Lists. Every query includes the owner. ----

    def lists(self, user_id: str) -> list[Row]:
        return self._db.all("""
            select l.id, l.name, l.updated_at, count(i.product_id) as item_count
            from shopping_lists l left join shopping_list_items i on i.list_id = l.id
            where l.user_id = :user group by l.id order by l.updated_at desc""", user=user_id)

    def one_list(self, user_id: str, list_id: str) -> Row:
        found = self._owned(user_id, list_id)
        rows = self._db.all(
            f"""select i.quantity, {columns('products', 'p', 'product')} from shopping_list_items i join products p on p.id = i.product_id
                where i.list_id = :list order by i.added_at, p.name""", list=list_id,
        )
        return {**found, "items": [{"quantity": r["quantity"], "product": product_view(r["product"])} for r in rows]}

    def create_list(self, user_id: str, name: str, items: list[BasketItem]) -> Row:
        if self._db.value("select count(*) from shopping_lists where user_id = :user", user=user_id) >= MAX_LISTS:
            raise ApiError(409, "too_many_lists", f"You can save up to {MAX_LISTS} lists")
        merged = _merge(items)
        self._product_names(merged)
        with self._db.transaction() as tx:
            id = tx.insert("shopping_lists", [{"user_id": user_id, "name": name}], "returning id")[0]["id"]
            if merged:
                tx.insert("shopping_list_items", [{"list_id": id, "product_id": i["productId"], "quantity": i["quantity"]} for i in merged])
        return self.one_list(user_id, id)

    def rename_list(self, user_id: str, list_id: str, name: str) -> Row:
        self._owned(user_id, list_id)
        self._db.run("update shopping_lists set name = :name, updated_at = :now where id = :id", name=name, now=now(), id=list_id)
        return self.one_list(user_id, list_id)

    def delete_list(self, user_id: str, list_id: str) -> None:
        self._owned(user_id, list_id)
        self._db.run("delete from shopping_lists where id = :id", id=list_id)

    def set_item(self, user_id: str, list_id: str, product_id: str, quantity: int) -> Row:
        """Sets the quantity of one product. Zero removes it."""
        self._owned(user_id, list_id)
        line = {"list": list_id, "product": product_id}
        if quantity == 0:
            self._db.run("delete from shopping_list_items where list_id = :list and product_id = :product", **line)
        else:
            self._product_names([{"productId": product_id}])
            lines = self._db.one(
                "select count(*) as n, coalesce(bool_or(product_id = :product::uuid), false) as has from shopping_list_items where list_id = :list", **line,
            )
            if not lines["has"] and lines["n"] >= MAX_LINES:
                raise ApiError(409, "list_full", f"A list can hold up to {MAX_LINES} products")
            self._db.run("""
                insert into shopping_list_items (list_id, product_id, quantity) values (:list, :product, :quantity)
                on conflict (list_id, product_id) do update set quantity = excluded.quantity""", quantity=quantity, **line)
        self._db.run("update shopping_lists set updated_at = :now where id = :id", now=now(), id=list_id)
        return self.one_list(user_id, list_id)

    # ---- Optimising ----

    def optimise(self, items: list[BasketItem], settings: Row) -> Row:
        merged = _merge(items)
        names = self._product_names(merged)
        options = self._catalogue.options([i["productId"] for i in merged])
        lines = [
            {"id": i["productId"], "name": names[i["productId"]], "quantity": i["quantity"], "options": options.get(i["productId"], [])} for i in merged
        ]
        return {"result": optimise(lines, self._catalogue.stores(), settings), "pricedAt": iso(now())}

    def optimise_list(self, user_id: str, list_id: str, settings: Row) -> Row:
        """Optimises a saved list and keeps the result, so the extension can collect it."""
        found = self.one_list(user_id, list_id)
        if not found["items"]:
            raise ApiError(400, "empty_list", "Add something to the list first")
        done = self.optimise([{"productId": i["product"]["id"], "quantity": i["quantity"]} for i in found["items"]], settings)
        id = self._db.value("""
            insert into optimization_results (user_id, list_id, list_name, settings, result)
            values (:user, :list, :name, :settings::jsonb, :result::jsonb) returning id""",
            user=user_id, list=found["id"], name=found["name"], settings=stringify(settings), result=stringify(done["result"]),
        )
        self._db.run("""
            delete from optimization_results where id in (
              select id from optimization_results where user_id = :user order by created_at desc offset :keep::int limit 1000)""",
            user=user_id, keep=_KEEP_RESULTS)
        return {"id": id, **done}

    # ---- Extension ----

    def plans(self, user_id: str) -> list[Row]:
        """Recent plans, reduced to what the extension needs."""
        rows = self._db.all("select * from optimization_results where user_id = :user order by created_at desc limit 5", user=user_id)
        return [{
            "id": r["id"],
            "listName": r["listName"],
            "createdAt": r["createdAt"],
            "orders": [{
                "storeId": o["storeId"],
                "storeName": o["storeName"],
                "goodsPence": o["goodsPence"],
                "items": [
                    {"listingId": x["listingId"], "name": x["name"], "quantity": x["quantity"], "url": x["url"], "pence": x["totalPence"]}
                    for x in o["lines"]
                ],
            } for o in (r["result"]["best"] or {"orders": []})["orders"]],
        } for r in rows]

    def record_transfer(self, user_id: str, plan_id: str, store_id: str, items: list[Row]) -> Row:
        order = next((o for p in self.plans(user_id) if p["id"] == plan_id for o in p["orders"] if o["storeId"] == store_id), None)
        if not order:
            raise not_found("Plan")
        known = {i["listingId"] for i in order["items"]}
        if any(i["listingId"] not in known for i in items):
            raise ApiError(400, "invalid_input", "That product is not in this plan")
        id = self._db.value("""
            insert into extension_transfers (user_id, optimization_result_id, supermarket_id, items)
            values (:user, :plan, :store, :items::jsonb) returning id""", user=user_id, plan=plan_id, store=store_id, items=stringify(items))
        return {"id": id, **{status: sum(i["status"] == status for i in items) for status in ("added", "failed", "skipped")}}

    # ---- Helpers ----

    def _owned(self, user_id: str, list_id: str) -> Row:
        found = self._db.one("select id, name, updated_at from shopping_lists where id = :id and user_id = :user", id=list_id, user=user_id)
        if not found:
            raise not_found("List")
        return found

    def _product_names(self, items: list[BasketItem]) -> dict[str, str]:
        """Product names by id. Raises if any product is unknown."""
        ids = [i["productId"] for i in items]
        if not ids:
            return {}
        names = {r["id"]: r["name"] for r in self._db.all("select id, name from products where id = any(:ids::uuid[])", ids=ids)}
        missing = [id for id in ids if id not in names]
        if missing:
            raise ApiError(400, "unknown_product", "A product in this basket is no longer available", {"productIds": missing})
        return names


def _merge(items: list[BasketItem]) -> list[BasketItem]:
    """Adds up repeated products."""
    totals: dict[str, int] = {}
    for i in items:
        totals[i["productId"]] = min(99, totals.get(i["productId"], 0) + i["quantity"])
    return [{"productId": id, "quantity": quantity} for id, quantity in totals.items()]
