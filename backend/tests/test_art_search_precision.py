"""Art-search precision rules: one card per artwork, shiny_in_art evidence,
the hands_raised pose filter and Pokémon-first eating."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import art_search  # noqa: E402
from art_search import ArtFilterError, search_card_ids  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card, utc_now  # noqa: E402


class _ArtDb(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.conn = connect(Path(self.tempdir.name) / "art.sqlite")
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")
        self.positions: dict[str, int] = {}

    def tearDown(self) -> None:
        self.conn.close()
        self.tempdir.cleanup()

    def card(self, card_id, name="Pikachu", *, language="English", artist="Arita", set_id="s1", rarity="Common",
             price=None, release="2020-01-01", group=None, tags=(("scene", "beach", None, 0.9),), dex=25):
        upsert_card(
            self.conn, card_id=card_id, name=name, set_name=set_id, number="1", rarity=rarity, variant="Raw",
            language=language, supertype="Pokémon", artist=artist, national_pokedex_numbers=[dex],
            set_release_date=release, image_url=f"https://img/{card_id}.png", source_payload={"id": card_id},
        )
        self.conn.execute("UPDATE cards SET set_id = ? WHERE id = ?", (set_id, card_id))
        group = group or card_id
        if group == card_id:
            self.conn.execute(
                "INSERT INTO card_art_groups (art_group_id, representative_card_id, tags_json, alt_text, tagger_model, "
                "prompt_version, vocab_version, tagged_at) VALUES (?, ?, '{}', 'A picture.', 'm', 'p1', 'v1.1', ?)",
                (card_id, card_id, utc_now()),
            )
            rows = [("pokemon", str(dex), "main", 0.9), *tags]
            self.conn.executemany(
                "INSERT INTO card_art_tags (art_group_id, facet, value, role, confidence) VALUES (?, ?, ?, ?, ?)",
                [(card_id, *row) for row in rows],
            )
        self.conn.execute(
            "INSERT INTO card_art_group_members (card_id, art_group_id, link_source) VALUES (?, ?, ?)",
            (card_id, group, "self" if group == card_id else "language_link"),
        )
        if price is not None:
            self.conn.execute(
                "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, main_raw_market_price, "
                "updated_at) VALUES (?, 'tcgcsv', 'USD', ?, ?)",
                (card_id, price, utc_now()),
            )
        self.conn.commit()

    def describe(self, group, description="A picture.", *, shiny=False, forms=False):
        self.conn.execute(
            "INSERT OR REPLACE INTO card_art_descriptions (art_group_id, description, multiple_forms, shiny_in_art, "
            "tagger_model, prompt_version, described_at) VALUES (?, ?, ?, ?, 'm', 'p2', ?)",
            (group, description, int(forms), int(shiny), utc_now()),
        )
        self.conn.commit()

    def subject(self, group, name, *, kind="pokemon", dex=25, role="main", shiny="false", pose="standing", doing=""):
        position = self.positions.get(group, 0)
        self.positions[group] = position + 1
        self.conn.execute(
            "INSERT INTO card_art_subjects (art_group_id, position, name, kind, dex, role, shiny, pose, holding_doing) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (group, position, name, kind, dex, role, shiny, pose, doing),
        )
        self.conn.commit()

    def ids(self, card_filter, **kwargs):
        return search_card_ids(self.conn, card_filter, **kwargs)["card_ids"]


class ArtworkDedupeTests(_ArtDb):
    def setUp(self) -> None:
        super().setUp()
        # One artwork, three printings in one art group: EN unpriced, JP priced.
        self.card("aa-en", group=None)
        self.card("aa-jp", language="Japanese", group="aa-en", price=40.0)
        self.card("aa-jp2", language="Japanese", group="aa-en", price=5.0)
        self.card("bb", artist="Saitou", price=20.0)
        self.card("cc", artist="Sakuma", price=1.0)

    def test_one_card_per_art_group_english_first(self) -> None:
        result = search_card_ids(self.conn, {"scene": ["beach"]})
        self.assertEqual(result["card_ids"], ["aa-en", "bb", "cc"])  # aa ranks by its priciest printing ($40)
        self.assertEqual(result["total_estimate"], 3)
        self.assertEqual(len(self.ids({"scene": ["beach"]}, dedupe_art=False)), 5)

    def test_priciest_printing_when_no_english(self) -> None:
        self.assertEqual(self.ids({"scene": ["beach"], "language": "Japanese"}), ["aa-jp"])

    def test_paging_covers_every_artwork_once(self) -> None:
        seen, cursor = [], None
        while True:
            page = search_card_ids(self.conn, {"scene": ["beach"]}, limit=1, cursor=cursor)
            seen += page["card_ids"]
            cursor = page["next_cursor"]
            if not cursor:
                break
        self.assertEqual(seen, ["aa-en", "bb", "cc"])
        page = search_card_ids(self.conn, {"scene": ["beach"]}, limit=1)
        with self.assertRaises(ArtFilterError):  # a deduped cursor is not a per-printing one
            search_card_ids(self.conn, {"scene": ["beach"]}, limit=1, cursor=page["next_cursor"], dedupe_art=False)

    def test_price_sorts_use_the_representative(self) -> None:
        self.assertEqual(self.ids({"scene": ["beach"]}, sort="price_desc"), ["bb", "cc", "aa-en"])  # EN unpriced
        self.assertEqual(self.ids({"scene": ["beach"]}, sort="price_desc", dedupe_art=False)[:2], ["aa-jp", "bb"])

    def test_owned_mode_lists_every_owned_printing(self) -> None:
        owned = {"aa-jp", "aa-jp2", "bb"}
        self.assertEqual(sorted(self.ids({"scene": ["beach"]}, owned_card_ids=owned, owned_mode="owned")),
                         ["aa-jp", "aa-jp2", "bb"])
        # The user owns a JP printing: owned search finds that exact card.
        self.assertEqual(self.ids({"scene": ["beach"]}, owned_card_ids={"aa-jp2"}, owned_mode="owned"), ["aa-jp2"])
        # not_owned: one per artwork among the printings the user lacks.
        self.assertEqual(self.ids({"scene": ["beach"]}, owned_card_ids={"aa-en"}, owned_mode="not_owned"),
                         ["aa-jp", "bb", "cc"])
        self.assertEqual(
            search_card_ids(self.conn, {"scene": ["beach"]}, owned_card_ids=owned, owned_mode="owned",
                            dedupe_art=True)["card_ids"],
            ["aa-jp", "bb"],
        )

    def test_language_link_merges_separate_groups(self) -> None:
        self.card("dd-en", "Eevee", artist="Kimura", dex=133, price=2.0)
        self.card("dd-jp", "Eevee", language="Japanese", artist="Kimura", dex=133, price=9.0)
        self.assertIn("dd-jp", self.ids({"pokemon": ["133"]}))
        self.conn.execute(
            "INSERT INTO card_language_links (card_id, counterpart_card_id, counterpart_language, match_method, "
            "created_at) VALUES ('dd-jp', 'dd-en', 'English', 'embedding', ?)",
            (utc_now(),),
        )
        self.conn.commit()
        self.assertEqual(self.ids({"pokemon": ["133"]}), ["dd-en"])

    def test_unlinked_twins_need_matching_descriptions(self) -> None:
        text = "Eevee naps on a sunny beach beside a red bucket and a striped towel under palm trees."
        self.card("ee-en", "Eevee", artist="Kimura", dex=133)
        self.card("ee-jp", "Eevee", language="Japanese", artist="Kimura", dex=133, set_id="s1_ja")
        self.card("ee-other", "Eevee", artist="Kimura", dex=133, set_id="s9")  # same artist, another picture
        self.card("ee-else", "Eevee", artist="Someone", dex=133, set_id="s8")  # same words, other artist
        self.describe("ee-en", text)
        self.describe("ee-jp", "Eevee naps on a sunny beach beside a red bucket and a striped towel.")
        self.describe("ee-other", "Eevee leaps through a snowy forest at night chasing falling stars.")
        self.describe("ee-else", text)
        self.assertEqual(sorted(self.ids({"pokemon": ["133"]})), ["ee-else", "ee-en", "ee-other"])

    def test_rainbow_recolour_merges_within_a_set(self) -> None:
        self.card("ff-full", "Muk & Alolan Muk-GX", artist="5ban", dex=89, rarity="Rare Ultra", price=10.0)
        self.card("ff-rainbow", "Muk & Alolan Muk-GX", artist="5ban", dex=89, rarity="Rare Rainbow", price=30.0)
        self.card("ff-regular", "Muk & Alolan Muk-GX", artist="Arita", dex=89, rarity="Rare Holo GX")
        self.assertEqual(sorted(self.ids({"pokemon": ["89"]})), ["ff-rainbow", "ff-regular"])


class ShinyInArtTests(_ArtDb):
    def shiny_group(self, group, *, name="Rayquaza", dex=384, role="background", kind="pokemon",
                    description="Hoopa grins while a black Rayquaza coils behind it.", main_shiny="false"):
        self.card(group, "Hoopa", dex=720)
        self.describe(group, description, shiny=True)
        self.subject(group, "Hoopa", dex=720, shiny=main_shiny)
        self.subject(group, name, kind=kind, dex=dex, role=role, shiny="true")

    def test_colour_cue_next_to_the_name(self) -> None:
        self.shiny_group("hoopa")
        self.shiny_group("cynthia", name="Lucario", dex=448, role="secondary",
                         description="Cynthia smiles. At lower left a Lucario in green and blue colors crouches.")
        self.assertEqual(sorted(self.ids({"shiny_in_art": True})), ["cynthia", "hoopa"])

    def test_structural_rules(self) -> None:
        self.shiny_group("tatsugiri", name="Tatsugiri", dex=978, description="A pink Tatsugiri leaps.")
        self.shiny_group("shiny-main", main_shiny="true")
        self.shiny_group("no-dex", dex=None)
        self.shiny_group("person", kind="person")
        self.shiny_group("main-only", role="main")
        self.shiny_group("no-cue", description="Hoopa grins while Rayquaza coils behind it.")
        self.shiny_group("throh", name="Throh", dex=538, description="A second Throh with a blue face stands back.")
        self.assertEqual(self.ids({"shiny_in_art": True}), [])

    def test_shiny_word_or_usual_colour(self) -> None:
        self.shiny_group("word", description="Hoopa grins; behind it is a shiny Rayquaza.")
        # Plusle is "yellow" in three other descriptions: yellow is its usual colour.
        for i in range(3):
            self.card(f"plusle-{i}", "Plusle", dex=311, artist=f"A{i}")
            self.describe(f"plusle-{i}", f"A yellow Plusle cheers in picture {i}.")
            self.subject(f"plusle-{i}", "Plusle", dex=311)
        self.shiny_group("medicham", name="Plusle", dex=311, role="secondary",
                         description="Medicham leaps. Small Pokémon including yellow Plusle watch.")
        self.shiny_group("pink-plusle", name="Plusle", dex=311,
                         description="Medicham leaps. A pink Plusle watches from a ledge.")
        self.assertEqual(sorted(self.ids({"shiny_in_art": True})), ["pink-plusle", "word"])

    def test_flagged_groups_only(self) -> None:
        self.shiny_group("hoopa")
        self.describe("hoopa", "Hoopa grins while a black Rayquaza coils behind it.", shiny=False)
        self.assertEqual(self.ids({"shiny_in_art": True}), [])


class PoseFilterTests(_ArtDb):
    def posed(self, group, pose, *, kind="pokemon", role="main", name="Gengar", dex=94):
        self.card(group, name, dex=dex)
        self.subject(group, name, kind=kind, dex=dex if kind == "pokemon" else None, role=role, pose=pose)

    def test_hands_raised(self) -> None:
        self.posed("toward", "floating with both hands raised and spread toward the viewer")
        self.posed("claws", "standing upright with both claws raised high")
        self.posed("plural", "leaping with arms raised overhead")
        self.posed("secondary", "both hands up, grinning", role="secondary")
        self.posed("one-hand", "standing with one hand raised, smiling")
        self.posed("wave", "waving a hand at the viewer")
        self.posed("clasped", "both hands clasped together in front of its chest")
        self.posed("chin", "both paws raised to its chin")
        self.posed("trainer", "standing with both arms raised toward the viewer", kind="person", name="Tulip")
        self.posed("legs", "running with one leg kicked up and arms spread out")
        result = self.ids({"pose": ["hands_raised"]})
        self.assertEqual(result[0], "toward")  # main + reaching toward the viewer
        self.assertEqual(set(result), {"toward", "claws", "plural", "secondary"})
        self.assertEqual(result[-1], "secondary")  # not the main subject
        self.assertEqual(self.ids({"pose": "hands_raised", "pokemon": ["94"]})[0], "toward")
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {"pose": ["dab"]})

    def test_without_subject_rows_nothing_matches(self) -> None:
        self.card("plain")
        self.assertEqual(self.ids({"pose": ["hands_raised"]}), [])


class EatingTierTests(_ArtDb):
    def test_pokemon_eating_ranks_above_people_holding_food(self) -> None:
        food = (("activity", "eating", None, 0.9), ("objects", "food", None, 0.9))
        self.card("carmine", "Carmine", tags=food, price=90.0)
        self.subject("carmine", "Carmine", kind="person", dex=None, doing="eating a rice ball")
        self.subject("carmine", "Pikachu", role="secondary", doing="watching the food")
        self.card("snorlax", "Snorlax", dex=143, tags=food, price=1.0)
        self.subject("snorlax", "Snorlax", dex=143, doing="stuffing food into its mouth")
        self.card("gulpin", "Gulpin", dex=316, tags=food)
        self.subject("gulpin", "Gulpin", dex=316, pose="mouth stretched around a cake", doing="swallowing a cake")
        self.card("seated", "Slowpoke", dex=79, tags=food, price=50.0)
        self.subject("seated", "Slowpoke", dex=79, pose="seated by a table", doing="sweating")
        ranked = self.ids({"activity": ["eating"], "objects": ["food"]})
        self.assertEqual(ranked[:2], ["snorlax", "gulpin"])
        self.assertEqual(set(ranked[2:]), {"carmine", "seated"})  # ranked lower, not dropped
        # Without activity=eating the tier does not apply: price order.
        self.assertEqual(self.ids({"objects": ["food"]})[0], "carmine")


class FilterWiringTests(unittest.TestCase):
    def test_pose_is_a_validated_art_list_field(self) -> None:
        from mcp_server.filters import ToolInputError, normalize_card_filter, uses_art_filters

        clean = normalize_card_filter({"pose": "Hands_Raised"})
        self.assertEqual(clean, {"pose": ["hands_raised"]})
        self.assertTrue(uses_art_filters(clean))
        with self.assertRaises(ToolInputError):
            normalize_card_filter({"pose": ["dab"]})

    def test_smart_search_schema_prompt_and_chip(self) -> None:
        from mcp_server.assistant.smart_search import (
            INTERPRET_TOOL, SYSTEM_PROMPT, build_chips, sanitize_interpretation,
        )

        props = INTERPRET_TOOL["input_schema"]["properties"]["filter"]["properties"]
        self.assertEqual(props["pose"]["items"]["enum"], list(art_search.ART_POSES))
        self.assertIn("nu-metal", SYSTEM_PROMPT)
        self.assertIn("pose [hands_raised]", SYSTEM_PROMPT)
        interpretation = sanitize_interpretation({"filter": {"pose": ["hands_raised"], "text": ""}})
        self.assertEqual(interpretation["filter"], {"pose": ["hands_raised"]})
        self.assertEqual(sanitize_interpretation({"filter": {"pose": ["dab"]}})["filter"], {})
        self.assertEqual(build_chips(interpretation, request_game=None),
                         [{"id": "pose", "label": "Hands raised", "field": "pose"}])


if __name__ == "__main__":
    unittest.main()
