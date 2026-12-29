from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import collection_grading  # noqa: E402
import grading_analysis  # noqa: E402
import grading_plan  # noqa: E402
from mcp_server.assistant import length_guard  # noqa: E402

FEES = grading_analysis.parse_all_fees({
    "schema_version": 1, "as_of": "2026-12-01", "shipping_usd": 8.0,
    "graders": {"PSA": {
        "tiers": [{"id": "value", "name": "Value", "price_usd": 39.99, "max_declared_value_usd": 1000,
                   "turnaround_business_days": "90-100", "available": True}],
        "return_shipping": {"domestic_cards_up_to_2000_insured_usd": {"1-4": 20.0, "5-9": 25.0, "10-19": 30.0}},
    }},
})
PSA = FEES["PSA"]


class SharedShippingTests(unittest.TestCase):
    def line(self, gain: float, nine: float) -> dict:
        return {"best_grade": "PSA 10", "best_grade_price_usd": 300.0, "gain_vs_raw_usd": gain,
                "next_grade_gain_vs_raw_usd": nine, "shipping_usd": 28.0, "grading_cost_usd": 67.99,
                "verdict": "only_at_10"}

    def test_one_package_splits_the_shipping(self) -> None:
        # The prod case (2026-12-28): 21 cards, a 9 "loses $3.51" only because each paid all the shipping.
        lines = [self.line(248.0, -3.51) for _ in range(21)]
        self.assertEqual(collection_grading._share_shipping(lines, PSA), 21)
        self.assertEqual(lines[0]["shipping_usd"], 2.0)
        self.assertEqual((lines[0]["next_grade_gain_vs_raw_usd"], lines[0]["verdict"]), (22.49, "worth_it"))
        self.assertEqual(lines[0]["grading_cost_usd"], 41.99)

    def test_one_paying_card_pays_all_of_it(self) -> None:
        lines = [self.line(248.0, -3.51), self.line(-60.0, -70.0)]
        self.assertEqual(collection_grading._share_shipping(lines, PSA), 1)
        self.assertEqual(lines[0]["shipping_usd"], 28.0)

    def test_collection_plan_uses_the_share_too(self) -> None:
        def evaluate(thin=None):
            return grading_plan.evaluate_card(
                raw_price_usd=124.0, grader_prices={"PSA": {"10": 440.0, "9": 189.0}}, grader_trends=None,
                fees_by_grader=FEES, thin=thin,
            )
        alone = evaluate()
        self.assertEqual((alone["action"], alone["best"]["netAt9Usd"]), ("sell_raw", -2.99))
        together = grading_plan.share_shipping([alone] * 10, FEES)
        self.assertEqual((together[0]["action"], together[0]["best"]["netAt9Usd"]), ("grade", 21.21))
        self.assertIs(together[0]["best"], together[0]["evaluations"][0])
        self.assertEqual(grading_plan.share_shipping([alone], FEES), [alone])
        thin = grading_plan.share_shipping([evaluate({("PSA", "10")})] + [alone] * 5, FEES)[0]
        self.assertEqual(thin["action"], "hold")

    def test_the_users_own_costs(self) -> None:
        def total(**kwargs):
            fees = grading_analysis.custom_fees(PSA, **kwargs)
            return grading_analysis.build_analysis(
                card_id="c", variant=None, raw_price_usd=14.39, grade_prices_usd={"10": 145.01}, prices_as_of=None,
                fees=fees,
            )["totalCostUsd"]
        self.assertEqual(total(fee_usd=None, include_shipping=False), 39.99)
        self.assertEqual(total(fee_usd=25, include_shipping=False), 25.0)
        self.assertEqual(total(fee_usd=25, include_shipping=True), 53.0)
        self.assertEqual(PSA.inbound_shipping_usd, 8.0)


class AnswerCleanupTests(unittest.TestCase):
    def test_graded_prices_lose_the_tcgplayer_tag(self) -> None:
        clean = length_guard.strip_graded_tcgplayer_tag
        self.assertEqual(
            clean("A BGS 10 would be worth about **$748** (TCGplayer market price, Express tier)."),
            "A BGS 10 would be worth about **$748** (Express tier).",
        )
        self.assertEqual(clean("A PSA 10 is **$90** (TCGplayer market price)."), "A PSA 10 is **$90**.")
        for keep in (
            "Zorua is **$0.14** (TCGplayer market price).",
            "Its BGS 10 sale is **$650**, against **$119.90** raw (TCGplayer market price).",
        ):
            self.assertEqual(clean(keep), keep)

    def test_a_closing_repeat_of_the_list_goes(self) -> None:
        top = ("Its most valuable card is **Pikachu VMAX (188/185)** at **$139.33**. Others:\n\n"
               "- **Pikachu V** (170/185): **$36.14**\n- **Rayquaza** (138/185): **$23.83**")
        repeat = "\n\nTop cards are led by Pikachu VMAX (188/185) at **$139.33**, then $36.14 and $23.83."
        self.assertEqual(length_guard.drop_restated_prices(top + repeat), top)
        for keep in (top, top + "\n\nTogether they total **$199.30**.", top + "\n\nWant the full list?"):
            self.assertEqual(length_guard.drop_restated_prices(keep), keep)


if __name__ == "__main__":
    unittest.main()
