"""Smart search round 2 (owner, 2026-12-07): sealed product types route to a sealed
search without the model, SWSH alt arts ("Lugia V alt art") find the right name and
printings, regions map to generation, and a collector nickname ("moonbreon") maps to
its card."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from test_mcp_tools import McpToolsCase  # noqa: E402
from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, bearer, message, tool_use  # noqa: E402

from mcp_server.assistant.search_rules import normalize_words, parse_search_query  # noqa: E402
from mcp_server.tools import name_words_match, sealed_text_parts, sealed_type_rank  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant.smart_search import TOOL_NAME, build_chips, effective_intent, sanitize_interpretation

NAMES = ("Lugia V", "Lugia ex", "Umbreon VMAX", "Pikachu", "Iono", "Booster Energy Capsule", "Pokémon Center Lady",
         "Eevee", "Gengar VMAX")
GRAMS = frozenset(
    tuple(tokens[start:start + size])
    for tokens in (normalize_words(name) for name in NAMES)
    for size in range(1, len(tokens) + 1)
    for start in range(len(tokens) - size + 1)
)
SWSH_ALT = ["sir", "illustration", "ultra", "secret"]


def parse(query: str):
    parsed = parse_search_query(query, is_name=lambda words: tuple(words) in GRAMS)
    if parsed is None:
        return None
    intent, raw = parsed
    return intent, raw["filter"], raw.get("sort", "relevance")


class RulesTests(unittest.TestCase):
    def test_sealed_types_route_to_a_sealed_search(self) -> None:
        cases = {
            "pikachu booster box": {"product": "sealed", "text": "Pikachu Booster Box"},
            "evolving skies booster box": {"product": "sealed", "text": "Evolving Skies Booster Box"},
            "151 booster bundle": {"product": "sealed", "text": "151 Booster Bundle"},
            "prismatic evolutions etb": {"product": "sealed", "text": "Prismatic Evolutions Elite Trainer Box"},
            "booster boxes": {"product": "sealed", "text": "Booster Box"},
            "one piece booster boxes": {"product": "sealed", "text": "Booster Box", "game": "onepiece"},
            "sealed under 100": {"product": "sealed", "price_max_usd": 100.0},
            "sealed": {"product": "sealed"},
            "pokemon center elite trainer box": {"product": "sealed", "text": "Pokemon Center Elite Trainer Box"},
        }
        for query, expected in cases.items():
            with self.subTest(query=query):
                self.assertEqual(parse(query), ("search", expected, "relevance"))
        self.assertEqual(parse("cheapest japanese pikachu tins"),
                         ("search", {"product": "sealed", "text": "Pikachu Tin", "language": "Japanese"}, "price_asc"))

    def test_sealed_shapes_left_to_the_model(self) -> None:
        # Ownership, art / rarity words, and "collection" ("my pikachu collection") stay with the model.
        for query in ("my booster boxes", "cute pikachu tin", "alt art booster box", "pikachu collection",
                      "booster box gainers"):
            with self.subTest(query=query):
                self.assertIsNone(parse(query))

    def test_a_card_name_with_a_sealed_word_stays_a_name(self) -> None:
        self.assertEqual(parse("booster energy capsule"), ("plain", {"text": "Booster Energy Capsule"}, "relevance"))

    def test_swsh_alt_art_widens_to_its_rarities(self) -> None:
        self.assertEqual(parse("lugia v alt art"), ("search", {"text": "Lugia V", "rarity_bucket": SWSH_ALT}, "relevance"))
        self.assertEqual(parse("umbreon vmax alternate art"),
                         ("search", {"text": "Umbreon VMAX", "rarity_bucket": SWSH_ALT}, "relevance"))
        # Scarlet & Violet names keep the SIR / IR meaning.
        self.assertEqual(parse("eevee alt art"),
                         ("search", {"text": "Eevee", "rarity_bucket": ["sir", "illustration"]}, "relevance"))
        self.assertEqual(parse("lugia v full art"), ("search", {"text": "Lugia V", "rarity_bucket": ["ultra"]}, "relevance"))

    def test_region_and_generation_words(self) -> None:
        self.assertEqual(parse("kanto illustration rares"),
                         ("search", {"generation": [1], "rarity_bucket": ["illustration"]}, "relevance"))
        self.assertEqual(parse("gen 4 pokemon under 5"),
                         ("search", {"generation": [4], "game": "pokemon", "price_max_usd": 5.0}, "relevance"))
        self.assertEqual(parse("cheapest paldea sirs"),
                         ("search", {"generation": [9], "rarity_bucket": ["sir"]}, "price_asc"))

    def test_nickname(self) -> None:
        expected = ("search", {"text": "Umbreon VMAX 215", "set": "Evolving Skies"}, "relevance")
        self.assertEqual(parse("moonbreon"), expected)
        self.assertEqual(parse("Moonbreon card"), expected)


class SealedTextTests(unittest.TestCase):
    def test_parts(self) -> None:
        self.assertEqual(sealed_text_parts("Evolving Skies Booster Box"), (["evolving", "skies"], ["booster", "box"]))
        self.assertEqual(sealed_text_parts("151 ETBs"), (["151"], ["elite", "trainer", "box"]))
        self.assertEqual(sealed_text_parts("Trainer Box"), (["trainer"], ["box"]))
        self.assertEqual(sealed_text_parts("sealed"), ([], []))

    def test_type_rank(self) -> None:
        types = ["booster", "box"]
        self.assertEqual(sealed_type_rank("Evolving Skies Booster Box", types), (0, 0))
        self.assertEqual(sealed_type_rank("Evolving Skies Booster Box Case", types), (0, 1))
        self.assertEqual(sealed_type_rank("Evolving Skies Elite Trainer Box", types), (1, 1))
        self.assertEqual(sealed_type_rank("Anything", []), (0, 0))

    def test_name_words_match(self) -> None:
        card = {"name": "Lugia V", "number": "186/195"}
        self.assertTrue(name_words_match("Lugia V", card))
        self.assertTrue(name_words_match("lugia v 186", card))
        self.assertFalse(name_words_match("Lugia V", {"name": "Lugia VSTAR"}))
        self.assertFalse(name_words_match("Lugia V", {"name": "Lugia ex"}))
        self.assertFalse(name_words_match("Lugia V", {"name": "Vanillish"}))
        self.assertTrue(name_words_match("Pikachu", {"name": "Pikachu's Summer Vacation"}))
        self.assertTrue(name_words_match("ピカチュウ", {"name": "Pikachu"}))


class SearchCardsTests(McpToolsCase):
    def setUp(self) -> None:
        super().setUp()
        self.card("lv-alt", "Lugia V", number="186/195", rarity="Rare Ultra", set_name="Silver Tempest", set_code="SIT")
        self.price("lv-alt", 400.0)
        self.card("lv-fa", "Lugia V", number="185/195", rarity="Rare Ultra", set_name="Silver Tempest", set_code="SIT")
        self.price("lv-fa", 15.0)
        self.card("lv-holo", "Lugia V", number="138/195", rarity="Rare Holo V", set_name="Silver Tempest",
                  set_code="SIT")
        self.price("lv-holo", 500.0)  # pricier than the alt art: still last (a regular holo)
        self.card("lex-sir", "Lugia ex", number="195", rarity="Special Illustration Rare")
        self.card("lvstar", "Lugia VSTAR", number="211/195", rarity="Rare Secret", set_name="Silver Tempest",
                  set_code="SIT")
        self.card("vanillish", "Vanillish", number="112", rarity="Illustration Rare")
        for card_id, name, set_name in (
            ("es-bb", "Evolving Skies Booster Box", "Evolving Skies"),
            ("es-case", "Evolving Skies Booster Box Case", "Evolving Skies"),
            ("es-etb", "Evolving Skies Elite Trainer Box", "Evolving Skies"),
            ("es-bundle", "Evolving Skies Booster Bundle", "Evolving Skies"),
            ("cz-bb", "Crown Zenith Booster Box", "Crown Zenith"),
        ):
            self.card(card_id, name, set_name=set_name, set_code=set_name[:3].upper())
            self.conn.execute("UPDATE cards SET supertype = 'Sealed' WHERE id = ?", (card_id,))
        self.conn.commit()

    def search(self, card_filter, **kwargs):
        return self.ids(self.call("search_cards", card_filter=card_filter, limit=50, **kwargs)["results"])

    def test_named_alt_art_keeps_the_name_and_ranks_the_alt_art_first(self) -> None:
        ids = self.search({"text": "Lugia V", "rarity_bucket": SWSH_ALT})
        self.assertEqual(ids, ["lv-alt", "lv-fa", "lv-holo"])

    def test_name_words_drop_other_names_on_the_price_path(self) -> None:
        ids = self.search({"text": "Lugia V", "price_max_usd": 1000})
        self.assertEqual(set(ids), {"lv-alt", "lv-fa", "lv-holo"})

    def test_sealed_text_ranks_the_named_type_first(self) -> None:
        ids = self.search({"text": "Evolving Skies Booster Box", "product": "sealed"})
        self.assertEqual(ids[:2], ["es-bb", "es-case"])
        self.assertEqual(set(ids), {"es-bb", "es-case", "es-etb", "es-bundle"})
        # The type alone lists that type across sets.
        self.assertEqual(set(self.search({"text": "Booster Box", "product": "sealed"})), {"es-bb", "es-case", "cz-bb"})
        self.assertEqual(self.search({"text": "Evolving Skies ETB", "product": "sealed"})[0], "es-etb")

    def test_sealed_text_with_a_price_keeps_the_type_first(self) -> None:
        for card_id, amount in (("es-bb", 300.0), ("es-case", 2000.0), ("es-etb", 120.0), ("es-bundle", 60.0)):
            self.price(card_id, amount)
        self.conn.commit()
        ids = self.search({"text": "Evolving Skies Booster Box", "product": "sealed", "price_max_usd": 500})
        self.assertEqual(ids[0], "es-bb")
        self.assertNotIn("es-case", ids)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class SmartSearchTests(AssistantCase):
    def _seed(self) -> None:
        super()._seed()
        self.card("es-bb", "Evolving Skies Booster Box", set_name="Evolving Skies")
        self.card("cap", "Booster Energy Capsule")
        self.conn.execute("UPDATE cards SET supertype = 'Sealed' WHERE id = 'es-bb'")
        self.conn.commit()

    def build(self, **overrides):
        overrides.setdefault("search_enabled", True)
        super().build(**overrides)

    def search(self, body: dict):
        response = self.http.post("/api/v1/assistant/search", json={"game": "pokemon", "limit": 10, **body},
                                  headers=bearer(USER_A))
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_sealed_query_runs_without_the_model(self) -> None:
        body = self.search({"query": "evolving skies booster box"})
        self.assertEqual(body["intent"], "search")
        self.assertEqual([row["id"] for row in body["results"]], ["es-bb"])
        self.assertEqual(body["interpretation"]["filter"], {"product": "sealed", "text": "Evolving Skies Booster Box"})
        self.assertEqual(self.client.messages.calls, [])

    def test_model_plain_with_sealed_words_searches_sealed(self) -> None:
        self.client.queue(message([tool_use(TOOL_NAME, {"intent": "plain", "filter": {"text": "Evolving Skies"}})],
                                  stop_reason="tool_use", input_tokens=600, output_tokens=40))
        body = self.search({"query": "evolving skies collection"})
        self.assertEqual(body["intent"], "search")
        self.assertEqual(body["interpretation"]["filter"]["product"], "sealed")

    def test_a_card_name_with_a_sealed_word_stays_plain(self) -> None:
        body = self.search({"query": "booster energy capsule"})
        self.assertEqual(body["intent"], "plain")

    def test_sealed_alone_is_a_search_and_swsh_alt_art_chip(self) -> None:
        interpretation = sanitize_interpretation({"filter": {"product": "sealed"}})
        self.assertEqual(effective_intent("search", interpretation), "search")
        chips = build_chips({"filter": {"text": "Lugia V", "rarity_bucket": SWSH_ALT}}, request_game=None)
        self.assertIn({"id": "rarity_bucket", "label": "Alt art", "field": "rarity_bucket"}, chips)


if __name__ == "__main__":
    unittest.main()
