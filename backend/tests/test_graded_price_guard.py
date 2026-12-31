"""Junk graded prices (price_quality.graded_price_guard).

Staging 2026-11-25: np-37 Kyogre ex PSA 10 stored at 999999.0 led the
"PSA 10, price high to low" browse and the card page's PSA 10 row. One guard
drops it in all three readers: the search price index, the Price Trend graded
rows and "Worth grading?" (which reads those rows).
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import search_price_index as spi  # noqa: E402
from catalog_tools import (  # noqa: E402
    apply_schema,
    card_price_trend_list,
    connect,
    label_other_printings,
    upsert_card,
    upsert_price_snapshot,
)
from price_quality import graded_price_guard, is_sentinel_price  # noqa: E402
from server import SpotlightScanService  # noqa: E402


def _usd(amount, currency):  # noqa: ANN001
    return float(amount) if str(currency or "USD").upper() == "USD" else None


def _graded(entries: dict[tuple[str, str], float], *, variant: str = "Holofoil", special: set | None = None) -> dict:
    graders: dict[str, dict[str, list[dict]]] = {}
    for (grader, grade), price in entries.items():
        entry = {"grader": grader, "grade": grade, "variant": variant, "market": price, "currencyCode": "USD"}
        if special and (grader, grade) in special:
            entry["isSigned"] = True
        graders.setdefault(grader, {})[grade] = [entry]
    return {"graders": graders}


# np-37 Kyogre ex as staging served it (price-trends, 2026-11-25).
KYOGRE = {
    ("PSA", "10"): 999999.0, ("PSA", "9"): 1134.75, ("PSA", "8"): 399.77, ("PSA", "7"): 329.74,
    ("CGC", "9"): 376.72, ("BGS", "9.5"): 483.21, ("ACE", "6"): 115.21,
}
# 1st-edition shadowless Charizard (local snapshot): a real ~$520k PSA 10.
CHARIZARD = {
    ("PSA", "10"): 521420.09, ("PSA", "9"): 68537.88, ("CGC", "10"): 91872.39, ("BGS", "9.5"): 77792.55,
}


class SentinelTests(unittest.TestCase):
    def test_all_nines_are_sentinels(self) -> None:
        for value in (99999, 99999.0, 99999.99, 999999, 999999.0, 999999.99, 9999999.0):
            self.assertTrue(is_sentinel_price(value), value)

    def test_real_prices_are_not(self) -> None:
        for value in (9999.0, 9999.99, 199999.99, 444000.0, 99998.0, 99999.5, 100000.0, None, "999999", True):
            self.assertFalse(is_sentinel_price(value), value)


class GuardTests(unittest.TestCase):
    def guard(self, entries: dict, **kwargs) -> object:
        return graded_price_guard(_graded(entries, **kwargs), variant=None, to_usd=_usd)

    def test_placeholder_kyogre_psa10_rejected_rest_kept(self) -> None:
        guard = self.guard(KYOGRE)
        self.assertEqual(guard.rejected, frozenset({("PSA", "10")}))

    def test_sentinel_rejected_even_without_siblings(self) -> None:
        self.assertEqual(self.guard({("PSA", "8"): 99999.99}).rejected, frozenset({("PSA", "8")}))

    def test_real_high_end_kept(self) -> None:
        self.assertEqual(self.guard(CHARIZARD).rejected, frozenset())
        # No.2 Trainer PSA 10 at $444k is the card's only graded price: nothing to judge against.
        self.assertEqual(self.guard({("PSA", "10"): 444000.0}).rejected, frozenset())
        # A steep but real gem premium (JP Shining Charizard ~17x its best other grade).
        self.assertEqual(self.guard({("PSA", "10"): 90112.89, ("PSA", "9"): 5305.74, ("BGS", "9.5"): 4000.0}).rejected,
                         frozenset())

    def test_implausible_vs_siblings_rejected(self) -> None:
        # Not a sentinel: $45k PSA 7 against siblings that top out at ~$40.
        guard = self.guard({("PSA", "7"): 45000.0, ("PSA", "9"): 39.64, ("PSA", "10"): 30.0, ("CGC", "9"): 20.0})
        self.assertEqual(guard.rejected, frozenset({("PSA", "7")}))

    def test_thresholds(self) -> None:
        # > 100x but under the $10k floor: a cheap card's gem premium, kept.
        self.assertEqual(self.guard({("PSA", "10"): 9000.0, ("PSA", "9"): 20.0, ("PSA", "8"): 10.0}).rejected,
                         frozenset())
        # Above the floor at exactly 100x: kept (strictly more than 100x rejects).
        self.assertEqual(self.guard({("PSA", "10"): 20000.0, ("PSA", "9"): 200.0, ("PSA", "8"): 100.0}).rejected,
                         frozenset())
        self.assertEqual(self.guard({("PSA", "10"): 20000.01, ("PSA", "9"): 200.0, ("PSA", "8"): 100.0}).rejected,
                         frozenset({("PSA", "10")}))

    def test_one_sibling_is_not_enough_to_judge(self) -> None:
        # Which of the two is wrong is unknowable: keep both.
        self.assertEqual(self.guard({("CGC", "10"): 132000.0, ("PSA", "9"): 80.0}).rejected, frozenset())

    def test_specials_and_sentinels_never_vouch_as_siblings(self) -> None:
        guard = self.guard(
            {("PSA", "10"): 50000.0, ("PSA", "9"): 999999.0, ("BGS", "10"): 400000.0, ("CGC", "9"): 100.0,
             ("CGC", "8"): 80.0},
            special={("BGS", "10")},
        )
        self.assertIn(("PSA", "10"), guard.rejected)
        self.assertIn(("PSA", "9"), guard.rejected)

    def test_unconvertible_currency_skips_ratio_but_not_sentinel(self) -> None:
        graded = {"graders": {"PSA": {
            "10": [{"grade": "10", "variant": "Holofoil", "market": 5_000_000.0, "currencyCode": "JPY"}],
            "9": [{"grade": "9", "variant": "Holofoil", "market": 999999.0, "currencyCode": "JPY"}],
        }}}
        guard = graded_price_guard(graded, variant=None, to_usd=_usd)
        self.assertEqual(guard.rejected, frozenset({("PSA", "9")}))


class ReadersAgreeTests(unittest.TestCase):
    """Search facets, Price Trend graded rows and Worth grading? drop the same row."""

    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.database_path = Path(self.tempdir.name) / "guard.sqlite"
        self.connection = connect(self.database_path)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        for card_id, name, graded in (("np-37", "Kyogre ex", KYOGRE), ("base1-4", "Charizard", CHARIZARD)):
            upsert_card(
                self.connection, card_id=card_id, name=name, set_name="Fixture", number="1",
                rarity="Rare", variant="Raw", language="English", source_provider="scrydex",
                source_record_id=card_id, supertype="Pokémon",
            )
            upsert_price_snapshot(
                self.connection, card_id=card_id, provider="scrydex", display_currency_code="USD",
                raw_contexts={"variants": {"Holofoil": {"variant": "Holofoil", "conditions": {
                    "NM": {"condition": "NM", "variant": "Holofoil", "market": 278.37, "currencyCode": "USD"}}}}},
                graded_contexts=_graded(graded),
            )
        self.connection.commit()

    def tearDown(self) -> None:
        self.connection.close()
        self.tempdir.cleanup()

    def test_search_facets_drop_the_placeholder(self) -> None:
        facets = spi.compute_facets(self.connection, ["np-37", "base1-4"], main_pricing=lambda _id: None)
        kyogre = {(f.grader, f.grade): f.amount_usd for f in facets["np-37"] if f.lane == spi.LANE_GRADED}
        self.assertNotIn(("PSA", "10"), kyogre)
        self.assertEqual(kyogre[("PSA", "9")], 1134.75)
        charizard = {(f.grader, f.grade): f.amount_usd for f in facets["base1-4"] if f.lane == spi.LANE_GRADED}
        self.assertEqual(charizard[("PSA", "10")], 521420.09)

    def test_price_trend_rows_drop_the_placeholder_even_when_filtered_to_psa(self) -> None:
        for grader in (None, "PSA"):
            trend = card_price_trend_list(self.connection, "np-37", mode="graded", provider="scrydex", grader=grader)
            keys = [row["key"] for row in trend["rows"]]
            self.assertNotIn("PSA 10", keys)
            self.assertIn("PSA 9", keys)
        trend = card_price_trend_list(self.connection, "base1-4", mode="graded", provider="scrydex")
        self.assertIn("PSA 10", [row["key"] for row in trend["rows"]])

    def test_grading_analysis_ignores_the_placeholder(self) -> None:
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        try:
            with patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
                analysis = service.card_grading_analysis("np-37")
        finally:
            service.connection.close()
        grades = {outcome["grade"]: outcome["priceUsd"] for outcome in analysis["outcomes"]}
        self.assertNotIn("10", grades)
        self.assertEqual(grades["9"], 1134.75)
        self.assertNotIn("999999", json.dumps(analysis))


class OtherPrintingTests(unittest.TestCase):
    """A grade with no regular copy on file takes the reverse holo's price: shown, and named
    (prod 2026-12-30: Legendary Collection Snorlax, PSA 6 $30, PSA 4 $1,166)."""

    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.path = Path(self.tempdir.name) / "printings.sqlite"
        connection = connect(self.path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        upsert_card(
            connection, card_id="base6-64", name="Snorlax", set_name="Legendary Collection", number="64/110",
            rarity="Uncommon", variant="Raw", language="English", source_provider="scrydex",
            source_record_id="base6-64", supertype="Pokémon",
        )
        prices = {
            "10": {"Normal": 909.69, "Reverse Holofoil": 40690.5}, "9": {"Normal": 210.99, "Reverse Holofoil": 7619.78},
            "8": {"Reverse Holofoil": 3112.55}, "4": {"Reverse Holofoil": 1165.9},
        }
        upsert_price_snapshot(
            connection, card_id="base6-64", provider="scrydex", display_currency_code="USD",
            raw_contexts={"variants": {"Normal": {"variant": "Normal", "conditions": {
                "NM": {"condition": "NM", "variant": "Normal", "market": 20.0, "currencyCode": "USD"}}}}},
            graded_contexts={"graders": {"PSA": {grade: [
                {"grader": "PSA", "grade": grade, "variant": variant, "market": price, "currencyCode": "USD"}
                for variant, price in by_variant.items()
            ] for grade, by_variant in prices.items()}}},
        )
        connection.commit()
        connection.close()
        self.service = SpotlightScanService(self.path, REPO_ROOT)
        self.addCleanup(lambda: self.service.connection.close())

    def rows(self, variant: str | None = None) -> dict[str, tuple]:
        trend = self.service.card_price_trends("base6-64", mode="graded", variant=variant)
        return {row["key"]: (row["label"], row["currentPrice"]) for row in trend["rows"]}

    def test_the_other_printing_is_named_never_hidden(self) -> None:
        self.assertEqual(self.rows(), {
            "PSA 10": ("PSA 10", 909.69), "PSA 9": ("PSA 9", 210.99),
            "PSA 8": ("PSA 8 · Reverse Holofoil", 3112.55), "PSA 4": ("PSA 4 · Reverse Holofoil", 1165.9),
        })
        self.assertEqual({label for label, _ in self.rows("Reverse Holofoil").values()}, {"PSA 10", "PSA 9", "PSA 8", "PSA 4"})

    def test_grading_advice_never_uses_it(self) -> None:
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            analysis = self.service.card_grading_analysis("base6-64")
        self.assertEqual({row["grade"]: row["priceUsd"] for row in analysis["outcomes"]}, {"10": 909.69, "9": 210.99})
        self.assertEqual(set(self.service.grading_plan_inputs("base6-64")[1]["PSA"]), {"10", "9"})

    def test_two_names_for_one_printing_are_not_labelled(self) -> None:
        rows = [{"label": "PSA 9", "variant": "Unlimited"}, {"label": "PSA 8", "variant": "Unlimited"}]
        self.assertEqual([r["label"] for r in label_other_printings(rows, requested=None, main_printing="Normal")], ["PSA 9", "PSA 8"])
        rows = [{"label": "PSA 9", "variant": "First Edition Holofoil"}]
        self.assertEqual(label_other_printings(rows, requested=None, main_printing="First Edition")[0]["label"], "PSA 9")

    def test_a_list_that_is_all_another_printing_is_labelled(self) -> None:
        # 2,815 cards on production: the regular card has no PSA price at all.
        rows = [{"label": "PSA 9", "variant": "Reverse Holofoil"}, {"label": "PSA 8", "variant": "Reverse Holofoil"}]
        label_other_printings(rows, requested=None, main_printing="Normal")
        self.assertEqual([r["label"] for r in rows], ["PSA 9 · Reverse Holofoil", "PSA 8 · Reverse Holofoil"])


if __name__ == "__main__":
    unittest.main()
