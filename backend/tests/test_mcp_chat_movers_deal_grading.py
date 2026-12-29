"""Chat data fixes (owner 2026-12-15):
1. Collection movers are each card's MARKET move over the range (new users' cards too);
   "since you added it" rides along only after 7 days of ownership.
2. check_deal without a price analyses the card's history and returns a good-buy level.
3. worth_grading / grading_upside fall back to active-eBay-listing PSA estimates only
   when no PSA price exists (eBay HTTP mocked)."""

from __future__ import annotations

import os
import sys
import time
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tests"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from test_mcp_assistant_verdicts import VerdictToolCase  # noqa: E402
from test_mcp_tools import USER_A, McpToolsCase, _days_ago  # noqa: E402
import collection_grading  # noqa: E402
import ebay_comps  # noqa: E402
from mcp_server import graded_listing_estimate as gle  # noqa: E402
from mcp_server.assistant import verdicts  # noqa: E402
from mcp_server.assistant.compact import compact_result  # noqa: E402


class CollectionMoversTests(McpToolsCase):
    def _seed(self) -> None:
        # Market history covers the whole range; the user added it today.
        self.card("new-card", "Fresh Pull")
        self.price("new-card", 15.0)
        self.history("new-card", [(30, 10.0), (1, 15.0)])
        self.holding("h-new", USER_A, "new-card", added_days_ago=0)
        # Owned 10 days: market move AND a since-added move.
        self.card("old-card", "Older Pull")
        self.price("old-card", 15.0)
        self.history("old-card", [(30, 10.0), (10, 12.0), (1, 15.0)])
        self.holding("h-old", USER_A, "old-card", added_days_ago=10)
        # Owned 3 days: market move only.
        self.card("recent-card", "Recent Pull")
        self.price("recent-card", 8.0)
        self.history("recent-card", [(30, 10.0), (3, 9.0), (1, 8.0)])
        self.holding("h-recent", USER_A, "recent-card", added_days_ago=3)
        self.conn.commit()

    def movers(self, summary):
        return {m["card_id"]: m for m in summary["top_gainers"] + summary["top_losers"]}

    def test_card_added_today_gets_its_market_move(self) -> None:
        summary = self.call("get_portfolio_summary", range_key="30d")
        movers = self.movers(summary)
        new = movers["new-card"]
        self.assertEqual((new["from_usd"], new["to_usd"], new["change_usd"], new["change_pct"]), (10.0, 15.0, 5.0, 50.0))
        self.assertEqual(new["baseline_date"], _days_ago(30))
        self.assertNotIn("since_added_change_usd", new)
        self.assertNotIn("change_note", summary)
        self.assertEqual(summary["change_covers_holdings"], 3)
        # value/change/pct still agree arithmetically.
        self.assertEqual(summary["value_usd"], 38.0)
        self.assertEqual(summary["change_usd"], 8.0)  # +5 +5 -2
        self.assertEqual(summary["start_value_usd"], 30.0)
        self.assertAlmostEqual(summary["change_pct"], round(8.0 / 30.0 * 100, 2))

    def test_since_added_only_after_seven_days(self) -> None:
        summary = self.call("get_portfolio_summary", range_key="30d")
        movers = self.movers(summary)
        old = movers["old-card"]
        self.assertEqual(old["change_usd"], 5.0)  # market move over 30d
        self.assertEqual(old["added_on"], _days_ago(10))
        self.assertEqual(old["since_added_from_usd"], 12.0)
        self.assertEqual(old["since_added_change_usd"], 3.0)
        self.assertEqual(old["since_added_pct"], 25.0)
        recent = movers["recent-card"]
        self.assertEqual(recent["change_usd"], -2.0)
        for key in ("added_on", "since_added_change_usd", "since_added_pct"):
            self.assertNotIn(key, recent)

    def test_week_window_for_new_user(self) -> None:
        summary = self.call("get_portfolio_summary", range_key="7d")
        movers = self.movers(summary)
        # recent-card: 9 (3 days ago) -> 8; the others have no point inside the week but today's.
        self.assertIn("recent-card", movers)
        self.assertEqual(movers["recent-card"]["change_usd"], -1.0)

    def test_compacted_leader_keeps_since_added(self) -> None:
        summary = self.call("get_portfolio_summary", range_key="30d")
        compact = compact_result("get_portfolio_summary", summary)
        leader = compact["top_gainer_by_usd"]
        self.assertIn(leader["card_id"], {"new-card", "old-card"})
        self.assertEqual(compact["window_label"], "past 30 days")


class HistoryContextTests(unittest.TestCase):
    today = date(2026, 12, 15)

    def pts(self, pairs):
        return [{"date": (self.today - timedelta(days=d)).isoformat(), "usd": v} for d, v in pairs]

    def test_spike(self) -> None:
        ctx = verdicts.history_context(self.pts([(100, 50), (60, 50), (30, 52), (8, 55), (0, 80)]), today=self.today)
        self.assertEqual(ctx["recent_move"], "spike_up")
        self.assertEqual(ctx["position"], "near_high")
        self.assertEqual(ctx["range_90d"]["window_label"], "past 90 days")
        self.assertNotIn("range_1y", ctx)
        self.assertEqual(ctx["change_30d_pct"], round((80 - 52) / 52 * 100, 1))

    def test_steady_decline_near_low_and_short_history_is_recently(self) -> None:
        ctx = verdicts.history_context(self.pts([(40, 100), (30, 95), (20, 90), (10, 85), (0, 80)]), today=self.today)
        self.assertEqual(ctx["recent_move"], "steady_decline")
        self.assertEqual(ctx["position"], "near_low")
        self.assertEqual(ctx["range_90d"]["window_label"], "recently")
        self.assertIsNone(ctx["change_90d_pct"])

    def test_year_range_when_covered(self) -> None:
        ctx = verdicts.history_context(self.pts([(400, 10), (200, 40), (30, 20), (0, 20.5)]), today=self.today)
        self.assertEqual(ctx["range_1y"]["window_label"], "past year")
        self.assertEqual(ctx["range_1y"]["high_usd"], 40.0)
        self.assertEqual(ctx["position_window_label"], "past year")
        self.assertEqual(ctx["recent_move"], "flat")


class DealAnalysisTests(VerdictToolCase):
    def _seed(self) -> None:
        super()._seed()
        self.any_card("spiky", "Spiky Card", number="11")
        self.main_price("spiky", 80.0, variant="Holofoil")
        for days, usd in ((100, 50.0), (60, 50.0), (30, 52.0), (8, 55.0), (1, 80.0)):
            self.cell("spiky", days, usd)
        self.conn.commit()

    def deal(self, **args):
        args.setdefault("asking_total_usd", None)
        args.setdefault("side", None)
        return self.toolbox().run("check_deal", args, owner_user_id=USER_A)

    def test_no_price_returns_analysis_not_error(self) -> None:
        outcome = self.deal(cards=[{"card_id": "spiky"}])
        self.assertFalse(outcome.is_error, outcome.content)
        content = outcome.content
        self.assertEqual(content["mode"], "analysis")
        self.assertIsNone(content["asking_usd"])
        self.assertEqual(content["market_usd"], 80.0)
        self.assertEqual(content["good_buy_up_to_usd"], 72.0)
        self.assertIn("ask_price", content)
        item = content["items"][0]
        self.assertEqual(item["good_buy_up_to_usd"], 72.0)
        self.assertEqual(item["history"]["recent_move"], "spike_up")
        self.assertEqual(item["history"]["range_90d"]["low_usd"], 50.0)
        self.assertIsNone(outcome.verdict)  # no verdict card without a price
        self.assertEqual([ref["card_id"] for ref in outcome.cards], ["spiky"])

    def test_page_or_scanned_card_without_price(self) -> None:
        from mcp_server.assistant.direct_add import TurnWrites

        turn = TurnWrites(client_message_id=None, question="is this a good buy?", context_card_ids=("spiky",))
        outcome = self.toolbox().run("check_deal", {"cards": [], "asking_total_usd": None, "side": None},
                                     owner_user_id=USER_A, turn=turn)
        self.assertEqual(outcome.content["mode"], "analysis")

    def test_with_price_keeps_verdict_and_adds_history(self) -> None:
        outcome = self.deal(cards=[{"card_id": "spiky"}], asking_total_usd=70)
        content = outcome.content
        self.assertEqual(content["verdict"], "good_buy")
        self.assertEqual(content["items"][0]["history"]["recent_move"], "spike_up")
        self.assertEqual(outcome.verdict["kind"], "deal")
        self.assertNotIn("history", outcome.verdict["items"][0])  # wire contract unchanged


def _browse_item(title, price, *, currency="USD", converted=None, item_id=None):
    price_payload = {"value": str(price), "currency": currency}
    if converted:
        price_payload["convertedFromCurrency"] = converted
    return {"itemId": item_id or f"v1|{abs(hash((title, price)))}|0", "title": title, "price": price_payload,
            "buyingOptions": ["FIXED_PRICE"]}


class FakeEbay:
    def __init__(self, items_by_grade, *, delay=0.0):
        self.items_by_grade = items_by_grade
        self.delay = delay
        self.searches: list[str] = []

    def __call__(self, url, **kwargs):
        if "oauth2/token" in url:
            return {"access_token": "tok", "expires_in": 7200}
        if self.delay:
            time.sleep(self.delay)
        self.searches.append(url)
        grade = "10" if "PSA+10" in url else "9"
        return {"itemSummaries": self.items_by_grade.get(grade, [])}


EBAY_ENV = {"SPOTLIGHT_EBAY_BROWSE_ENABLED": "1", "EBAY_CLIENT_ID": "id", "EBAY_CLIENT_SECRET": "secret"}


class GradedListingEstimateTests(VerdictToolCase):
    def _seed(self) -> None:
        super()._seed()
        self.any_card("jp-pika", "Pikachu", set_name="Shiny Treasure ex", set_code="SV4a", number="077/070",
                      language="Japanese")
        self.main_price("jp-pika", 40.0, variant="Holofoil")
        self.conn.commit()

    def setUp(self) -> None:
        super().setUp()
        ebay_comps._reset_ebay_token_cache()
        self.addCleanup(ebay_comps._reset_ebay_token_cache)
        env = mock.patch.dict(os.environ, EBAY_ENV)
        env.start()
        self.addCleanup(env.stop)

    def items(self):
        return {
            "10": [
                _browse_item("Pikachu 077/070 Shiny Treasure ex Japanese PSA 10 GEM MINT", 300),
                _browse_item("PSA 10 Pikachu #077 Japanese SV4a", 320),
                _browse_item("Pikachu 077/070 Japanese PSA 10", 340),
                _browse_item("Pikachu 077/070 Japanese PSA 10", 999, currency="USD", converted="JPY"),  # FX: dropped
                _browse_item("Pikachu 077/070 Japanese PSA 9", 150),  # wrong grade
                _browse_item("Pikachu 077/070 Japanese CGC 10 not PSA 10", 200),  # other grader
                _browse_item("Pikachu 077/070 PSA 10 English", 500),  # wrong language
                _browse_item("Lot of 3 Pikachu 077/070 Japanese PSA 10", 900),  # lot
                _browse_item("Raichu 077/070 Japanese PSA 10", 50),  # other card
            ],
            "9": [
                _browse_item("Pikachu 077/070 Japanese PSA 9", 140),
                _browse_item("Pikachu 077/070 Japanese PSA 9 Mint", 150),
            ],  # only 2: no PSA 9 estimate
        }

    def test_title_and_query_rules(self) -> None:
        card = {"id": "jp-pika", "name": "Pikachu", "number": "077/070", "language": "Japanese"}
        self.assertEqual(gle.search_query(card, "10"), "Pikachu 077 PSA 10 Japanese")
        self.assertTrue(gle.title_matches("Pikachu 077/070 Japanese PSA 10", card, "10"))
        self.assertFalse(gle.title_matches("Pikachu 077/070 Japanese PSA 9", card, "10"))
        self.assertFalse(gle.title_matches("Pikachu 077/070 Japanese PSA 10 PSA 9 pair", card, "10"))
        self.assertFalse(gle.title_matches("Pikachu 078/070 Japanese PSA 10", card, "10"))

    def test_grading_upside_uses_listing_estimate_only_without_psa_price(self) -> None:
        fake = FakeEbay(self.items())
        with mock.patch.object(ebay_comps, "_request_json", fake):
            outcome = self.toolbox().run("grading_upside", {"card_ids": ["jp-pika", "lugia"]}, owner_user_id=USER_A)
        self.assertFalse(outcome.is_error, outcome.content)
        cards = {card["card_id"]: card for card in outcome.content["cards"]}
        pika = cards["jp-pika"]
        self.assertEqual(pika["comp_source"], "ebay_active_listings")
        self.assertEqual(pika["comp_price_usd"], 320.0)  # median of 300/320/340
        self.assertEqual(pika["comp_listing_count"], 3)
        rows = {row["grade"]: row for row in pika["scenarios"]}
        self.assertEqual(rows["10"]["comp_source"], "ebay_active_listings")
        self.assertTrue(rows["9"]["comp_missing"])  # only 2 PSA 9 listings
        # lugia has real PSA prices: never searched.
        self.assertEqual(cards["lugia"]["comp_source"], "scrydex_market")
        self.assertTrue(all("Lugia" not in url for url in fake.searches))
        self.assertEqual(len(fake.searches), 2)  # jp-pika PSA 10 + PSA 9

        # Cached for 24h: a second call makes no eBay search.
        with mock.patch.object(ebay_comps, "_request_json", fake):
            self.toolbox().run("grading_upside", {"card_ids": ["jp-pika"]}, owner_user_id=USER_A)
        self.assertEqual(len(fake.searches), 2)

    def test_worth_grading_line_from_listings(self) -> None:
        fake = FakeEbay(self.items())
        real = collection_grading.psa_prices_and_thin

        def psa_prices(service, card_id, variant=None):
            # lugia stands in for a card whose PSA rows the card page reads.
            return ({"10": 250.0}, set()) if card_id == "lugia" else real(service, card_id, variant)

        with mock.patch.object(ebay_comps, "_request_json", fake), \
                mock.patch.object(collection_grading, "psa_prices_and_thin", side_effect=psa_prices):
            result = collection_grading.cards_candidates(self.service, self.conn, ["jp-pika", "lugia"])
        lines = {line["card_id"]: line for line in result["cards"]}
        self.assertEqual(lines["jp-pika"]["grade_price_basis"], "ebay_active_listings")
        self.assertEqual(lines["jp-pika"]["listed_prices_usd"], {"PSA 10": 320.0})
        self.assertEqual(lines["jp-pika"]["listing_counts"], {"PSA 10": 3})
        self.assertEqual(lines["jp-pika"]["best_grade"], "PSA 10")
        self.assertIsNotNone(lines["jp-pika"]["gain_vs_raw_usd"])
        self.assertNotIn("grade_price_basis", lines.get("lugia", {}))
        # A card with a real PSA price is never searched on eBay.
        self.assertTrue(all("Lugia" not in url for url in fake.searches))
        self.assertEqual(len(fake.searches), 2)

    def test_slow_ebay_gives_no_estimate_within_budget(self) -> None:
        fake = FakeEbay(self.items(), delay=1.5)
        card = {"id": "jp-pika", "name": "Pikachu", "number": "077/070", "language": "Japanese"}
        started = time.monotonic()
        found = gle.estimates_for_cards(self.conn, [card], budget_seconds=0.3, fetch_json=fake)
        self.assertLess(time.monotonic() - started, 1.2)
        self.assertEqual(found, {})

    def test_browse_disabled_makes_no_call(self) -> None:
        fake = FakeEbay(self.items())
        with mock.patch.dict(os.environ, {"SPOTLIGHT_EBAY_BROWSE_ENABLED": "0"}), mock.patch.object(ebay_comps, "_request_json", fake):
            outcome = self.toolbox().run("grading_upside", {"card_ids": ["jp-pika"]}, owner_user_id=USER_A)
        self.assertTrue(outcome.content["cards"][0]["comp_missing"])
        self.assertEqual(fake.searches, [])

    def test_browse_disabled_makes_no_call(self) -> None:
        fake = FakeEbay(self.items())
        with mock.patch.dict(os.environ, {"SPOTLIGHT_EBAY_BROWSE_ENABLED": "0"}), \
                mock.patch.object(ebay_comps, "_request_json", fake):
            outcome = self.toolbox().run("grading_upside", {"card_ids": ["jp-pika"]}, owner_user_id=USER_A)
        self.assertTrue(outcome.content["cards"][0]["comp_missing"])
        self.assertEqual(fake.searches, [])


if __name__ == "__main__":
    unittest.main()
