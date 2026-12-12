"""Art description text matches at a word start: "luffy" must not find "fluffy"
(owner, 2026-12-07: "luffy eating" returned fluffy Pokémon eating)."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))
if str(BACKEND_ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tools"))

import tag_card_art  # noqa: E402
from art_search import search_card_ids  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402


class ArtTextWordStartTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.conn = connect(Path(self.tempdir.name) / "words.sqlite")
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")
        for card_id, name, dex, alt in (
            ("wooloo", "Wooloo", 831, "A fluffy Wooloo munches grass in a meadow."),
            ("snorlax", "Snorlax", 143, "Snorlax eats a mountain of berries; Fluffy clouds drift by."),
            ("eevee", "Eevee", 133, "Eevee nibbles a berry beside a sleeping Snorlax."),
        ):
            upsert_card(
                self.conn, card_id=card_id, name=name, set_name="Set", number="1", rarity="Common", variant="Raw",
                language="English", game="pokemon", supertype="Pokémon", artist="Someone",
                national_pokedex_numbers=[dex], image_url=f"https://img.example/{card_id}.png",
                source_payload={"id": card_id},
            )
            self.conn.commit()
            tag_card_art.write_tagged_groups(self.conn, [{
                "art_group_id": card_id, "representative_card_id": card_id, "members": {card_id: "self"},
                "tags": {}, "rows": [("pokemon", str(dex), "main", 0.9), ("activity", "eating", None, 0.9)],
                "alt_text": alt,
            }], model="claude-sonnet-5-5")

    def tearDown(self) -> None:
        self.conn.close()
        self.tempdir.cleanup()

    def ids(self, card_filter):
        return set(search_card_ids(self.conn, card_filter)["card_ids"])

    def test_a_word_inside_another_word_does_not_match(self) -> None:
        self.assertEqual(self.ids({"text": "luffy", "activity": ["eating"]}), set())

    def test_a_card_name_matches_at_a_word_start_too(self) -> None:
        upsert_card(self.conn, card_id="berry", name="Fluffy Berry", set_name="Set", number="2", rarity="Common",
                    variant="Raw", language="English", game="pokemon", supertype="Trainer",
                    image_url="https://img.example/berry.png", source_payload={"id": "berry"})
        self.conn.commit()
        tag_card_art.write_tagged_groups(self.conn, [{
            "art_group_id": "berry", "representative_card_id": "berry", "members": {"berry": "self"},
            "tags": {}, "rows": [("activity", "eating", None, 0.9)], "alt_text": "A berry on a plate.",
        }], model="claude-sonnet-5-5")
        self.assertEqual(self.ids({"text": "luffy"}), set())
        self.assertEqual(self.ids({"text": "berry"}) >= {"berry"}, True)

    def test_a_word_start_still_matches_any_case(self) -> None:
        self.assertEqual(self.ids({"text": "fluffy"}), {"wooloo", "snorlax"})
        self.assertEqual(self.ids({"text": "meadow"}), {"wooloo"})


if __name__ == "__main__":
    unittest.main()


class OnlyGameForNameTests(unittest.TestCase):
    """A name found in exactly one game scopes the smart search to it ("luffy" -> One Piece)."""

    def test_picks_the_single_game_and_leaves_shared_names_alone(self) -> None:
        import types

        from mcp_server.assistant.smart_search import SmartSearch

        with tempfile.TemporaryDirectory() as tempdir:
            conn = connect(Path(tempdir) / "games.sqlite")
            apply_schema(conn, BACKEND_ROOT / "schema.sql")
            for card_id, name, game in (
                ("onepiece~luffy", "Monkey.D.Luffy", "onepiece"),
                ("fluffy-berry", "Fluffy Berry", "pokemon"),
                ("pika", "Pikachu", "pokemon"),
                ("lorcana~pika", "Pikachu Fan", "lorcana"),
            ):
                upsert_card(conn, card_id=card_id, name=name, set_name="Set", number="1", rarity="Common",
                            variant="Raw", language="English", game=game, source_payload={"id": card_id})
            conn.commit()
            fake = types.SimpleNamespace(tools=types.SimpleNamespace(conn=conn))
            self.assertEqual(SmartSearch._only_game_for_name(fake, "Luffy"), "onepiece")
            self.assertIsNone(SmartSearch._only_game_for_name(fake, "Pikachu"))  # two games: keep the default
            self.assertIsNone(SmartSearch._only_game_for_name(fake, "Nobody"))
            conn.close()
