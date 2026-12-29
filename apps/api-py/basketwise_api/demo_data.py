"""
DEMO DATA. Every price, barcode and offer here is invented for development.
Production refuses to start with this source (see env.py).
"""
from collections.abc import Iterator
from typing import Any

from .adapters import Listing
from .core import check_digit, format_pence, normalise_gtin, parse_size
from .js import now

OWN_LABEL = {"tesco": "Tesco", "sainsburys": "Sainsbury's"}
Row = dict[str, Any]


def club(pence: int) -> Row:
    return {"kind": "price", "pricePence": pence, "loyaltyOnly": True, "label": f"Clubcard Price {format_pence(pence)}"}


def nectar(pence: int) -> Row:
    return {"kind": "price", "pricePence": pence, "loyaltyOnly": True, "label": f"Nectar Price {format_pence(pence)}"}


def multi(quantity: int, pence: int) -> Row:
    return {"kind": "multibuy", "quantity": quantity, "totalPence": pence, "loyaltyOnly": False, "label": f"{quantity} for {format_pence(pence)}"}


def row(category: str, brand: str | None, what: str, tesco: int | None, sainsburys: int | None, t: Row = {}, s: Row = {}) -> Row:
    """One product and its price at each supermarket. No brand means the supermarket's own label, and no price means not sold."""
    sides = [("tesco", tesco, t), ("sainsburys", sainsburys, s)]
    return {"category": category, "brand": brand} | {
        store: {"name": f"{brand or OWN_LABEL[store]} {what}", "price": price, **extra} for store, price, extra in sides if price is not None
    }


ROWS: list[Row] = [
    row("dairy-eggs", None, "British Semi Skimmed Milk 2.272L", 165, 165),
    row("dairy-eggs", None, "British Whole Milk 2.272L", 165, 170),
    row("dairy-eggs", None, "British Skimmed Milk 1.136L", 120, 115),
    row("dairy-eggs", None, "Free Range Medium Eggs 12 Pack", 315, 299),
    row("dairy-eggs", None, "Mature Cheddar Cheese 400g", 349, 365),
    row("dairy-eggs", None, "Salted Butter 250g", 199, 189),
    row("dairy-eggs", "Lurpak", "Slightly Salted Spreadable 500g", 475, 500, t={"offers": [club(375)]}),
    row("dairy-eggs", "Cathedral City", "Mature Cheddar 350g", 425, 400, s={"offers": [nectar(300)]}),
    row("dairy-eggs", "Müller", "Corner Strawberry Yogurt 6 x 124g", 350, 325),
    row("bakery", None, "Medium Sliced White Bread 800g", 75, 75),
    row("bakery", None, "Plain Bagels 5 Pack", 110, 125),
    row("bakery", "Warburtons", "Toastie Thick Sliced White Bread 800g", 145, 140),
    # Same product, worded differently and without a barcode on one side.
    {
        "category": "bakery", "brand": "Hovis",
        "tesco": {"name": "Hovis Wholemeal Medium Bread 800g", "price": 140},
        "sainsburys": {"name": "Hovis Medium Wholemeal Bread 800g", "price": 135, "noGtin": True},
    },
    row("fruit-vegetables", None, "Bananas 5 Pack", 90, 85),
    row("fruit-vegetables", None, "Royal Gala Apples 6 Pack", 165, 175),
    row("fruit-vegetables", None, "Cherry Tomatoes 330g", 95, 99),
    row("fruit-vegetables", None, "Broccoli 350g", 82, 80),
    row("fruit-vegetables", None, "British Carrots 1kg", 69, 65),
    row("fruit-vegetables", None, "Maris Piper Potatoes 2kg", 175, 180),
    row("meat-fish", None, "British Chicken Breast Fillets 650g", 485, 499),
    row("meat-fish", None, "Lean Beef Steak Mince 500g", 449, 435),
    row("meat-fish", None, "Smoked Back Bacon 300g", 235, 240),
    row("meat-fish", "Richmond", "Thick Pork Sausages 410g", 300, 275, t={"offers": [club(225)]}),
    row("food-cupboard", "Heinz", "Baked Beans in Tomato Sauce 415g", 140, 130),
    row("food-cupboard", "Heinz", "Baked Beans in Tomato Sauce 4 x 415g", 410, 430, t={"offers": [club(330)]}),
    row("food-cupboard", "Branston", "Baked Beans in Tomato Sauce 410g", 95, 100, t={"offers": [multi(3, 240)]}),
    row("food-cupboard", None, "Baked Beans in Tomato Sauce 400g", 42, 45),
    row("food-cupboard", None, "Penne Pasta 500g", 75, 75),
    row("food-cupboard", None, "Basmati Rice 1kg", 185, 195),
    row("food-cupboard", None, "Chopped Tomatoes 400g", 47, 45),
    row("food-cupboard", None, "Plain Flour 1.5kg", 85, 80),
    row("food-cupboard", "Kellogg's", "Corn Flakes 500g", 260, 250, s={"offers": [multi(2, 400)]}),
    row("food-cupboard", "Weetabix", "Cereal 24 Pack", 325, 335),
    row("food-cupboard", "Napolina", "Olive Oil 500ml", 650, 625, t={"offers": [club(500)]}),
    # Close wording and no barcodes: should land in the review queue.
    {
        "category": "food-cupboard", "brand": "Heinz",
        "tesco": {"name": "Heinz Tomato Ketchup 460g", "price": 330, "noGtin": True},
        "sainsburys": {"name": "Heinz Squeezy Tomato Ketchup 460g", "price": 315, "noGtin": True},
    },
    row("frozen", "Birds Eye", "Garden Peas 800g", 300, 290, s={"offers": [nectar(220)]}),
    row("frozen", "McCain", "Home Chips Straight Cut 1.4kg", 425, 450),
    row("frozen", None, "Fish Fingers 10 Pack", 160, 155),
    row("snacks-treats", "Cadbury", "Dairy Milk Chocolate Bar 180g", 275, 275, t={"offers": [multi(2, 400)]}),
    row("snacks-treats", "Walkers", "Ready Salted Crisps 6 x 25g", 215, 225, s={"offers": [nectar(165)]}),
    row("snacks-treats", "McVitie's", "Digestive Biscuits 360g", 185, 180),
    row("drinks", "Yorkshire Tea", "Tea Bags 160 Pack", 575, 550, t={"offers": [club(450)]}),
    row("drinks", "Nescafé", "Gold Blend Instant Coffee 200g", 850, 800, s={"unavailable": True}),
    row("drinks", "Coca-Cola", "Zero Sugar 2L", 215, 210, t={"offers": [multi(2, 350)]}),
    row("drinks", None, "Smooth Orange Juice 1L", 145, 140),
    row("household", "Fairy", "Original Washing Up Liquid 654ml", 220, 200),
    row("household", "Andrex", "Classic Clean Toilet Tissue 9 Rolls", 625, 650, t={"offers": [club(500)]}),
    row("household", "Persil", "Bio Laundry Capsules 38 Pack", 1100, 1050, s={"offers": [nectar(800)]}),
    row("health-beauty", "Colgate", "Total Original Toothpaste 125ml", 450, 400),
    row("pets", "Felix", "As Good As It Looks Cat Food 12 x 85g", 525, 500, t={"offers": [club(425)]}),
    # Sold at one supermarket only.
    row("snacks-treats", "Tyrrells", "Lightly Sea Salted Crisps 150g", 240, None),
    row("food-cupboard", None, "Wholemeal Fusilli Pasta 500g", None, 90),
]


def _gtin(index: int) -> str:
    """Intended to stay clear of real product codes: 199 is not a prefix we have seen issued."""
    body = f"199{index:09d}"
    return f"{body}{check_digit(body)}"


class DemoAdapter:
    source = "demo"

    def __init__(self, store_id: str):
        self.store_id = store_id

    def fetch_listings(self) -> Iterator[Listing]:
        for i, r in enumerate(ROWS, 1):
            side = r.get(self.store_id)
            if not side:
                continue
            yield {
                "externalId": f"demo-{i}",
                "name": side["name"],
                "brand": r["brand"] or OWN_LABEL[self.store_id],
                "ownLabel": r["brand"] is None,
                "gtin": normalise_gtin(_gtin(i)) if r["brand"] and not side.get("noGtin") else None,
                "size": parse_size(side["name"]),
                "categoryId": r["category"],
                "url": None,
                "imageUrl": None,
                "pricePence": side["price"],
                "available": not side.get("unavailable"),
                "priceCheckedAt": now(),
                "promotions": side.get("offers", []),
            }
