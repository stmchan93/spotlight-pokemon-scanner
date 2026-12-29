"""worth_grading at the grade the user expects ("it's a 5"): price, fee tier and verdict at THAT
grade. Production 2026-12: a worn Evolutions Charizard was quoted the $599 fee of a PSA 10."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tests"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import collection_grading  # noqa: E402
import grading_analysis  # noqa: E402
from test_collection_grading import FakeService  # noqa: E402
from test_mcp_assistant_verdicts import VerdictToolCase  # noqa: E402
from test_mcp_tools import USER_A  # noqa: E402
from catalog_tools import utc_now  # noqa: E402
from mcp_server.assistant.compact import model_payload  # noqa: E402
from mcp_server.assistant.engine import correct_tool_arguments  # noqa: E402
from mcp_server.assistant.expected_grade import question_expected_grade, question_says_worn  # noqa: E402
from mcp_server.assistant.tools import TOOL_DEFINITIONS  # noqa: E402

FEES = grading_analysis.parse_psa_fees({
    "as_of": "2026-11-30", "shipping_usd": 8.0,
    "graders": {"PSA": {
        "tiers": [
            {"id": "value", "name": "Value", "price_usd": 40.0, "max_declared_value_usd": 500},
            {"id": "premier", "name": "Premier", "price_usd": 599.0, "max_declared_value_usd": None},
        ],
        "return_shipping": {"domestic_cards_up_to_2000_insured_usd": {"1-4": 20.0},
                            "domestic_cards_up_to_50000_insured_usd": {"1-4": 50.0}},
    }},
})


class ConditionService(FakeService):
    """FakeService with per-condition raw rows: {card_id: ({condition: USD}, {grade: USD})}."""

    def card_price_trends(self, card_id, *, mode, variant=None, grader=None):
        if mode != "raw":
            return super().card_price_trends(card_id, mode=mode, variant=variant, grader=grader)
        raw = self.prices.get(card_id, ({}, {}))[0]
        return {"rows": [{"key": key, "currencyCode": "USD", "currentPrice": usd} for key, usd in raw.items()]}


CHARIZARD = ({"NM": 150.0, "LP": 120.0, "MP": 90.0, "HP": 70.34}, {"10": 9000.0, "9": 700.0, "6": 130.0, "5": 110.0})


class ExpectedGradeMathTests(unittest.TestCase):
    def setUp(self) -> None:
        for target, name, value in (
            (collection_grading, "card_by_id", lambda conn, cid: None if cid == "nope" else {"id": cid, "name": "Charizard"}),
            (grading_analysis, "load_psa_fees", lambda: FEES),
        ):
            patcher = mock.patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        env = mock.patch.dict("os.environ", {grading_analysis.SHIPPING_ENV: ""})
        env.start()
        self.addCleanup(env.stop)

    def line(self, prices, grade="5", *, points=None, **kwargs):
        service = ConditionService({"c": prices}, points={"c": points or {}})
        return collection_grading.expected_grade_answer(service, None, ["c"], grade, **kwargs)["cards"][0]

    def test_grade_with_a_price_uses_that_values_fee_tier(self) -> None:
        line = self.line(CHARIZARD, raw_condition="worn")
        self.assertEqual((line["expected_grade"], line["expected_grade_price_usd"]), ("PSA 5", 110.0))
        # The PSA 10's value would be Premier ($599 + $58 shipping).
        self.assertEqual((line["psa_tier"], line["psa_fee_usd"], line["shipping_usd"]), ("Value", 40.0, 28.0))
        self.assertEqual(line["grading_cost_usd"], 68.0)
        self.assertEqual((line["raw_price_usd"], line["raw_condition"]), (90.0, "MP"))
        self.assertEqual((line["gain_vs_raw_usd"], line["verdict"]), (-48.0, "not_worth_it"))
        self.assertEqual(
            line["summary"],
            "At a PSA 5, Charizard is worth about $110. Grading would cost about $68.00 with shipping, so you'd lose "
            "about $48.00 versus selling it raw at $90.00 (MP). I'd keep it raw.",
        )

    def test_fee_tier_moves_with_the_expected_grade(self) -> None:
        nine = self.line(CHARIZARD, "9")
        self.assertEqual((nine["psa_tier"], nine["grading_cost_usd"]), ("Premier", 627.0))
        ten = self.line(CHARIZARD, "10")
        self.assertEqual((ten["grading_cost_usd"], ten["gain_vs_raw_usd"], ten["verdict"]), (657.0, 8193.0, "worth_it"))
        self.assertIn("ahead of selling it raw at $150 (NM)", ten["summary"])

    def test_grade_without_a_price_is_never_filled_in(self) -> None:
        line = self.line((CHARIZARD[0], {"10": 9000.0, "9": 700.0, "6": 130.0, "4": 85.0}), raw_condition="worn")
        self.assertEqual(line["verdict"], "no_price_at_grade")
        self.assertNotIn("expected_grade_price_usd", line)
        self.assertNotIn("gain_vs_raw_usd", line)
        self.assertEqual(line["nearest_grade_prices_usd"], {"PSA 9": 700.0, "PSA 6": 130.0, "PSA 4": 85.0})
        self.assertEqual((line["grading_cost_usd"], line["break_even_price_usd"]), (68.0, 158.0))
        self.assertTrue(line["summary"].startswith("There's no PSA 5 price on file"))

    def test_raw_condition_falls_back_and_is_labelled(self) -> None:
        graded = {"5": 110.0}
        self.assertEqual(self.line(CHARIZARD)["raw_condition"], "NM")  # no wear mentioned
        self.assertEqual(self.line(CHARIZARD, raw_condition="HP")["raw_price_usd"], 70.34)
        self.assertEqual(self.line(({"NM": 150.0, "HP": 70.0}, graded), raw_condition="worn")["raw_condition"], "HP")
        self.assertEqual(self.line(({"NM": 150.0}, graded), raw_condition="worn")["raw_condition"], "NM")
        # A worn row over Near Mint is stale: not used.
        self.assertEqual(self.line(({"NM": 60.0, "MP": 90.0}, graded), raw_condition="worn")["raw_condition"], "NM")

    def test_single_sale_no_raw_and_unknown_card(self) -> None:
        single = self.line(CHARIZARD, points={("PSA", "5"): {110.0}})
        self.assertEqual(single["single_sale_grades"], ["PSA 5"])
        self.assertIn("few have sold lately", single["summary"])
        self.assertEqual(self.line(({}, {"5": 110.0}))["verdict"], "no_raw_price")
        result = collection_grading.expected_grade_answer(ConditionService({}), None, ["nope"], "5")
        self.assertEqual((result["cards"], result["not_found"]), ([], ["nope"]))

    def test_listing_estimate_only_without_any_psa_price(self) -> None:
        with mock.patch.object(collection_grading.graded_listing_estimate, "estimates_for_cards",
                               return_value={"c": {"10": {"price_usd": 320.0, "listing_count": 3}}}) as estimates:
            line = self.line(({"NM": 20.0}, {}), "10")
            self.assertEqual(line["grade_price_basis"], "ebay_active_listings")
            self.assertIn("asking prices, not sales", line["summary"])
            self.line(CHARIZARD, "10")
            self.line(({"NM": 20.0}, {}), "5")
        self.assertEqual(estimates.call_count, 1)

    def test_grades(self) -> None:
        normalize = collection_grading.normalize_expected_grade
        self.assertEqual([normalize(v) for v in ("5", "PSA 5", 5, "5.0", "8.5", "10")], ["5", "5", "5", "5", "8.5", "10"])
        for junk in (None, "", "0", "11", "9.5", "5.2", "mint", "nan", "inf"):
            self.assertIsNone(normalize(junk), junk)


class ExpectedGradeToolTests(VerdictToolCase):
    """Through the real service: the card page's condition rows and PSA rows."""

    def _seed(self) -> None:
        super()._seed()
        raw = {"variants": {"Holofoil": {"variant": "Holofoil", "variantKey": "holofoil", "conditions": {
            code: {"variant": "Holofoil", "variantKey": "holofoil", "condition": code, "currencyCode": "USD",
                   "low": usd - 5, "market": usd, "mid": usd, "high": usd + 5}
            for code, usd in (("NM", 150.0), ("MP", 90.0), ("HP", 70.34))}}}}
        graded = {"graders": {"PSA": {
            grade: [{"grader": "PSA", "grade": grade, "variant": "Holofoil", "currencyCode": "USD",
                     "low": usd - 5, "market": usd, "high": usd + 5}]
            for grade, usd in (("10", 9000.0), ("9", 700.0), ("5", 110.0))}}}
        self.any_card("xy12-11", "Charizard", set_name="Evolutions", set_code="xy12", number="11/108")
        self.conn.execute(
            "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, default_raw_variant, "
            "default_raw_condition, default_raw_market_price, raw_contexts_json, graded_contexts_json, updated_at) "
            "VALUES ('xy12-11', 'scrydex', 'USD', 'Holofoil', 'NM', 150.0, ?, ?, ?)",
            (json.dumps(raw), json.dumps(graded), utc_now()),
        )
        self.conn.commit()

    def run_tool(self, **args):
        return self.toolbox().run("worth_grading", args, owner_user_id=USER_A)

    def test_no_expected_grade_is_unchanged(self) -> None:
        with mock.patch.object(collection_grading, "expected_grade_answer") as expected:
            old = self.run_tool(card_ids=["xy12-11"])
            new = self.run_tool(card_ids=["xy12-11"], expected_grade=None, raw_condition=None)
        expected.assert_not_called()
        self.assertFalse(old.is_error, old.content)
        self.assertEqual((old.content, old.cards), (new.content, new.cards))
        self.assertIn("plans", new.content)
        line = new.content["cards"][0]
        self.assertEqual((line["best_grade"], line["best_grade_price_usd"], line["price_usd"]), ("PSA 10", 9000.0, 150.0))
        self.assertGreater(line["grading_cost_usd"], 500)  # still the PSA 10's fee tier
        self.assertNotIn("expected_grade", line)

    def test_tool_returns_the_expected_grade_answer_and_tile(self) -> None:
        outcome = self.run_tool(card_ids=["xy12-11"], expected_grade="PSA 5", raw_condition="worn")
        self.assertFalse(outcome.is_error, outcome.content)
        self.assertNotIn("plans", outcome.content)
        line = outcome.content["cards"][0]
        self.assertEqual((line["expected_grade_price_usd"], line["raw_price_usd"], line["raw_condition"]), (110.0, 90.0, "MP"))
        self.assertLess(line["grading_cost_usd"], 100)  # the $110 tier, not the $9,000 one
        self.assertEqual(line["gain_vs_raw_usd"], round(110.0 - 90.0 - line["grading_cost_usd"], 2))
        self.assertEqual(line["verdict"], "not_worth_it")
        self.assertIn(line["summary"], model_payload("worth_grading", outcome.content))
        self.assertEqual([(card["card_id"], card["price_usd"]) for card in outcome.cards], [("xy12-11", 150.0)])

    def test_bad_input(self) -> None:
        self.assertTrue(self.run_tool(card_ids=["xy12-11"], expected_grade="12").is_error)
        self.assertTrue(self.run_tool(card_ids=None, expected_grade="5").is_error)

    def test_schema_is_strict_ready(self) -> None:
        schema = next(tool for tool in TOOL_DEFINITIONS if tool["name"] == "worth_grading")["input_schema"]
        self.assertEqual(sorted(schema["required"]), sorted(schema["properties"]))


class ExpectedGradeWordingTests(unittest.TestCase):
    def test_guesses(self) -> None:
        for question, grade in (
            ("My charizard is pretty worn out I'd say it's a 5", "5"), ("I think it would get a 7", "7"),
            ("worn, maybe a 5", "5"), ("it’s probably a PSA 6", "6"), ("What if it gets a 9?", "9"),
            ("it's an 8.5", "8.5"), ("I'd say PSA 4", "4"),
        ):
            self.assertEqual(question_expected_grade(question), grade, question)

    def test_not_guesses(self) -> None:
        for question in (
            "Is it worth grading the Charizard?", "What are these worth in a PSA 10?", "it's a 4/102", "it's a 1st edition",
            "it's a 10 year old card", "maybe a 5 or it's a 6", "I think it's a CGC 8", "it's a $5 card", "it's a 5-card lot",
        ):
            self.assertIsNone(question_expected_grade(question), question)

    def test_corrections_fill_only_what_is_missing(self) -> None:
        question = "My charizard is pretty worn out I'd say it's a 5"
        filled = correct_tool_arguments("worth_grading", {"card_ids": ["c"], "expected_grade": None}, question)
        self.assertEqual((filled["expected_grade"], filled["raw_condition"]), ("5", "worn"))
        kept = correct_tool_arguments("worth_grading", {"card_ids": ["c"], "expected_grade": "6", "raw_condition": "HP"}, question)
        self.assertEqual((kept["expected_grade"], kept["raw_condition"]), ("6", "HP"))
        self.assertEqual(correct_tool_arguments("worth_grading", {"card_ids": None}, question), {})
        self.assertEqual(correct_tool_arguments("worth_grading", {"card_ids": ["c"]}, "should I grade this?"), {"card_ids": ["c"]})
        self.assertFalse(question_says_worn("it's not worn at all, a 9"))


if __name__ == "__main__":
    unittest.main()
