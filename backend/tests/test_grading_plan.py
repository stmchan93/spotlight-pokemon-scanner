from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from http import HTTPStatus
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import anthropic_adapter  # noqa: E402
import collection_grading  # noqa: E402
import grading_analysis  # noqa: E402
import grading_plan  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402
from grading_analysis import NoGradingData  # noqa: E402
from server import SpotlightRequestHandler, SpotlightScanService  # noqa: E402

REPO_ROOT = BACKEND_ROOT.parent
_FRESH = datetime.now(timezone.utc).isoformat()

# Same shape as backend/data/grading_fees.json, made-up round numbers.
PLAN_FEES = {
    "schema_version": 1,
    "as_of": "2026-11-21",
    "shipping_usd": 10.0,
    "graders": {
        "PSA": {
            "tiers": [
                {"id": "standard", "name": "Standard", "price_usd": 60.0, "max_declared_value_usd": 1000,
                 "turnaround_business_days": "90-100", "available": True},
                {"id": "express", "name": "Express", "price_usd": 200.0, "max_declared_value_usd": 2500,
                 "turnaround_business_days": "20-30", "available": True},
            ],
            "other_tiers": [{"id": "value", "name": "Value", "price_usd": 25.0, "available": False,
                             "note": "Collectors Club only"}],
            "return_shipping": {"domestic_cards_up_to_2000_insured_usd": {"1-4": 20.0, "5-9": 25.0, "10-19": 30.0}},
        },
        "CGC": {
            "tiers": [
                {"id": "economy", "name": "Economy", "price_usd": 20.0, "max_declared_value_usd": 1000,
                 "turnaround_business_days": "90", "available": True},
                {"id": "unlimited", "name": "Unlimited", "price_usd": 300.0, "price_plus_pct_of_value": 1.0,
                 "max_declared_value_usd": None, "turnaround_business_days": "2", "available": True},
            ],
            "other_tiers": [{"id": "bulk", "name": "Bulk", "price_usd": 15.0, "max_declared_value_usd": 500,
                             "turnaround_business_days": "150", "min_cards": 3, "available": True}],
            "return_shipping": None,
        },
        "ACE": {"tiers": [{"id": "x", "name": "X", "price_usd": 1.0, "available": True}]},
    },
}


class PlanFeeMixin:
    fees: dict = PLAN_FEES

    def setUp(self) -> None:  # noqa: D401
        self._fee_dir = tempfile.TemporaryDirectory()
        self.fee_path = Path(self._fee_dir.name) / "grading_fees.json"
        self.fee_path.write_text(json.dumps(self.fees), encoding="utf-8")
        self._fee_env = patch.dict(os.environ, {"SPOTLIGHT_GRADING_FEES_PATH": str(self.fee_path),
                                                "GRADING_SHIPPING_USD": ""})
        self._fee_env.start()
        super().setUp()  # type: ignore[misc]

    def tearDown(self) -> None:
        super().tearDown()  # type: ignore[misc]
        self._fee_env.stop()
        self._fee_dir.cleanup()


def _all_fees() -> dict:
    return grading_analysis.parse_all_fees(PLAN_FEES)


def _eval(raw, prices, trends=None, *, prefer="psa", sales=None, fees=None):
    return grading_plan.evaluate_card(raw_price_usd=raw, grader_prices=prices, grader_trends=trends,
                                      fees_by_grader=fees or _all_fees(), prefer=prefer,
                                      sales90d=(sales.get if isinstance(sales, dict) else sales))


class ThinPlanTests(unittest.TestCase):
    """Too few sales behind the top grade: a leaning in words, no exact profit."""

    def _plan(self, prices, thin, *, prefer="psa"):
        card_eval = grading_plan.evaluate_card(
            raw_price_usd=50.0, grader_prices=prices, grader_trends=None, fees_by_grader=_all_fees(),
            prefer=prefer, thin=thin,
        )
        return grading_plan.build_card_plan(
            card_id="c", variant=None, card_eval=card_eval, sales_by_grade_90d=None, fees_as_of="2026-11-21",
            prices_as_of=None, as_of="2026-12-29",
        )

    def test_thin_ten_that_pays(self) -> None:
        plan = self._plan({"PSA": {"10": 677.0, "9": 300.0}}, {("PSA", "10")})
        self.assertEqual((plan["verdict"]["action"], plan["verdict"]["headline"]), ("hold", "Could be worth it"))
        self.assertEqual(plan["verdict"]["reason"], "A PSA 10 is roughly $677, but few have sold lately. "
                                                    "Check the recent sales before you send it in.")
        self.assertEqual((plan["outcomes"], plan["verdict"]["facts"], plan["graders"][0]["netAt10Usd"]), ([], [], None))

    def test_thin_ten_that_loses(self) -> None:
        plan = self._plan({"PSA": {"10": 60.0}}, {("PSA", "10")})
        self.assertEqual((plan["verdict"]["action"], plan["verdict"]["headline"]), ("skip", "Probably not worth grading"))

    def test_a_thin_nine_leaves_a_solid_ten_alone(self) -> None:
        plan = self._plan({"PSA": {"10": 677.0, "9": 300.0}}, {("PSA", "9")})
        self.assertEqual(plan["verdict"]["action"], "grade")
        self.assertTrue(plan["outcomes"])

    def test_best_value_skips_a_grader_with_one_sale(self) -> None:
        prices = {"PSA": {"10": 5000.0}, "CGC": {"10": 400.0, "9": 300.0}}
        self.assertEqual(self._plan(prices, {("PSA", "10")}, prefer="best")["verdict"]["grader"], "CGC")


class NineIsThinRowTests(unittest.TestCase):
    def _payload(self, prices, thin=()):
        card_eval = grading_plan.evaluate_card(
            raw_price_usd=100.0, grader_prices=prices, grader_trends=None, fees_by_grader=_all_fees(), thin=set(thin),
        )
        return grading_plan.build_collection_plan([({"id": "c"}, None, card_eval, prices)], _all_fees(), as_of="x")[0]

    def _row(self, prices, thin=()):
        row, = [row for rows in self._payload(prices, thin)["groups"].values() for row in rows]
        return row

    def test_flags_a_thin_or_missing_nine_of_the_verdict_grader(self) -> None:
        both = {"PSA": {"10": 800.0, "9": 300.0}}
        self.assertIs(self._row(both)["nineIsThin"], False)
        self.assertIs(self._row(both, {("PSA", "9")})["nineIsThin"], True)
        self.assertIs(self._row({"PSA": {"10": 800.0, "8": 300.0}})["nineIsThin"], True)
        self.assertIs(self._row({**both, "CGC": {"9": 300.0}}, {("CGC", "9")})["nineIsThin"], False)

    def test_nothing_else_in_the_plan_changes(self) -> None:
        prices = {"PSA": {"10": 800.0, "9": 300.0}}
        solid, thin = self._payload(prices), self._payload(prices, {("PSA", "9")})
        for payload in (solid, thin):
            payload["groups"]["grade"][0].pop("nineIsThin")
        self.assertEqual(solid, thin)


class UntrustedPlanTests(unittest.TestCase):
    """Prices that look wrong are worded like thin ones: no exact profit anywhere."""

    RAYQUAZA = {"8": 861.95, "9": 6008.11, "10": 49925.71}

    def _plan(self, card_eval):
        return grading_plan.build_card_plan(card_id="c", variant=None, card_eval=card_eval, sales_by_grade_90d=None,
                                            fees_as_of=None, prices_as_of=None, as_of="x")

    def test_card_page_shows_no_exact_profit(self) -> None:
        plan = self._plan(_eval(244.65, {"PSA": self.RAYQUAZA}))
        self.assertEqual((plan["verdict"]["action"], plan["verdict"]["headline"]), ("hold", "Could be worth it"))
        self.assertEqual((plan["outcomes"], plan["verdict"]["facts"], plan["verdict"]["breakEvenGrade"]), ([], [], None))
        self.assertEqual((plan["graders"][0]["netAt10Usd"], plan["graders"][0]["netAt9Usd"]), (None, None))

    def test_a_cheap_card_that_never_pays_is_probably_not_worth_it(self) -> None:
        plan = self._plan(_eval(1.0, {"PSA": {"10": 40.0, "9": 15.0}}))
        self.assertEqual((plan["verdict"]["action"], plan["verdict"]["headline"]), ("skip", "Probably not worth grading"))

    def test_fallback_grader_is_checked_too(self) -> None:
        e = _eval(0.14, {"CGC": {"9": 1874.17}})  # Sudowoodo me4-43
        self.assertEqual((e["fallbackFromPsa"], e["thin"], e["action"], e["thinGraders"]), (True, "9", "hold", ["CGC"]))

    def test_an_untrusted_grader_is_never_the_better_alternative(self) -> None:
        prices = {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 900.0, "9": 2600.0}}
        psa = _eval(100.0, prices)
        self.assertEqual((psa["action"], psa["alternative"], psa["thinGraders"]), ("grade", None, ["CGC"]))
        self.assertEqual(_eval(100.0, prices, prefer="best")["best"]["grader"], "PSA")

    def test_collection_plan_and_submission_leave_it_out(self) -> None:
        good = {"PSA": {"10": 800.0, "9": 300.0}}
        entries = [
            ({"id": "ray"}, None, _eval(244.65, {"PSA": self.RAYQUAZA}), {"PSA": self.RAYQUAZA}),
            ({"id": "ok"}, None, _eval(100.0, good), good),
        ]
        payload, _ = grading_plan.build_collection_plan(entries, _all_fees(), as_of="x")
        self.assertEqual([row["cardId"] for row in payload["groups"]["grade"]], ["ok"])
        row, = payload["groups"]["hold"]
        self.assertEqual((row["cardId"], row["netAt10Usd"], row["netAt9Usd"]), ("ray", None, None))
        self.assertEqual(payload["suggestedSubmission"]["cardIds"], ["ok"])
        self.assertEqual(payload["summary"]["expectedProfitUsd"], 110.0)


class FeeParsingTests(unittest.TestCase):
    def test_parses_every_plan_grader_with_bulk_tiers_apart(self) -> None:
        fees = _all_fees()
        self.assertEqual(list(fees), ["PSA", "CGC"])  # ACE isn't a plan grader
        cgc = fees["CGC"]
        self.assertEqual([t["id"] for t in cgc.tiers], ["economy", "unlimited"])
        self.assertEqual([(t["id"], t["minCards"]) for t in cgc.bulk_tiers], [("bulk", 3)])
        self.assertEqual([t["id"] for t in fees["PSA"].tiers], ["standard", "express"])  # paused Value skipped

    def test_psa_only_parser_unchanged(self) -> None:
        psa = grading_analysis.parse_psa_fees(PLAN_FEES)
        self.assertEqual([t["name"] for t in psa.tiers], ["Standard", "Express"])
        self.assertEqual(psa.bulk_tiers, ())

    def test_pct_of_value_fee_and_tier_choice(self) -> None:
        cgc = _all_fees()["CGC"]
        tier = grading_analysis.select_tier(cgc, 5000.0)
        self.assertEqual(tier["id"], "unlimited")
        self.assertAlmostEqual(grading_analysis.tier_fee_usd(tier, 5000.0), 350.0)

    def test_package_shipping_brackets(self) -> None:
        psa = _all_fees()["PSA"]
        self.assertEqual(grading_analysis.package_shipping_usd(psa, 1, 100.0), 30.0)
        self.assertEqual(grading_analysis.package_shipping_usd(psa, 6, 100.0), 35.0)
        self.assertEqual(grading_analysis.package_shipping_usd(_all_fees()["CGC"], 6, 100.0), 10.0)

    def test_real_repo_fee_file_parses_all_five(self) -> None:
        raw = json.loads((BACKEND_ROOT / "data" / "grading_fees.json").read_text(encoding="utf-8"))
        fees = grading_analysis.parse_all_fees(raw)
        self.assertEqual(set(fees), {"PSA", "CGC", "BGS", "SGC", "TAG"})
        self.assertIn("bulk", [t["id"] for t in fees["CGC"].bulk_tiers])
        self.assertNotIn("value_bulk", [t["id"] for t in fees["PSA"].tiers])


class VerdictRuleTests(unittest.TestCase):
    def test_grade_when_a_nine_pays(self) -> None:
        # PSA: fee 60 + ship 30 = 90. 9 -> 300-90-100 = +110.
        e = _eval(100.0, {"PSA": {"10": 800.0, "9": 300.0, "8": 150.0}})
        self.assertEqual(e["action"], "grade")
        self.assertEqual(e["best"]["breakEvenGrade"], "9")
        self.assertEqual(e["best"]["expectedNetUsd"], 110.0)

    def test_sell_raw_when_only_a_ten_pays_and_nine_loses_meaningfully(self) -> None:
        e = _eval(100.0, {"PSA": {"10": 800.0, "9": 150.0}})  # 9 -> -40
        self.assertEqual(e["action"], "sell_raw")
        self.assertEqual(e["best"]["breakEvenGrade"], "10")

    def test_any_loss_at_a_nine_means_sell_raw(self) -> None:
        e = _eval(100.0, {"PSA": {"10": 800.0, "9": 187.0}})  # 9 -> -3: only a 10 pays
        self.assertEqual(e["action"], "sell_raw")
        self.assertEqual(e["best"]["breakEvenGrade"], "10")

    def test_skip_when_nothing_pays_or_only_pocket_change(self) -> None:
        self.assertEqual(_eval(100.0, {"PSA": {"10": 150.0}})["action"], "skip")
        self.assertEqual(_eval(100.0, {"PSA": {"10": 195.0}})["action"], "skip")  # +$5 < MIN_PROFIT

    def test_hold_when_relied_on_price_falls_fast(self) -> None:
        prices = {"PSA": {"10": 800.0, "9": 300.0}}
        self.assertEqual(_eval(100.0, prices, {"PSA": {"9": -20.0}})["action"], "hold")
        self.assertEqual(_eval(100.0, prices, {"PSA": {"9": -9.0}})["action"], "grade")
        self.assertEqual(_eval(100.0, prices, {"PSA": {"9": None}})["action"], "grade")

    def test_best_grader_and_only_priced_graders_appear(self) -> None:
        # CGC: fee 20 + ship 10 = 30; 9 -> 250-30-100 = +120 beats PSA's +60.
        e = _eval(100.0, {"PSA": {"10": 800.0, "9": 250.0}, "CGC": {"10": 500.0, "9": 250.0}, "BGS": {"9": 999.0}},
                  prefer="best")
        self.assertEqual([x["grader"] for x in e["evaluations"]], ["CGC", "PSA"])
        self.assertEqual(e["best"]["grader"], "CGC")

    def test_no_data_raises(self) -> None:
        with self.assertRaises(NoGradingData):
            _eval(None, {"PSA": {"10": 800.0}})
        with self.assertRaises(NoGradingData):
            _eval(100.0, {"BGS": {"10": 800.0}})

    def test_trend_needs_enough_points(self) -> None:
        self.assertIsNone(grading_plan.trend_pct([100.0, 50.0]))
        self.assertEqual(grading_plan.trend_pct([100.0] * 13 + [80.0]), -20.0)


class AllGradeOutcomesTests(unittest.TestCase):
    PRICES = {"PSA": {"10": 800.0, "9": 300.0, "8": 150.0, "6": 120.0, "3": 95.0, "9.5": 999.0}}

    def test_outcomes_list_every_priced_whole_grade_best_first_with_the_same_net(self) -> None:
        best = _eval(100.0, self.PRICES)["best"]
        self.assertEqual([o["grade"] for o in best["outcomes"]], ["10", "9", "8", "6", "3"])
        cost = best["feeUsd"] + best["shippingUsd"]
        for outcome in best["outcomes"]:
            self.assertAlmostEqual(outcome["netUsd"], round(outcome["priceUsd"] - cost - 100.0, 2))

    def test_verdict_rules_ignore_the_extra_grades(self) -> None:
        verdict_only = _eval(100.0, {"PSA": {g: p for g, p in self.PRICES["PSA"].items() if g in ("10", "9", "8")}})
        every = _eval(100.0, self.PRICES)
        self.assertEqual(set(every["best"]["profits"]), {"10", "9", "8"})
        for key in ("breakEvenGrade", "hopedGrade", "expectedNetUsd", "declaredValueUsd", "tier", "action"):
            self.assertEqual(every["best"][key], verdict_only["best"][key], key)
        self.assertEqual(every["action"], verdict_only["action"])

    def test_a_falling_low_grade_never_triggers_hold(self) -> None:
        # Only a grade-3 trend: not a grade the verdict relies on.
        e = _eval(100.0, self.PRICES, {"PSA": {"3": -40.0}})
        self.assertEqual(e["action"], "grade")
        self.assertIsNone(e["trendGrade"])

    def test_only_low_grades_is_still_no_plan(self) -> None:
        with self.assertRaises(NoGradingData):
            _eval(100.0, {"PSA": {"6": 400.0, "5": 300.0}})

    def test_card_payload_carries_them_but_the_ai_facts_do_not(self) -> None:
        e = _eval(100.0, self.PRICES)
        plan = grading_plan.build_card_plan(card_id="c1", variant=None, card_eval=e, sales_by_grade_90d=None,
                                            fees_as_of=None, prices_as_of=None, as_of="x")
        self.assertEqual([o["grade"] for o in plan["outcomes"]], ["10", "9", "8", "6", "3"])
        facts = grading_plan._card_facts(plan, {"name": "Pikachu"})
        self.assertEqual([o["grade"] for o in facts["outcomesAtBestGrader"]], ["10", "9", "8"])


class CardPlanPayloadTests(unittest.TestCase):
    def test_contract_shape(self) -> None:
        e = _eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 500.0}})
        plan = grading_plan.build_card_plan(card_id="c1", variant=None, card_eval=e, sales_by_grade_90d={"10": 3},
                                            fees_as_of="2026-11-21", prices_as_of=None, as_of="2026-11-29")
        self.assertEqual(plan["verdict"]["action"], "grade")
        self.assertEqual(plan["verdict"]["headline"], "Grade it at PSA")
        self.assertEqual(plan["verdict"]["tier"], "standard")
        self.assertEqual(plan["verdict"]["source"], "rules")
        self.assertTrue(plan["verdict"]["facts"])
        self.assertEqual([o["grade"] for o in plan["outcomes"]], ["10", "9"])
        self.assertEqual(sum(1 for g in plan["graders"] if g["best"]), 1)
        self.assertEqual(plan["market"]["salesByGrade90d"], {"10": 3})
        self.assertEqual(plan["market"]["gapRatio10"], 8.0)
        self.assertEqual(len(plan["checklist"]), 4)
        no_sales = grading_plan.build_card_plan(card_id="c1", variant=None, card_eval=e, sales_by_grade_90d={},
                                                fees_as_of=None, prices_as_of=None, as_of="x")
        self.assertNotIn("salesByGrade90d", no_sales["market"])


class AiTextTests(unittest.TestCase):
    def _plan(self) -> dict:
        e = _eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}})
        return grading_plan.build_card_plan(card_id="c1", variant=None, card_eval=e, sales_by_grade_90d=None,
                                            fees_as_of=None, prices_as_of=None, as_of="x")

    def _reply(self, obj) -> Mock:
        return Mock(return_value={"content": [{"type": "text", "text": json.dumps(obj)}]})

    def test_accepts_clean_json(self) -> None:
        llm = self._reply({"reason": "A 9 or better beats selling it raw.",
                           "checklist": ["Yellow borders: check back edges for whitening", "Holo: look for scratches"]})
        reason, checklist = grading_plan.ai_card_text(self._plan(), {"name": "Pikachu"}, request_fn=llm)
        self.assertEqual(reason, "A 9 or better beats selling it raw.")
        self.assertEqual(len(checklist), 2)
        payload = llm.call_args.args[0]
        self.assertEqual(payload["model"], "claude-haiku-5-5")
        self.assertIn("Pikachu", payload["messages"][0]["content"])

    def test_rejects_long_reasons(self) -> None:
        wordy = self._reply({"reason": "Grade it at PSA because a 9 or better beats selling raw after the fee and "
                                       "shipping, and a 10 more than triples it.",
                             "checklist": ["Edges", "Corners"]})
        reason, _ = grading_plan.ai_card_text(self._plan(), {"name": "Pikachu"}, request_fn=wordy)
        self.assertIsNone(reason)

    def test_rejects_grade_predictions_odds_and_bad_json(self) -> None:
        bad_checklist = self._reply({"reason": "Grade it.", "checklist": ["Looks like a PSA 10 candidate", "Edges"]})
        self.assertEqual(grading_plan.ai_card_text(self._plan(), None, request_fn=bad_checklist), ("Grade it.", None))
        odds = self._reply({"reason": "You have a 40% chance of a 10.", "checklist": ["Edges", "Corners"]})
        self.assertEqual(grading_plan.ai_card_text(self._plan(), None, request_fn=odds)[0], None)
        junk = Mock(return_value={"content": [{"type": "text", "text": "not json"}]})
        self.assertEqual(grading_plan.ai_card_text(self._plan(), None, request_fn=junk), (None, None))
        boom = Mock(side_effect=OSError("x"))
        self.assertEqual(grading_plan.ai_card_text(self._plan(), None, request_fn=boom), (None, None))

    def test_collection_lines_batch(self) -> None:
        rows = [{"name": "A", "action": "grade", "grader": "PSA", "breakEvenGrade": "9", "rawPriceUsd": 1,
                 "netAt10Usd": 2, "netAt9Usd": 1, "reason": "r"}] * 2
        llm = self._reply({"lines": {"1": "PSA 9 or better pays.", "2": "A 40% chance."}})
        self.assertEqual(grading_plan.ai_collection_lines(rows, request_fn=llm), {"1": "PSA 9 or better pays."})
        self.assertEqual(llm.call_count, 1)


class SuggestionTests(unittest.TestCase):
    def _entries(self, specs):
        entries = []
        for card_id, raw, prices in specs:
            e = _eval(raw, prices)
            row = grading_plan.collection_row({"id": card_id, "name": card_id}, None, e)
            entries.append((row, e, prices))
        return entries

    def test_picks_most_profitable_grader_tier_respecting_caps_and_minimums(self) -> None:
        cards = [(f"c{i}", 50.0, {"CGC": {"10": 400.0, "9": 200.0}, "PSA": {"10": 400.0, "9": 200.0}}) for i in range(3)]
        entries = self._entries(cards)
        suggestion = grading_plan.suggest_submission(entries, _all_fees())
        # CGC Bulk ($15, min 3) beats Economy ($20) once three cards qualify.
        self.assertEqual((suggestion["grader"], suggestion["tier"]), ("CGC", "bulk"))
        self.assertEqual(len(suggestion["cardIds"]), 3)
        self.assertEqual(suggestion["expectedProfitUsd"], round(3 * (200 - 50 - 15) - 10, 2))
        two = grading_plan.suggest_submission(entries[:2], _all_fees())
        self.assertEqual(two["tier"], "economy")  # below the bulk minimum

    def test_collection_plan_groups_and_headline(self) -> None:
        cards = [
            ({"id": "g"}, None, _eval(50.0, {"CGC": {"10": 400.0, "9": 200.0}}), {"CGC": {"10": 400.0, "9": 200.0}}),
            ({"id": "s"}, None, _eval(100.0, {"PSA": {"10": 800.0, "9": 100.0}}), {"PSA": {"10": 800.0, "9": 100.0}}),
            ({"id": "k"}, None, _eval(100.0, {"PSA": {"10": 120.0}}), {"PSA": {"10": 120.0}}),
        ]
        payload, ai_rows = grading_plan.build_collection_plan(cards, _all_fees(), as_of="x")
        self.assertEqual({k: [r["cardId"] for r in v] for k, v in payload["groups"].items()},
                         {"grade": ["g"], "sell_raw": ["s"], "hold": [], "skip": ["k"]})
        self.assertEqual(payload["checkedCount"], 3)
        # "g" has no PSA prices: it falls back to CGC, so the headline names no grader and the
        # PSA-only package is empty.
        self.assertEqual(payload["headline"], "1 card worth grading · about +$120")
        self.assertEqual(payload["summary"], {"gradeCount": 1, "sellRawCount": 1, "holdCount": 0, "skipCount": 1,
                                              "expectedProfitUsd": 120.0, "grader": "CGC"})
        self.assertIsNone(payload["suggestedSubmission"])
        self.assertEqual(payload["prefer"], "psa")
        self.assertEqual([r["cardId"] for r in ai_rows], ["g", "s"])
        empty, _ = grading_plan.build_collection_plan([], _all_fees(), as_of="x")
        self.assertIsNone(empty["suggestedSubmission"])


def _fast_cgc_fees() -> dict:
    """PLAN_FEES with CGC Economy back in 45 business days (PSA Standard: 100)."""
    raw = json.loads(json.dumps(PLAN_FEES))
    raw["graders"]["CGC"]["tiers"][0]["turnaround_business_days"] = "40-45"
    return grading_analysis.parse_all_fees(raw)


class PsaFirstTests(unittest.TestCase):
    # PSA: fee 60 + ship 30; 9 at $300 on a $100 raw -> +110. CGC: fee 20 + ship 10.

    def test_psa_is_the_verdict_when_priced_and_best_mode_picks_best_value(self) -> None:
        prices = {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 900.0, "9": 400.0}}
        psa = _eval(100.0, prices)
        self.assertEqual((psa["best"]["grader"], psa["prefer"], psa["fallbackFromPsa"]), ("PSA", "psa", False))
        best = _eval(100.0, prices, prefer="best")
        self.assertEqual(best["best"]["grader"], "CGC")
        self.assertIsNone(best["alternative"])  # best mode never hints

    def test_falls_back_when_psa_has_no_prices_and_says_so(self) -> None:
        e = _eval(100.0, {"CGC": {"10": 900.0, "9": 400.0}})
        self.assertEqual((e["best"]["grader"], e["fallbackFromPsa"]), ("CGC", True))
        plan = grading_plan.build_card_plan(card_id="c", variant=None, card_eval=e, sales_by_grade_90d=None,
                                            fees_as_of=None, prices_as_of=None, as_of="x")
        self.assertTrue(plan["verdict"]["fallbackFromPsa"])
        self.assertEqual(plan["verdict"]["headline"], "Grade it at CGC")
        self.assertIn("No PSA prices", plan["verdict"]["facts"][0])
        self.assertFalse(_eval(100.0, {"CGC": {"10": 900.0, "9": 400.0}}, prefer="best")["fallbackFromPsa"])

    def test_alternative_more_needs_25_pct_and_20_usd(self) -> None:
        # CGC 9 at 300 -> +170 vs PSA +110: +60 (55%) -> "more".
        alt = _eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"9": 300.0}})["alternative"]
        self.assertEqual((alt["grader"], alt["kind"], alt["extraNetUsd"], alt["netUsd"]), ("CGC", "more", 60.0, 170.0))
        self.assertIsNone(alt["fasterBusinessDays"])
        self.assertEqual(alt["line"], "CGC: +$60 more")
        self.assertEqual((alt["tier"], alt["tierLabel"], alt["waitText"]), ("economy", "Economy", "~90 business days"))
        # +$20 but only 18% of PSA's +110 -> no hint.
        self.assertIsNone(_eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"9": 260.0}})["alternative"])
        # Big % but under $20: PSA 9 at 197 -> +7; CGC 9 at 155 -> +25 (+18) -> no hint.
        self.assertIsNone(_eval(100.0, {"PSA": {"10": 800.0, "9": 197.0}, "CGC": {"9": 155.0}})["alternative"])

    def test_alternative_faster_and_both(self) -> None:
        fees = _fast_cgc_fees()
        faster = _eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"9": 250.0}}, fees=fees)["alternative"]
        self.assertEqual((faster["kind"], faster["fasterBusinessDays"], faster["extraNetUsd"]), ("faster", 55, 10.0))
        self.assertEqual(faster["line"], "CGC: back ~11 weeks sooner")
        both = _eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"9": 400.0}}, fees=fees)["alternative"]
        self.assertEqual(both["kind"], "both")
        self.assertEqual(both["line"], "CGC: +$160 more, back ~11 weeks sooner")
        # Faster but nets less than PSA -> no hint.
        self.assertIsNone(_eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"9": 230.0}}, fees=fees)["alternative"])

    def test_best_mode_liquidity_tie_break(self) -> None:
        # CGC 9 at 250 -> +120 tops PSA's +110; within 10% -> more 90-day sales wins.
        prices = {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 500.0, "9": 250.0}}
        e = _eval(100.0, prices, prefer="best", sales={"PSA": 12, "CGC": 4})
        self.assertEqual(e["best"]["grader"], "PSA")
        self.assertEqual(e["tieBreak"], {"grader": "PSA", "over": "CGC", "sales90d": 12, "otherSales90d": 4})
        plan = grading_plan.build_card_plan(card_id="c", variant=None, card_eval=e, sales_by_grade_90d=None,
                                            fees_as_of=None, prices_as_of=None, as_of="x",
                                            sales90d_by_grader={"PSA": 12, "CGC": 4})
        self.assertIn("PSA over CGC: within 10% on net, more graded sales in 90 days (12 vs 4)", plan["verdict"]["facts"])
        self.assertEqual({g["grader"]: (g["sales90d"], g["best"]) for g in plan["graders"]},
                         {"PSA": (12, True), "CGC": (4, False)})
        kept = _eval(100.0, prices, prefer="best", sales={"PSA": 3, "CGC": 9})
        self.assertEqual((kept["best"]["grader"], kept["tieBreak"]["over"]), ("CGC", "PSA"))
        for sales in ({"PSA": 12}, {"CGC": 4}, {"PSA": 5, "CGC": 5}, None):
            e = _eval(100.0, prices, prefer="best", sales=sales)
            self.assertEqual((e["best"]["grader"], e["tieBreak"]), ("CGC", None))
        # Outside 10% (CGC 9 at 300 -> +170 vs +110): no tie-break even with more PSA sales.
        far = _eval(100.0, {"PSA": {"9": 300.0}, "CGC": {"9": 300.0}}, prefer="best", sales={"PSA": 50, "CGC": 1})
        self.assertEqual((far["best"]["grader"], far["tieBreak"]), ("CGC", None))

    def test_graders_wait_business_days_is_the_upper_bound(self) -> None:
        e = _eval(100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"9": 250.0}})
        plan = grading_plan.build_card_plan(card_id="c", variant=None, card_eval=e, sales_by_grade_90d=None,
                                            fees_as_of=None, prices_as_of=None, as_of="x")
        self.assertEqual({g["grader"]: g["waitBusinessDays"] for g in plan["graders"]}, {"PSA": 100, "CGC": 90})
        self.assertEqual({g["grader"]: g["sales90d"] for g in plan["graders"]}, {"PSA": None, "CGC": None})
        self.assertEqual(plan["prefer"], "psa")

    def test_normalize_prefer(self) -> None:
        self.assertEqual([grading_plan.normalize_prefer(v) for v in (None, "", " PSA ", "best", "cgc")],
                         ["psa", "psa", "psa", "best", None])


class CollectionSummaryTests(unittest.TestCase):
    def _entries(self, specs, prefer):
        return [({"id": cid, "name": cid}, None, _eval(raw, prices, prefer=prefer), prices) for cid, raw, prices in specs]

    SPECS = [
        # PSA +110 at a 9; CGC 9 at 300 -> +170 (hint fires in psa mode).
        ("a", 100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 800.0, "9": 300.0}}),
        # PSA only: 9 at 250 -> +60.
        ("b", 100.0, {"PSA": {"10": 600.0, "9": 250.0}}),
        ("s", 100.0, {"PSA": {"10": 800.0, "9": 100.0}}),
        ("k", 100.0, {"PSA": {"10": 120.0}}),
    ]

    def test_psa_mode_whole_grade_group_and_psa_only_package(self) -> None:
        payload, _ = grading_plan.build_collection_plan(self._entries(self.SPECS, "psa"), _all_fees(), as_of="x")
        # (110 + 30) + (60 + 30) - one PSA package of 2 (10 inbound + 20 return) = 200.
        self.assertEqual(payload["summary"], {"gradeCount": 2, "sellRawCount": 1, "holdCount": 0, "skipCount": 1,
                                              "expectedProfitUsd": 200.0, "grader": "PSA"})
        self.assertEqual(payload["headline"], "2 cards worth grading at PSA · about +$200")
        self.assertEqual(payload["suggestedSubmission"]["grader"], "PSA")
        rows = {r["cardId"]: r for g in payload["groups"].values() for r in g}
        self.assertEqual(rows["a"]["alternativeLine"], "CGC: +$60 more")
        self.assertIsNone(rows["b"]["alternativeLine"])

    def test_best_mode_headline_names_no_grader_and_sums_per_grader_packages(self) -> None:
        payload, _ = grading_plan.build_collection_plan(self._entries(self.SPECS, "best"), _all_fees(), as_of="x",
                                                        prefer="best")
        # a at CGC: (170 + 10) - CGC package 10 = 170; b at PSA: (60 + 30) - 30 = 60.
        self.assertEqual(payload["summary"]["expectedProfitUsd"], 230.0)
        self.assertIsNone(payload["summary"]["grader"])
        self.assertEqual(payload["headline"], "2 cards worth grading · about +$230")
        self.assertEqual(payload["prefer"], "best")
        self.assertTrue(all(r["alternativeLine"] is None for g in payload["groups"].values() for r in g))

    def test_no_grade_rows(self) -> None:
        payload, _ = grading_plan.build_collection_plan(self._entries(self.SPECS[2:], "psa"), _all_fees(), as_of="x")
        self.assertEqual(payload["summary"]["gradeCount"], 0)
        self.assertEqual(payload["summary"]["expectedProfitUsd"], 0.0)
        self.assertIsNone(payload["summary"]["grader"])
        self.assertEqual(payload["headline"], "Nothing worth grading right now")
        self.assertEqual(payload["noGradingDataCount"], 0)

    def test_cards_without_grading_data_are_counted(self) -> None:
        payload, _ = grading_plan.build_collection_plan(
            self._entries(self.SPECS[2:], "psa"), _all_fees(), as_of="x", no_data_count=1
        )
        self.assertEqual(payload["checkedCount"], 2)
        self.assertEqual(payload["noGradingDataCount"], 1)
        empty, _ = grading_plan.build_collection_plan([], _all_fees(), as_of="x", no_data_count=2)
        self.assertEqual(empty["headline"], "No graded prices for your cards yet")


def _graded(by_grader: dict[str, dict[str, float]]) -> str:
    return json.dumps({"graders": {
        grader: {g: [{"grader": grader, "grade": g, "variant": "Normal", "currencyCode": "USD", "market": p}]
                 for g, p in grades.items()}
        for grader, grades in by_grader.items()
    }})


def _raw(nm: float) -> str:
    return json.dumps({"variants": {"Normal": {"variant": "Normal", "variantKey": "normal",
                                               "conditions": {"NM": {"market": nm, "currencyCode": "USD"}}}}})


class ServiceTests(PlanFeeMixin, unittest.TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tempdir = tempfile.TemporaryDirectory()
        self.database_path = Path(self.tempdir.name) / "plan.sqlite"
        connection = connect(self.database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        for card_id, raw, graded in [
            ("c1", 100.0, {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 500.0, "9": 260.0}}),
            ("c2", 100.0, {"PSA": {"10": 120.0}}),
            ("c3", 5.0, {}),
        ]:
            upsert_card(connection, card_id=card_id, name=f"Card {card_id}", set_name="Base", number="1",
                        rarity="Rare", variant="Raw", language="English", supertype="Pokémon")
            connection.execute(
                "INSERT INTO card_price_snapshots (card_id, provider, graded_contexts_json, raw_contexts_json, "
                "display_currency_code, updated_at) VALUES (?,?,?,?,?,?)",
                (card_id, "scrydex", _graded(graded), _raw(raw), "USD", _FRESH),
            )
        for owner, card_id in [("alice", "c1"), ("alice", "c2"), ("alice", "c3"), ("bob", "c2")]:
            connection.execute(
                "INSERT INTO deck_entries (id, owner_user_id, item_kind, card_id, quantity, added_at, updated_at) "
                "VALUES (?,?,?,?,?,?,?)",
                (f"{owner}-{card_id}", owner, "raw", card_id, 1, _FRESH, _FRESH),
            )
        connection.commit()
        connection.close()
        self.service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.service._emit_structured_log = Mock()  # type: ignore[method-assign]
        self.env = patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-key"})
        self.env.start()

    def tearDown(self) -> None:
        self.env.stop()
        self.service.connection.close()
        self.tempdir.cleanup()
        super().tearDown()

    def _llm(self) -> Mock:
        return Mock(return_value={"content": [{"type": "text", "text": json.dumps({
            "reason": "A 9 or better beats selling it raw.",
            "checklist": ["Back corners: whitening", "Holo: surface scratches"],
        })}]})

    def test_card_plan_end_to_end_cached_and_owned_per_caller(self) -> None:
        llm = self._llm()
        with patch.object(anthropic_adapter, "anthropic_messages_request", llm):
            first = self.service.card_grading_plan("c1", owner_user_id="alice")
            second = self.service.card_grading_plan("c1", owner_user_id="bob")
            guest = self.service.card_grading_plan("c1")
        self.assertEqual(llm.call_count, 1)
        self.assertEqual(first["verdict"]["action"], "grade")
        # PSA-first: CGC nets $20 more at a 9 (130 vs 110) but that is under 25%, so no hint.
        self.assertEqual(first["verdict"]["grader"], "PSA")
        self.assertEqual(first["prefer"], "psa")
        self.assertFalse(first["verdict"]["fallbackFromPsa"])
        self.assertIsNone(first["alternative"])
        self.assertEqual(first["verdict"]["source"], "ai")
        self.assertEqual(first["checklistSource"], "ai")
        self.assertEqual({g["grader"] for g in first["graders"]}, {"PSA", "CGC"})
        self.assertEqual((first["owned"], second["owned"], guest["owned"]), (True, False, None))
        self.assertEqual(first["feesAsOf"], "2026-11-21")

    def test_card_plan_prefer_best_is_cached_apart_and_reads_sales(self) -> None:
        counts = {"PSA": {"10": 2, "9": 1}, "CGC": {}}
        sales = Mock(side_effect=lambda card, grader, grades, variant: dict(counts.get(grader, {})))
        llm = self._llm()
        with patch.object(anthropic_adapter, "anthropic_messages_request", llm), \
                patch.object(self.service, "_grading_sales_counts", sales):
            psa = self.service.card_grading_plan("c1")
            best = self.service.card_grading_plan("c1", prefer="best")
            best_again = self.service.card_grading_plan("c1", prefer="best")
        self.assertEqual(llm.call_count, 2)  # one per prefer
        self.assertEqual((psa["prefer"], psa["verdict"]["grader"]), ("psa", "PSA"))
        # CGC +130 vs PSA +110 is within 10%? No (20 > 13): CGC stays, no tie-break fact.
        self.assertEqual((best["prefer"], best["verdict"]["grader"]), ("best", "CGC"))
        self.assertEqual(best, best_again)
        self.assertEqual({g["grader"]: g["sales90d"] for g in best["graders"]}, {"PSA": 3, "CGC": None})
        self.assertEqual({g["grader"]: g["waitBusinessDays"] for g in psa["graders"]}, {"PSA": 100, "CGC": 90})
        self.assertEqual(psa["market"]["salesByGrade90d"], {"10": 2, "9": 1})
        self.assertNotIn("salesByGrade90d", best["market"])

    def test_collection_plan_prefer_best_cached_apart(self) -> None:
        # Both modes for one owner: the one-run-a-day cap is off (test_grading_daily_caps.py covers it).
        with patch.object(anthropic_adapter, "anthropic_messages_request", Mock(side_effect=OSError("x"))), \
                patch.dict(os.environ, {"GRADING_COLLECTION_DAILY_LIMIT": "0"}):
            psa = self.service.collection_grading_plan("alice")
            best = self.service.collection_grading_plan("alice", prefer="best")
        self.assertEqual((psa["prefer"], best["prefer"]), ("psa", "best"))
        self.assertEqual(psa["groups"]["grade"][0]["grader"], "PSA")
        self.assertEqual(best["groups"]["grade"][0]["grader"], "CGC")
        self.assertEqual(best["suggestedSubmission"]["grader"], "CGC")
        self.assertEqual(best["headline"], "1 card worth grading · about +$130")
        self.assertEqual(psa["summary"]["gradeCount"], 1)

    def test_card_plan_rules_fallback_and_no_content(self) -> None:
        with patch.object(anthropic_adapter, "anthropic_messages_request", Mock(side_effect=OSError("x"))):
            plan = self.service.card_grading_plan("c2")
        self.assertEqual(plan["verdict"]["action"], "skip")
        self.assertEqual(plan["verdict"]["source"], "rules")
        self.assertEqual(plan["checklist"], list(grading_plan.GENERIC_CHECKLIST))
        with self.assertRaises(NoGradingData):
            self.service.card_grading_plan("c3")
        self.assertIsNone(self.service.card_grading_plan("nope"))

    def test_collection_plan_is_owner_scoped_and_cached(self) -> None:
        llm = Mock(return_value={"content": [{"type": "text", "text": json.dumps({"lines": {"1": "CGC 9 or better pays."}})}]})
        with patch.object(anthropic_adapter, "anthropic_messages_request", llm):
            alice = self.service.collection_grading_plan("alice")
            again = self.service.collection_grading_plan("alice")
            bob = self.service.collection_grading_plan("bob")
        self.assertEqual(alice, again)
        self.assertEqual(alice["checkedCount"], 2)  # c3 has no graded prices
        self.assertEqual([r["cardId"] for r in alice["groups"]["grade"]], ["c1"])
        self.assertEqual(alice["groups"]["grade"][0]["reason"], "CGC 9 or better pays.")
        self.assertEqual(alice["groups"]["grade"][0]["grader"], "PSA")
        self.assertEqual(alice["headline"], "1 card worth grading at PSA · about +$110")
        self.assertEqual(alice["suggestedSubmission"]["grader"], "PSA")
        self.assertEqual(alice["reasonSource"], "ai")
        self.assertEqual(alice["suggestedSubmission"]["cardIds"], ["c1"])
        self.assertEqual(bob["checkedCount"], 1)
        self.assertEqual([r["cardId"] for g in bob["groups"].values() for r in g], ["c2"])
        self.assertEqual(llm.call_count, 1)  # bob has no rows for the AI; alice's second call hit the cache

    def test_chat_plans_for_cards_and_summary(self) -> None:
        plans = collection_grading.plans_for_cards(self.service, self.service.connection, ["c1", "c3"])
        self.assertEqual([p["card_id"] for p in plans], ["c1"])
        self.assertEqual(plans[0]["best_grader"], "PSA")
        self.assertEqual(plans[0]["grader_preference"], "psa")
        self.assertIsNone(plans[0]["alternative"])
        self.assertEqual(collection_grading.plans_for_cards(self.service, self.service.connection, ["c1"],
                                                            prefer="best")[0]["best_grader"], "CGC")
        self.assertEqual({g["grader"] for g in plans[0]["graders"]}, {"PSA", "CGC"})
        with patch.object(anthropic_adapter, "anthropic_messages_request", Mock(side_effect=AssertionError("no AI"))):
            summary = collection_grading.plan_summary(self.service, "alice")
        self.assertEqual(summary["grade_count"], 1)
        self.assertEqual(summary["suggested_submission"]["card_count"], 1)
        self.assertEqual(summary["grader_preference"], "psa")
        self.assertEqual(summary["grade_group_expected_profit_usd"], 110.0)
        self.assertEqual(summary["grade_group_grader"], "PSA")


class RouteTests(unittest.TestCase):
    def _handler(self, path: str, auth: str | None = None) -> tuple[SpotlightRequestHandler, dict]:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {"Authorization": auth} if auth else {}
        handler.service = MagicMock()
        captured: dict = {}

        def write_json(status: HTTPStatus, payload: dict) -> None:
            captured["status"] = status
            captured["payload"] = payload

        handler._write_json = write_json  # type: ignore[method-assign]
        handler._write_no_content = lambda: captured.__setitem__("status", HTTPStatus.NO_CONTENT)  # type: ignore[method-assign]
        return handler, captured

    def test_card_plan_dispatch_guest_and_signed_in(self) -> None:
        handler, captured = self._handler("/api/v1/cards/c1/grading-plan?variant=Holofoil")
        handler.service.card_grading_plan.return_value = {"cardId": "c1"}
        handler.do_GET()
        handler.service.card_grading_plan.assert_called_once_with(
            "c1", variant="Holofoil", owner_user_id=None, prefer="psa"
        )
        self.assertEqual(captured["status"], HTTPStatus.OK)
        handler, _ = self._handler("/api/v1/cards/c1/grading-plan", auth="Bearer t")
        handler.service.authenticator.resolve_identity.return_value = Mock(user_id="u1")
        handler.do_GET()
        handler.service.card_grading_plan.assert_called_once_with("c1", variant=None, owner_user_id="u1", prefer="psa")

    def test_card_plan_404_and_204(self) -> None:
        handler, captured = self._handler("/api/v1/cards/nope/grading-plan")
        handler.service.card_grading_plan.return_value = None
        handler.do_GET()
        self.assertEqual(captured["status"], HTTPStatus.NOT_FOUND)
        handler, captured = self._handler("/api/v1/cards/c1/grading-plan")
        handler.service.card_grading_plan.side_effect = NoGradingData("none")
        handler.do_GET()
        self.assertEqual(captured["status"], HTTPStatus.NO_CONTENT)

    def test_collection_plan_requires_identity_and_uses_it(self) -> None:
        handler, captured = self._handler("/api/v1/collection/grading-plan")
        handler._require_request_identity = Mock(return_value=None)  # type: ignore[method-assign]
        handler.do_POST()
        handler.service.collection_grading_plan.assert_not_called()
        handler, captured = self._handler("/api/v1/collection/grading-plan")
        handler._require_request_identity = Mock(return_value=Mock())  # type: ignore[method-assign]
        handler._read_json_body = Mock(return_value={})  # type: ignore[method-assign]
        handler.service._current_owner_user_id.return_value = "alice"
        handler.service.collection_grading_plan.return_value = {"checkedCount": 0}
        handler.do_POST()
        handler.service.collection_grading_plan.assert_called_once_with("alice", prefer="psa")
        self.assertEqual(captured["status"], HTTPStatus.OK)

    def test_prefer_param_and_body(self) -> None:
        handler, _ = self._handler("/api/v1/cards/c1/grading-plan?prefer=BEST")
        handler.service.card_grading_plan.return_value = {"cardId": "c1"}
        handler.do_GET()
        handler.service.card_grading_plan.assert_called_once_with("c1", variant=None, owner_user_id=None, prefer="best")
        handler, captured = self._handler("/api/v1/cards/c1/grading-plan?prefer=cheapest")
        handler.do_GET()
        self.assertEqual(captured["status"], HTTPStatus.BAD_REQUEST)
        handler.service.card_grading_plan.assert_not_called()
        for body, expected in (({"prefer": "best"}, "best"), ({"prefer": None}, "psa")):
            handler, captured = self._handler("/api/v1/collection/grading-plan")
            handler._require_request_identity = Mock(return_value=Mock())  # type: ignore[method-assign]
            handler._read_json_body = Mock(return_value=body)  # type: ignore[method-assign]
            handler.service._current_owner_user_id.return_value = "alice"
            handler.service.collection_grading_plan.return_value = {}
            handler.do_POST()
            handler.service.collection_grading_plan.assert_called_once_with("alice", prefer=expected)
        handler, captured = self._handler("/api/v1/collection/grading-plan")
        handler._require_request_identity = Mock(return_value=Mock())  # type: ignore[method-assign]
        handler._read_json_body = Mock(return_value={"prefer": "tag"})  # type: ignore[method-assign]
        handler.do_POST()
        self.assertEqual(captured["status"], HTTPStatus.BAD_REQUEST)
        handler.service.collection_grading_plan.assert_not_called()



class ProPaywallRouteTests(RouteTests):
    """Ekalight Pro gating on the grading plan routes; pro_entitlements.gated is the
    one switch (False whenever the pro_paywall_enabled flag is off)."""

    CARD = {"cardId": "c1", "verdict": {"grader": "PSA"},
            "graders": [{"grader": "PSA", "best": True}, {"grader": "CGC", "best": False}]}
    PLAN = {"prefer": "psa", "summary": {"gradeCount": 5},
            "groups": {"grade": [{"cardId": f"g{i}", "netAt9Usd": 10.0} for i in range(5)], "sell_raw": []}}

    def test_flag_off_card_plan_untouched(self) -> None:
        handler, captured = self._handler("/api/v1/cards/c1/grading-plan?prefer=best")
        handler.service.card_grading_plan.return_value = dict(self.CARD)
        with patch("pro_entitlements.gated", return_value=False):
            handler.do_GET()
        handler.service.card_grading_plan.assert_called_once_with("c1", variant=None, owner_user_id=None, prefer="best")
        self.assertEqual(len(captured["payload"]["graders"]), 2)
        self.assertNotIn("gradersLocked", captured["payload"])

    def test_flag_on_card_plan_psa_only(self) -> None:
        handler, captured = self._handler("/api/v1/cards/c1/grading-plan?prefer=best")
        handler.service.card_grading_plan.return_value = dict(self.CARD)
        with patch("pro_entitlements.gated", return_value=True):
            handler.do_GET()
        handler.service.card_grading_plan.assert_called_once_with("c1", variant=None, owner_user_id=None, prefer="psa")
        payload = captured["payload"]
        self.assertEqual(payload["graders"], [{"grader": "PSA", "best": True}])
        self.assertEqual((payload["gradersLocked"], payload["preferLocked"]), (True, True))

    def _collection(self, path: str, body: dict, gated: bool):
        handler, captured = self._handler(path)
        handler._require_request_identity = Mock(return_value=Mock())  # type: ignore[method-assign]
        handler._read_json_body = Mock(return_value=body)  # type: ignore[method-assign]
        handler.service._current_owner_user_id.return_value = "alice"
        handler.service.collection_grading_plan.return_value = json.loads(json.dumps(self.PLAN))
        handler.service.start_collection_grading_plan_job.return_value = {
            "jobId": "j", "status": "running", "plan": json.loads(json.dumps(self.PLAN))}
        handler.service.collection_grading_plan_job.return_value = {
            "jobId": "j", "status": "done", "plan": json.loads(json.dumps(self.PLAN))}
        with patch("pro_entitlements.gated", return_value=gated):
            if path.endswith("/jobs/j"):
                handler.do_GET()
            else:
                handler.do_POST()
        return handler, captured

    def test_collection_plan_sync_job_start_and_poll(self) -> None:
        for path in ("/api/v1/collection/grading-plan", "/api/v1/collection/grading-plan/jobs",
                     "/api/v1/collection/grading-plan/jobs/j"):
            with self.subTest(path=path, gated=False):
                _, captured = self._collection(path, {"prefer": "best"}, gated=False)
                payload = captured["payload"]
                plan = payload.get("plan", payload)
                self.assertEqual(len(plan["groups"]["grade"]), 5)
                self.assertNotIn("locked", plan)
            with self.subTest(path=path, gated=True):
                handler, captured = self._collection(path, {"prefer": "best"}, gated=True)
                payload = captured["payload"]
                plan = payload.get("plan", payload)
                self.assertEqual([r["cardId"] for r in plan["groups"]["grade"]], ["g0", "g1", "g2"])
                self.assertEqual(plan["locked"], {"count": 2, "expectedProfitUsd": 20.0})
                if path == "/api/v1/collection/grading-plan":
                    handler.service.collection_grading_plan.assert_called_once_with("alice", prefer="psa")
                    self.assertTrue(payload["preferLocked"])
                elif path.endswith("/jobs"):
                    handler.service.start_collection_grading_plan_job.assert_called_once_with("alice", "psa")
                    self.assertTrue(payload["preferLocked"])

if __name__ == "__main__":
    unittest.main()
