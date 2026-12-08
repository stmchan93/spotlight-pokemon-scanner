"""Plain catalog search matches typed words at a WORD START, and the all-games
merge keeps only cards that answer the whole query.

Each case is a real failure from tools/search_eval.py against the catalog:
"luffy" → Pokémon "Fluffy Berry", "charizard ex" → Riftbound "Existential
Dread", "roronoa zoro" → Pokémon "Zoroark", "charizard 4/102" → any card
numbered 4 or 102, "pikachu with grey felt hat" → anything with "with".
"""

from __future__ import annotations

import sys
import threading
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from backend.tests.test_multi_game_catalog_scoping import _CatalogTestCase, _insert  # noqa: E402
from catalog_tools import (  # noqa: E402
    GAME_GUNDAM,
    GAME_LORCANA,
    GAME_ONE_PIECE,
    GAME_POKEMON,
    GAME_RIFTBOUND,
    manual_search_card_token_hits,
    manual_search_meaningful_tokens,
    search_cards,
)


class WordStartSearchTests(_CatalogTestCase):
    def setUp(self) -> None:
        super().setUp()
        cards = [
            ("pk-fluffy", GAME_POKEMON, "Fluffy Berry", "Paldea Evolved", "sv2", "103/106"),
            ("pk-charizard-ex", GAME_POKEMON, "Charizard ex", "Obsidian Flames", "sv3", "125/197"),
            ("pk-charizard-base", GAME_POKEMON, "Charizard", "Base", "base1", "4/102"),
            ("pk-charizard-other", GAME_POKEMON, "Charizard", "Evolutions", "xy12", "11/108"),
            ("pk-pikachu", GAME_POKEMON, "Pikachu", "Base", "base1", "58/102"),
            ("pk-pikachu-hat", GAME_POKEMON, "Pikachu with Grey Felt Hat", "SV Promos", "svp", "085"),
            ("pk-zoroark", GAME_POKEMON, "Zoroark", "Black & White", "bw1", "71/114"),
            ("pk-mew-ex", GAME_POKEMON, "Mew ex", "151", "sv3pt5", "151/165"),
            ("pk-withdraw", GAME_POKEMON, "Withdraw Blastoise", "Promos", "pr", "9/102"),
            ("pk-nidoking", GAME_POKEMON, "Team Rocket's Nidoking ex", "Destined Rivals", "sv10", "63/98"),
            ("op-luffy", GAME_ONE_PIECE, "Monkey.D.Luffy", "Romance Dawn", "OP01", "OP01-003"),
            ("op-zoro", GAME_ONE_PIECE, "Roronoa Zoro", "Romance Dawn", "OP01", "OP01-001"),
            ("op-kuma", GAME_ONE_PIECE, "Bartholomew Kuma", "Extra Booster", "EB04", "EB04-054"),
            ("lor-tsunami", GAME_LORCANA, "Tsunami", "Into the Inklands", "INK", "26/31"),
            ("lor-garden", GAME_LORCANA, "Ursula's Garden", "First Chapter", "TFC", "102/204"),
            ("lor-jukebox", GAME_LORCANA, "Jukebox", "First Chapter", "TFC", "5/204"),
            ("lor-sir-hiss", GAME_LORCANA, "Sir Hiss", "Archazia's Island", "ARI", "86/204"),
            ("rb-dread", GAME_RIFTBOUND, "Existential Dread", "Origins", "OGN", "134/219"),
            ("rb-the-throne", GAME_RIFTBOUND, "The Empty Throne", "Origins", "OGN", "4/219"),
            ("gd-ex-base", GAME_GUNDAM, "EX Base", "Starter", "ST01", "EXB-001"),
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

    # Rule 1: word start, not substring.
    def test_mid_word_substring_is_not_a_match(self) -> None:
        self.assertEqual(self._ids("luffy", GAME_POKEMON), [])
        self.assertEqual(self._ids("nami", GAME_LORCANA), [])
        self.assertEqual(self._all_games("luffy"), ["op-luffy"])

    def test_word_inside_a_name_still_matches_at_its_word_start(self) -> None:
        self.assertEqual(self._ids("nidoking", GAME_POKEMON), ["pk-nidoking"])
        # Punctuation-joined forms are typed without it.
        self.assertEqual(self._ids("team rockets nidoking", GAME_POKEMON), ["pk-nidoking"])

    def test_mew_ex_does_not_find_bartholomew(self) -> None:
        self.assertEqual(self._all_games("mew ex"), ["pk-mew-ex"])

    # Rule 2: full matches first; a short token alone never pulls in other games.
    def test_short_token_matches_from_other_games_are_dropped(self) -> None:
        self.assertEqual(self._all_games("charizard ex"), ["pk-charizard-ex"])

    def test_full_matches_rank_above_partial_matches_in_one_game(self) -> None:
        ids = self._ids("charizard ex", GAME_POKEMON)
        self.assertEqual(ids[0], "pk-charizard-ex")
        self.assertEqual(set(ids), {"pk-charizard-ex", "pk-charizard-base", "pk-charizard-other"})

    # Rule 3: no cross-game mixing on a one-token prefix.
    def test_multi_word_name_from_one_game_excludes_prefix_hits_elsewhere(self) -> None:
        self.assertEqual(self._all_games("roronoa zoro"), ["op-zoro"])
        # A single word is still a prefix search across games.
        self.assertEqual(sorted(self._all_games("zoro")), ["op-zoro", "pk-zoroark"])

    # Rule 4: the number narrows, the name is required.
    def test_collector_number_never_matches_without_the_name(self) -> None:
        ids = self._ids("charizard 4/102", GAME_POKEMON)
        self.assertEqual(ids[0], "pk-charizard-base")
        self.assertNotIn("pk-pikachu", ids)
        # "blastoise 9/102": only the Blastoise card, not the other 9/102 cards.
        self.assertEqual(self._ids("blastoise 9/102", GAME_POKEMON), ["pk-withdraw"])
        self.assertEqual(self._ids("charizard 4/102", GAME_LORCANA), [])
        self.assertEqual(self._all_games("charizard 4/102")[0], "pk-charizard-base")
        self.assertNotIn("lor-garden", self._all_games("charizard 4/102"))
        self.assertNotIn("rb-the-throne", self._all_games("charizard 4/102"))

    # Rule 5: stop-words never match alone; "box" is not in "Jukebox".
    def test_stop_words_and_mid_word_tokens_do_not_match(self) -> None:
        self.assertEqual(self._all_games("pikachu with grey felt hat"), ["pk-pikachu-hat"])
        self.assertEqual(self._ids("the", GAME_RIFTBOUND), ["rb-the-throne"])  # alone it is the query
        ids = self._all_games("pikachu booster box")
        self.assertTrue(ids)
        self.assertTrue(all(card_id.startswith("pk-pikachu") for card_id in ids), ids)
        self.assertNotIn("lor-jukebox", ids)

    def test_filler_words_do_not_outrank_the_name(self) -> None:
        ids = self._all_games("show me charizard")
        self.assertTrue(ids)
        self.assertTrue(all(card_id.startswith("pk-charizard") for card_id in ids), ids)

    def test_rarity_word_that_is_part_of_a_name(self) -> None:
        self.assertEqual(self._ids("sir hiss", GAME_LORCANA), ["lor-sir-hiss"])

    def test_helpers(self) -> None:
        self.assertEqual(manual_search_meaningful_tokens("pikachu with the 4/102 hat"), ("pikachu", "hat"))
        card = {"name": "Pokémon Catcher", "setName": "Base", "setID": "base1", "number": "1/2"}
        self.assertEqual(manual_search_card_token_hits(card, ("pokemon", "catch", "atcher")),
                         frozenset({"pokemon", "catch"}))
