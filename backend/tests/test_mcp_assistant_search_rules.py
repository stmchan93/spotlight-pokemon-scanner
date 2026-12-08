"""Rules-first smart search: search_rules.parse_search_query covers the common shapes
(price, game, language, rarity, art words, sort, filler) with no model call; questions,
typos and anything the rules cannot express still go to the model."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from mcp_server.assistant.search_rules import normalize_words, parse_search_query  # noqa: E402

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, bearer, message, tool_use  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant.smart_search import TOOL_NAME, sanitize_interpretation

CARD_NAMES = (
    "Charizard ex", "Pikachu ex", "Eevee", "Umbreon VMAX", "Gengar", "Monkey.D.Luffy", "Mickey Mouse - Brave Little Tailor",
    "Beach Court", "Pokémon Catcher", "Dark Charizard", "Pikachu with Grey Felt Hat", "Under the Sea", "20 Damage Boost",
    "Trainers' Mail", "Mew ex", "Sylveon",
)


def _grams() -> set[tuple[str, ...]]:
    grams: set[tuple[str, ...]] = set()
    for name in CARD_NAMES:
        tokens = normalize_words(name)
        for size in range(1, len(tokens) + 1):
            for start in range(len(tokens) - size + 1):
                grams.add(tuple(tokens[start:start + size]))
    return grams


GRAMS = _grams()


def parse(query: str):
    return parse_search_query(query, is_name=lambda words: tuple(words) in GRAMS)


def search(query: str):
    parsed = parse(query)
    if parsed is None:
        return None
    intent, raw = parsed
    return intent, raw["filter"], raw.get("sort", "relevance")


class ParserTests(unittest.TestCase):
    def test_price_caps_and_floors(self) -> None:
        for query, field, amount in [
            ("cute cards under 20", "price_max_usd", 20.0),
            ("cute cards under $20", "price_max_usd", 20.0),
            ("cute cards below $50", "price_max_usd", 50.0),
            ("cute cards over 100", "price_min_usd", 100.0),
            ("cute cards less than 5 bucks", "price_max_usd", 5.0),
            ("cute cards more than $1,000", "price_min_usd", 1000.0),
            ("cute cards over 1k", "price_min_usd", 1000.0),
            ("cute cards $20 or less", "price_max_usd", 20.0),
            ("cute cards up to 15 dollars", "price_max_usd", 15.0),
        ]:
            with self.subTest(query=query):
                intent, card_filter, _ = search(query)
                self.assertEqual(intent, "search")
                self.assertEqual(card_filter, {"mood": ["cute"], field: amount})

    def test_a_plural_name_reads_as_the_card(self) -> None:
        # "pikachus more than 10000" (owner, 2026-12-07) fell through to "more" matches.
        self.assertEqual(
            search("Pikachus more than 10000"),
            ("search", {"price_min_usd": 10000.0, "text": "Pikachu"}, "relevance"),
        )
        self.assertEqual(search("pikachus"), ("plain", {"text": "Pikachu"}, "relevance"))

    def test_price_ranges(self) -> None:
        for query in ("pikachu $10-$30", "pikachu $10 - $30", "pikachu 10-30 dollars", "pikachu between 10 and 30",
                      "pikachu from $10 to $30"):
            with self.subTest(query=query):
                self.assertEqual(search(query), ("search", {"text": "Pikachu", "price_min_usd": 10.0,
                                                            "price_max_usd": 30.0}, "relevance"))
        # Without a currency a dash pair may be a card number: the model decides.
        self.assertIsNone(parse("pikachu 10-30"))
        # A bare price with no direction is ambiguous too.
        self.assertIsNone(parse("pikachu $20"))

    def test_game_words(self) -> None:
        for query, game in [("cute pokemon", "pokemon"), ("cute pokémon cards", "pokemon"), ("one piece alt arts", "onepiece"),
                            ("lorcana under 5", "lorcana"), ("disney lorcana under 5", "lorcana"),
                            ("riftbound under 5", "riftbound"), ("gundam cards over $100", "gundam")]:
            with self.subTest(query=query):
                self.assertEqual(search(query)[1]["game"], game)
        self.assertIsNone(parse("pokemon vs one piece under 20"))  # two games: model

    def test_language(self) -> None:
        self.assertEqual(search("japanese pikachu")[1], {"text": "Pikachu", "language": "Japanese"})
        self.assertEqual(search("jp charizard ex")[1], {"text": "Charizard ex", "language": "Japanese"})
        self.assertEqual(search("english gengar under 5")[1],
                         {"text": "Gengar", "language": "English", "price_max_usd": 5.0})

    def test_rarity_buckets(self) -> None:
        for query, buckets in [
            ("sir under $100", ["sir"]), ("special illustration rare under 100", ["sir"]),
            ("special illustration rares under 100", ["sir"]), ("illustration rare under 100", ["illustration"]),
            ("alt arts under 100", ["sir", "illustration"]), ("alt art under 100", ["sir", "illustration"]),
            ("full art under 100", ["ultra"]), ("secret rares under 100", ["secret"]), ("hyper rare under 100", ["secret"]),
            ("shiny under 100", ["shiny"]), ("promos under 100", ["promo"]),
        ]:
            with self.subTest(query=query):
                self.assertEqual(search(query)[1], {"rarity_bucket": buckets, "price_max_usd": 100.0})
        self.assertEqual(search("eevee alt art")[1], {"text": "Eevee", "rarity_bucket": ["sir", "illustration"]})

    def test_art_words(self) -> None:
        self.assertEqual(search("cute cards under 20"), ("search", {"mood": ["cute"], "price_max_usd": 20.0}, "relevance"))
        self.assertEqual(search("cozy cards")[1], {"mood": ["cozy"]})
        self.assertEqual(search("sleeping pokemon")[1], {"activity": ["sleeping"], "game": "pokemon"})
        self.assertEqual(search("pikachu in the rain")[1], {"text": "Pikachu", "weather_time": ["rain"]})
        self.assertEqual(search("cards at the beach")[1], {"scene": ["beach"]})
        self.assertEqual(search("cute cozy cards")[1], {"mood": ["cute", "cozy"]})

    def test_filler_and_request_phrases(self) -> None:
        for query in ("show me cute cards under 20", "find some cute cards under 20", "the cute cards under $20",
                      "cute cards priced under 20"):
            with self.subTest(query=query):
                self.assertEqual(search(query)[1], {"mood": ["cute"], "price_max_usd": 20.0})

    def test_sort_cues(self) -> None:
        self.assertEqual(search("cheapest charizard ex"), ("search", {"text": "Charizard ex"}, "price_asc"))
        self.assertEqual(search("most expensive pikachu")[2], "price_desc")
        self.assertEqual(search("priciest sir")[2], "price_desc")
        self.assertEqual(search("newest alt arts")[2], "newest")

    def test_names_are_plain_without_the_model(self) -> None:
        for query, text in [("charizard", "Charizard"), ("umbreon vmax", "Umbreon VMAX"), ("charizard 199", "Charizard 199"),
                            ("luffy", "Luffy"), ("sylveon cards", "Sylveon"), ("beach court", "Beach Court"),
                            ("pokemon catcher", "Pokemon Catcher"), ("pikachu with grey felt hat", "Pikachu With Grey Felt Hat")]:
            with self.subTest(query=query):
                self.assertEqual(search(query), ("plain", {"text": text}, "relevance"))

    def test_questions_never_use_rules(self) -> None:
        for query in ("what are my best cards to grade right now", "is charizard a good investment?", "should i grade my charizard",
                      "how much is my collection worth", "who drew pikachu", "why did umbreon vmax drop", "which eevee is cheapest",
                      "charizard under 50?", "what's dropping in evolving skies this month"):
            with self.subTest(query=query):
                self.assertIsNone(parse(query))

    def test_model_only_shapes_fall_back(self) -> None:
        for query in ("charizads under 50", "moonbreon", "my cards under 20", "cards i don't own under 10",
                      "top 50 charizard gainers 90 days", "eevee with a green leaf under $20", "pikachu with a hat",
                      "psa 10 charizard", "evolving skies under 20", "cards by mitsuhiro arita", "sealed under 100",
                      "kanto illustration rares", "cute dogs"):
            with self.subTest(query=query):
                self.assertIsNone(parse(query))

    def test_filler_never_becomes_a_name(self) -> None:
        # "under" and "20" are words of real card names; consumed as a price they must not become text.
        _, card_filter, _ = search("cute cards under 20")
        self.assertNotIn("text", card_filter)
        _, card_filter, _ = search("cards under $20")
        self.assertEqual(card_filter, {"price_max_usd": 20.0})


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class SanitizeTextTests(unittest.TestCase):
    def test_model_leftover_filler_is_dropped(self) -> None:
        clean = sanitize_interpretation({"filter": {"text": "cards under 20", "mood": ["cute"], "price_max_usd": 20}})
        self.assertEqual(clean["filter"], {"mood": ["cute"], "price_max_usd": 20.0})
        clean = sanitize_interpretation({"filter": {"text": "Eevee cards $50", "price_max_usd": 50}})
        self.assertEqual(clean["filter"], {"text": "Eevee", "price_max_usd": 50.0})
        clean = sanitize_interpretation({"filter": {"text": "cards", "mood": ["cute"]}})
        self.assertEqual(clean["filter"], {"mood": ["cute"]})

    def test_real_names_survive(self) -> None:
        clean = sanitize_interpretation({"filter": {"text": "Under the Sea"}})
        self.assertEqual(clean["filter"], {"text": "Under the Sea"})
        clean = sanitize_interpretation({"filter": {"text": "Charizard 199", "price_max_usd": 50}})
        self.assertEqual(clean["filter"], {"text": "Charizard 199", "price_max_usd": 50.0})


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class RulesEndpointTests(AssistantCase):
    def build(self, **overrides):
        overrides.setdefault("search_enabled", True)
        super().build(**overrides)

    def search(self, query: str, game: str = "pokemon"):
        return self.http.post("/api/v1/assistant/search", json={"game": game, "limit": 10, "query": query},
                              headers=bearer(USER_A))

    def _tag_cute(self) -> None:
        self.card("ssp-9", "Under the Sea", number="9")
        self.card("ssp-10", "20 Damage Boost", number="10")
        self.price("ssp-9", 5.0)
        self.price("ssp-10", 5.0)
        self.conn.execute(
            "INSERT INTO card_art_groups (art_group_id, representative_card_id, tags_json, alt_text, tagger_model, "
            "prompt_version, vocab_version, tagged_at) VALUES "
            "('g1', 'ssp-1', '{}', 'Pikachu smiles.', 'm', 'p1', 'v1.1', 'now'), "
            "('g2', 'ssp-2', '{}', 'Charizard naps.', 'm', 'p1', 'v1.1', 'now'), "
            "('g9', 'ssp-9', '{}', 'Fish under the sea.', 'm', 'p1', 'v1.1', 'now')"
        )
        self.conn.executemany(
            "INSERT INTO card_art_group_members (card_id, art_group_id, link_source) VALUES (?, ?, 'self')",
            [("ssp-1", "g1"), ("ssp-2", "g2"), ("ssp-9", "g9")],
        )
        self.conn.executemany(
            "INSERT INTO card_art_tags (art_group_id, facet, value, role, confidence) VALUES (?, ?, ?, ?, ?)",
            [("g1", "mood", "cute", None, 0.9), ("g2", "mood", "cute", None, 0.9), ("g9", "mood", "dramatic", None, 0.9),
             ("g2", "activity", "sleeping", None, 0.3)],
        )
        self.conn.commit()

    def test_mood_and_price_run_without_the_model(self) -> None:
        self._tag_cute()
        with self.assertLogs("ekalight.assistant", "INFO") as logs:
            body = self.search("Cute cards under 20").json()
        self.assertEqual(self.client.messages.calls, [])
        self.assertTrue(any("source=rules intent=search fields=mood,price_max_usd" in line for line in logs.output))
        self.assertEqual(body["intent"], "search")
        self.assertEqual(body["interpretation"], {"filter": {"mood": ["cute"], "price_max_usd": 20.0}, "owned": "any",
                                                  "sort": "relevance"})
        self.assertEqual([chip["label"] for chip in body["chips"]], ["Cute", "Under $20"])
        # Charizard ($8) is cute; Pikachu ($120) is over; "Under the Sea" / "20 Damage" never match by name.
        self.assertEqual([row["id"] for row in body["results"]], ["ssp-2"])
        # A tag below even the loose retry's floor (0.4) never matches, with the tag-driven join too.
        self.assertEqual(self.search("sleeping cards").json()["results"], [])

    def test_name_price_sort_without_the_model(self) -> None:
        body = self.search("cheapest charizard under $50").json()
        self.assertEqual(self.client.messages.calls, [])
        self.assertEqual(body["interpretation"], {"filter": {"text": "Charizard", "price_max_usd": 50.0}, "owned": "any",
                                                  "sort": "price_asc"})
        self.assertEqual([row["id"] for row in body["results"]], ["ssp-2"])

    def test_plain_name_skips_the_model(self) -> None:
        body = self.search("charizard ex").json()
        self.assertEqual(body, {"intent": "plain", "interpretation": None, "chips": [], "results": [], "nextCursor": None})
        self.assertEqual(self.client.messages.calls, [])

    def test_questions_and_unknown_shapes_still_ask_the_model(self) -> None:
        self.client.queue(message([tool_use(TOOL_NAME, {"intent": "question"})], stop_reason="tool_use"))
        body = self.search("is charizard a good card to grade?").json()
        self.assertEqual(body["intent"], "question")
        self.assertEqual(len(self.client.messages.calls), 1)
        self.client.queue(message([tool_use(TOOL_NAME, {"intent": "search", "filter": {"text": "Charizard",
                                                                                         "price_max_usd": 50}})],
                                  stop_reason="tool_use"))
        body = self.search("charizads under 50").json()
        self.assertEqual(body["intent"], "search")
        self.assertEqual(len(self.client.messages.calls), 2)


if __name__ == "__main__":
    unittest.main()
