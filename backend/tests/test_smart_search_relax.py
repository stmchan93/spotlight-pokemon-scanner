"""Zero-result relaxation for POST /api/v1/assistant/search: an understood search that finds
nothing retries with a looser filter (DB only, never another model call) and says what it dropped."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, bearer, message, tool_use  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant.smart_search import TOOL_NAME, relax_steps, sanitize_interpretation


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class RelaxTests(AssistantCase):
    def build(self, **overrides):
        overrides.setdefault("search_enabled", True)
        super().build(**overrides)

    def _seed(self) -> None:
        super()._seed()
        self.card("ssp-9", "Pikachu", number="9")
        self.price("ssp-9", 30.0)
        self.conn.commit()

    def search(self, body: dict) -> dict:
        response = self.http.post("/api/v1/assistant/search", json={"game": "pokemon", "limit": 10, **body},
                                  headers=bearer(USER_A))
        self.assertEqual(response.status_code, 200)
        return response.json()

    def ids(self, body: dict) -> list[str]:
        return [row["id"] for row in body["results"]]

    def test_over_price_relaxes_to_most_expensive(self) -> None:
        body = self.search({"query": "pikachu over $10,000"})
        self.assertEqual(body["intent"], "search")
        self.assertEqual(self.ids(body), ["ssp-1", "ssp-9"])  # $120 then $30
        self.assertEqual(body["relaxed"], {
            "dropped": ["price_min_usd"],
            # A typed search quotes what was typed (owner, 2026-12-07).
            "message": 'No "pikachu over $10,000", showing the closest matches.',
        })
        # Interpretation + chips are the filter actually applied.
        self.assertEqual(body["interpretation"], {"filter": {"text": "Pikachu"}, "owned": "any", "sort": "price_desc"})
        self.assertEqual([c["label"] for c in body["chips"]], ["Pikachu", "Priciest first"])
        self.assertEqual(self.client.messages.calls, [])

    def test_under_price_relaxes_to_cheapest(self) -> None:
        body = self.search({"interpretation": {"filter": {"text": "Pikachu", "price_max_usd": 5}}})
        self.assertEqual(self.ids(body), ["ssp-9", "ssp-1"])
        self.assertEqual(body["relaxed"]["dropped"], ["price_max_usd"])
        self.assertEqual(body["relaxed"]["message"], "No Pikachus under $5, showing the closest matches.")
        self.assertEqual(body["interpretation"]["sort"], "price_asc")
        # An explicit price sort is kept.
        body = self.search({"interpretation": {"filter": {"text": "Pikachu", "price_max_usd": 5}, "sort": "price_desc"}})
        self.assertEqual(self.ids(body), ["ssp-1", "ssp-9"])
        self.assertEqual(body["relaxed"]["message"], "No Pikachus under $5, showing the closest matches.")

    def test_facet_relaxes_after_price(self) -> None:
        body = self.search({"interpretation": {"filter": {"text": "Pikachu", "language": "japanese"}}})
        self.assertEqual(sorted(self.ids(body)), ["ssp-1", "ssp-9"])
        self.assertEqual(body["relaxed"], {"dropped": ["language"],
                                           "message": "No Pikachus in Japanese, showing the closest matches."})
        self.assertNotIn("language", [c["field"] for c in body["chips"]])
        body = self.search({"interpretation": {"filter": {"text": "Pikachu", "language": "japanese",
                                                          "price_min_usd": 10000}}})
        self.assertEqual(self.ids(body), ["ssp-1", "ssp-9"])
        self.assertEqual(body["relaxed"]["dropped"], ["price_min_usd", "language"])
        self.assertEqual(body["relaxed"]["message"],
                         "No Pikachus over $10,000 in Japanese, showing the closest matches.")

    def test_name_is_never_dropped(self) -> None:
        body = self.search({"interpretation": {"filter": {"text": "Mewtwo", "language": "japanese",
                                                          "price_max_usd": 5}}})
        self.assertEqual((body["intent"], body["results"]), ("search", []))
        self.assertNotIn("relaxed", body)
        self.assertEqual(body["interpretation"]["filter"]["text"], "Mewtwo")

    def test_no_relax_when_results_exist(self) -> None:
        body = self.search({"interpretation": {"filter": {"text": "Charizard", "price_max_usd": 50}}})
        self.assertEqual(self.ids(body), ["ssp-2"])
        self.assertNotIn("relaxed", body)
        self.assertEqual(body["interpretation"]["filter"], {"text": "Charizard", "price_max_usd": 50.0})

    def test_no_relax_on_later_pages(self) -> None:
        first = self.search({"interpretation": {"filter": {"text": "Pikachu", "price_min_usd": 10000}}, "limit": 1})
        self.assertEqual(self.ids(first), ["ssp-1"])
        self.assertTrue(first["nextCursor"])
        # The app pages with the applied interpretation, which needs no relaxing.
        second = self.search({"interpretation": first["interpretation"], "cursor": first["nextCursor"], "limit": 1})
        self.assertEqual(self.ids(second), ["ssp-9"])
        self.assertNotIn("relaxed", second)

    def test_model_path_relaxes_without_extra_model_calls(self) -> None:
        self.client.queue(message([tool_use(TOOL_NAME, {"intent": "search", "filter": {
            "text": "Pikachu", "price_min_usd": 10000, "rarity_bucket": ["sir"]}})], stop_reason="tool_use"))
        body = self.search({"query": "pikachuu worth over $10,000 please"})
        self.assertEqual(len(self.client.messages.calls), 1)
        self.assertEqual(self.ids(body), ["ssp-1", "ssp-9"])
        self.assertEqual(body["relaxed"]["dropped"], ["price_min_usd", "rarity_bucket"])
        self.assertEqual(body["relaxed"]["message"],
                         'No "pikachuu worth over $10,000 please", showing the closest matches.')


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class RelaxStepUnitTests(unittest.TestCase):
    def test_order_keeps_name_game_owned_and_change_sort(self) -> None:
        interpretation = sanitize_interpretation({
            "filter": {"text": "Eevee", "game": "pokemon", "price_min_usd": 5, "price_max_usd": 50,
                       "art_text": "leaf", "rarity_bucket": ["sir"], "language": "japanese", "set": "Prismatic"},
            "owned": "owned", "sort": "change_desc",
        })
        steps = relax_steps(interpretation)
        self.assertEqual([dropped for _, dropped in steps], [
            ["price_min_usd", "price_max_usd"],
            ["price_min_usd", "price_max_usd", "art_text"],
            ["price_min_usd", "price_max_usd", "art_text", "rarity_bucket"],
            ["price_min_usd", "price_max_usd", "art_text", "rarity_bucket", "language"],
            ["price_min_usd", "price_max_usd", "art_text", "rarity_bucket", "language", "set"],
        ])
        for step, _ in steps:
            self.assertEqual((step["filter"]["text"], step["filter"]["game"]), ("Eevee", "pokemon"))
            self.assertEqual((step["owned"], step["sort"]), ("owned", "change_desc"))
        self.assertIn("art_text", interpretation["filter"])  # the original is untouched

    def test_facets_never_widen_to_the_whole_catalog(self) -> None:
        only_facets = sanitize_interpretation({"filter": {"activity": ["eating"], "objects": ["food"]}})
        self.assertEqual([d for _, d in relax_steps(only_facets)], [["activity"]])
        self.assertEqual(relax_steps(sanitize_interpretation({"filter": {"art_text": "leaf"}})), [])
        # A bare price bound still relaxes: the sort carries what the user wanted.
        steps = relax_steps(sanitize_interpretation({"filter": {"price_min_usd": 1000000}}))
        self.assertEqual([(s["filter"], s["sort"], d) for s, d in steps], [({}, "price_desc", ["price_min_usd"])])


if __name__ == "__main__":
    unittest.main()
