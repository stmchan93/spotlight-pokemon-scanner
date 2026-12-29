from __future__ import annotations

import sqlite3
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import graded_price_check as check  # noqa: E402
import grading_analysis  # noqa: E402

NOW = datetime(2026, 12, 29, tzinfo=timezone.utc)


def sale(days: int, price: float) -> dict:
    return {"soldAt": (NOW - timedelta(days=days)).strftime("%Y/%m/%d"), "price": price, "currencyCode": "USD"}


class JudgeTests(unittest.TestCase):
    def judge(self, price, history, sales, **kwargs):
        return check.judge(price, history=history, sales=sales, now=NOW, **kwargs)

    def test_real_cards(self) -> None:
        cases = {
            "steady price, odd sale": (3411.55, (3000, 3900), [sale(75, 4600)], {}, (check.KEEP, None)),
            "Vulpix: jump with real sales": (4865.32, (411.9, 4865.32), [sale(9, 4152), sale(23, 9000)], {}, (check.KEEP, None)),
            "Mismagius: only old sales, near": (13708.15, (2608, 13708.15), [sale(255, 8211), sale(534, 2608)], {}, (check.KEEP, None)),
            "Lugia: no sales": (221427.81, (8786, 221427.81), [], {}, (check.HIDE, None)),
            "no sales on a crowded page": (221427.81, (8786, 221427.81), [], {"page_full": True}, (check.KEEP, None)),
            "Base Set 2 Charizard": (550.96, (550.96, 51997), [sale(89, 1000), sale(316, 19999.99)], {"nine_price": 1785.8}, (check.HIDE, None)),
            "sales disagree": (5000, (400, 5000), [sale(3, 420), sale(9, 400), sale(12, 390), sale(50, 9999)], {}, (check.SOLD, 400)),
            "back to normal after a spike": (120, (110, 1110), [], {}, (check.KEEP, None)),
            "cheap again after a spike": (31.91, (29.84, 1110), [], {}, (check.KEEP, None)),
            "no history": (5000, None, [], {}, (check.KEEP, None)),
            "cheap card": (30, (5, 30), [], {}, (check.KEEP, None)),
        }
        for name, (price, history, sales, kwargs, expected) in cases.items():
            with self.subTest(name):
                self.assertEqual(self.judge(price, history, sales, **kwargs), expected)

    def test_a_ten_below_its_nine_is_fine_without_a_collapse(self) -> None:
        self.assertEqual(self.judge(46.0, (46.0, 50.0), [], nine_price=154.6), (check.KEEP, None))

    def test_history_matches_the_printing(self) -> None:
        ranges = {"firsteditionholofoil": (100.0, 120.0), "unlimitedholofoil": (10.0, 12.0)}
        self.assertEqual(check.history_for(ranges, "1st Edition Holofoil", 110.0), (100.0, 120.0))
        self.assertEqual(check.history_for(ranges, None, 11.0), (10.0, 12.0))
        self.assertIsNone(check.history_for(ranges, "Holofoil", 11.0))


class LookupTargetTests(unittest.TestCase):
    def test_only_new_jumps_without_fresh_comps_dearest_first_and_capped(self) -> None:
        conn = sqlite3.connect(":memory:")
        conn.execute(
            "CREATE TABLE card_price_history_cell (card_id, price_date, lane, variant_key, grader, grade, "
            "is_perfect, is_signed, is_error, currency_code, market)"
        )
        conn.execute("CREATE TABLE slab_recent_sales_cache (card_id, grader, grade, source, fetched_at)")
        now = datetime.now(timezone.utc)
        today, yesterday = now.date().isoformat(), (now - timedelta(days=1)).date().isoformat()
        for card, before, after in (("a", 100, 400), ("b", 100, 900), ("c", 100, 110), ("d", 5, 50), ("e", 100, 800)):
            for day, price in ((yesterday, before), (today, after)):
                conn.execute(
                    "INSERT INTO card_price_history_cell VALUES (?,?,'graded','holofoil','PSA','10',0,0,0,'USD',?)",
                    (card, day, price),
                )
        conn.execute("INSERT INTO slab_recent_sales_cache VALUES ('e','PSA','10','ebay',?)", (now.isoformat(),))
        self.assertEqual(check.lookup_targets(conn), [("b", "PSA", "10"), ("a", "PSA", "10")])
        self.assertEqual(check.lookup_targets(conn, cap=1), [("b", "PSA", "10")])
        # A checked jump is looked up again before its comps go stale.
        conn.execute("UPDATE slab_recent_sales_cache SET fetched_at = ?", ((now - timedelta(days=9)).isoformat(),))
        conn.execute("UPDATE card_price_history_cell SET market = 800 WHERE card_id = 'e' AND price_date = ?", (yesterday,))
        conn.execute(
            "INSERT INTO card_price_history_cell VALUES ('e',?,'graded','holofoil','PSA','10',0,0,0,'USD',100)",
            ((now - timedelta(days=30)).date().isoformat(),),
        )
        self.assertIn(("e", "PSA", "10"), check.lookup_targets(conn))


class ThinPriceTests(unittest.TestCase):
    def test_single_points_and_inverted_tens(self) -> None:
        prices = {"PSA": {"10": 50.0, "9": 90.0}, "CGC": {"10": 80.0, "9": 40.0}, "BGS": {"9": 10.0}}
        points = {("CGC", "9"): {40.0}}
        self.assertEqual(grading_analysis.thin_prices(prices, points), {("PSA", "10"), ("CGC", "9")})


if __name__ == "__main__":
    unittest.main()
