from fastapi import APIRouter, Response

from ..shopping import MAX_LINES
from ..validate import Fields, Flag, Id, Items, Number, OneOf, Prefilled, Text, parse
from ..web import Extension, Json, Public, SignedIn, nothing

TOO_MANY = f"A basket can hold up to {MAX_LINES} products"
item = Fields(productId=Id(), quantity=Number(integer=True, min=1, max=99))
name = Text(trim=True, min=(1, "Give the list a name"), max=80)
SETTINGS = Fields(
    loyaltyStoreIds=Items(Text(max=40), max=20).default([]),
    allowEquivalents=Flag().default(True),
    delivery=Flag().default(True),
    maxStores=Number(integer=True, min=1, max=4).default(2),
)
CREATE_LIST = Fields(name=name, items=Items(item, max=(MAX_LINES, TOO_MANY)).default([]))
RENAME_LIST = Fields(name=name)
SET_QUANTITY = Fields(quantity=Number(integer=True, min=0, max=99))
OPTIMISE = Fields(items=Items(item, min=(1, "Add something to the basket first"), max=(MAX_LINES, TOO_MANY)), settings=Prefilled(SETTINGS))
PAIR = Fields(code=Text(min=1, max=20))
TRANSFER = Fields(
    planId=Id(),
    storeId=Text(max=40),
    items=Items(Fields(listingId=Id(), status=OneOf("added", "failed", "skipped"), note=Text(max=200).optional()), min=1, max=MAX_LINES),
)

router = APIRouter()


@router.get("/lists")
def lists(call: SignedIn) -> Response:
    return Json({"lists": call.services.shopping.lists(call.user["id"])})


@router.post("/lists")
def create_list(call: SignedIn) -> Response:
    return Json(call.services.shopping.create_list(call.user["id"], **call.body(CREATE_LIST)), 201)


@router.get("/lists/{id}")
def one_list(call: SignedIn, id: str) -> Response:
    return Json(call.services.shopping.one_list(call.user["id"], parse(Id(), id)))


@router.patch("/lists/{id}")
def rename_list(call: SignedIn, id: str) -> Response:
    body = call.body(RENAME_LIST)
    return Json(call.services.shopping.rename_list(call.user["id"], parse(Id(), id), body["name"]))


@router.delete("/lists/{id}")
def delete_list(call: SignedIn, id: str) -> Response:
    call.services.shopping.delete_list(call.user["id"], parse(Id(), id))
    return nothing()


@router.put("/lists/{id}/items/{product_id}")
def set_item(call: SignedIn, id: str, product_id: str) -> Response:
    body = call.body(SET_QUANTITY)
    return Json(call.services.shopping.set_item(call.user["id"], parse(Id(), id), parse(Id(), product_id), body["quantity"]))


@router.post("/lists/{id}/optimise")
def optimise_list(call: SignedIn, id: str) -> Response:
    body = call.body(SETTINGS)
    return Json(call.services.shopping.optimise_list(call.user["id"], parse(Id(), id), body))


@router.post("/optimise")
def optimise(call: Public) -> Response:
    """Works without an account. Nothing is saved."""
    body = call.body(OPTIMISE)
    call.limit(f"optimise:{call.ip}", 60, 60)
    return Json(call.services.shopping.optimise(**body))


@router.post("/extension/pair")
def pair(call: Public) -> Response:
    body = call.body(PAIR)
    call.limit(f"pair:{call.ip}", 10, 15 * 60)
    return Json({"token": call.services.auth.pair_extension(body["code"])})


@router.get("/extension/plans")
def plans(call: Extension) -> Response:
    return Json({"plans": call.services.shopping.plans(call.user["id"])})


@router.post("/extension/transfers")
def transfer(call: Extension) -> Response:
    body = call.body(TRANSFER)
    return Json(call.services.shopping.record_transfer(call.user["id"], body["planId"], body["storeId"], body["items"]), 201)


@router.delete("/extension/session")
def unpair(call: Extension) -> Response:
    call.services.auth.unpair(call.extension_token_hash)
    return nothing()
