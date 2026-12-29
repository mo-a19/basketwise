from fastapi import APIRouter, Response

from ..validate import Fields, Id, Number, OneOf, Text, parse
from ..web import Json, Public

SEARCH = Fields(
    q=Text(trim=True, max=100).default(""),
    category=Text(max=60).optional(),
    sort=OneOf("relevance", "price", "unit_price", "name").default("relevance"),
    page=Number(coerce=True, integer=True, min=1, max=500).default(1),
    perPage=Number(coerce=True, integer=True, min=1, max=50).default(24),
)

router = APIRouter()


@router.get("/health")
def health() -> Response:
    """For the host and the website to see that the API is awake. Open to anyone, so it says nothing else."""
    return Json({"status": "ok"})


@router.get("/catalogue")
def catalogue_info(call: Public) -> Response:
    """Everything the site needs once: stores, categories, and whether prices are invented."""
    env, catalogue = call.services.env, call.services.catalogue
    return Json({
        "stores": catalogue.stores(), "categories": catalogue.categories(), "demo": env.CATALOGUE_SOURCE == "demo",
        "aiList": env.ANTHROPIC_API_KEY != "", "staleAfterHours": env.PRICE_STALE_HOURS,
    })


@router.get("/products")
def search(call: Public) -> Response:
    return Json(call.services.catalogue.search(**call.query(SEARCH)))


@router.get("/products/{id}")
def product(call: Public, id: str) -> Response:
    return Json(call.services.catalogue.product(parse(Id(), id)))
