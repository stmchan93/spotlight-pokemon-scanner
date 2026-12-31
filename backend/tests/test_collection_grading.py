import sqlite3
import sys
import unittest
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import collection_grading  # noqa: E402
import grading_analysis  # noqa: E402


class FakeService:
    """card_price_trends rows like the card page's: raw NM + PSA grades."""

    def __init__(self, prices, points=None):
        self.prices = prices
        self.points = points or {}

    def card_price_trends(self, card_id, *, mode, variant=None, grader=None):
        raw, graded = self.prices.get(card_id, (None, {}))
        if mode == "raw":
            return {"rows": [{"key": "NM", "currencyCode": "USD", "currentPrice": raw}]} if raw else {}
        return {"rows": [{"key": f"PSA {g}", "currencyCode": "USD", "currentPrice": p} for g, p in graded.items()]}

    def single_point_grade_prices(self, card_id):
        return self.points.get(card_id, {})

    @staticmethod
    def _usd_trend_price(trends, key):
        for row in trends.get("rows") or []:
            if row.get("key") == key and row.get("currentPrice"):
                return float(row["currentPrice"])
        return None


def _db():
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE cards (id TEXT, supertype TEXT)")
    conn.execute(
        "CREATE TABLE deck_entries (owner_user_id TEXT, card_id TEXT, variant_name TEXT, item_kind TEXT, grader TEXT, quantity INT)"
    )
    for card_id, supertype in [("a", "Pokémon"), ("b", "Pokémon"), ("c", "Pokémon"), ("slab", "Pokémon"), ("box", "Sealed")]:
        conn.execute("INSERT INTO cards VALUES (?, ?)", (card_id, supertype))
    rows = [("u", "a", None, "card", None, 1), ("u", "b", None, "card", None, 2), ("u", "c", None, "card", None, 1),
            ("u", "slab", None, "slab", "PSA", 1), ("u", "box", None, "card", None, 1), ("other", "a", None, "card", None, 1)]
    conn.executemany("INSERT INTO deck_entries VALUES (?, ?, ?, ?, ?, ?)", rows)
    return conn




class CollectionGradingTests(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(collection_grading, "card_by_id", lambda conn, cid: {"id": cid, "name": cid.upper()})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_ranks_raw_singles_by_gain_and_skips_slabs_sealed_and_others(self):
        service = FakeService({
            "a": (100.0, {"10": 400.0, "9": 120.0}),  # gains at 10
            "b": (50.0, {"10": 1000.0, "9": 300.0}),  # gains most
            "c": (200.0, {"10": 210.0}),  # loses after costs
        })
        result = collection_grading.collection_candidates(service, _db(), "u")
        self.assertEqual(result["raw_singles_count"], 3)
        self.assertEqual([line["card_id"] for line in result["worth_grading"]], ["b", "a"])
        self.assertEqual(result["worth_grading_count"], 2)
        top = result["worth_grading"][0]
        self.assertEqual(top["best_grade"], "PSA 10")
        self.assertEqual(top["next_grade"], "PSA 9")
        # The card page's math, with the package's one shipping charge split between a and b.
        sheet = grading_analysis.build_analysis(
            card_id="b", variant=None, raw_price_usd=50.0, grade_prices_usd={"10": 1000.0, "9": 300.0}, prices_as_of=None
        )
        saved = sheet["shippingUsd"] - top["shipping_usd"]
        self.assertEqual(result["package_card_count"], 2)
        self.assertGreater(saved, 0)
        self.assertAlmostEqual(top["gain_vs_raw_usd"], sheet["outcomes"][0]["gainVsRawUsd"] + saved)

    def test_collection_list_skips_single_point_prices_and_pocket_change(self):
        service = FakeService({
            "a": (0.25, {"10": 699.0, "9": 18.2}),  # the $699 is one listing
            "b": (0.32, {"10": 70.86, "9": 19.57}),  # gains a few dollars at best
            "c": (36.17, {"10": 685.98, "9": 84.06}),
        }, {"a": {("PSA", "10"): {699.0}}})
        result = collection_grading.collection_candidates(service, _db(), "u")
        self.assertEqual([line["card_id"] for line in result["worth_grading"]], ["c"])
        self.assertEqual((result["worth_grading_count"], result["checked_count"]), (1, 3))

    def test_too_few_sales_gives_a_leaning_and_no_gain(self):
        service = FakeService({"a": (50.0, {"10": 100.0, "9": 250.0}), "b": (50.0, {"10": 900.0, "9": 250.0})})
        line, firm = collection_grading.cards_candidates(service, None, ["a", "b"])["cards"]
        self.assertEqual((line["gain_vs_raw_usd"], line["few_recent_sales"], line["verdict"]),
                         (None, True, "probably_not_worth_it"))
        self.assertIn("roughly $100", line["answer_first"])
        self.assertGreater(firm["gain_vs_raw_usd"], 0)
        listed = collection_grading.collection_candidates(service, _db(), "u")
        self.assertEqual([card["card_id"] for card in listed["worth_grading"]], ["b"])

    def test_untrusted_prices_give_a_leaning_and_no_gain(self):
        service = FakeService({
            "a": (244.65, {"8": 861.95, "9": 6008.11, "10": 49925.71}),  # XY69 Rayquaza-EX
            "b": (0.18, {"8": 55.91, "9": 119.81, "10": 645.39}),  # Persian sv3pt5-53
            "c": (21.44, {"8": 65.73, "9": 134.63, "10": 446.80}),  # Jungle Vaporeon
        })
        ray, persian, vaporeon = collection_grading.cards_candidates(service, None, ["a", "b", "c"])["cards"]
        for line in (ray, persian):
            self.assertEqual((line["gain_vs_raw_usd"], line["next_grade_gain_vs_raw_usd"], line["few_recent_sales"],
                              line["verdict"]), (None, None, True, "could_be_worth_it"))
        self.assertGreater(vaporeon["gain_vs_raw_usd"], 0)
        listed = collection_grading.collection_candidates(service, _db(), "u")
        self.assertEqual([card["card_id"] for card in listed["worth_grading"]], ["c"])
        self.assertEqual((listed["checked_count"], listed["package_card_count"]), (3, 1))

    def test_dropping_a_one_sale_ten_does_not_make_the_rest_trusted(self):
        prices = {"a": (20.0, {"10": 9000.0, "9": 300.0})}
        service = FakeService(prices, {"a": {("PSA", "10"): {9000.0}}})
        listed = collection_grading.collection_candidates(service, _db(), "u")
        self.assertEqual((listed["worth_grading"], listed["checked_count"]), ([], 1))

    def test_untrusted_expected_grade_gives_no_gain(self):
        service = FakeService({"a": (244.65, {"9": 6008.11, "10": 49925.71}), "c": (21.44, {"9": 134.63, "10": 446.80})})
        ray, vaporeon = collection_grading.expected_grade_answer(service, None, ["a", "c"], "9")["cards"]
        self.assertEqual((ray["gain_vs_raw_usd"], ray["verdict"], ray["few_recent_sales"]), (None, "could_be_worth_it", True))
        self.assertIn("Could be worth it", ray["summary"])
        self.assertIsNotNone(vaporeon["gain_vs_raw_usd"])

    def test_untrusted_listing_estimates_give_no_gain(self):
        found = {"a": {"10": {"price_usd": 320.0, "listing_count": 4}}}
        service = FakeService({"a": (1.0, {})})
        with mock.patch.object(collection_grading.graded_listing_estimate, "estimates_for_cards", return_value=found):
            line = collection_grading.cards_candidates(service, None, ["a"])["cards"][0]
            named = collection_grading.expected_grade_answer(service, None, ["a"], "10")["cards"][0]
        for answer in (line, named):
            self.assertEqual((answer["gain_vs_raw_usd"], answer["verdict"], answer["grade_price_basis"]),
                             (None, "could_be_worth_it", "ebay_active_listings"))
        self.assertIn("asking prices, not sales", named["summary"])

    def test_chat_plan_line_has_no_exact_nets(self):
        prices = {"PSA": {"9": 6008.11, "10": 49925.71}}
        service = mock.Mock(grading_plan_inputs_with_thin=lambda card_id, variant: (244.65, prices, {}, set()))
        line, = collection_grading.plans_for_cards(service, None, ["a"])
        self.assertEqual((line["action"], line["few_recent_sales"], line["break_even_grade"]), ("hold", True, None))
        self.assertEqual((line["graders"][0]["net_at_10_usd"], line["graders"][0]["net_at_9_usd"]), (None, None))

    def test_named_cheap_card_without_psa_data_is_a_probably_not(self):
        service = FakeService({"a": (1.0, {}), "b": (40.0, {}), "c": (0.36, {"10": 414.98, "9": 17.49})})
        with mock.patch.object(collection_grading.graded_listing_estimate, "estimates_for_cards", return_value={}) as search:
            result = collection_grading.cards_candidates(service, None, ["a", "b", "c"])
        search.assert_called_once()  # eBay is checked before saying so
        line, = result["probably_not_worth_grading"]
        self.assertEqual((line["card_id"], line["verdict"]), ("a", "probably_not_worth_it"))
        self.assertAlmostEqual(line["break_even_psa_price_usd"], 1.0 + line["grading_cost_usd"])
        self.assertEqual([card["card_id"] for card in result["cards"]], ["c"])  # cheap, but its PSA 10 sells
        self.assertEqual(result["no_psa_prices"], ["b"])

    def test_cheap_card_with_psa_listings_is_not_written_off(self):
        service = FakeService({"a": (1.0, {})})
        found = {"a": {"10": {"price_usd": 320.0, "listing_count": 4}}}
        with mock.patch.object(collection_grading.graded_listing_estimate, "estimates_for_cards", return_value=found):
            result = collection_grading.cards_candidates(service, None, ["a"])
        self.assertNotIn("probably_not_worth_grading", result)
        self.assertEqual(result["cards"][0]["best_grade_price_usd"], 320.0)

    def test_named_cheap_card_keeps_its_single_sale_price_flagged(self):
        service = FakeService({"a": (0.25, {"10": 699.0, "9": 18.2})}, {"a": {("PSA", "10"): {699.0}}})
        line = collection_grading.cards_candidates(service, None, ["a"])["cards"][0]
        self.assertEqual((line["best_grade_price_usd"], line["single_sale_grades"]), (699.0, ["PSA 10"]))

    def test_named_pricier_card_keeps_a_single_point_price_and_says_so(self):
        service = FakeService({"a": (100.0, {"10": 900.0, "9": 150.0})}, {"a": {("PSA", "10"): {900.0}}})
        line = collection_grading.cards_candidates(service, None, ["a"])["cards"][0]
        self.assertEqual((line["best_grade_price_usd"], line["single_sale_grades"]), (900.0, ["PSA 10"]))

    def test_single_point_prices(self):
        def entry(low, market, high, currency="USD"):
            return {"low": low, "market": market, "high": high, "currencyCode": currency}
        points = grading_analysis.single_point_prices({"graders": {"PSA": {
            "10": [entry(699.0, 699.0, 699.0), entry(118.5, 143.11, 299.99)], "9": [entry(9.1, 18.2, 29.99)],
            "8": [entry(5, 5, 5, "JPY")], "7": [entry(None, 20.0, None)]}}})
        self.assertEqual(points, {("PSA", "10"): {699.0}})
        self.assertEqual(grading_analysis.trusted_grade_prices({"10": 699.0, "9": 18.2}, points=points), {"9": 18.2})
        # The reverse holo's price, or an average of recorded sales, is kept.
        self.assertEqual(grading_analysis.trusted_grade_prices({"10": 143.11}, points=points), {"10": 143.11})
        self.assertEqual(grading_analysis.single_point_prices({}), {})

    def test_app_gets_every_card_the_model_only_the_top_few(self):
        # Same PSA tier for all three (Value covers PSA 10 up to $500), so gain follows price.
        prices = {key: (10.0, {"10": 300.0 + i}) for i, key in enumerate("abc")}
        result = collection_grading.collection_candidates(FakeService(prices), _db(), "u")
        card = collection_grading.list_card(result)
        self.assertEqual(card["kind"], "grading_list")
        self.assertEqual(card["count"], 3)
        self.assertEqual([c["card_id"] for c in card["cards"]], ["c", "b", "a"])
        with mock.patch.object(collection_grading, "MODEL_TOP", 2):
            self.assertEqual(len(collection_grading.for_model(result)["worth_grading"]), 2)
        self.assertEqual(collection_grading.for_model(result)["worth_grading_count"], 3)
        self.assertIsNone(collection_grading.list_card({"worth_grading": []}))

    def test_free_caller_sees_the_top_rows_and_a_locked_teaser(self):
        prices = {key: (10.0, {"10": 300.0 + i}) for i, key in enumerate("abc")}
        result = collection_grading.collection_candidates(FakeService(prices), _db(), "u")
        gated = collection_grading.gate_candidates(result, 2)
        self.assertEqual([c["card_id"] for c in gated["worth_grading"]], ["c", "b"])
        self.assertEqual(gated["locked"]["count"], 1)
        self.assertEqual(gated["locked"]["gain_vs_raw_usd"], result["worth_grading"][2]["gain_vs_raw_usd"])
        self.assertEqual(gated["worth_grading_count"], 3)  # the counts stay whole
        card = collection_grading.list_card(gated)
        self.assertEqual((card["count"], len(card["cards"])), (3, 2))  # title counts all; rows are free
        self.assertEqual(card["locked"]["count"], 1)
        self.assertIs(collection_grading.gate_candidates(result, 5), result)  # nothing hidden
        self.assertNotIn("locked", collection_grading.list_card(result))

    def test_free_caller_card_plans_keep_only_the_verdict_grader(self):
        plans = [{"card_id": "a", "best_grader": "PSA", "alternative": None,
                  "graders": [{"grader": "PSA"}, {"grader": "CGC"}, {"grader": "BGS"}]}]
        gated = collection_grading.gate_card_plans(plans)
        self.assertEqual(gated[0]["graders"], [{"grader": "PSA"}])
        self.assertTrue(gated[0]["graders_locked"])
        self.assertEqual(len(plans[0]["graders"]), 3)  # input untouched
        summary = {"top_grade": [{"cardId": x} for x in "abcde"], "grade_count": 5}
        self.assertEqual(len(collection_grading.gate_plan_summary(summary, 3)["top_grade"]), 3)

    def test_unpriced_cards_are_counted_not_listed(self):
        result = collection_grading.collection_candidates(FakeService({}), _db(), "u")
        self.assertEqual(result["worth_grading"], [])
        self.assertEqual(result["no_psa_prices_count"], 3)


if __name__ == "__main__":
    unittest.main()
