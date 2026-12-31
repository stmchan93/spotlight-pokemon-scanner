from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import grading_analysis  # noqa: E402
import grading_plan  # noqa: E402
from grading_trust import BANDS, candidate_band, ten_counts_in_total, untrusted_reason  # noqa: E402

# One flat $60 cost per grader, so a band never turns on the real fee file.
FEES = grading_analysis.parse_all_fees({
    "as_of": "2026-12-01",
    "shipping_usd": 20.0,
    "graders": {
        grader: {"tiers": [{"id": "flat", "name": "Flat", "price_usd": 40.0, "max_declared_value_usd": None,
                            "turnaround_business_days": "40", "available": True}]}
        for grader in ("PSA", "CGC")
    },
})

KEPT = {
    "Base Pikachu 58": (6.18, {"9": 100.04, "10": 505.78}),
    "Jungle Vaporeon 28": (21.44, {"8": 65.73, "9": 134.63, "10": 446.80}),
    "Base Venusaur 15": (143.96, {"8": 282.68, "9": 578.84, "10": 3493.38}),
    "Delta Reign Sprigatito 105": (7.50, {"8": 14.0, "9": 88.35, "10": 185.43}),
    "Delta Reign Kecleon 117": (19.26, {"9": 87.36, "10": 345.20}),
    "Glaceon-EX 20": (15.55, {"8": 59.92, "9": 98.78, "10": 666.26}),
    "Umbreon ex 161": (1009.0, {"9": 1585.0, "10": 6938.0}),
    "Moonbreon": (2051.0, {"9": 2230.0, "10": 4474.0}),
}
REJECTED = {
    "XY69 Rayquaza-EX": (244.65, {"8": 861.95, "9": 6008.11, "10": 49925.71}, "ten_too_high"),
    "Persian sv3pt5-53": (0.18, {"8": 55.91, "9": 119.81, "10": 645.39}, "raw_too_low"),
    "Zekrom sm75-46": (1.39, {"8": 7.21, "9": 781.0, "10": 2220.47}, "raw_too_low"),
    "Kamado swsh10-149": (0.09, {"9": 245.0, "10": 948.59}, "raw_too_low"),
    # Not proven wrong; a PSA 10 at 108-256x raw is doubtful, so left out.
    "Suicune dp3-19": (66.52, {"8": 764.70, "9": 1517.64, "10": 17024.09}, "ten_too_high"),
    "Arceus pl4-AR3": (38.58, {"8": 194.24, "9": 909.89, "10": 5833.64}, "ten_too_high"),
    "Aggron ex16-1": (23.96, {"8": 66.98, "9": 553.78, "10": 2593.97}, "ten_too_high"),
    "Yveltal-EX XY150": (15.46, {"8": 53.79, "9": 358.20, "10": 1864.83}, "ten_too_high"),
}
SUDOWOODO = (0.14, {"9": 1874.17})  # me4-43, CGC only


def evaluate(raw, prices, **kwargs):
    return grading_plan.evaluate_card(
        raw_price_usd=raw, grader_prices=prices, grader_trends=kwargs.pop("trends", None), fees_by_grader=FEES, **kwargs
    )


class UntrustedReasonTests(unittest.TestCase):
    def test_real_cards(self) -> None:
        for name, (raw, prices) in KEPT.items():
            with self.subTest(name):
                self.assertIsNone(untrusted_reason(raw, prices))
        for name, (raw, prices, reason) in REJECTED.items():
            with self.subTest(name):
                self.assertEqual(untrusted_reason(raw, prices), reason)
        self.assertEqual(untrusted_reason(*SUDOWOODO), "raw_too_low")

    def test_limits_are_inclusive(self) -> None:
        self.assertIsNone(untrusted_reason(5.0, {"9": 125.0, "10": 500.0}))
        self.assertEqual(untrusted_reason(4.99, {"9": 20.0}), "raw_too_low")
        self.assertEqual(untrusted_reason(5.0, {"9": 125.01}), "below_ten_too_high")
        self.assertEqual(untrusted_reason(5.0, {"10": 500.01}), "ten_too_high")

    def test_missing_grades(self) -> None:
        self.assertIsNone(untrusted_reason(20.0, {"10": 400.0}))
        self.assertIsNone(untrusted_reason(20.0, {"9": 100.0}))
        # No 9: an 8 over the same limit is no more believable.
        self.assertEqual(untrusted_reason(20.0, {"8": 600.0, "10": 900.0}), "below_ten_too_high")

    def test_zero_and_none_prices(self) -> None:
        for raw in (None, 0, 0.0, -1.0):
            self.assertEqual(untrusted_reason(raw, {"9": 100.0}), "raw_too_low")
        for prices in ({}, {"10": None}, {"10": 0, "9": 0.0}, {"9.5": 100.0}):
            self.assertEqual(untrusted_reason(20.0, prices), "no_prices")
        self.assertIsNone(untrusted_reason(20.0, {"10": None, "9": 100.0}))


class CandidateBandTests(unittest.TestCase):
    def test_real_cards(self) -> None:
        for name, (raw, prices) in KEPT.items():
            with self.subTest(name):
                card_eval = evaluate(raw, {"PSA": prices})
                # Kecleon makes under $10 at a 9 with these fees: worth sending only for the 10.
                band = "needs_ten" if "Kecleon" in name else "gem"
                self.assertEqual((candidate_band(card_eval), ten_counts_in_total(card_eval)), (band, True))
        for name, (raw, prices, reason) in REJECTED.items():
            with self.subTest(name):
                card_eval = evaluate(raw, {"PSA": prices})
                self.assertEqual((card_eval["thin"], card_eval["untrustedReason"]), ("10", reason))
                self.assertIsNone(candidate_band(card_eval))
                self.assertFalse(ten_counts_in_total(card_eval))

    def check(self, raw, psa, band, counts, thin=()):
        card_eval = evaluate(raw, {"PSA": psa}, thin={("PSA", grade) for grade in thin})
        self.assertEqual((candidate_band(card_eval), ten_counts_in_total(card_eval)), (band, counts))
        return card_eval

    def test_needs_ten(self) -> None:
        self.check(100.0, {"10": 400.0, "9": 120.0}, "needs_ten", True)
        self.check(100.0, {"10": 400.0}, "thin", False)  # no 9 to check the 10 against

    def test_a_gem_needs_a_solid_nine(self) -> None:
        one_sale = self.check(100.0, {"10": 800.0, "9": 300.0}, "thin", False, thin=("9",))
        # The card page's verdict is unchanged: "thin" still means the top grade.
        self.assertEqual((one_sale["thin"], one_sale["thinGrades"], one_sale["action"]), (None, ["9"], "grade"))
        self.check(100.0, {"10": 800.0, "8": 300.0}, "thin", False)
        self.check(100.0, {"10": 800.0, "9": 300.0, "8": 200.0}, "gem", True, thin=("8",))

    def test_a_gem_makes_at_least_the_minimum_at_a_nine(self) -> None:
        small = self.check(19.26, {"10": 345.20, "9": 87.36}, "needs_ten", True)
        self.assertTrue(0 < small["best"]["netAt9Usd"] < grading_plan.MIN_PROFIT_USD)
        self.assertEqual(small["action"], "grade")  # the card page's verdict is unchanged

    def test_a_ten_far_above_its_nine_is_left_out_of_totals(self) -> None:
        self.check(50.0, {"10": 2250.0, "9": 150.0}, "gem", True)  # exactly 15x
        wild = self.check(50.0, {"10": 2250.01, "9": 150.0}, "gem", False)
        self.assertIsNotNone(wild["best"]["netAt10Usd"])  # the card page still shows it
        self.check(50.0, {"10": 1500.0, "9": 100.0}, "needs_ten", True)
        self.check(50.0, {"10": 1500.01, "9": 100.0}, "thin", False)

    def test_a_missing_or_thin_ten_never_counts(self) -> None:
        self.check(100.0, {"9": 300.0}, "gem", False)
        self.check(100.0, {"10": 800.0, "9": 300.0}, "thin", False, thin=("10",))

    def test_thin_only_when_it_could_pay(self) -> None:
        few = {("PSA", "10")}
        self.assertEqual(candidate_band(evaluate(100.0, {"PSA": {"10": 400.0, "9": 120.0}}, thin=few)), "thin")
        self.assertIsNone(candidate_band(evaluate(100.0, {"PSA": {"10": 150.0}}, thin=few)))
        raw, prices, _ = REJECTED["XY69 Rayquaza-EX"]
        self.assertIsNone(candidate_band(evaluate(raw, {"PSA": prices}, thin=few)))

    def test_no_profit_and_falling_prices_are_not_candidates(self) -> None:
        self.assertIsNone(candidate_band(evaluate(100.0, {"PSA": {"10": 165.0}})))
        falling = evaluate(100.0, {"PSA": {"10": 800.0, "9": 300.0}}, trends={"PSA": {"9": -30.0}})
        self.assertEqual(falling["action"], "hold")
        self.assertIsNone(candidate_band(falling))

    def test_other_graders_are_never_candidates(self) -> None:
        prices = {"10": 800.0, "9": 300.0}
        fallback = evaluate(100.0, {"CGC": prices})
        self.assertEqual((fallback["action"], fallback["fallbackFromPsa"]), ("grade", True))
        self.assertIsNone(candidate_band(fallback))
        self.assertFalse(ten_counts_in_total(fallback))
        best = evaluate(100.0, {"PSA": prices, "CGC": {"10": 900.0, "9": 400.0}}, prefer="best")
        self.assertEqual(best["best"]["grader"], "CGC")
        self.assertIsNone(candidate_band(best))

    def test_shared_shipping_keeps_the_band(self) -> None:
        evals = [evaluate(raw, {"PSA": prices}) for raw, prices in KEPT.values()]
        evals.append(evaluate(REJECTED["Suicune dp3-19"][0], {"PSA": REJECTED["Suicune dp3-19"][1]}))
        bands = [candidate_band(e) for e in grading_plan.share_shipping(evals, FEES)]
        self.assertEqual(bands, ["gem"] * len(KEPT) + [None])
        one_sale = evaluate(100.0, {"PSA": {"10": 800.0, "9": 300.0}}, thin={("PSA", "9")})
        shared = grading_plan.share_shipping([one_sale, *evals], FEES)[0]
        self.assertEqual(candidate_band(shared), "thin")

    def test_bands(self) -> None:
        self.assertEqual(BANDS, ("gem", "needs_ten", "thin"))


if __name__ == "__main__":
    unittest.main()
