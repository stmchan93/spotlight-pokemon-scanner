"""Art search for non-Pokémon games: game scope, character filter, Pokémon-only filters."""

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

import art_search  # noqa: E402
import tag_card_art  # noqa: E402
from art_search import ArtFilterError, list_facets, search_card_ids  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402


def _ids(conn, card_filter, **kwargs):
    return search_card_ids(conn, card_filter, **kwargs)["card_ids"]


class ArtSearchGameTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.conn = connect(Path(self.tempdir.name) / "games.sqlite")
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")
        # (id, name, game, supertype, rarity)
        for card_id, name, game, supertype, rarity in (
            ("onepiece~luffy", "Monkey.D.Luffy", "onepiece", "Leader", "Leader"),
            ("onepiece~zoro", "Roronoa Zoro", "onepiece", "Character", "Super Rare"),
            ("onepiece~crew", "Straw Hat Crew", "onepiece", "Character", "Common"),
            ("lorcana~mickey", "Mickey Mouse - Brave Little Tailor", "lorcana", "Character", "Legendary"),
            ("lorcana~stitch", "Stitch - Rock Star", "lorcana", "Character", "Common"),
            ("pika", "Pikachu", "pokemon", "Pokémon", "Common"),
        ):
            upsert_card(
                self.conn, card_id=card_id, name=name, set_name="Set", number="1", rarity=rarity, variant="Raw",
                language="English", game=game, supertype=supertype, artist="Someone",
                national_pokedex_numbers=[25] if game == "pokemon" else [],
                image_url=f"https://img.example/{card_id}.png", source_payload={"id": card_id},
            )
        self.conn.commit()
        self.group("onepiece~luffy", [("character", "monkey.d.luffy", "main", 0.95), ("activity", "eating", None, 0.9),
                                      ("mood", "cheerful", None, 0.9)],
                   "Luffy devours a huge piece of meat.",
                   [("Monkey.D.Luffy", "main", "both arms raised overhead", "eating meat")])
        self.group("onepiece~zoro", [("character", "roronoa zoro", "main", 0.9), ("character", "monkey.d.luffy", "cameo", 0.8),
                                     ("objects", "weapons", None, 0.9)],
                   "Zoro draws three swords while Luffy watches.",
                   [("Roronoa Zoro", "main", "sword raised", "holding swords")])
        self.group("onepiece~crew", [("activity", "eating", None, 0.9), ("objects", "food", None, 0.9)],
                   "The crew shares a feast at a long table.",
                   [("Sanji", "main", "standing", "serving plates")])
        self.group("lorcana~mickey", [("character", "mickey mouse", "main", 0.9), ("mood", "cute", None, 0.8),
                                      ("objects", "weapons", None, 0.9)],
                   "Mickey holds up a tiny sword with a proud smile.",
                   [("Mickey Mouse", "main", "standing tall", "holding a sword")])
        self.group("lorcana~stitch", [("character", "stitch", "main", 0.9), ("mood", "cute", None, 0.9)],
                   "Stitch plays a guitar on stage.", [("Stitch", "main", "jumping", "playing guitar")])
        tag_card_art.write_tagged_groups(self.conn, [{
            "art_group_id": "pika", "representative_card_id": "pika", "members": {"pika": "self"}, "tags": {},
            "rows": [("pokemon", "25", "main", 0.9), ("mood", "cute", None, 0.9), ("activity", "eating", None, 0.9)],
            "alt_text": "Pikachu eats an apple.",
        }], model="claude-sonnet-5-5")

    def tearDown(self) -> None:
        self.conn.close()
        self.tempdir.cleanup()

    def group(self, card_id, rows, description, subjects) -> None:
        game = card_id.split("~")[0]
        tag_card_art.write_game_entries(self.conn, [{
            "art_group_id": card_id, "representative_card_id": card_id, "members": {card_id: "self"},
            "tags": {}, "rows": rows, "alt_text": description,
            "record": {"description": description, "same_species_multiple_forms": False, "multiple_forms": False,
                       "shiny_in_art": False},
            "subjects": [
                {"position": i, "name": name, "kind": "character", "dex": None, "role": role, "shiny": "unknown",
                 "form": None, "pose": pose, "holding_doing": doing}
                for i, (name, role, pose, doing) in enumerate(subjects)
            ],
        }], model="claude-sonnet-5-5", prompt_version=f"g1-{game}")

    def test_default_scope_stays_pokemon(self) -> None:
        self.assertEqual(_ids(self.conn, {"mood": ["cute"]}), ["pika"])
        self.assertEqual(_ids(self.conn, {"mood": ["cute"], "game": "pokemon"}), ["pika"])

    def test_game_scope_and_all(self) -> None:
        self.assertEqual(sorted(_ids(self.conn, {"mood": ["cute"], "game": "lorcana"})), ["lorcana~mickey", "lorcana~stitch"])
        self.assertEqual(sorted(_ids(self.conn, {"mood": ["cute"], "game": "all"})),
                         ["lorcana~mickey", "lorcana~stitch", "pika"])
        with self.assertRaises(ArtFilterError):
            _ids(self.conn, {"mood": ["cute"], "game": "magic"})

    def test_character_resolution(self) -> None:
        # "Luffy" -> Monkey.D.Luffy: main subject ranks above a cameo.
        self.assertEqual(_ids(self.conn, {"character": ["Luffy"], "game": "onepiece"}), ["onepiece~luffy", "onepiece~zoro"])
        self.assertEqual(_ids(self.conn, {"character": ["luffy"], "game": "onepiece", "character_role": "main"}),
                         ["onepiece~luffy"])
        self.assertEqual(_ids(self.conn, {"character": ["Luffy"], "character_role": "background_or_cameo",
                                          "game": "onepiece"}), ["onepiece~zoro"])
        self.assertEqual(_ids(self.conn, {"character": ["Monkey D. Luffy"], "game": "onepiece"})[0], "onepiece~luffy")
        self.assertEqual(_ids(self.conn, {"character": ["Zoro"], "game": "onepiece"}), ["onepiece~zoro"])
        # Several names = all of them in the picture.
        self.assertEqual(_ids(self.conn, {"character": ["Zoro", "Luffy"], "game": "onepiece"}), ["onepiece~zoro"])
        # No game: a character search spans every game.
        self.assertEqual(_ids(self.conn, {"character": ["Mickey"]}), ["lorcana~mickey"])
        # Unresolved or out-of-scope names match nothing, never error.
        self.assertEqual(_ids(self.conn, {"character": ["Nami"], "game": "onepiece"}), [])
        self.assertEqual(_ids(self.conn, {"character": ["Mickey"], "game": "onepiece"}), [])
        self.assertEqual(_ids(self.conn, {"character": ["Pikachu"], "game": "pokemon"}), [])

    def test_resolve_character_values(self) -> None:
        index = art_search.build_character_index(self.conn, "onepiece")
        resolve = art_search.resolve_character_values
        self.assertEqual(resolve("Luffy", index), ["monkey.d.luffy"])
        self.assertEqual(resolve("roronoa zoro", index), ["roronoa zoro"])
        self.assertEqual(resolve("Zoro (Wano)", index), ["roronoa zoro"])
        self.assertEqual(resolve("Nami", index), [])
        self.assertEqual(resolve("", index), [])
        # The tagger's unique resolver is the same code.
        self.assertIs(tag_card_art.resolve_character_name, art_search.resolve_character_name)

    def test_pokemon_only_filters_ignored_on_other_games(self) -> None:
        lorcana = sorted(_ids(self.conn, {"mood": ["cute"], "game": "lorcana"}))
        for extra in ({"pokemon": ["Pikachu"]}, {"generation": [1]}, {"pokemon_role": "main"},
                      {"shiny_in_art": True}, {"multiple_forms": True}):
            self.assertEqual(sorted(_ids(self.conn, {"mood": ["cute"], "game": "lorcana", **extra})), lorcana, extra)
        # Pokémon names in text are not dex clauses outside Pokémon.
        self.assertEqual(_ids(self.conn, {"text": "mickey", "game": "lorcana"}), ["lorcana~mickey"])

    def test_eating_tier_counts_characters(self) -> None:
        # Luffy is the one eating; the crew card only has food on the table.
        self.assertEqual(_ids(self.conn, {"activity": ["eating"], "game": "onepiece"}), ["onepiece~luffy", "onepiece~crew"])

    def test_pose_counts_characters(self) -> None:
        self.assertEqual(_ids(self.conn, {"pose": ["hands_raised"], "game": "onepiece"}), ["onepiece~luffy"])

    def test_art_text_and_rarity_per_game(self) -> None:
        self.assertEqual(_ids(self.conn, {"art_text": "sword", "game": "lorcana"}), ["lorcana~mickey"])
        self.assertEqual(_ids(self.conn, {"mood": ["cute"], "game": "lorcana", "rarity_bucket": ["standard"]}),
                         ["lorcana~stitch"])

    def test_list_facets_per_game(self) -> None:
        lorcana = list_facets(self.conn, game="lorcana")
        self.assertEqual(lorcana["facets"]["mood"], [{"value": "cute", "count": 2}])
        self.assertEqual({c["value"] for c in lorcana["characters"]}, {"mickey mouse", "stitch"})
        pokemon = list_facets(self.conn)
        self.assertEqual(pokemon["facets"]["mood"], [{"value": "cute", "count": 1}])
        self.assertNotIn("characters", pokemon)
        self.assertEqual(list_facets(self.conn, game="all")["facets"]["mood"][0], {"value": "cute", "count": 3})
        self.assertEqual(list_facets(self.conn, game="magic")["facets"]["mood"], [])

    def test_list_facets_cache_follows_tag_writes(self) -> None:
        first = list_facets(self.conn, game="lorcana")
        first["facets"]["mood"].clear()  # a caller mutating its copy must not poison the cache
        self.assertEqual(list_facets(self.conn, game="lorcana")["facets"]["mood"], [{"value": "cute", "count": 2}])
        # A newly tagged group changes the fingerprint, so the next call recounts.
        self.conn.execute(
            "INSERT INTO card_art_tags (art_group_id, facet, value, role, confidence) VALUES (?, 'mood', 'cute', NULL, 0.9)",
            ("onepiece~zoro",),
        )
        self.conn.commit()
        self.assertEqual(list_facets(self.conn, game="onepiece")["facets"]["mood"][0], {"value": "cute", "count": 1})
        self.assertEqual(list_facets(self.conn, game="all")["facets"]["mood"][0], {"value": "cute", "count": 4})

    def test_list_facets_theme_counts_are_distinct_groups(self) -> None:
        self.conn.execute("DELETE FROM art_themes")
        self.conn.executemany(
            "INSERT INTO art_themes (theme, facet, value) VALUES ('feast', ?, ?)",
            [("activity", "eating"), ("objects", "food")],
        )
        self.conn.commit()
        themes = {t["id"]: t["count"] for t in list_facets(self.conn, game="onepiece")["themes"]}
        # luffy (eating) + crew (eating and food, counted once)
        self.assertEqual(themes, {"feast": 2})


if __name__ == "__main__":
    unittest.main()
