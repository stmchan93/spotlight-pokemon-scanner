"""Chat/MCP price quality: stale prices (no observation in 14 days) and raw prices
above the card's own PSA 10 are withheld; grading_upside prefers the card's own
graded cell and only takes eBay comps whose title names the card's set + number."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_chat_data_fixes import ChatFixCase  # noqa: E402
from test_mcp_tools import USER_A, _days_ago  # noqa: E402
from catalog_tools import replace_slab_recent_sales_cache, upsert_card, upsert_fx_rate_snapshot  # noqa: E402
from mcp_server.assistant.tools import AssistantToolbox  # noqa: E402
from mcp_server.policy import USER_POLICY  # noqa: E402
from mcp_server.tools import listing_matches_card  # noqa: E402

TEAMMATES_JP_PAYLOAD = {
    "id": "xy5g_ja-77",
    "expansion": {"id": "xy5g_ja", "name": "ガイアボルケーノ", "code": "XY5",
                  "translation": {"en": {"name": "Gaia Volcano"}}},
}


class PriceQualityCase(ChatFixCase):
    def scrydex_price(self, card_id, amount, *, variant="Holofoil"):
        self.price(card_id, amount)
        self.conn.execute(
            "UPDATE card_price_snapshots SET default_raw_variant = ? WHERE card_id = ?", (variant, card_id)
        )

    def scrydex_raw_cell(self, card_id, days_ago, market, *, variant="holofoil"):
        self.cell(card_id, days_ago, market, lane="raw", variant=variant, provider="scrydex")

    def psa10_cell(self, card_id, days_ago, market, *, variant="holofoil"):
        self.cell(card_id, days_ago, market, lane="graded", grader="PSA", grade="10", variant=variant)

    def teammates_jp(self, card_id="xy5g_ja-77"):
        upsert_card(
            self.conn, card_id=card_id, name="Teammates", set_name="ガイアボルケーノ", number="077/070",
            rarity="Super Rare", variant="Raw", language="Japanese", source_provider="scrydex",
            source_record_id=card_id, set_id="xy5g_ja", set_ptcgo_code="XY5", set_release_date="2014-12-13",
            artist=None, supertype="Trainer", national_pokedex_numbers=[], image_url=None,
            source_payload=dict(TEAMMATES_JP_PAYLOAD, id=card_id),
        )


class StaleAndUntrustedTests(PriceQualityCase):
    def _seed(self) -> None:
        self.any_card("fresh", "Fresh Card")
        self.scrydex_price("fresh", 50.0)
        self.scrydex_raw_cell("fresh", 2, 50.0)
        self.any_card("stale", "Stale Card")
        self.scrydex_price("stale", 461.96)  # snapshot clock is fresh; the raw cells are not
        self.scrydex_raw_cell("stale", 125, 461.96)
        self.any_card("phantom", "Phantom Card")
        self.scrydex_price("phantom", 500.0)
        self.scrydex_raw_cell("phantom", 1, 500.0)
        self.psa10_cell("phantom", 1, 351.94)
        self.any_card("other-printing", "Other Printing")
        self.scrydex_price("other-printing", 500.0)
        self.scrydex_raw_cell("other-printing", 1, 500.0)
        self.psa10_cell("other-printing", 1, 351.94, variant="reverseHolofoil")
        self.any_card("tcg", "TCGplayer Card")
        self.main_price("tcg", 30.0, variant="Holofoil")
        self.scrydex_raw_cell("tcg", 90, 25.0)  # stale Scrydex lane doesn't matter: TCGplayer serves
        self.holding("h-fresh", USER_A, "fresh", quantity=2)
        self.holding("h-stale", USER_A, "stale")
        self.holding("h-phantom", USER_A, "phantom")
        self.conn.commit()

    def test_get_card_withholds_stale_prices_only(self) -> None:
        stale = self.call("get_card", card_id="stale")
        self.assertIsNone(stale["price_usd"])
        self.assertIsNone(stale["price_source"])
        self.assertTrue(stale["price_stale"])
        self.assertEqual(stale["price_as_of"], _days_ago(125))
        phantom = self.call("get_card", card_id="phantom")
        self.assertEqual(phantom["price_usd"], 500.0)  # above its PSA 10: still shown
        self.assertNotIn("price_untrusted", phantom)
        self.assertEqual(self.call("get_card", card_id="fresh")["price_usd"], 50.0)
        self.assertEqual(self.call("get_card", card_id="other-printing")["price_usd"], 500.0)  # different printing
        tcg = self.call("get_card", card_id="tcg")
        self.assertEqual((tcg["price_usd"], tcg["price_source"]), (30.0, "tcgplayer"))
        self.assertNotIn("price_stale", tcg)

    def test_policy_lets_the_flags_out(self) -> None:
        shaped = USER_POLICY.shape(self.call("get_card", card_id="stale"))
        self.assertTrue(shaped["price_stale"])
        self.assertEqual(shaped["price_as_of"], _days_ago(125))

    def test_price_rankings_leave_them_out(self) -> None:
        result = self.call("search_cards", card_filter={}, sort="price_desc", limit=50)
        ids = self.ids(result["results"])
        self.assertNotIn("stale", ids)
        self.assertEqual(set(ids[:2]), {"other-printing", "phantom"})
        self.assertEqual(ids[2], "fresh")

    def test_collection_total_counts_every_priced_holding(self) -> None:
        # Owner 2026-11-23 / 12-01: a stale holding counts at its last price, like the app.
        result = self.call("get_my_collection")
        self.assertEqual(result["total_value_usd"], 1061.96)
        self.assertNotIn("stale_price_count", result)
        self.assertNotIn("untrusted_price_count", result)
        self.assertEqual(result["unpriced_count"], 0)
        portfolio = self.call("get_portfolio_summary")
        self.assertEqual(portfolio["value_usd"], 1061.96)
        self.assertNotIn("untrusted_price_count", portfolio)
        self.assertEqual([h["card_id"] for h in portfolio["top_holdings"]], ["phantom", "stale", "fresh"])
        self.assertNotIn("excluded_holding_count", portfolio)
        self.assertEqual(portfolio["holdings_count"], 3)

    def test_no_flags_when_everything_is_current(self) -> None:
        self.conn.execute("DELETE FROM deck_entries WHERE id IN ('h-stale', 'h-phantom')")
        self.conn.commit()
        result = self.call("get_my_collection")
        self.assertNotIn("stale_price_count", result)


class GradingUpsideCompTests(PriceQualityCase):
    def _seed(self) -> None:
        # Our own graded cell says $351.94; a cached eBay "PSA 10" sale for $45 is a
        # different Teammates (English Primal Clash 141/160).
        self.teammates_jp("xy5g_ja-77")
        self.scrydex_price("xy5g_ja-77", 40.0, variant="unlimitedHolofoil")
        self.scrydex_raw_cell("xy5g_ja-77", 1, 40.0, variant="unlimitedHolofoil")
        self.psa10_cell("xy5g_ja-77", 1, 351.94, variant="unlimitedHolofoil")
        self.mismatched_sales("xy5g_ja-77")
        # No graded cell: only eBay comps are left.
        self.teammates_jp("xy5g_ja-66")
        self.conn.execute("UPDATE cards SET number = '066/070' WHERE id = 'xy5g_ja-66'")
        self.scrydex_price("xy5g_ja-66", 20.0, variant="unlimitedHolofoil")
        self.scrydex_raw_cell("xy5g_ja-66", 1, 20.0, variant="unlimitedHolofoil")
        self.mismatched_sales("xy5g_ja-66")
        # Stale own graded cell: not a current comp.
        self.teammates_jp("xy5g_ja-55")
        self.conn.execute("UPDATE cards SET number = '055/070' WHERE id = 'xy5g_ja-55'")
        self.scrydex_price("xy5g_ja-55", 20.0, variant="unlimitedHolofoil")
        self.scrydex_raw_cell("xy5g_ja-55", 1, 20.0, variant="unlimitedHolofoil")
        self.psa10_cell("xy5g_ja-55", 125, 300.0, variant="unlimitedHolofoil")
        self.conn.commit()

    def mismatched_sales(self, card_id):
        replace_slab_recent_sales_cache(
            self.conn, card_id=card_id, grader="PSA", grade="10", source="ebay",
            sales=[{"sourceSaleID": f"{card_id}-x", "title": "Pokemon Teammates 141/160 Primal Clash PSA 10",
                    "price": 45.0, "currencyCode": "USD", "soldAt": _days_ago(3)}],
        )

    def test_own_graded_cell_beats_a_mismatched_ebay_comp(self) -> None:
        card = self.call("grading_upside", card_ids=["xy5g_ja-77"])["cards"][0]
        self.assertEqual((card["comp_price_usd"], card["comp_source"]), (351.94, "scrydex_market"))
        self.assertEqual(card["comp_as_of"], _days_ago(1))

    def test_mismatched_ebay_comp_is_ignored(self) -> None:
        card = self.call("grading_upside", card_ids=["xy5g_ja-66"])["cards"][0]
        self.assertTrue(card["comp_missing"])
        self.assertIsNone(card["comp_price_usd"])

    def test_matching_ebay_comp_is_used(self) -> None:
        replace_slab_recent_sales_cache(
            self.conn, card_id="xy5g_ja-66", grader="PSA", grade="10", source="ebay",
            sales=[{"sourceSaleID": "m1", "title": "Teammates 066/070 XY5 Gaia Volcano Japanese PSA 10",
                    "price": 180.0, "currencyCode": "USD", "soldAt": _days_ago(5)},
                   {"sourceSaleID": "m2", "title": "Pokemon Teammates 141/160 Primal Clash PSA 10",
                    "price": 45.0, "currencyCode": "USD", "soldAt": _days_ago(2)}],
        )
        self.conn.commit()
        card = self.call("grading_upside", card_ids=["xy5g_ja-66"])["cards"][0]
        self.assertEqual((card["comp_price_usd"], card["comp_source"], card["comp_sale_count"]), (180.0, "ebay_sold", 1))

    def test_stale_own_comp_is_not_current(self) -> None:
        card = self.call("grading_upside", card_ids=["xy5g_ja-55"])["cards"][0]
        self.assertTrue(card["comp_missing"])


class BlackLabelTests(PriceQualityCase):
    """BGS Black Label is priced apart from a regular BGS 10 (prod 2026-12-28: a $6,507 Black Label
    Charizard was answered with the $748 BGS 10)."""

    def _seed(self) -> None:
        for card_id, black in (("me55c-4", 6506.81), ("junk", 500.0), ("none", None)):
            self.any_card(card_id, "Charizard")
            self.scrydex_price(card_id, 124.21)
            self.scrydex_raw_cell(card_id, 1, 124.21)
            self.cell(card_id, 1, 686.97, lane="graded", grader="BGS", grade="10", variant="holofoil")
            self.cell(card_id, 1, 232.08, lane="graded", grader="BGS", grade="9.5", variant="holofoil")
            if black is not None:
                self.cell(card_id, 1, black, lane="graded", grader="BGS", grade="10", variant="holofoil ")
                self.conn.execute(
                    "UPDATE card_price_history_cell SET is_perfect = 1, variant_key = 'holofoil' "
                    "WHERE card_id = ? AND variant_key = 'holofoil '", (card_id,)
                )
        self.conn.commit()

    def test_get_card_names_the_black_label_price(self) -> None:
        shaped = USER_POLICY.shape(self.call("get_card", card_id="me55c-4"))
        self.assertEqual(shaped["black_label_price_usd"], 6506.81)
        self.assertNotIn("black_label_price_usd", self.call("get_card", card_id="none"))
        # Under the regular BGS 10: a mislabelled sale.
        self.assertNotIn("black_label_price_usd", self.call("get_card", card_id="junk"))

    def test_grading_upside_keeps_both_prices_apart(self) -> None:
        card = USER_POLICY.shape(self.call("grading_upside", card_ids=["me55c-4"], graders=["BGS"]))["cards"][0]
        regular = next(row for row in card["scenarios"] if row["grader"] == "BGS" and row["grade"] == "10")
        self.assertEqual((regular["comp_price_usd"], card["black_label"]["price_usd"]), (686.97, 6506.81))
        black = card["black_label"]
        self.assertAlmostEqual(
            black["net_usd"], 6506.81 - 124.21 - black["fee_usd"] - black["shipping_usd"], places=2
        )
        psa = self.call("grading_upside", card_ids=["me55c-4"])["cards"][0]
        self.assertNotIn("black_label", psa)


class ConvertCurrencyTests(PriceQualityCase):
    def _seed(self) -> None:
        for quote, rate in (("GBP", 0.79), ("EUR", 0.95)):
            upsert_fx_rate_snapshot(
                self.conn, base_currency="USD", quote_currency=quote, rate=rate, source="ecb", effective_at=None,
                source_url="", payload={},
            )
        self.conn.commit()

    def convert(self, **args):
        return AssistantToolbox(self.tools).run("convert_currency", args, owner_user_id=USER_A)

    def test_converts_in_order(self) -> None:
        outcome = self.convert(amounts_usd=[38.88, 168.53], currency="GBP")
        self.assertFalse(outcome.is_error)
        self.assertEqual([row["amount"] for row in outcome.content["converted"]], [30.72, 133.14])
        self.assertEqual(outcome.content["symbol"], "£")

    def test_never_yen(self) -> None:
        self.assertTrue(self.convert(amounts_usd=[1], currency="JPY").is_error)
        self.assertTrue(self.convert(amounts_usd=[], currency="GBP").is_error)

    def test_no_rate_falls_back_to_dollars(self) -> None:
        with patch("fx_rates.fetch_ecb_cross_rate", side_effect=OSError):
            self.assertIn("USD price", self.convert(amounts_usd=[1.0], currency="AUD").content["error"])


class ListingMatchTests(unittest.TestCase):
    CARD = {"number": "077/070", "setName": "ガイアボルケーノ", "setPtcgoCode": "XY5"}
    NAMES = ["ガイアボルケーノ", "XY5", "Gaia Volcano"]

    def test_needs_number_and_set(self) -> None:
        self.assertTrue(listing_matches_card("Teammates 077/070 Gaia Volcano PSA 10", self.CARD, set_names=self.NAMES))
        self.assertTrue(listing_matches_card("Japanese XY5 Teammates #77 SR PSA 10", self.CARD, set_names=self.NAMES))
        self.assertFalse(listing_matches_card("Teammates 141/160 Primal Clash PSA 10", self.CARD, set_names=self.NAMES))
        self.assertFalse(listing_matches_card("Teammates Gaia Volcano PSA 10", self.CARD, set_names=self.NAMES))
        self.assertFalse(listing_matches_card("Teammates 077/070 PSA 10", self.CARD, set_names=self.NAMES))
        self.assertFalse(listing_matches_card("", self.CARD, set_names=self.NAMES))

    def test_grade_is_not_a_collector_number(self) -> None:
        card = {"number": "10", "setName": "Base Set", "setPtcgoCode": "BS"}
        self.assertFalse(listing_matches_card("Base Set Machamp PSA 10", card))
        self.assertTrue(listing_matches_card("Base Set Mewtwo 10/102 PSA 10", card))

    def test_prefixed_numbers(self) -> None:
        card = {"number": "TG05", "setName": "Lost Origin", "setPtcgoCode": "LOR"}
        self.assertTrue(listing_matches_card("Pikachu TG05/TG30 Lost Origin PSA 10", card))
        self.assertFalse(listing_matches_card("Pikachu 5/196 Lost Origin PSA 10", card))


if __name__ == "__main__":
    unittest.main()
