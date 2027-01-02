"""The collection's three choices: the math (grading_collection_totals.py) and who sees it."""

from __future__ import annotations

import sys
import unittest
from http import HTTPStatus
from pathlib import Path
from typing import Any
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import grading_analysis  # noqa: E402
import grading_candidates as gc  # noqa: E402
import grading_collection_totals as totals  # noqa: E402
import grading_plan  # noqa: E402
import pro_entitlements  # noqa: E402
from backend.tests import test_grading_candidates as candidates_tests  # noqa: E402

# Fixed fees: the real file changes when PSA changes its prices.
FEES = grading_analysis.parse_grader_fees({
    "shipping_usd": 8.0,
    "graders": {"PSA": {
        "tiers": [
            {"id": "value", "name": "Value", "price_usd": 39.99, "max_declared_value_usd": 500},
            {"id": "standard", "name": "Standard", "price_usd": 59.99, "max_declared_value_usd": 1000},
        ],
        "return_shipping": {
            "up_to_2000_insured_usd": {"1-4": 19.99, "5-9": 24.99, "10-19": 29.99, "20_plus_per_extra_item": 0.39},
            "up_to_12500_insured_usd": {"1-4": 34.99, "5-9": 39.99, "10-19": 44.99, "20_plus_per_extra_item": 0.39},
        },
    }},
}, "PSA")
PLAN_MONEY = ("todayUsd", "sellForUsd", "feesUsd", "shippingUsd", "keepUsd")
CARD_KEYS = {"cardId", "variant", "name", "setName", "number", "imageUrl", "rawPriceUsd", "nineUsd", "quantity"}


def stored(band: str | None, raw: float | None, nine: float | None, cost: float | None = 70.0) -> dict[str, Any]:
    """A grading_candidates row whose PSA 9 price is ``nine``."""
    net = None if nine is None else round(nine - (cost or 0) - (raw or 0), 2)
    return {"band": band, "raw_usd": raw, "net9_usd": net, "net10_usd": None, "cost_usd": cost}


class MathTests(unittest.TestCase):
    def compare(self, *cards: tuple) -> totals.Comparison | None:
        """cards = (id, quantity, stored row or None)."""
        pairs = [gc.Pair(card, "", None, quantity) for card, quantity, _ in cards]
        rows = {(card, ""): row for card, _, row in cards if row is not None}
        return totals.compare(pairs, rows, FEES)

    def ids(self, cards: list[totals.Card]) -> list[str]:
        return [card.pair.card_id for card in cards]

    def test_the_nine_price_comes_back_from_the_stored_profit(self) -> None:
        for prices in ({"9": 300.0, "10": 800.0}, {"9": 134.37, "10": 447.21}, {"9": 250.0}):
            with self.subTest(prices=prices):
                got = grading_plan.evaluate_grader("PSA", FEES, 21.35, prices)
                row = {"band": "gem", "raw_usd": 21.35, "net9_usd": got["netAt9Usd"],
                       "cost_usd": round(got["feeUsd"] + got["shippingUsd"], 2)}
                self.assertEqual(self.compare(("a", 1, row)).worth[0].nine_usd, totals.dollars(prices["9"]))

    def test_every_total_adds_up(self) -> None:
        got = self.compare(
            ("a", 1, stored("gem", 20.50, 200.40)),  # 21 today, 200, fee 40
            ("b", 2, stored("gem", 100.25, 600.0)),  # 100 today, 600, fee 60 (over the $500 tier)
            ("c", 1, stored("needs_ten", 90.10, 120.0)),
            ("d", 3, stored(None, 10.20, 30.0)),
        )
        self.assertEqual(got.plan, {
            "todayUsd": 21 + 2 * 100, "sellForUsd": 200 + 2 * 600, "feesUsd": 40 + 2 * 60, "shippingUsd": 28,
            "keepUsd": 1400 - 160 - 28})
        sell_all = totals.dollars(20.50 + 2 * 100.25 + 90.10 + 3 * 10.20)
        self.assertEqual(got.totals, {
            "cardCount": 7, "leftOutCount": 0, "worthCount": 3, "tenOnlyCount": 1, "notWorthCount": 3,
            "sellAllUsd": sell_all,
            "gradeAllUsd": (1400 + 120 + 90) - (160 + 40 + 3 * 40) - 33,  # 7 cards: the 5-9 package
            "bestUsd": sell_all - 221 + 1212,
        })
        for value in (*got.plan.values(), *got.totals.values()):
            self.assertIs(type(value), int)

    def test_no_comparison_when_grading_everything_leaves_more(self) -> None:
        # "b" pays only because it shares the package: 21 more than today, before shipping.
        pays, close = ("a", 1, stored("gem", 20.0, 200.0)), ("b", 1, stored(None, 20.0, 81.0))
        self.assertIsNone(self.compare(pays, close))
        self.assertIsNotNone(self.compare(pays, ("b", 1, stored(None, 20.0, 60.0))))

    def test_a_package_over_2000_dollars_ships_at_the_higher_rate(self) -> None:
        got = self.compare(("a", 4, stored("gem", 100.0, 600.0)))
        self.assertEqual((got.plan["sellForUsd"], got.plan["shippingUsd"]), (2400, 43))

    def test_a_price_exactly_at_the_tier_limit_keeps_the_cheaper_fee(self) -> None:
        for raw, cost in ((33.33, 67.98), (0.1 + 0.2 + 30, 67.98), (77.77, 87.98)):
            self.assertEqual(self.compare(("a", 1, stored("gem", raw, 500.0, cost))).worth[0].fee_usd, 40)
        self.assertEqual(self.compare(("a", 1, stored("gem", 40.0, 500.01))).worth[0].fee_usd, 60)

    def test_halves_round_up(self) -> None:
        self.assertEqual([totals.dollars(v) for v in (0.5, 2.5, 3.49, -0.5)], [1, 3, 3, 0])

    def test_left_out_reasons(self) -> None:
        good = ("good", 1, stored("gem", 20.0, 200.0))
        for name, row in {
            "thin": stored("thin", 20.0, 200.0),
            "no raw": stored(None, None, 200.0),
            "zero raw": stored(None, 0.0, 30.0),
            "no nine": stored(None, 20.0, None, None),
            "no row": None,
            "unbelievable nine": stored(None, 1.0, 900.0),
        }.items():
            with self.subTest(name):
                got = self.compare(good, ("bad", 3, row))
                self.assertEqual(got.totals, {**self.compare(good).totals, "leftOutCount": 3})
                self.assertIsNone(self.compare(("bad", 3, row)))

    def test_a_stray_price_counts_only_when_it_cannot_pay(self) -> None:
        for raw, nine, left_out in (
            (1.0, 42.0, 1),   # 42x, and 42 - 40 > 1
            (1.0, 41.0, 0),   # 41x, but nothing left after the fee
            (4.0, 100.0, 0),  # exactly 25x is still believed
            (4.0, 100.01, 1),
        ):
            with self.subTest(raw=raw, nine=nine):
                got = self.compare(("ok", 1, stored(None, 50.0, 60.0)), ("odd", 1, stored(None, raw, nine)))
                self.assertEqual((got.totals["leftOutCount"], got.totals["notWorthCount"]), (left_out, 2 - left_out))

    def test_grade_all_can_lose_money(self) -> None:
        got = self.compare(("a", 5, stored(None, 2.0, 10.0)))
        self.assertEqual(got.totals["gradeAllUsd"], 50 - 200 - 33)
        self.assertEqual((got.totals["sellAllUsd"], got.totals["bestUsd"]), (10, 10))
        self.assertEqual(got.plan, dict.fromkeys(PLAN_MONEY, 0))

    def test_order(self) -> None:
        got = self.compare(
            ("small", 9, stored("gem", 50.0, 150.0)), ("big", 1, stored("gem", 20.0, 200.0)),
            ("t1", 1, stored("needs_ten", 30.0, 40.0)), ("t2", 1, stored("needs_ten", 90.0, 95.0)),
            ("n1", 1, stored(None, 5.0, 9.0)), ("n3", 1, stored(None, 7.0, 9.0)), ("n2", 1, stored(None, 7.0, 9.0)),
        )
        self.assertEqual((self.ids(got.worth), self.ids(got.ten_only), self.ids(got.not_worth)),
                         (["big", "small"], ["t2", "t1"], ["n2", "n3", "n1"]))

    def test_nothing_owned(self) -> None:
        self.assertIsNone(self.compare())


class ResponseTests(candidates_tests.Base):
    def setUp(self) -> None:
        super().setUp()
        patcher = patch.object(grading_analysis, "load_all_fees", return_value={"PSA": FEES})
        patcher.start()
        self.addCleanup(patcher.stop)

    def card(self, card_id: str, band: str | None, raw: float, nine: float, *, quantity: int = 1) -> None:
        self.add(card_id, band, raw=raw, net9=round(nine - 70 - raw, 2), cost=70.0)
        self.conn.execute("UPDATE deck_entries SET quantity = ? WHERE card_id = ?", (quantity, card_id))
        self.conn.commit()

    def five(self) -> None:
        self.card("gem", "gem", 20, 200, quantity=2)
        self.card("ten", "needs_ten", 90, 120)
        for i in range(3):
            self.card(f"no{i}", None, 10 + i, 30)

    def free(self) -> None:
        pro_entitlements.set_paywall_tester(self.conn, "alice", enabled=True)

    def pro(self) -> None:
        self.free()
        pro_entitlements.grant(self.conn, "alice", days=None)

    def collection(self, query: str = "") -> dict | None:
        return self.get(query)["collection"]

    def dismiss(self, card_id: str) -> None:
        out = self.request(gc.DISMISS_PATH, method="POST", body={"cardId": card_id, "variant": None})
        self.assertEqual(out["status"], HTTPStatus.NO_CONTENT)

    def test_pro_and_paywall_off_get_the_plan(self) -> None:
        self.five()
        paywall_off = self.collection()
        self.pro()
        got = self.collection()
        self.assertEqual(got, paywall_off)
        plan = got.pop("plan")
        self.assertEqual(got, {
            "cardCount": 6, "leftOutCount": 0, "worthCount": 2, "tenOnlyCount": 1, "notWorthCount": 3,
            "sellAllUsd": 163, "gradeAllUsd": 400 + 120 + 90 - 6 * 40 - 33, "bestUsd": 163 - 40 + 292})
        self.assertEqual({key: plan[key] for key in PLAN_MONEY},
                         {"todayUsd": 40, "sellForUsd": 400, "feesUsd": 80, "shippingUsd": 28, "keepUsd": 292})
        self.assertEqual(plan["worth"], [{
            "cardId": "gem", "variant": None, "name": "Name gem", "setName": "Jungle", "number": "28/64",
            "imageUrl": None, "rawPriceUsd": 20.0, "nineUsd": 200, "quantity": 2}])
        self.assertEqual([c["cardId"] for c in plan["tenOnly"] + plan["notWorth"]], ["ten", "no2", "no1", "no0"])
        self.assertTrue(all(set(c) == CARD_KEYS for c in plan["tenOnly"] + plan["notWorth"]))

    def test_free_gets_the_same_totals_and_no_plan(self) -> None:
        self.five()
        expected = {**self.collection(), "plan": None}
        self.free()
        self.assertEqual(self.collection(), expected)

    def test_free_gets_nothing_that_answers_single_cards(self) -> None:
        cases = {
            "four copies": [("gem", 1), (None, 1), (None, 1), (None, 1)],
            "four cards, many copies": [("gem", 3), (None, 3), (None, 3), (None, 3)],
            "none worth it": [("needs_ten", 1)] + [(None, 1)] * 5,
            "all worth it": [("gem", 1)] * 6,
        }
        for name, cards in cases.items():
            with self.subTest(name):
                for table in ("deck_entries", "grading_candidates"):
                    self.conn.execute(f"DELETE FROM {table}")
                pro_entitlements.set_paywall_tester(self.conn, "alice", enabled=False)
                for i, (band, quantity) in enumerate(cards):
                    self.card(f"x{i}", band, 20, 200 if band == "gem" else 30, quantity=quantity)
                # Cards left out don't help reach five.
                self.add("thin", "thin")
                self.assertIsNotNone(self.collection()["plan"])
                self.free()
                self.assertIsNone(self.collection())

    def test_no_limit_gets_it_when_nothing_is_worth_grading(self) -> None:
        self.card("no", None, 10, 30)
        got = self.collection()
        self.assertEqual((got["worthCount"], got["bestUsd"], got["sellAllUsd"]), (0, 10, 10))
        self.assertEqual(got["plan"]["worth"], [])
        self.assertEqual([got["plan"][key] for key in PLAN_MONEY], [0] * 5)

    def test_null_while_cards_are_being_priced_or_none_compare(self) -> None:
        self.assertIsNone(self.collection())
        self.add("thin", "thin")
        self.assertIsNone(self.collection())
        self.five()
        self.assertIsNotNone(self.collection())
        self.own("c1")  # no stored row yet
        payload = self.get()
        self.assertEqual((payload["pending"], payload["collection"]), (True, None))

    def test_dismissed_cards_leave_the_plan_but_never_change_a_free_total(self) -> None:
        self.five()
        before = self.collection()
        self.free()
        free_before = self.collection()
        for card in ("gem", "no0"):
            self.dismiss(card)
        self.assertEqual(self.collection(), free_before)
        self.pro()
        after = self.collection()
        self.assertEqual((before["cardCount"], after["cardCount"], after["worthCount"], after["notWorthCount"]), (6, 3, 0, 2))
        self.assertEqual((after["leftOutCount"], after["sellAllUsd"]), (0, 90 + 11 + 12))
        self.assertNotIn("gem", str(after))

    def test_only_the_first_page_has_it(self) -> None:
        self.five()
        self.assertIsNotNone(self.collection("?limit=1"))
        self.assertIsNone(self.collection("?limit=1&offset=1"))

    def test_the_list_survives_missing_fees(self) -> None:
        self.five()
        for broken in ({"side_effect": grading_analysis.NoGradingData("x")}, {"return_value": {}}):
            with patch.object(grading_analysis, "load_all_fees", **broken), patch("traceback.print_exc") as printed:
                payload = self.get()
            self.assertEqual((payload["collection"], payload["total"]), (None, 2))
            printed.assert_called_once()

    def test_long_lists_are_cut_but_counts_are_not_and_names_are_read_once(self) -> None:
        for i in range(4):
            self.card(f"gem{i}", "gem", 20, 200)
            self.card(f"ten{i}", "needs_ten", 90, 120)
            self.card(f"no{i}", None, 10 + i, 30)
        with patch.object(totals, "MAX_PLAN_ROWS", 2), patch.object(gc, "cards_by_ids", wraps=gc.cards_by_ids) as read:
            got = self.collection("?limit=1")
        self.assertEqual((got["worthCount"], got["tenOnlyCount"], got["notWorthCount"]), (4, 4, 4))
        self.assertEqual([len(got["plan"][key]) for key in ("worth", "tenOnly", "notWorth")], [4, 2, 2])
        read.assert_called_once()
        asked = set(read.call_args.args[1])
        self.assertTrue({"gem0", "gem3", "ten0", "no3"} <= asked)
        self.assertFalse({"no0", "no1"} & asked)


if __name__ == "__main__":
    unittest.main()
