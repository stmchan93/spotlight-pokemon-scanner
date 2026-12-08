"""Plain catalog search, round 2 — failures found by tools/search_eval.py:

- exact collector numbers lead ("charizard 199", "pikachu 025/165", "charizard 4/102");
- a misspelled name word that starts no catalog word is corrected ("umbroen vmax");
- "card"/"cards"/"pokemon card" are filler ("charizard card" is Charizard);
- a plural last word reads singular ("dark charizards");
- a set phrase prefers the set it names exactly ("base set charizard" → Base).
"""

from __future__ import annotations

import sys
import threading
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from backend.tests.test_multi_game_catalog_scoping import _CatalogTestCase, _insert  # noqa: E402
import catalog_tools  # noqa: E402
from catalog_tools import (  # noqa: E402
    GAME_LORCANA,
    GAME_ONE_PIECE,
    GAME_POKEMON,
    GAME_RIFTBOUND,
    manual_search_rewritten_query,
    search_cards,
)


class CatalogSearchRound2Tests(_CatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        catalog_tools.reset_manual_search_vocabulary()
        self.addCleanup(catalog_tools.reset_manual_search_vocabulary)
        cards = [
            ("pk-char-base", GAME_POKEMON, "Charizard", "Base", "base1", "4/102"),
            ("pk-char-bs2", GAME_POKEMON, "Charizard", "Base Set 2", "base4", "4/130"),
            ("pk-char-exp", GAME_POKEMON, "Charizard", "Expedition Base Set", "ecard1", "40/165"),
            ("pk-char-celeb", GAME_POKEMON, "Charizard", "Celebrations: Classic Collection", "cel25c", "4"),
            ("pk-char-evo", GAME_POKEMON, "Charizard", "Evolutions", "xy12", "11/108"),
            ("pk-char-ex-151", GAME_POKEMON, "Charizard ex", "151", "sv3pt5", "199/165"),
            ("pk-char-ex-obf", GAME_POKEMON, "Charizard ex", "Obsidian Flames", "sv3", "223/197"),
            ("pk-char-ex-obf2", GAME_POKEMON, "Charizard ex", "Obsidian Flames", "sv3", "125/197"),
            ("pk-dark-char", GAME_POKEMON, "Dark Charizard", "Team Rocket", "base5", "4/82"),
            ("pk-dark-claw", GAME_POKEMON, "Dark Claw", "Dark Explorers", "bw5", "92/108"),
            ("pk-pika-151", GAME_POKEMON, "Pikachu", "151", "sv3pt5", "025/165"),
            ("pk-pika-other", GAME_POKEMON, "Pikachu", "Evolutions", "xy12", "35/108"),
            ("pk-kirlia", GAME_POKEMON, "Kirlia", "151", "sv3pt5", "199/165x"),
            ("pk-umbreon-vmax", GAME_POKEMON, "Umbreon VMAX", "Evolving Skies", "swsh7", "215/203"),
            ("pk-aggron-vmax", GAME_POKEMON, "Aggron VMAX", "Brilliant Stars", "swsh9", "097/172"),
            ("op-card", GAME_ONE_PIECE, "Card Collector", "Romance Dawn", "OP01", "OP01-090"),
            ("lor-card", GAME_LORCANA, "Card Advantage", "Wilds Unknown", "WU", "198/204"),
            ("rb-card-sharp", GAME_RIFTBOUND, "Card Sharp", "Spiritforged", "SFD", "081/221"),
            ("pk-sharpedo", GAME_POKEMON, "Sharpedo", "Champion's Path", "swsh35", "012/073"),
        ]
        for card_id, game, name, set_name, set_id, number in cards:
            _insert(self.connection, card_id=card_id, game=game, name=name,
                    set_name=set_name, set_id=set_id, number=number)
        self.connection.commit()

    def _all_games(self, query: str) -> list[str]:
        from server import SpotlightScanService

        service = SpotlightScanService.__new__(SpotlightScanService)
        service._thread_local = threading.local()
        service._thread_local.connection = self.connection
        rows, _ = SpotlightScanService._search_every_game(
            service, query, limit=30, offset=0, rarity_bucket_filter=None,
        )
        return [str(row["id"]) for row in rows]

    # 1. Exact collector numbers lead, the name's other printings follow.
    def test_bare_number_puts_that_printing_first(self) -> None:
        ids = self._ids("charizard 199", GAME_POKEMON)
        self.assertEqual(ids[0], "pk-char-ex-151")
        self.assertIn("pk-char-base", ids)  # other printings stay
        self.assertNotIn("pk-kirlia", ids)  # the number never matches without the name

    def test_slash_number_ignores_leading_zeros(self) -> None:
        self.assertEqual(self._ids("pikachu 25/165", GAME_POKEMON)[0], "pk-pika-151")
        self.assertEqual(self._ids("pikachu 025/165", GAME_POKEMON)[0], "pk-pika-151")
        self.assertEqual(self._ids("charizard ex 223/197", GAME_POKEMON)[0], "pk-char-ex-obf")
        self.assertEqual(self._all_games("charizard #4/102")[0], "pk-char-base")

    def test_slash_number_must_match_both_sides(self) -> None:
        ids = self._ids("charizard 4/102", GAME_POKEMON)
        self.assertEqual(ids[0], "pk-char-base")
        # "4" alone and "4/130" are other printings, not the typed one.
        self.assertEqual(set(ids[1:]) & {"pk-char-celeb", "pk-char-bs2"}, {"pk-char-celeb", "pk-char-bs2"})

    def test_a_set_name_number_is_not_a_collector_number(self) -> None:
        # "151" is a set here: the 151 printings lead, not cards numbered 151.
        self.assertEqual(self._ids("charizard 151", GAME_POKEMON)[0], "pk-char-ex-151")

    # 2. Typo fallback.
    def test_unknown_word_is_corrected_to_the_nearest_name_word(self) -> None:
        results = search_cards(self.connection, "umbroen vmax", limit=10, game=GAME_POKEMON)
        self.assertEqual(results[0]["id"], "pk-umbreon-vmax")
        self.assertEqual(getattr(results, "corrected_query", None), "umbreon vmax")
        self.assertEqual(self._all_games("umbroen vmax"), ["pk-umbreon-vmax"])

    def test_queries_that_already_match_are_not_rewritten(self) -> None:
        for query in ("umbreon vmax", "charizard", "charizar", "dark charizard", "sharp"):
            self.assertIsNone(manual_search_rewritten_query(self.connection, query), query)
        results = search_cards(self.connection, "umbreon vmax", limit=10, game=GAME_POKEMON)
        self.assertIsNone(getattr(results, "corrected_query", None))

    def test_short_or_numbered_words_are_not_spell_corrected(self) -> None:
        self.assertIsNone(manual_search_rewritten_query(self.connection, "umbro"))  # 5 chars, no 1-edit word
        self.assertIsNone(manual_search_rewritten_query(self.connection, "umbroen 215"))
        self.assertIsNone(manual_search_rewritten_query(self.connection, "name:umbroen"))

    # 3. Filler words.
    def test_card_and_cards_are_filler(self) -> None:
        for query in ("charizard card", "charizard cards", "charizard pokemon card"):
            ids = self._all_games(query)
            self.assertTrue(ids, query)
            self.assertTrue(all(card_id in {"pk-dark-char"} or card_id.startswith("pk-char") for card_id in ids),
                            (query, ids))

    def test_a_name_holding_card_still_matches_as_a_phrase(self) -> None:
        self.assertEqual(self._all_games("card sharp"), ["rb-card-sharp"])
        self.assertEqual(self._ids("card advantage", GAME_LORCANA), ["lor-card"])
        # Alone it is the query.
        self.assertIn("op-card", self._all_games("card"))

    # 4. Plural last word.
    def test_plural_last_word_reads_singular(self) -> None:
        self.assertEqual(self._all_games("dark charizards"), ["pk-dark-char"])
        self.assertEqual(
            manual_search_rewritten_query(self.connection, "Dark Charizards"), ("Dark Charizard", False)
        )

    # 5. Set phrase prefers the exact set.
    def test_exact_set_name_outranks_prefix_sets(self) -> None:
        ids = self._ids("base set charizard", GAME_POKEMON)
        self.assertEqual(ids[0], "pk-char-base")
        self.assertIn("pk-char-bs2", ids)
        self.assertLess(ids.index("pk-char-bs2"), ids.index("pk-char-exp") if "pk-char-exp" in ids else 99)
        self.assertEqual(self._all_games("base set charizard")[0], "pk-char-base")

    def test_longer_exact_set_name_wins_over_the_set_inside_it(self) -> None:
        self.assertEqual(self._ids("base set 2 charizard", GAME_POKEMON)[0], "pk-char-bs2")
