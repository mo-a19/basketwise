import unittest
from datetime import datetime, timezone

from pricefeed.clean import BadValue, Size, check_digit, clean_name, parse_barcode, parse_checked, parse_offer, parse_price, parse_size, parse_stock


class Names(unittest.TestCase):
    def test_tidies_shop_shorthand(self):
        for raw, want in {
            "HEINZ BEANZ IN TOMATO SAUCE 4X415G": "Heinz Beans in Tomato Sauce 4 x 415g",
            "TESCO BRITISH S/SKIM MILK 2.272LTR": "Tesco British Semi Skimmed Milk 2.272L",
            "Kellogg&#39;s  Corn Flakes 500 g": "Kellogg's Corn Flakes 500g",
            "MCVITIE'S DIGESTIVES 360GM *NEW*": "Mcvitie's Digestives 360g",
            "Tea Bags x160": "Tea Bags 160 Pack",
            "Bagels 5pk": "Bagels 5 Pack",
            "Coca-Cola Zero Sugar 2 Litre": "Coca-Cola Zero Sugar 2L",
            "Müller Corner 6 × 124g": "Müller Corner 6 x 124g",
        }.items():
            with self.subTest(raw):
                self.assertEqual(clean_name(raw), want)

    def test_cleaning_twice_changes_nothing(self):
        once = clean_name("CADBURY DAIRY MILK CHOC BAR 180G")
        self.assertEqual(clean_name(once), once)

    def test_empty_name_is_refused(self):
        for raw in ("", "  ", "*NEW*"):
            with self.assertRaises(BadValue):
                clean_name(raw)


class Sizes(unittest.TestCase):
    def test_reads_sizes(self):
        for name, want in {
            "Beans 415g": Size(415, "g"),
            "Beans 4 x 415g": Size(1660, "g", 4),
            "Milk 2.272L": Size(2272, "ml"),
            "Rice 1kg": Size(1000, "g"),
            "Eggs 12 Pack": Size(12, "each", 12),
            "Tissue 9 Rolls": Size(9, "each", 9),
            "Plain Flour": None,
        }.items():
            with self.subTest(name):
                self.assertEqual(parse_size(name), want)

    def test_a_multipack_is_not_one_big_pack(self):
        self.assertFalse(parse_size("Beans 4 x 415g").same_as(parse_size("Beans 1660g")))


class Prices(unittest.TestCase):
    def test_reads_prices(self):
        for raw, unit, want in [("£1.40", "pounds", 140), ("1.4", "pounds", 140), ("90p", "pounds", 90), ("165", "pence", 165), ("£1.65", "pence", 165), ("£1.10", "pounds", 110), ("£1,000", "pounds", 100_000)]:
            with self.subTest(raw):
                self.assertEqual(parse_price(raw, unit), want)

    def test_refuses_anything_doubtful(self):
        for raw in ("", "free", "-1", "0", "1,40", "£1.405", "NaN", "Infinity", "1e2", "£99999"):
            with self.subTest(raw), self.assertRaises(BadValue):
                parse_price(raw)


class Barcodes(unittest.TestCase):
    def test_check_digit(self):
        self.assertEqual(check_digit("400638133393"), 1)

    def test_accepts_a_real_barcode(self):
        self.assertEqual(parse_barcode(" '4006381333931"), ("4006381333931", None))

    def test_drops_bad_ones_and_says_why(self):
        for raw, why in {"5.00012E+12": "spreadsheet", "4006381333932": "check digit", "123": "length", "0000000000000": "length", "2000000000008": "internal"}.items():
            with self.subTest(raw):
                code, problem = parse_barcode(raw)
                self.assertIsNone(code)
                self.assertIn(why, problem)


class Offers(unittest.TestCase):
    def test_reads_offers(self):
        for raw, want in {
            "Any 3 for £3.50": {"kind": "multibuy", "quantity": 3, "pence": 350, "label": "3 for £3.50"},
            "3 for 2": {"kind": "multibuy", "quantity": 3, "pence": 280, "label": "3 for £2.80"},
            "Buy one get one free": {"kind": "multibuy", "quantity": 2, "pence": 140, "label": "2 for £1.40"},
            "Clubcard Price £1": {"kind": "price", "pence": 100, "label": "Clubcard Price £1.00", "loyalty_only": True},
            "Clubcard Price 95p": {"kind": "price", "pence": 95, "label": "Clubcard Price £0.95", "loyalty_only": True},
            "2 for £2 with Nectar": {"kind": "multibuy", "quantity": 2, "pence": 200, "label": "2 for £2.00 with Nectar", "loyalty_only": True},
        }.items():
            with self.subTest(raw):
                self.assertEqual(parse_offer(raw, 140), (want, None))

    def test_reports_offers_it_cannot_use(self):
        for raw in ("Extra points", "3 for £9", "Nectar Price £2", "2 for 3", "3 for £1.505"):
            with self.subTest(raw):
                offer, problem = parse_offer(raw, 140)
                self.assertIsNone(offer)
                self.assertTrue(problem)


class StockAndDates(unittest.TestCase):
    def test_stock(self):
        self.assertTrue(parse_stock("In Stock"))
        self.assertTrue(parse_stock(None))
        self.assertFalse(parse_stock("OOS"))
        with self.assertRaises(BadValue):
            parse_stock("maybe")

    def test_dates_become_utc(self):
        want = datetime(2026, 12, 27, 5, 45, tzinfo=timezone.utc)
        self.assertEqual(parse_checked("27/12/2026 05:45", "%d/%m/%Y %H:%M"), want)
        self.assertEqual(parse_checked("2026-12-27T06:45:00+01:00", None), want)
        with self.assertRaises(BadValue):
            parse_checked("yesterday", None)
