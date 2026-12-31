"""The app's collection surfaces withhold the same prices the chat tools do
(price_quality). A raw price above the card's own PSA 10 is shown and counted
(owner, 2026-12-30); so is a stale one."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_price_quality import PriceQualityCase  # noqa: E402
from test_mcp_tools import USER_A, _days_ago  # noqa: E402
import price_quality  # noqa: E402
from request_auth import RequestIdentity  # noqa: E402
from server import utc_now  # noqa: E402


class AppPriceQualityTests(PriceQualityCase):
    def _seed(self) -> None:
        self.any_card("fresh", "Fresh Card")
        self.scrydex_price("fresh", 50.0)
        self.history("fresh", [(day, 50.0) for day in range(0, 40)], variant="Holofoil")
        # Scrydex raw cells stopped 125 days ago; the snapshot clock is fresh.
        self.any_card("stale", "Stale Card")
        self.scrydex_price("stale", 461.96)
        self.history("stale", [(day, 461.96) for day in range(125, 200)], variant="Holofoil")
        # Raw $500 vs its own PSA 10 $351.94 (1.42x: under the old 1.5x guard).
        self.any_card("phantom", "Phantom Card")
        self.scrydex_price("phantom", 500.0)
        self.history("phantom", [(day, 500.0) for day in range(0, 40)], variant="Holofoil")
        self.psa10_cell("phantom", 0, 351.94)
        self.holding("h-fresh", USER_A, "fresh", quantity=2, added_days_ago=60)
        self.holding("h-stale", USER_A, "stale", added_days_ago=60)
        self.holding("h-phantom", USER_A, "phantom", added_days_ago=60)
        self.conn.commit()

    def as_user(self):
        return self.service.request_identity_context(RequestIdentity(user_id=USER_A, auth_source="test"))

    def entries_by_id(self, payload):
        return {entry["id"]: entry for entry in payload["entries"]}

    def test_collection_rows_and_total(self) -> None:
        payload = self.service.deck_entries_for_owner(USER_A)
        # A stale price is still the last known value: shown and counted.
        self.assertEqual(payload["summary"]["totalValue"], 1061.96)
        self.assertEqual(payload["summary"]["stalePriceCount"], 0)
        self.assertEqual(payload["summary"]["untrustedPriceCount"], 0)
        rows = self.entries_by_id(payload)
        stale = rows["h-stale"]["card"]["pricing"]
        self.assertEqual(stale["market"], 461.96)
        self.assertNotIn("priceStatus", stale)
        phantom = rows["h-phantom"]["card"]["pricing"]
        self.assertEqual(phantom["market"], 500.0)
        self.assertNotIn("priceStatus", phantom)
        self.assertIsNotNone(rows["h-phantom"]["sparkPoints"])
        fresh = rows["h-fresh"]["card"]["pricing"]
        self.assertEqual(fresh["market"], 50.0)
        self.assertNotIn("priceStatus", fresh)

    def test_chart_counts_a_raw_price_above_its_psa10(self) -> None:
        with self.as_user():
            history = self.service.deck_history(range_label="30D", time_zone_name="UTC")
        values = {point["totalValue"] for point in history["points"]}
        self.assertEqual(values, {1061.96})
        self.assertEqual(history["summary"]["currentValue"], 1061.96)
        self.assertEqual(history["summary"]["deltaValue"], 0.0)
        self.assertEqual(history["coverage"]["stalePriceCount"], 0)
        self.assertEqual(history["coverage"]["untrustedPriceCount"], 0)

    def test_chart_keeps_a_card_whose_price_is_current_again(self) -> None:
        # A gap in observations that ended is not stale: the holding counts.
        self.history("stale", [(day, 461.96) for day in range(0, 3)], variant="Holofoil")
        self.conn.commit()
        with self.as_user():
            history = self.service.deck_history(range_label="30D", time_zone_name="UTC")
        self.assertEqual(history["summary"]["currentValue"], 1061.96)
        self.assertEqual(history["coverage"]["stalePriceCount"], 0)

    def test_watchlist_row(self) -> None:
        self.conn.execute(
            "INSERT INTO card_favorites (owner_user_id, card_id, variant_key, created_at) VALUES (?, ?, '', ?)",
            ("user-b", "stale", utc_now()),
        )
        self.conn.commit()
        entry = self.service._compute_card_favorites_for_owner("user-b")["entries"][0]
        self.assertEqual(entry["marketPrice"], 461.96)
        self.assertNotIn("priceStatus", entry["card"]["pricing"])

    def test_insights_tracker_row(self) -> None:
        with self.as_user():
            rows = {row["entryId"]: row for row in self.service._compute_portfolio_performance()["rows"]}
        self.assertEqual(rows["h-stale"]["currentPrice"], 461.96)
        self.assertIsNone(rows["h-stale"]["priceStatus"])
        self.assertEqual((rows["h-phantom"]["currentPrice"], rows["h-phantom"]["priceStatus"]), (500.0, None))
        self.assertEqual(rows["h-fresh"]["currentPrice"], 50.0)
        self.assertIsNone(rows["h-fresh"]["priceStatus"])

    def test_card_detail(self) -> None:
        context = self.service._raw_pricing_context()
        detail = self.service._card_detail_for_context("stale", pricing_context=context)
        self.assertEqual(detail["card"]["pricing"]["market"], 461.96)
        self.assertNotIn("priceStatus", detail["card"]["pricing"])
        fresh = self.service._card_detail_for_context("fresh", pricing_context=context)
        self.assertEqual(fresh["card"]["pricing"]["market"], 50.0)

    def test_chat_counts_match_the_app(self) -> None:
        # Same total as the app's chart.
        result = self.call("get_my_collection")
        self.assertEqual(result["total_value_usd"], 1061.96)
        self.assertNotIn("stale_price_count", result)
        self.assertNotIn("untrusted_price_count", result)


class OddSlabPriceTests(PriceQualityCase):
    """An odd slab price is shown and counted, never hidden (owner, 2026-12-30). Infernape LV.X DP10:
    PSA 10 $19.75 beside a $2,182 PSA 9."""

    def _seed(self) -> None:
        self.any_card("dpp-DP10", "Infernape LV.X")
        self.scrydex_price("dpp-DP10", 350.0)
        graders = {"PSA": {}}
        for grade, price in (("10", 19.75), ("9", 2182.02), ("8", 1096.77), ("7", 428.53)):
            graders["PSA"][grade] = [{
                "grader": "PSA", "grade": grade, "variant": "Holofoil", "variantKey": "holofoil",
                "market": price, "low": price, "currencyCode": "USD",
            }]
            for day in range(0, 40):
                self.cell("dpp-DP10", day, price, lane="graded", grader="PSA", grade=grade, variant="holofoil")
        self.conn.execute(
            "UPDATE card_price_snapshots SET graded_contexts_json = ? WHERE card_id = 'dpp-DP10'",
            (json.dumps({"graders": graders}),),
        )
        for grade in ("10", "9"):
            self.holding(f"h-{grade}", USER_A, "dpp-DP10", added_days_ago=60)
            self.conn.execute(
                "UPDATE deck_entries SET item_kind = 'slab', grader = 'PSA', grade = ?, condition = NULL WHERE id = ?",
                (grade, f"h-{grade}"),
            )
        self.conn.commit()

    def as_user(self):
        return self.service.request_identity_context(RequestIdentity(user_id=USER_A, auth_source="test"))

    def test_card_page_and_chart_show_it(self) -> None:
        ten = self.service._display_pricing_summary_for_card("dpp-DP10", grader="PSA", grade="10")
        self.assertEqual(ten["market"], 19.75)
        chart = self.service.card_market_history("dpp-DP10", grader="PSA", grade="10")
        self.assertEqual(chart["currentPrice"], 19.75)
        rows = {row["key"]: row for row in self.service.card_price_trends("dpp-DP10", mode="graded")["rows"]}
        self.assertEqual(rows["PSA 10"]["currentPrice"], 19.75)

    def test_collection_value_and_chart_count_it(self) -> None:
        payload = self.service.deck_entries_for_owner(USER_A)
        self.assertEqual(payload["summary"]["totalValue"], 2201.77)
        self.assertEqual(payload["summary"]["untrustedPriceCount"], 0)
        with self.as_user():
            history = self.service.deck_history(range_label="30D", time_zone_name="UTC")
        self.assertEqual({point["totalValue"] for point in history["points"]}, {2201.77})


class AssessPriceTests(unittest.TestCase):
    CUTOFF = "2026-11-08"

    def assess(self, pricing, facts, *, graded=False, market_list=False):
        return price_quality.assess_price(
            pricing, price_quality.served_price(pricing), facts, graded=graded, cutoff=self.CUTOFF, market_list=market_list
        )

    def test_scrydex_raw_uses_the_raw_cell_clock(self) -> None:
        pricing = {"market": 10.0, "refreshedAt": "2026-11-21T00:00:00+00:00"}
        self.assertEqual(self.assess(pricing, {"raw_date": "2026-07-19"}), {"status": "stale", "as_of": "2026-07-19"})
        self.assertIsNone(self.assess(pricing, {"raw_date": "2026-11-20"}))
        self.assertIsNone(self.assess(pricing, {}))  # no cells: the snapshot clock

    def test_tcgplayer_main_uses_its_own_stamp(self) -> None:
        pricing = {"market": 10.0, "mainPriceSource": "tcgcsv", "refreshedAt": "2026-11-21T00:00:00+00:00"}
        self.assertIsNone(self.assess(pricing, {"raw_date": "2026-07-19"}))

    def test_graded_takes_the_newer_clock(self) -> None:
        pricing = {"market": 300.0, "refreshedAt": "2026-11-21T00:00:00+00:00"}
        self.assertIsNone(self.assess(pricing, {"graded_date": "2026-07-19"}, graded=True))
        pricing = {"market": 300.0, "refreshedAt": "2026-07-01T00:00:00+00:00"}
        self.assertEqual(self.assess(pricing, {"graded_date": "2026-07-19"}, graded=True)["status"], "stale")

    def test_raw_above_psa10_only_matters_to_market_lists(self) -> None:
        facts = {"raw_date": "2026-11-20", "psa10": {"holofoil": 351.94}}
        pricing = {"market": 461.96, "variant": "Holofoil"}
        self.assertIsNone(self.assess(pricing, facts))
        self.assertEqual(
            self.assess(pricing, facts, market_list=True), {"status": "untrusted", "psa10_usd": 351.94}
        )
        self.assertIsNone(self.assess({"market": 461.96, "variant": "Reverse Holofoil"}, facts, market_list=True))
        self.assertIsNone(self.assess({"market": 351.94, "variant": "Holofoil"}, facts, market_list=True))
        self.assertIsNone(self.assess(pricing, facts, graded=True, market_list=True))

    def test_app_serves_stale_prices(self) -> None:
        pricing = {"market": 10.0, "low": 9.0, "variant": "Holofoil"}
        served, verdict = price_quality.apply_price_quality(
            pricing, {"raw_date": "2026-01-01"}, graded=False, cutoff=self.CUTOFF
        )
        self.assertIs(served, pricing)
        self.assertIsNone(verdict)

    def test_withheld_pricing_does_not_mutate(self) -> None:
        pricing = {"market": 10.0, "low": 9.0, "variant": "Holofoil"}
        verdict = {"status": "stale", "as_of": "2026-01-01"}
        served = price_quality.withheld_pricing(pricing, verdict)
        self.assertEqual(pricing["market"], 10.0)
        self.assertEqual((served["market"], served["low"], served["priceStatus"]), (None, None, "stale"))
        self.assertEqual(price_quality.verdict_from_pricing(served), verdict)


if __name__ == "__main__":
    unittest.main()
