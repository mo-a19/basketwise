import re
from datetime import timedelta

from fastapi import APIRouter, Response

from ..catalogue import like, product_view
from ..db import assign, columns
from ..errors import ApiError, not_found
from ..js import now, stringify
from ..validate import Fields, Flag, Id, Number, OneOf, Text, parse
from ..web import Admin, Call, Json, nothing

PER_PAGE = 25
_page = {"page": Number(coerce=True, integer=True, min=1, max=10_000).default(1), "q": Text(trim=True, max=100).default("")}
PAGE = Fields(**_page)
LOG_PAGE = Fields(**_page, level=OneOf("info", "warn", "error").optional())
DECISION = Fields(decision=OneOf("accept", "reject"))
pence = Number(integer=True, min=0, max=100_000).optional()
STORE = Fields(
    deliveryPence=pence, minimumPence=pence, smallBasketThresholdPence=pence, smallBasketFeePence=pence, enabled=Flag().optional(),
).refine(bool, "Nothing to change")
PRODUCT = Fields(
    name=Text(trim=True, min=1, max=300).optional(),
    description=Text(trim=True, max=2000).nullable().optional(),
    categoryId=Text(max=60).nullable().optional(),
).refine(bool, "Nothing to change")
CATEGORY = Fields(name=Text(trim=True, min=1, max=60), sortOrder=Number(integer=True, min=0, max=1000).default(0))
SLUG = Text(pattern=(re.compile(r"[a-z0-9]+(-[a-z0-9]+)*"), "Use lower-case letters, numbers and hyphens"), max=60)

router = APIRouter(prefix="/admin")


def snake(values: dict) -> dict:
    return {re.sub("[A-Z]", lambda c: "_" + c[0].lower(), k): v for k, v in values.items()}


def write_log(call: Call, what: str) -> None:
    call.services.log.write("info", "admin", f"{call.user['email']} {what}")


def paged(call: Call, page: int, select: str, tables: str, order: str, **values) -> dict:
    db = call.services.db
    items = db.all(f"select {select} from {tables} order by {order} limit {PER_PAGE} offset {(page - 1) * PER_PAGE}", **values)
    return {"items": items, "total": db.value(f"select count(*) from {tables}", **values), "perPage": PER_PAGE}


@router.get("/overview")
def overview(call: Admin) -> Response:
    db, env = call.services.db, call.services.env
    return Json({
        "products": db.value("select count(*) from products"),
        "users": db.value("select count(*) from users"),
        "pendingMatches": db.value("select count(*) from product_matches where status = 'pending'"),
        "stores": db.all(
            f"""select {columns('supermarkets', 's', 'store')}, count(l.id) as listings,
                  count(*) filter (where l.price_checked_at < :stale::timestamptz) as stale, count(*) filter (where not l.available) as unavailable
                from supermarkets s left join supermarket_products l on l.supermarket_id = s.id group by s.id order by s.name""",
            stale=now() - timedelta(hours=env.PRICE_STALE_HOURS),
        ),
        "runs": db.all("select * from integration_runs order by started_at desc limit 15"),
        "source": env.CATALOGUE_SOURCE,
    })


@router.post("/stores/{id}/sync")
def sync_store(call: Admin, id: str) -> Response:
    run = call.services.sync.sync(id)
    write_log(call, f"updated prices for {id}")
    return Json(run)


@router.patch("/stores/{id}")
def update_store(call: Admin, id: str) -> Response:
    body = call.body(STORE)
    values = snake(body)
    row = call.services.db.one(f"update supermarkets set {assign(values)} where id = :id returning *", id=id, **values)
    if not row:
        raise not_found("Supermarket")
    write_log(call, f"changed {id}: {stringify(body)}")
    return Json(row)


@router.get("/matches")
def matches(call: Admin) -> Response:
    page = paged(
        call, call.query(PAGE)["page"],
        f"""m.id, m.tier, m.confidence, m.reasons, {columns('products', 'p', 'product')}, {columns('supermarket_products', 'l', 'listing')},
            s.name as store_name, c.name as current_product_name""",
        """product_matches m join products p on p.id = m.product_id join supermarket_products l on l.id = m.supermarket_product_id
           join supermarkets s on s.id = l.supermarket_id join products c on c.id = l.product_id where m.status = 'pending'""",
        "m.confidence desc, m.id",
    )
    return Json({**page, "items": [{**i, "product": product_view(i["product"])} for i in page["items"]]})


@router.post("/matches/{id}/review")
def review(call: Admin, id: str) -> Response:
    decision, id = call.body(DECISION)["decision"], parse(Id(), id)
    call.services.matching.review(id, decision, call.user["id"])
    write_log(call, f"chose {decision} for match {id}")
    return nothing()


@router.get("/products")
def products(call: Admin) -> Response:
    query = call.query(PAGE)
    q = query["q"]
    where = "products where name ilike :q or brand ilike :q or gtin = :gtin" if q else "products"
    page = paged(call, query["page"], "*", where, "name, id", **({"q": like(q), "gtin": q.rjust(14, "0")} if q else {}))
    return Json({**page, "items": [product_view(p) for p in page["items"]]})


@router.patch("/products/{id}")
def update_product(call: Admin, id: str) -> Response:
    body, id, db = call.body(PRODUCT), parse(Id(), id), call.services.db
    if body.get("categoryId") and not db.value("select id from categories where id = :id", id=body["categoryId"]):
        raise ApiError(400, "invalid_input", "Unknown category")
    values = {**snake(body), "updated_at": now()}
    row = db.one(f"update products set {assign(values)} where id = :id returning *", id=id, **values)
    if not row:
        raise not_found("Product")
    write_log(call, f"edited product {id}")
    return Json(product_view(row))


@router.put("/categories/{id}")
def save_category(call: Admin, id: str) -> Response:
    """Creates the category, or updates it if the id is already in use."""
    body, id = call.body(CATEGORY), parse(SLUG, id)
    with call.services.db.session() as s:
        row = s.insert(
            "categories", [{"id": id, **snake(body)}],
            "on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order returning *",
        )[0]
    write_log(call, f"saved category {id}")
    return Json(row)


@router.get("/users")
def users(call: Admin) -> Response:
    query = call.query(PAGE)
    q = query["q"]
    where = "users where email ilike :q or name ilike :q" if q else "users"
    return Json(paged(call, query["page"], "id, email, name, role, email_verified_at, created_at", where, "created_at desc, id", **({"q": like(q)} if q else {})))


@router.get("/logs")
def logs(call: Admin) -> Response:
    query = call.query(LOG_PAGE)
    level = query.get("level")
    tables = "integration_logs where created_at < :until" + (" and level = :level" if level else "")
    values = {"until": now() + timedelta(minutes=1), **({"level": level} if level else {})}
    return Json(paged(call, query["page"], "*", tables, "created_at desc, id", **values))
