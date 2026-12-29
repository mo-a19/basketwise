import unittest

from pricefeed.clean import parse_size
from pricefeed.match import Item, match


def item(shop, id, name, brand="Heinz", barcode=None, own=False, category="food-cupboard"):
    return Item(shop, id, name, brand, own, barcode, parse_size(name), category)


def one(a, b):
    found = match([a], [b])
    return found[0] if found else None


class Matching(unittest.TestCase):
    def test_same_barcode(self):
        m = one(item("t", "1", "Heinz Beanz 415g", barcode="4006381333931"), item("s", "1", "Baked Beans 415g", barcode="4006381333931"))
        self.assertEqual((m.kind, m.accepted), ("barcode", True))

    def test_same_barcode_but_another_size_needs_a_person(self):
        m = one(item("t", "1", "Heinz Beans 415g", barcode="4006381333931"), item("s", "1", "Heinz Beans 200g", barcode="4006381333931"))
        self.assertFalse(m.accepted)

    def test_word_order_and_typos(self):
        self.assertTrue(one(item("t", "1", "Hovis Wholemeal Medium Bread 800g", "Hovis"), item("s", "1", "Hovis Medium Wholemeal Bread 800g", "Hovis")).accepted)
        self.assertTrue(one(item("t", "1", "Heinz Tomato Ketchup 460g"), item("s", "1", "Heinz Tomatoe Ketchup 460g")).accepted)

    def test_different_products_never_pair(self):
        for a, b in [
            ("Milk Whole 1L", "Milk Skimmed 1L"), ("Milk Skimmed 1L", "Milk Semi Skimmed 1L"), ("Beans 415g", "Beans 4 x 415g"), ("Beans 415g", "Beans 200g"),
            ("Cheddar Mild 350g", "Cheddar Mature 350g"), ("Butter Salted 250g", "Butter Unsalted 250g"), ("Whole Milk 1L", "Organic Whole Milk 1L"), ("Tomato Soup 400g", "Baked Beans 400g"),
        ]:  # fmt: skip
            with self.subTest(a=a, b=b):
                self.assertIsNone(one(item("t", "1", a), item("s", "1", b)))

    def test_brands_and_own_label_stay_apart(self):
        self.assertIsNone(one(item("t", "1", "Heinz Beans 400g"), item("s", "1", "Branston Beans 400g", "Branston")))
        self.assertIsNone(one(item("t", "1", "Tesco Beans 400g", "Tesco", own=True), item("s", "1", "Heinz Beans 400g")))
        self.assertEqual(one(item("t", "1", "Tesco Beans 400g", "Tesco", own=True), item("s", "1", "Sainsbury's Beans 400g", "Sainsbury's", own=True)).kind, "own_label")
        self.assertIsNone(one(item("t", "1", "Beans 400g", None), item("s", "1", "Beans 400g", None)))

    def test_doubt_goes_to_review(self):
        self.assertFalse(one(item("t", "1", "Heinz Beans 415g"), item("s", "1", "Heinz Beans")).accepted)
        self.assertFalse(one(item("t", "1", "Heinz Beans 415g", barcode="4006381333931"), item("s", "1", "Heinz Beans 415g", barcode="96385074")).accepted)

    def test_each_product_is_used_once_and_a_tie_is_not_guessed(self):
        found = match([item("t", "1", "Heinz Beans 415g")], [item("s", "1", "Heinz Beans 415g"), item("s", "2", "Heinz Beans 415g")])
        self.assertEqual(len(found), 1)
        self.assertFalse(found[0].accepted)

    def test_sizes_either_side_of_a_group_edge_still_meet(self):
        for grams in range(90, 1200, 7):
            m = one(item("t", "1", f"Heinz Beans {grams}g"), item("s", "1", f"Heinz Beans {grams * 1.009:.2f}g"))
            self.assertTrue(m and m.accepted, grams)
