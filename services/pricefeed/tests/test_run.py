import contextlib
import io
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from pricefeed.cli import main, run
from pricefeed.feed import ConfigError

SAMPLES = Path(__file__).parent.parent / "samples"
NOW = datetime(2026, 12, 28, tzinfo=timezone.utc)


class Samples(unittest.TestCase):
    def test_the_committed_results_are_up_to_date(self):
        """The app's own tests read samples/clean, so it must match what this code writes."""
        with tempfile.TemporaryDirectory() as tmp:
            report = run(SAMPLES / "shops.json", Path(tmp), NOW)
            for want in (SAMPLES / "clean").iterdir():
                with self.subTest(want.name):
                    self.assertEqual((Path(tmp) / want.name).read_text("utf-8"), want.read_text("utf-8"))
        self.assertEqual(report["matched"], 18)
        self.assertEqual(report["to_review"], 1)
        self.assertEqual(report["barcodes_shared"], 7)


class Files(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def shop(self, *rows, **settings):
        (self.dir / "a.csv").write_text("\n".join(["id,name,price,when,brand", *rows]), "utf-8")
        columns = {"id": "id", "name": "name", "price": "price", "checked_at": "when", "brand": "brand"}
        (self.dir / "shops.json").write_text(json.dumps({"shops": {"a": {"file": "a.csv", "columns": columns, **settings}}}), "utf-8")
        return self.dir / "shops.json"

    def rows(self):
        return [json.loads(x) for x in (self.dir / "out/a.ndjson").read_text("utf-8").splitlines()]

    def test_the_newer_of_two_rows_wins_in_either_order(self):
        old, new = "1,Beans 415g,£1,2026-12-01,Heinz", "1,Beans 415g,£2,2026-12-02,Heinz"
        for order in ([old, new], [new, old]):
            run(self.shop(*order), self.dir / "out", NOW)
            self.assertEqual([r["price_pence"] for r in self.rows()], [200])

    def test_a_broken_file_never_replaces_a_good_one(self):
        run(self.shop("1,Beans 415g,£1,2026-12-01,Heinz"), self.dir / "out", NOW)
        with self.assertRaises(ConfigError):
            run(self.shop("1,Beans 415g,,2026-12-01,Heinz", "2,Peas 415g,£1,2026-12-01,Heinz"), self.dir / "out", NOW)
        with self.assertRaises(ConfigError):
            run(self.shop(), self.dir / "out", NOW)
        self.assertEqual(self.rows()[0]["price_pence"], 100)

    def test_a_price_from_the_future_is_dropped(self):
        run(self.shop("1,Beans 415g,£1,2026-12-30,Heinz", "2,Peas 415g,£1,2026-12-01,Heinz"), self.dir / "out", NOW, max_dropped=0.5)
        self.assertEqual([r["id"] for r in self.rows()], ["2"])

    def test_formulas_are_not_passed_to_a_spreadsheet(self):
        run(self.shop("=1+1,Beans 415g,,2026-12-01,Heinz", "2,Peas 415g,£1,2026-12-01,Heinz"), self.dir / "out", NOW, max_dropped=0.5)
        self.assertIn("'=1+1", (self.dir / "out/problems.csv").read_text("utf-8"))

    def test_mistakes_in_the_settings_are_explained(self):
        for settings, want in [({"file": "nope.csv"}, "nope.csv"), ({"columns": {"id": "id"}}, "say which column"), ({"delimiter": ";"}, "has no column")]:
            err = io.StringIO()
            with self.subTest(settings), contextlib.redirect_stderr(err):
                self.assertEqual(main([str(self.shop("1,Beans 415g,£1,2026-12-01,Heinz", **settings)), "--out", str(self.dir / "out")]), 1)
                self.assertIn(want, err.getvalue())
