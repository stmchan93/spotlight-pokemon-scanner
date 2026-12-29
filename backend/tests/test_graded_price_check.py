from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import graded_price_check as check  # noqa: E402
import grading_analysis  # noqa: E402
from catalog_tools import apply_schema, connect  # noqa: E402

NOW = datetime(2026, 12, 29, tzinfo=timezone.utc)
KEEP, HIDE = (check.KEEP, None), (check.HIDE, None)


def sale(days: int, price: float) -> dict:
    return {"soldAt": (NOW - timedelta(days=days)).strftime("%Y/%m/%d"), "price": price, "currencyCode": "USD"}


def jump(before: float) -> check.Jump:
    return check.Jump(before, "2026-12-01")


class FindJumpTests(unittest.TestCase):
    def series(self, *prices: float) -> list[tuple[str, float]]:
        return [(f"2026-12-{day:02d}", price) for day, price in enumerate(prices, 1)]

    def test_finds_the_day_it_moved(self) -> None:
        self.assertEqual(check.find_jump(self.series(100, 100, 100, 400, 410), 410), check.Jump(100.0, "2026-12-04"))

    def test_one_odd_day_is_not_a_jump(self) -> None:
        for odd in (95, 2000):
            self.assertIsNone(check.find_jump(self.series(300, 300, 300, odd, 300, 305), 305))

    def test_too_little_history_says_nothing(self) -> None:
        self.assertIsNone(check.find_jump(self.series(100, 400), 400))
        self.assertIsNone(check.find_jump([], 400))


class JudgeTests(unittest.TestCase):
    def test_cases(self) -> None:
        cases = {
            "no jump, odd sale": (3411.55, None, [sale(75, 9999)], {}, KEEP),
            "Vulpix: real sales": (4865.32, jump(412), [sale(9, 4152), sale(23, 9000)], {}, KEEP),
            "Mismagius: old sale near it": (13708.15, jump(2608), [sale(255, 8211), sale(534, 2608)], {}, KEEP),
            "Lugia: no sales": (221427.81, jump(8786), [], {}, HIDE),
            "crowded page": (221427.81, jump(8786), [], {"page_full": True}, KEEP),
            "crowded page, one old sale": (400, jump(100), [sale(200, 100)], {"page_full": True}, KEEP),
            "Base Set 2 Charizard": (550.96, jump(51000), [sale(89, 1000), sale(316, 19999)], {"nine_price": 1785.8}, HIDE),
            "fell below its 9, sales agree": (300, jump(1000), [sale(3, 300), sale(9, 310)], {"nine_price": 320}, KEEP),
            "sales disagree": (5000, jump(400), [sale(3, 420), sale(9, 400), sale(12, 390), sale(50, 9999)], {}, (check.SOLD, 400)),
            "one odd listing": (209636, jump(28172), [sale(43, 130.29), sale(202, 121100)], {"nine_price": 9000}, HIDE),
            "one sale near the old level": (139198, jump(3879), [sale(87, 10000)], {}, (check.SOLD, 10000)),
            "sales under its own 9": (5000, jump(400), [sale(3, 420), sale(9, 400)], {"nine_price": 900}, HIDE),
            "a fall with no sales": (120, jump(1000), [], {}, KEEP),
            "cheap card": (30, jump(5), [], {}, KEEP),
        }
        for name, (price, moved, sales, kwargs, expected) in cases.items():
            with self.subTest(name):
                self.assertEqual(check.judge(price, jump=moved, sales=sales, now=NOW, **kwargs), expected)


class PrintingTests(unittest.TestCase):
    def test_spellings_and_unknown_printings(self) -> None:
        series = {"firsteditionholofoil": [("2026-12-29", 110.0)], "unlimitedholofoil": [("2026-12-29", 11.0)]}
        for name in ("1st Edition Holofoil", "First Edition Holofoil", "firstEditionHolofoil"):
            self.assertEqual(check.pick_printing(series, name, 1.0), "firsteditionholofoil")
        self.assertEqual(check.pick_printing(series, None, 11.0), "unlimitedholofoil")
        self.assertIsNone(check.pick_printing(series, None, 50.0))
        self.assertIsNone(check.pick_printing(series, "Holofoil", 11.0))


class JobTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.conn = connect(Path(self.tmp.name) / "t.sqlite")
        apply_schema(self.conn, Path(__file__).resolve().parents[1] / "schema.sql")
        self.conn.execute("PRAGMA foreign_keys = OFF")
        from server import _apply_price_history_cells_schema_patch
        _apply_price_history_cells_schema_patch(self.conn)

    def tearDown(self) -> None:
        self.conn.close()
        self.tmp.cleanup()

    def day(self, days_ago: int) -> str:
        return (datetime.now(timezone.utc) - timedelta(days=days_ago)).date().isoformat()

    def cell(self, card: str, days_ago: int, price: float, lane: str = "graded") -> None:
        self.conn.execute(
            "INSERT INTO card_price_history_cell (card_id, provider, price_date, lane, cell_key, variant_key, grader, "
            "grade, currency_code, market, updated_at) VALUES (?,'scrydex',?,?,?,'holofoil','PSA','10','USD',?,'x')",
            (card, self.day(days_ago), lane, lane, price),
        )

    def comps(self, card: str, days_ago: int) -> None:
        stamp = (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()
        self.conn.execute(
            "INSERT OR REPLACE INTO slab_recent_sales_cache (card_id, grader, grade, source, status, fetched_at, "
            "created_at, updated_at) VALUES (?,'PSA','10','ebay','available',?,?,?)", (card, stamp, stamp, stamp),
        )

    def history(self, card: str, before: float, after: float, *, jumped_days_ago: int, newest: int = 0) -> None:
        for days_ago in range(20, newest - 1, -1):
            self.cell(card, days_ago, after if days_ago <= jumped_days_ago else before)

    def test_recent_jumps_without_comps_from_since_then(self) -> None:
        self.history("a", 100, 400, jumped_days_ago=0)
        self.history("b", 100, 900, jumped_days_ago=0)
        self.history("small", 100, 110, jumped_days_ago=0)
        self.history("cheap", 5, 50, jumped_days_ago=0)
        self.history("checked", 100, 800, jumped_days_ago=2)
        self.history("missed", 100, 700, jumped_days_ago=3)  # over the cap or failed on the day
        self.history("late", 100, 600, jumped_days_ago=1, newest=1)  # its game missed today's sync
        self.comps("b", 1)  # a day old, but from before the jump
        self.comps("checked", 1)
        self.assertEqual([t[0] for t in check.lookup_targets(self.conn)], ["b", "missed", "late", "a"])
        self.assertEqual([t[0] for t in check.lookup_targets(self.conn, cap=1)], ["b"])
        self.assertEqual(check.lookup_targets(self.conn, cap=0), [])

    def test_an_earlier_jump_is_looked_up_again_before_its_comps_go_stale(self) -> None:
        for days_ago in range(20, -1, -1):
            self.cell("old", days_ago, 100 if days_ago > 10 else 900)
            self.cell("steady", days_ago, 900)
        self.comps("old", 9)
        self.comps("steady", 9)
        self.assertEqual([t[0] for t in check.lookup_targets(self.conn)], ["old"])

    def test_the_cap_covers_the_whole_day(self) -> None:
        self.assertEqual(check.lookups_left_today(self.conn), check.DAILY_LOOKUP_CAP)
        for _ in range(3):
            check.count_lookup(self.conn)
        self.assertEqual(check.lookups_left_today(self.conn), check.DAILY_LOOKUP_CAP - 3)


class ThinPriceTests(unittest.TestCase):
    def test_single_points_and_inverted_tens(self) -> None:
        prices = {"PSA": {"10": 50.0, "9": 90.0}, "CGC": {"10": 80.0, "9": 40.0}, "BGS": {"9": 10.0}}
        self.assertEqual(
            grading_analysis.thin_prices(prices, {("CGC", "9"): {40.0}}), {("PSA", "10"), ("CGC", "9")}
        )


if __name__ == "__main__":
    unittest.main()
