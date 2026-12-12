"""search_cards without filter.product returns single cards only, unless the text names
sealed product (owner, 2026-12-07: "most expensive cards", "newest pikachu" showed
booster boxes). Explicit product="any" still returns both; "sealed" only sealed."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_tools import McpToolsCase  # noqa: E402
from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, bearer, message, tool_use  # noqa: E402

from mcp_server.tools import mentions_sealed  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant.smart_search import TOOL_NAME, sanitize_filter

SEALED = "sealed-pika"


class SealedDefaultToolTests(McpToolsCase):
    def setUp(self) -> None:
        super().setUp()
        self.card("pk-1", "Pikachu", number="10", release="2020-01-01")
        self.price("pk-1", 900.0)
        self.card("pk-2", "Pikachu V", number="11", release="2021-01-01")
        self.price("pk-2", 40.0)
        # Newest and priciest: it tops every ranking it is allowed into.
        self.card(SEALED, "Pikachu Premium Collection Box", set_name="Sealed Set", set_code="SEA",
                  release="2026-11-01")
        self.conn.execute("UPDATE cards SET supertype = 'Sealed' WHERE id = ?", (SEALED,))
        self.price(SEALED, 5000.0)
        self.conn.commit()

    def search(self, card_filter, **kwargs):
        return self.ids(self.call("search_cards", card_filter=card_filter, limit=50, **kwargs)["results"])

    def test_structured_price_paths_default_to_singles(self) -> None:
        for card_filter, sort in (
            ({}, "price_desc"),                       # "most expensive cards"
            ({"game": "pokemon"}, "price_asc"),       # "cheapest pokemon cards"
            ({"price_min_usd": 500}, "relevance"),    # "cards worth more than 500"
            ({"text": "pikachu", "price_min_usd": 500}, "relevance"),  # name + price (SQL path)
            ({"text": "pikachu"}, "price_desc"),      # "priciest pikachu"
        ):
            with self.subTest(card_filter=card_filter, sort=sort):
                ids = self.search(card_filter, sort=sort)
                self.assertNotIn(SEALED, ids)
                self.assertTrue(ids)

    def test_relevance_and_newest_default_to_singles(self) -> None:
        for sort in ("relevance", "newest"):  # "pikachu", "newest pikachu"
            with self.subTest(sort=sort):
                ids = self.search({"text": "pikachu"}, sort=sort)
                self.assertNotIn(SEALED, ids)
                self.assertIn("pk-1", ids)
        newest = self.search({"set": "Surging Sparks"}, sort="newest")
        self.assertNotIn(SEALED, newest)

    def test_sealed_words_in_text_keep_sealed(self) -> None:
        self.assertIn(SEALED, self.search({"text": "pikachu collection"}))
        self.assertIn(SEALED, self.search({"text": "pikachu box"}, sort="price_desc"))

    def test_explicit_any_and_sealed(self) -> None:
        self.assertEqual(self.search({"product": "any"}, sort="price_desc")[0], SEALED)
        self.assertIn(SEALED, self.search({"text": "pikachu", "product": "any"}))
        self.assertIn(SEALED, self.search({"text": "pikachu", "product": "any"}, sort="newest"))
        self.assertEqual(self.search({"product": "sealed"}, sort="price_desc"), [SEALED])
        self.assertEqual(self.search({"text": "pikachu", "product": "sealed"}), [SEALED])
        self.assertNotIn(SEALED, self.search({"text": "pikachu box", "product": "single"}))

    def test_change_ranking_defaults_to_singles(self) -> None:
        import market_analytics

        market_analytics.ensure_schema(self.conn)
        self.conn.executemany(
            "INSERT INTO market_card_trends (card_id, game, window_days, change_pct, price_usd, then_price_usd) "
            "VALUES (?, 'pokemon', 30, ?, ?, ?)",
            [(SEALED, 80.0, 5000.0, 2800.0), ("pk-1", 20.0, 900.0, 750.0)],
        )
        self.conn.commit()
        self.assertEqual(self.search({}, sort="change_desc"), ["pk-1"])
        self.assertEqual(self.search({"text": "pikachu"}, sort="change_desc"), ["pk-1"])
        self.assertEqual(self.search({"product": "any"}, sort="change_desc"), [SEALED, "pk-1"])
        self.assertEqual(self.search({"text": "pikachu collection"}, sort="change_desc"), [SEALED])

    def test_other_tools_keep_their_default(self) -> None:
        # find_missing is not a card search: no product still covers both.
        missing = self.ids(self.call("find_missing", card_filter={"text": "pikachu"})["missing"])
        self.assertIn(SEALED, missing)

    def test_mentions_sealed(self) -> None:
        for text in ("booster box", "ETBs", "pikachu collection", "elite trainer", "sealed", "tins", "packs"):
            self.assertTrue(mentions_sealed(text), text)
        for text in ("pikachu", "charizard ex", "", None, "boxer", "casey"):
            self.assertFalse(mentions_sealed(text), text)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class SealedDefaultSmartSearchTests(AssistantCase):
    def _seed(self) -> None:
        super()._seed()
        self.card(SEALED, "Pikachu Premium Collection Box")
        self.conn.execute("UPDATE cards SET supertype = 'Sealed' WHERE id = ?", (SEALED,))
        self.price(SEALED, 5000.0)
        self.conn.commit()

    def build(self, **overrides):
        overrides.setdefault("search_enabled", True)
        super().build(**overrides)

    def search(self, body: dict):
        response = self.http.post("/api/v1/assistant/search", json={"game": "pokemon", "limit": 10, **body},
                                  headers=bearer(USER_A))
        self.assertEqual(response.status_code, 200)
        return response.json()

    def ids(self, body) -> list[str]:
        return [row["id"] for row in body["results"]]

    def test_sanitize_filter_keeps_explicit_any(self) -> None:
        self.assertEqual(sanitize_filter({"text": "pikachu", "product": "any"}), {"text": "pikachu", "product": "any"})
        self.assertEqual(sanitize_filter({"text": "pikachu"}), {"text": "pikachu"})

    def test_priciest_cards_skip_sealed_and_explicit_any_pages_with_it(self) -> None:
        body = self.search({"interpretation": {"filter": {}, "sort": "price_desc"}})
        self.assertNotIn(SEALED, self.ids(body))
        body = self.search({"interpretation": {"filter": {"product": "any"}, "sort": "price_desc"}})
        self.assertEqual(self.ids(body)[0], SEALED)
        self.assertEqual(body["interpretation"]["filter"], {"product": "any"})

    def test_typed_sealed_words_allow_sealed_when_model_drops_them(self) -> None:
        self.client.queue(message([tool_use(TOOL_NAME, {"intent": "search", "filter": {"text": "Pikachu"}, "sort": "price_desc"})],
                                  stop_reason="tool_use", input_tokens=600, output_tokens=40))
        body = self.search({"query": "priciest pikachu premium collection"})
        self.assertIn(SEALED, self.ids(body))
        self.assertEqual(body["interpretation"]["filter"].get("product"), "any")


if __name__ == "__main__":
    unittest.main()
