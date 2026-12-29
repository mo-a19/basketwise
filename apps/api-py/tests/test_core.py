"""Moved from packages/core/test/core.test.ts."""
import pytest

from basketwise_api.core import (
    check_digit, compare_sizes, format_pence, line_cost, match_items, normalise_gtin, parse_size, unit_price,
)


def item(name, **over):
    return {"name": name, "brand": None, "ownLabel": False, "gtin": None, "size": parse_size(name), "category": "x", **over}


class TestParseSize:
    @pytest.mark.parametrize("text,amount,unit,count", [
        ("Heinz Beanz 415g", 415, "g", 1),
        ("Heinz Beanz 4 x 415g", 1660, "g", 4),
        ("Heinz Beanz 4x415g", 1660, "g", 4),
        ("Milk 2.272L (4 pints)", 2272, "ml", 1),
        ("Milk 4 pints", 2273.04, "ml", 1),
        ("Milk 4 Pints 2.272L", 2272, "ml", 1),
        ("Rice 1kg", 1000, "g", 1),
        ("Wine 75cl", 750, "ml", 1),
        ("Free Range Eggs 12 Pack", 12, "each", 12),
        ("Toilet Tissue 9 rolls", 9, "each", 9),
        ("Flour 1,500g", 1500, "g", 1),
    ])
    def test_reads(self, text, amount, unit, count):
        assert parse_size(text) == {"amount": amount, "unit": unit, "count": count}

    def test_returns_none_when_there_is_no_size(self):
        assert parse_size("Loose Bananas") is None
        assert parse_size("Nothing 0g") is None

    def test_compares_sizes(self):
        assert compare_sizes(parse_size("4 pints"), parse_size("2.272L")) == "same"
        assert compare_sizes(parse_size("4 x 415g"), parse_size("1660g")) == "different"
        assert compare_sizes(parse_size("500g"), parse_size("500ml")) == "different"
        assert compare_sizes(None, parse_size("500g")) == "unknown"

    def test_works_out_unit_prices(self):
        assert unit_price(140, parse_size("400g")) == {"pence": 350, "per": "kg"}
        assert unit_price(300, parse_size("12 pack")) == {"pence": 25, "per": "each"}
        assert unit_price(300, None) is None


class TestNormaliseGtin:
    def test_accepts_valid_codes_and_pads_them(self):
        assert normalise_gtin("5000157024671") == "05000157024671"
        assert check_digit("500015702467") == 1

    def test_treats_upc_a_and_its_ean_13_form_as_the_same_code(self):
        assert normalise_gtin("036000291452") == normalise_gtin("0036000291452") is not None

    @pytest.mark.parametrize("code", ["5000157024672", "123", "abc", "", "0000000000000"])
    def test_rejects(self, code):
        assert normalise_gtin(code) is None

    def test_rejects_store_internal_codes(self):
        body = "200000000001"
        assert normalise_gtin(f"{body}{check_digit(body)}") is None


class TestMatchItems:
    gtin = "05000157024671"

    def test_accepts_the_same_barcode(self):
        r = match_items(item("Heinz Beanz 415g", gtin=self.gtin), item("Heinz Baked Beans in Tomato Sauce 415g", gtin=self.gtin))
        assert (r["tier"], r["decision"], r["confidence"]) == ("exact", "accept", 1)

    def test_sends_a_barcode_match_with_clashing_sizes_to_review(self):
        assert match_items(item("Heinz Beanz 415g", gtin=self.gtin), item("Heinz Beanz 4x415g", gtin=self.gtin))["decision"] == "review"

    def test_accepts_same_brand_same_size_same_words(self):
        r = match_items(item("Warburtons Toastie White Bread 800g", brand="Warburtons"), item("Warburtons White Toastie Bread 800g", brand="WARBURTONS"))
        assert (r["tier"], r["decision"]) == ("exact", "accept")

    def test_never_makes_different_brands_exact_or_equivalent(self):
        r = match_items(item("Heinz Baked Beans 415g", brand="Heinz"), item("Branston Baked Beans 415g", brand="Branston"))
        assert (r["tier"], r["decision"]) == ("similar", "reject")

    def test_does_not_mix_a_brand_with_an_own_label(self):
        r = match_items(item("Cathedral City Mature Cheddar 350g", brand="Cathedral City"), item("Tesco Mature Cheddar 350g", brand="Tesco", ownLabel=True))
        assert r["tier"] in ("similar", "none")

    def test_treats_matching_own_label_goods_as_equivalent_not_exact(self):
        r = match_items(
            item("Tesco British Semi Skimmed Milk 2.272L, 4 Pints", brand="Tesco", ownLabel=True),
            item("Sainsbury's British Semi Skimmed Milk 2.27L (4 pint)", brand="Sainsbury's", ownLabel=True),
        )
        assert (r["tier"], r["decision"]) == ("equivalent", "accept")

    @pytest.mark.parametrize("a,b", [
        ("Tesco Semi Skimmed Milk 2L", "Sainsburys Whole Milk 2L"),
        ("Tesco Semi Skimmed Milk 2L", "Sainsburys Skimmed Milk 2L"),
        ("Tesco Unsalted Butter 250g", "Sainsburys Salted Butter 250g"),
        ("Tesco Organic Whole Milk 2L", "Sainsburys Whole Milk 2L"),
        ("Tesco Baked Beans 400g", "Sainsburys Baked Beans No Added Sugar 400g"),
    ])
    def test_does_not_equate(self, a, b):
        r = match_items(item(a, ownLabel=True, brand="Tesco"), item(b, ownLabel=True, brand="Sainsburys"))
        assert r["tier"] in ("similar", "none")

    def test_does_not_equate_different_pack_sizes(self):
        assert match_items(item("Heinz Baked Beans 415g", brand="Heinz"), item("Heinz Baked Beans 200g", brand="Heinz"))["tier"] == "similar"

    def test_sends_same_brand_with_two_different_barcodes_to_review(self):
        r = match_items(item("Heinz Baked Beans 415g", brand="Heinz", gtin=self.gtin), item("Heinz Baked Beans 415g", brand="Heinz", gtin="05000157076410"))
        assert r["decision"] == "review"

    def test_gives_the_same_answer_in_either_direction(self):
        a = item("Heinz Tomato Ketchup 460g", brand="Heinz")
        b = item("Heinz Top Down Tomato Ketchup 460g", brand="Heinz")
        assert match_items(a, b) == match_items(b, a)


class TestLineCost:
    two = {"kind": "multibuy", "quantity": 2, "totalPence": 400, "loyaltyOnly": False, "label": "2 for £4"}
    club = {"kind": "price", "pricePence": 200, "loyaltyOnly": True, "label": "Clubcard £2"}

    def test_applies_a_multibuy_and_leaves_the_odd_one_at_full_price(self):
        assert line_cost(260, 3, [self.two], False) == {"totalPence": 660, "shelfPence": 780, "applied": ["2 for £4"]}

    def test_ignores_loyalty_offers_without_the_card(self):
        assert line_cost(260, 2, [self.club], False)["totalPence"] == 520
        assert line_cost(260, 2, [self.club], True)["totalPence"] == 400

    def test_mixes_bundle_sizes_when_that_is_cheapest(self):
        three = {"kind": "multibuy", "quantity": 3, "totalPence": 540, "loyaltyOnly": False, "label": "3 for £5.40"}
        # Two threes (1080) beats three twos (1200); for five, a two and a three (940).
        assert line_cost(260, 6, [self.two, three], False)["totalPence"] == 1080
        assert line_cost(260, 5, [self.two, three], False)["totalPence"] == 940

    def test_ignores_an_offer_that_is_worse_than_the_shelf_price(self):
        assert line_cost(150, 2, [self.two], False) == {"totalPence": 300, "shelfPence": 300, "applied": []}

    def test_formats_money(self):
        assert format_pence(1234) == "£12.34"
        assert format_pence(-5) == "-£0.05"
