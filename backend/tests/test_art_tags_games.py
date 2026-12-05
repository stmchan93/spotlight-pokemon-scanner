"""Art tagging for non-Pokémon games (g1 one-pass prompt), the shiny re-check
prompt, actual-cost accounting and the batch watcher."""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for _path in (BACKEND_ROOT, BACKEND_ROOT / "tools"):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

import art_batch_watch  # noqa: E402
import art_groups  # noqa: E402
import art_search  # noqa: E402
import tag_card_art  # noqa: E402
from art_groups import CardRow  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card  # noqa: E402


def _png_bytes() -> bytes:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (550, 768), (200, 40, 40)).save(buffer, format="PNG")
    return buffer.getvalue()


class _GameDb(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "art.sqlite"
        self.conn = connect(self.db_path)
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")
        self.card("onepiece~OP01-024", "Monkey.D.Luffy", game="onepiece", supertype="Character")
        self.card("onepiece~OP01-001", "Roronoa Zoro", game="onepiece", supertype="Leader")
        self.card("onepiece~OP03-099", "Mr.3(Galdino)", game="onepiece", supertype="Character")
        self.card("onepiece~OP01-090", "Usopp's Pirate Crew", game="onepiece", supertype="Character")
        self.card("onepiece~OP01-030", "Gum-Gum Pistol", game="onepiece", supertype="Event")
        self.card("onepiece~OP01-BOX", "Romance Dawn Booster Box", game="onepiece", supertype="Sealed")
        self.card("lorcana~1", "Mickey Mouse & Minnie Mouse", game="lorcana", supertype="Character")
        self.card("pika", "Pikachu", game="pokemon", supertype="Pokémon")

    def tearDown(self) -> None:
        self.conn.close()
        self.tempdir.cleanup()

    def card(self, card_id: str, name: str, *, game: str, supertype: str) -> None:
        upsert_card(
            self.conn, card_id=card_id, name=name, set_name="Set", number="1", rarity="Common", variant="Raw",
            language="English", game=game, supertype=supertype, artist="Someone",
            image_url=f"https://img.example/{card_id}.png", source_payload={"id": card_id},
        )
        self.conn.commit()


class CharacterIndexTests(_GameDb):
    def test_names_from_card(self) -> None:
        names = tag_card_art.character_names_from_card
        self.assertEqual(names("Mr.3(Galdino)", "onepiece"), ["Mr.3(Galdino)", "Galdino"])
        self.assertEqual(names("Zeta Gundam (EX)", "gundam"), ["Zeta Gundam"])
        self.assertEqual(names("Akali, Deadly Weapon", "riftbound"), ["Akali"])
        self.assertEqual(names("Mickey Mouse & Minnie Mouse", "lorcana"), ["Mickey Mouse", "Minnie Mouse"])

    def test_index_uses_character_cards_only(self) -> None:
        index = tag_card_art.build_character_index(self.conn, "onepiece")
        self.assertIn("monkeydluffy", index)
        self.assertNotIn("gumgumpistol", index)  # Event
        self.assertFalse(any("booster" in key for key in index))  # Sealed

    def test_resolve_never_invents(self) -> None:
        index = tag_card_art.build_character_index(self.conn, "onepiece")
        resolve = tag_card_art.resolve_character_name
        self.assertEqual(resolve("Monkey D. Luffy", index), "Monkey.D.Luffy")
        self.assertEqual(resolve("Luffy", index), "Monkey.D.Luffy")
        self.assertEqual(resolve("Zoro", index), "Roronoa Zoro")
        self.assertEqual(resolve("Galdino", index), "Galdino")
        self.assertIsNone(resolve("pirate", index))  # a noun never matches by words
        self.assertIsNone(resolve("Nami", index))
        self.assertIsNone(resolve("", index))
        gundam = {"unicorngundam": "Unicorn Gundam"}
        self.assertEqual(resolve("Unicorn Gundam (Awakened)", gundam), "Unicorn Gundam")


class GamePromptTests(unittest.TestCase):
    def test_prompt_versions(self) -> None:
        self.assertEqual(tag_card_art.game_prompt_version("lorcana"), "g1-lorcana")
        self.assertEqual(tag_card_art.prompt_game("g1-lorcana"), "lorcana")
        self.assertIsNone(tag_card_art.prompt_game("p1"))
        self.assertIsNone(tag_card_art.prompt_game("g1-pokemon"))
        system, schema, instruction = tag_card_art.prompt_parts("g1-onepiece")
        self.assertIn("One Piece Card Game", system)
        self.assertNotIn("Pokémon", system)
        self.assertEqual(instruction, "Tag and describe this artwork.")
        props = schema["properties"]
        self.assertNotIn("appearing_pokemon", props)
        self.assertEqual(set(schema["required"]), set(props))
        for facet in tag_card_art.MODEL_LIST_FACETS:
            self.assertEqual(props[facet], tag_card_art.output_schema()["properties"][facet])
        subject = props["subjects"]["items"]
        self.assertEqual(set(subject["required"]), set(subject["properties"]))
        self.assertNotIn("shiny", subject["properties"])

    def test_shinyfocus_keeps_colorcheck_schema(self) -> None:
        system, schema, _ = tag_card_art.prompt_parts(tag_card_art.SHINYFOCUS_PROMPT_VERSION)
        self.assertEqual(schema, tag_card_art.describe_output_schema(color_check=True))
        self.assertTrue(system.startswith(tag_card_art.COLORCHECK_SYSTEM_PROMPT))
        self.assertIn("plush toy", system)
        self.assertIn(tag_card_art.SHINYFOCUS_PROMPT_VERSION, tag_card_art.DESCRIBE_PROMPTS)

    def test_estimate_game_prompt(self) -> None:
        estimate = tag_card_art.estimate_cost(10, model="claude-haiku-5-5", prompt_version="g1-gundam")
        self.assertEqual(estimate["output_tokens"], 7500)

    def test_actual_cost(self) -> None:
        usage = {"input_tokens": 1_000_000, "cache_read_input_tokens": 1_000_000,
                 "cache_creation_input_tokens": 1_000_000, "output_tokens": 1_000_000}
        lines = [{"result": {"type": "succeeded", "message": {"usage": usage}}}, {"result": {"type": "errored"}}]
        # Sonnet batch: 1 + 0.1 + 1.25 + 5
        self.assertAlmostEqual(tag_card_art.actual_cost(lines, "claude-sonnet-5-5")["usd"], 7.35)
        self.assertAlmostEqual(tag_card_art.actual_cost(lines, "claude-haiku-5-5")["usd"], 0.3675)


class NormalizeGameOutputTests(_GameDb):
    def test_tags_subjects_and_characters(self) -> None:
        index = tag_card_art.build_character_index(self.conn, "onepiece")
        raw = {
            "scene": [{"value": "beach", "confidence": 0.9}, {"value": "not-a-scene", "confidence": 0.9}],
            "weather_time": [], "activity": [], "mood": [], "objects": [],
            "art_style": "anime", "composition": "full_body",
            "subjects": [
                {"name": "Monkey D. Luffy", "kind": "character", "role": "main", "confidence": 0.95,
                 "pose": "arms stretched", "holding_doing": "punching"},
                {"name": "Zoro", "kind": "character", "role": "background", "confidence": 0.8, "pose": "", "holding_doing": ""},
                {"name": "Nami", "kind": "character", "role": "cameo", "confidence": 0.9, "pose": "", "holding_doing": ""},
                {"name": "pirate", "kind": "character", "role": "background", "confidence": 0.9, "pose": "", "holding_doing": ""},
                {"name": "Roronoa Zoro", "kind": "other", "role": "cameo", "confidence": 0.9, "pose": "", "holding_doing": ""},
            ],
            "alt_text": "Luffy punches on a beach.",
            "description": "Luffy throws a stretching punch on a sunny beach.",
        }
        tags, rows, alt_text, record, subjects = tag_card_art.normalize_game_output(
            raw, character_index=index, palette=[{"color": "red", "share": 0.5}]
        )
        self.assertEqual(tags["characters"], ["Monkey.D.Luffy", "Roronoa Zoro"])
        self.assertNotIn("appearing_pokemon", tags)
        self.assertEqual(tags["scene"], [{"value": "beach", "confidence": 0.9}])
        self.assertIn(("character", "monkey.d.luffy", "main", 0.95), rows)
        self.assertIn(("character", "roronoa zoro", "background", 0.8), rows)
        self.assertIn(("palette", "red", None, 1.0), rows)
        self.assertFalse(any(r[0] == "pokemon" for r in rows))
        self.assertEqual([s["name"] for s in subjects], ["Monkey.D.Luffy", "Roronoa Zoro", "Nami", "pirate", "Roronoa Zoro"])
        self.assertTrue(all(s["dex"] is None and s["shiny"] == "unknown" and s["form"] is None for s in subjects))
        self.assertEqual(alt_text, "Luffy punches on a beach.")
        self.assertFalse(record["shiny_in_art"] or record["multiple_forms"])


class ArtGroupGameTests(unittest.TestCase):
    def test_reprint_pairing_uses_the_game_base_name(self) -> None:
        a = CardRow("rb~1", "Akali, Deadly Weapon", "English", "Kudos", None, "2025-01-01", "u")
        b = CardRow("rb~2", "Akali, Deadly Weapon", "English", "Kudos", None, "2025-06-01", "u")
        groups = art_groups.build_art_groups([a, b], [], [("rb~1", "rb~2", 0.97)], game="riftbound")
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0].members, {"rb~1": "self", "rb~2": "reprint_similar"})


class GameCliTests(_GameDb):
    def _api(self, payload_for):
        calls: list[str] = []

        def fake_api(method, url, body=None, **_):
            calls.append(method)
            if method == "POST":
                self.submitted = body["requests"]
                return json.dumps({"id": "msgbatch_g1", "processing_status": "in_progress"}).encode()
            if url.endswith("/msgbatch_g1"):
                return json.dumps({"id": "msgbatch_g1", "processing_status": "ended", "results_url": "https://r/x"}).encode()
            usage = {"input_tokens": 1000, "output_tokens": 500}
            lines = [{"custom_id": r["custom_id"], "result": {"type": "succeeded", "message": {
                "stop_reason": "end_turn", "usage": usage,
                "content": [{"type": "text", "text": json.dumps(payload_for(r["custom_id"]))}]}}}
                for r in self.submitted]
            return "".join(json.dumps(l) + "\n" for l in lines).encode()

        return fake_api, calls

    def test_submit_and_collect_onepiece(self) -> None:
        # A Pokémon group already tagged must be untouched by a game pass.
        tag_card_art.write_tagged_groups(self.conn, [{
            "art_group_id": "pika", "representative_card_id": "pika", "members": {"pika": "self"},
            "tags": {}, "rows": [("pokemon", "25", "main", 0.9)], "alt_text": "Pikachu."}], model="m")
        out = Path(self.tempdir.name) / "out"

        def payload(custom_id):
            return {"scene": [{"value": "beach", "confidence": 0.9}], "weather_time": [], "activity": [], "mood": [],
                    "objects": [], "art_style": "anime", "composition": "full_body",
                    "subjects": [{"name": "Luffy", "kind": "character", "role": "main", "confidence": 0.9,
                                  "pose": "grinning", "holding_doing": "holding a straw hat"}],
                    "alt_text": f"Art for {custom_id}.", "description": "A grinning pirate on a beach."}

        fake_api, calls = self._api(payload)
        db = ["--database", str(self.db_path)]
        with mock.patch.object(tag_card_art, "_api", side_effect=fake_api), \
                mock.patch.object(tag_card_art, "fetch_image", side_effect=lambda url, **_: _png_bytes()):
            self.assertEqual(tag_card_art.main([*db, "--submit", "--game", "onepiece", "--out", str(out)]), 0)
            self.assertEqual(tag_card_art.main([*db, "--submit", "--game", "onepiece", "--out", str(out)]), 0)
            self.assertEqual(tag_card_art.main([*db, "--collect", "msgbatch_g1", "--out", str(out)]), 0)
        self.assertEqual(calls, ["POST", "GET", "GET"])  # re-submit skipped the in-flight groups
        ids = sorted(r["custom_id"] for r in self.submitted)
        self.assertNotIn("onepiece~OP01-BOX", " ".join(ids))  # sealed never tagged
        self.assertEqual(len(ids), 5)
        manifest = json.loads((out / "msgbatch_g1.manifest.json").read_text())
        self.assertEqual(manifest["prompt_version"], "g1-onepiece")
        self.assertIn("One Piece", self.submitted[0]["params"]["system"][0]["text"])
        self.assertTrue((out / "msgbatch_g1.results.jsonl").exists())

        self.conn.close()
        self.conn = connect(self.db_path)
        versions = dict(self.conn.execute("SELECT art_group_id, prompt_version FROM card_art_groups").fetchall())
        self.assertEqual(versions["pika"], "p1")
        self.assertEqual(versions["onepiece~OP01-024"], "g1-onepiece")
        row = self.conn.execute(
            "SELECT role, confidence FROM card_art_tags WHERE art_group_id = 'onepiece~OP01-024' AND facet = 'character' "
            "AND value = 'monkey.d.luffy'").fetchone()
        self.assertEqual(tuple(row), ("main", 0.9))
        described = self.conn.execute(
            "SELECT prompt_version, description FROM card_art_descriptions WHERE art_group_id = 'onepiece~OP01-024'").fetchone()
        self.assertEqual(tuple(described), ("g1-onepiece", "A grinning pirate on a beach."))
        subject = self.conn.execute(
            "SELECT name, kind, dex, shiny FROM card_art_subjects WHERE art_group_id = 'onepiece~OP01-024'").fetchone()
        self.assertEqual(tuple(subject), ("Monkey.D.Luffy", "character", None, "unknown"))
        hits = self.conn.execute(
            f"SELECT art_group_id FROM {art_search.ART_TEXT_INDEX_TABLE} WHERE {art_search.ART_TEXT_INDEX_TABLE} MATCH 'straw'"
        ).fetchall()
        self.assertEqual(len(hits), 5)
        # Nothing left to select for this game once collected.
        self.assertEqual(tag_card_art.select_groups(
            self.conn, art_groups.compute_art_groups(self.conn, game="onepiece"), prompt_version="g1-onepiece"), [])

    def test_g1_prompt_needs_a_game(self) -> None:
        with self.assertRaises(SystemExit):
            tag_card_art.main(["--database", str(self.db_path), "--estimate", "--prompt", "g1"])


class BatchWatchTests(_GameDb):
    def test_poll_collects_ended_batches_and_ledger(self) -> None:
        out = Path(self.tempdir.name) / "out"
        out.mkdir()
        for batch_id in ("msgbatch_a", "msgbatch_b"):
            (out / f"{batch_id}.manifest.json").write_text(json.dumps(
                {"model": "claude-sonnet-5-5", "prompt_version": "g1-lorcana", "groups": {}}))
        statuses = {"msgbatch_a": "ended", "msgbatch_b": "in_progress"}
        collected = []

        def fake_main(argv):
            batch_id = argv[argv.index("--collect") + 1]
            collected.append(batch_id)
            usage = {"input_tokens": 1_000_000, "output_tokens": 0}
            (out / f"{batch_id}.results.jsonl").write_text(json.dumps({"result": {"message": {"usage": usage}}}) + "\n")
            return 0

        def fake_retrieve(batch_id):
            if batch_id == "msgbatch_b":
                raise ValueError("Expecting value: line 1 column 1")  # transient non-JSON
            return {"processing_status": statuses[batch_id]}

        with mock.patch.object(art_batch_watch.tag_card_art, "retrieve_batch", side_effect=fake_retrieve), \
                mock.patch.object(art_batch_watch.tag_card_art, "main", side_effect=fake_main):
            self.assertEqual(art_batch_watch.poll_once([out], str(self.db_path)), 1)
        self.assertEqual(collected, ["msgbatch_a"])
        self.assertEqual(art_batch_watch.ledger([out]), {"batches": 2, "pending": 1, "requests": 1, "usd": 1.0})


if __name__ == "__main__":
    unittest.main()
