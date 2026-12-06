from __future__ import annotations

import io
import json
import random
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))
if str(BACKEND_ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tools"))

import art_groups  # noqa: E402
import art_search  # noqa: E402
import tag_card_art  # noqa: E402
from art_groups import CardRow, build_art_groups  # noqa: E402
from art_search import ArtFilterError, get_card_art, list_facets, search_card_ids  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card, utc_now  # noqa: E402


def _png_bytes(color=(40, 80, 200), size=(1100, 1536)) -> bytes:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", size, color).save(buffer, format="PNG")
    return buffer.getvalue()


class _DbCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "art.sqlite"
        self.conn = connect(self.db_path)
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")

    def tearDown(self) -> None:
        self.conn.close()
        self.tempdir.cleanup()

    def card(self, card_id: str, name: str, *, dex: list[int] | None = None, language: str = "English",
             artist: str = "Mitsuhiro Arita", rarity: str = "Common", release: str = "2020-01-01",
             set_name: str = "Base Set") -> None:
        upsert_card(
            self.conn,
            card_id=card_id,
            name=name,
            set_name=set_name,
            number="1",
            rarity=rarity,
            variant="Raw",
            language=language,
            supertype="Pokémon",
            artist=artist,
            national_pokedex_numbers=dex or [],
            set_release_date=release,
            image_url=f"https://img.example/{card_id}.png",
            source_payload={"id": card_id},
        )
        self.conn.commit()

    def price(self, card_id: str, *, main: float | None = None, default: float | None = None, currency: str = "USD") -> None:
        self.conn.execute(
            "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, "
            "default_raw_market_price, main_raw_market_price, updated_at) VALUES (?, 'scrydex', ?, ?, ?, ?)",
            (card_id, currency, default, main, utc_now()),
        )
        self.conn.commit()

    def tag(self, group_id: str, members: dict[str, str], rows: list[tuple], alt_text: str = "") -> None:
        tag_card_art.write_tagged_groups(
            self.conn,
            [{
                "art_group_id": group_id,
                "representative_card_id": group_id,
                "members": members,
                "tags": {"rows": len(rows)},
                "rows": rows,
                "alt_text": alt_text or None,
            }],
            model="claude-sonnet-5-5",
        )


class VocabSchemaTests(unittest.TestCase):
    def _walk(self, node, path="$"):
        yield path, node
        if isinstance(node, dict):
            for key, value in node.items():
                yield from self._walk(value, f"{path}.{key}")
        elif isinstance(node, list):
            for i, value in enumerate(node):
                yield from self._walk(value, f"{path}[{i}]")

    def test_schema_enums_match_vocab_and_are_strict(self) -> None:
        schema = tag_card_art.output_schema()
        props = schema["properties"]
        for facet in tag_card_art.MODEL_LIST_FACETS:
            self.assertEqual(props[facet]["items"]["properties"]["value"]["enum"], list(art_search.ART_FACETS[facet]))
        for facet in tag_card_art.MODEL_SINGLE_FACETS:
            self.assertEqual(props[facet]["enum"], list(art_search.ART_FACETS[facet]))
        self.assertNotIn("palette", props)  # computed locally, never asked
        for banned in ("artist", "set", "rarity", "language", "types"):
            self.assertNotIn(banned, props)
        for path, node in self._walk(schema):
            if isinstance(node, dict) and node.get("type") == "object":
                self.assertIs(node.get("additionalProperties"), False, path)
                self.assertEqual(sorted(node["required"]), sorted(node["properties"]), path)
            if isinstance(node, dict):
                for unsupported in ("minimum", "maximum", "maxItems", "minLength", "maxLength"):
                    self.assertNotIn(unsupported, node, path)

    def test_vocab_v1_shapes(self) -> None:
        self.assertEqual(art_search.VOCAB_VERSION, "v1.1")
        self.assertEqual(len(art_search.ART_FACETS["scene"]), 28)
        self.assertEqual(len(art_search.ART_FACETS["palette"]), 16)
        self.assertIn("none_visible", art_search.ART_FACETS["weather_time"])


class ArtGroupingTests(unittest.TestCase):
    def row(self, card_id, name="Pikachu", language="English", artist="Atsuko Nishida", release="2020-01-01"):
        return CardRow(card_id, name, language, artist, "Pokémon", release, f"https://x/{card_id}.png")

    def test_language_link_and_reprint_and_self(self) -> None:
        cards = [
            self.row("jp-1", language="Japanese", release="2019-01-01"),
            self.row("en-1"),
            self.row("en-1-reprint", name="Pikachu (Reprint)", release="2021-01-01"),
            self.row("en-other-artist", artist="Ken Sugimori"),
            self.row("en-low-score"),
            self.row("en-diff-name", name="Raichu"),
            self.row("en-alone", name="Eevee"),
        ]
        links = [("en-1", "jp-1"), ("jp-1", "en-1")]
        threshold = art_groups.REPRINT_MIN_SCORE
        similar = [
            ("en-1", "en-1-reprint", threshold + 0.01),
            ("en-1", "en-other-artist", 0.99),
            ("en-1", "en-low-score", threshold - 0.01),
            ("en-1", "en-diff-name", 0.99),
            ("en-1", "missing-card", 0.99),
        ]
        groups = {g.art_group_id: g for g in build_art_groups(cards, links, similar)}
        main = groups["en-1"]  # EN wins canonical even though JP released first
        self.assertEqual(main.members, {"en-1": "self", "jp-1": "language_link", "en-1-reprint": "reprint_similar"})
        for alone in ("en-other-artist", "en-low-score", "en-diff-name", "en-alone"):
            self.assertEqual(groups[alone].members, {alone: "self"})
        self.assertEqual(len(groups), 5)

    def test_empty_artist_never_merges(self) -> None:
        cards = [self.row("a", artist=""), self.row("b", artist="")]
        groups = build_art_groups(cards, [], [("a", "b", 0.999)])
        self.assertEqual(len(groups), 2)


class ResultParsingTests(_DbCase):
    def setUp(self) -> None:
        super().setUp()
        self.card("pika", "Pikachu", dex=[25])
        self.card("mime", "Mr. Mime", dex=[122])
        self.index = art_search.build_pokemon_name_index(self.conn)

    @staticmethod
    def _line(custom_id, payload=None, *, kind="succeeded", stop="end_turn", text=None):
        if kind != "succeeded":
            return {"custom_id": custom_id, "result": {"type": kind, "error": {"type": "error", "error": {"type": "overloaded_error", "message": "x"}}}}
        return {
            "custom_id": custom_id,
            "result": {"type": "succeeded", "message": {
                "stop_reason": stop,
                "content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": text if text is not None else json.dumps(payload)}],
            }},
        }

    def test_name_index_falls_back_to_payload_dex(self) -> None:
        # Synced catalogs leave the dex column empty; Scrydex's payload has it.
        upsert_card(
            self.conn, card_id="umb", name="Umbreon ex", set_name="Prismatic Evolutions", number="161",
            rarity="Special Illustration Rare", variant="Raw", language="English", supertype="Pokémon",
            artist="YASHIRO Nanaco", national_pokedex_numbers=[], set_release_date="2025-01-17",
            image_url="https://img.example/umb.png",
            source_payload={"id": "umb", "national_pokedex_numbers": [197]},
        )
        self.conn.commit()
        index = art_search.build_pokemon_name_index(self.conn)
        self.assertEqual(art_search.resolve_pokemon_name("Umbreon", index), 197)
        self.assertEqual(art_search.resolve_pokemon_name("Pikachu", index), 25)

    def test_parse_result_kinds(self) -> None:
        cid, parsed, err = tag_card_art.parse_result_line(self._line("a", {"x": 1}))
        self.assertEqual((cid, parsed, err), ("a", {"x": 1}, None))
        for line in (self._line("b", kind="errored"), self._line("c", kind="expired"),
                     self._line("d", {"x": 1}, stop="refusal"), self._line("e", {"x": 1}, stop="max_tokens"),
                     self._line("f", text="not json")):
            _, parsed, err = tag_card_art.parse_result_line(line)
            self.assertIsNone(parsed)
            self.assertTrue(err)

    def test_normalize_drops_unresolvable_pokemon_and_bad_values(self) -> None:
        raw = {
            "scene": [{"value": "beach", "confidence": 0.9}, {"value": "moon_base", "confidence": 0.9}],
            "weather_time": [{"value": "rain", "confidence": 0.4}],
            "activity": [{"value": "sleeping", "confidence": 1.7}],
            "mood": [],
            "objects": [{"value": v, "confidence": 0.8} for v in art_search.ART_FACETS["objects"][:10]],
            "art_style": "watercolor",
            "composition": "not_a_composition",
            "appearing_pokemon": [
                {"name": "Pikachu", "role": "main", "confidence": 0.95},
                {"name": "mr. mime", "role": "cameo", "confidence": 0.7},
                {"name": "Fakemon Supreme", "role": "background", "confidence": 0.99},
            ],
            "characters": ["Ash", "ash", "Misty"],
            "alt_text": "  Pikachu   naps on a beach. ",
        }
        tags, rows, alt = tag_card_art.normalize_tags(raw, name_index=self.index, palette=[{"color": "blue", "share": 0.9}, {"color": "chartreuse", "share": 0.1}])
        self.assertEqual([p["dex"] for p in tags["appearing_pokemon"]], [25, 122])
        self.assertNotIn("Fakemon", json.dumps(tags))
        self.assertEqual([s["value"] for s in tags["scene"]], ["beach"])
        self.assertTrue(tags["weather_time"][0]["low_confidence"])
        self.assertEqual(tags["activity"][0]["confidence"], 1.0)
        self.assertEqual(len(tags["objects"]), tag_card_art.MAX_OBJECTS)
        self.assertIsNone(tags["composition"])
        self.assertEqual(tags["characters"], ["Ash", "Misty"])
        self.assertEqual([p["color"] for p in tags["palette"]], ["blue"])
        self.assertEqual(alt, "Pikachu naps on a beach.")
        flat = {(f, v): (r, c) for f, v, r, c in rows}
        self.assertEqual(flat[("pokemon", "25")], ("main", 0.95))
        self.assertEqual(flat[("pokemon", "122")][0], "cameo")
        self.assertIn(("weather_time", "rain"), flat)  # stored even though low confidence
        self.assertIn(("palette", "blue"), flat)

    def test_collect_keyed_by_custom_id_and_written_in_one_go(self) -> None:
        manifest = {
            "pika": {"art_group_id": "pika", "representative_card_id": "pika", "members": {"pika": "self"}, "palette": []},
            "mime": {"art_group_id": "mime", "representative_card_id": "mime", "members": {"mime": "self"}, "palette": []},
        }
        lines = [
            self._line("mime", {"scene": [{"value": "city_street", "confidence": 0.8}], "appearing_pokemon": [], "alt_text": "Mime"}),
            self._line("ghost", {"scene": []}),
            self._line("pika", {"scene": [{"value": "beach", "confidence": 0.8}], "appearing_pokemon": [], "alt_text": "Pika"}),
            self._line("pika2", kind="expired"),
        ]
        random.Random(3).shuffle(lines)
        entries, errors = tag_card_art.collect_entries(self.conn, lines, manifest)
        self.assertEqual(set(errors), {"ghost", "pika2"})
        tag_card_art.write_tagged_groups(self.conn, entries, model="claude-sonnet-5-5")
        art = get_card_art(self.conn, "pika")
        self.assertEqual(art["alt_text"], "Pika")
        self.assertEqual(art["tags"]["scene"][0]["value"], "beach")
        mime_scene = self.conn.execute("SELECT value FROM card_art_tags WHERE art_group_id = 'mime' AND facet = 'scene'").fetchall()
        self.assertEqual([r[0] for r in mime_scene], ["city_street"])
        self.assertIsNone(get_card_art(self.conn, "nope"))

    def test_select_skips_current_and_human_reviewed(self) -> None:
        groups = art_groups.compute_art_groups(self.conn)
        self.assertEqual({c.group.art_group_id for c in tag_card_art.select_groups(self.conn, groups)}, {"pika", "mime"})
        self.tag("pika", {"pika": "self"}, [])
        self.assertEqual([c.group.art_group_id for c in tag_card_art.select_groups(self.conn, groups)], ["mime"])
        self.assertEqual(len(tag_card_art.select_groups(self.conn, groups, prompt_version="p2")), 2)
        self.conn.execute("UPDATE card_art_groups SET review_state = 'human_fixed'")
        self.conn.commit()
        self.assertEqual(len(tag_card_art.select_groups(self.conn, groups, prompt_version="p2")), 1)
        self.assertEqual(len(tag_card_art.select_groups(self.conn, groups, card_ids={"mime"})), 1)
        self.assertEqual(len(tag_card_art.select_groups(self.conn, groups, limit=1, prompt_version="p9")), 1)


class BatchBuildingTests(_DbCase):
    def setUp(self) -> None:
        super().setUp()
        self.card("sv1-25", "Pikachu", dex=[25])
        self.card("weird id/with:chars", "Eevee", dex=[133])

    def test_dry_run_writes_jsonl_without_network(self) -> None:
        out = Path(self.tempdir.name) / "out"
        with mock.patch.object(tag_card_art, "fetch_image", side_effect=lambda url, **_: _png_bytes()), \
                mock.patch.object(tag_card_art, "urlopen", side_effect=AssertionError("network")), \
                mock.patch.object(tag_card_art, "submit_batch", side_effect=AssertionError("network")):
            code = tag_card_art.main(["--database", str(self.db_path), "--dry-run", "--out", str(out)])
        self.assertEqual(code, 0)
        jsonl = next(out.glob("dry-run-*.requests.jsonl"))
        requests = [json.loads(line) for line in jsonl.read_text().splitlines()]
        manifest = json.loads(next(out.glob("dry-run-*.manifest.json")).read_text())
        self.assertEqual(len(requests), 2)
        by_group = {manifest["groups"][r["custom_id"]]["art_group_id"]: r for r in requests}
        self.assertEqual(by_group["sv1-25"]["custom_id"], "sv1-25")
        weird = by_group["weird id/with:chars"]["custom_id"]
        self.assertRegex(weird, r"^[A-Za-z0-9_-]{1,64}$")
        params = by_group["sv1-25"]["params"]
        self.assertEqual(params["model"], "claude-sonnet-5-5")
        for banned in ("temperature", "top_p", "top_k", "tool_choice", "tools"):
            self.assertNotIn(banned, params)
        self.assertEqual(params["messages"][-1]["role"], "user")
        self.assertEqual(len(params["messages"]), 1)
        self.assertEqual(params["output_config"]["effort"], "low")
        self.assertEqual(params["output_config"]["format"]["type"], "json_schema")
        image = params["messages"][0]["content"][0]
        self.assertEqual(image["source"]["media_type"], "image/jpeg")
        meta = manifest["groups"]["sv1-25"]
        self.assertEqual(max(meta["image_size"]), tag_card_art.MAX_EDGE)
        self.assertEqual(meta["palette"][0]["color"], "blue")

    def test_image_failure_is_skipped(self) -> None:
        groups = art_groups.compute_art_groups(self.conn)
        candidates = tag_card_art.select_groups(self.conn, groups)

        def fetcher(url):
            if "sv1-25" in url:
                raise OSError("404")
            return _png_bytes((240, 150, 190), size=(300, 420))

        requests, manifest, failed = tag_card_art.prepare_batch(candidates, model="claude-haiku-5-5", fetcher=fetcher, workers=1)
        self.assertEqual(failed, ["sv1-25"])
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0]["params"]["model"], "claude-haiku-5-5")
        only = next(iter(manifest.values()))
        self.assertEqual(only["image_size"], [300, 420])  # never upscaled
        self.assertEqual(only["palette"][0]["color"], "pink")

    def test_estimate_math(self) -> None:
        est = tag_card_art.estimate_cost(1000, model="claude-haiku-5-5", image_sizes=[(750, 1000)] * 1000)
        text_per = len(tag_card_art.SYSTEM_PROMPT) / 4 + len(json.dumps(tag_card_art.output_schema())) / 4 + 20
        expected_in = 1000 * (1000 + text_per)
        self.assertEqual(est["input_tokens"], int(expected_in))
        expected = expected_in / 1e6 * 0.10 + 1000 * tag_card_art.EST_OUTPUT_TOKENS / 1e6 * 0.50
        self.assertAlmostEqual(est["list_usd"], round(expected, 4), places=4)
        self.assertAlmostEqual(est["batch_usd"], round(expected * 0.5, 4), places=4)
        self.assertEqual(tag_card_art.MODEL_PRICES["claude-opus-5-5"], (4.0, 20.0))

    def test_submit_and_collect_use_mocked_http(self) -> None:
        calls = []

        def fake_api(method, url, payload=None, **_):
            calls.append((method, url))
            if method == "POST":
                self.assertEqual(len(payload["requests"]), 1)
                return json.dumps({"id": "msgbatch_1", "processing_status": "in_progress"}).encode()
            if url.endswith("/msgbatch_1"):
                return json.dumps({"id": "msgbatch_1", "processing_status": "ended", "results_url": "https://r/x"}).encode()
            line = {"custom_id": "sv1-25", "result": {"type": "succeeded", "message": {"stop_reason": "end_turn", "content": [
                {"type": "text", "text": json.dumps({"activity": [{"value": "sleeping", "confidence": 0.9}], "appearing_pokemon": [{"name": "Pikachu", "role": "main", "confidence": 0.9}], "alt_text": "zz"})}]}}}
            return (json.dumps(line) + "\n").encode()

        out = Path(self.tempdir.name) / "out"
        ids_file = Path(self.tempdir.name) / "ids.txt"
        ids_file.write_text("sv1-25\n")
        with mock.patch.object(tag_card_art, "_api", side_effect=fake_api), \
                mock.patch.object(tag_card_art, "fetch_image", side_effect=lambda url, **_: _png_bytes()):
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--submit", "--card-ids-file", str(ids_file), "--out", str(out)]), 0)
            self.assertTrue((out / "msgbatch_1.manifest.json").exists())
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--collect", "msgbatch_1", "--out", str(out)]), 0)
        self.assertEqual([c[0] for c in calls], ["POST", "GET", "GET"])
        self.conn.close()
        self.conn = connect(self.db_path)
        art = get_card_art(self.conn, "sv1-25")
        self.assertEqual(art["tags"]["activity"][0]["value"], "sleeping")
        group = self.conn.execute("SELECT tagger_model, prompt_version, vocab_version FROM card_art_groups").fetchone()
        self.assertEqual(tuple(group), ("claude-sonnet-5-5", tag_card_art.PROMPT_VERSION, "v1.1"))


class ArtSearchTests(_DbCase):
    def setUp(self) -> None:
        super().setUp()
        self.card("pika-beach", "Pikachu", dex=[25], rarity="Special Illustration Rare", release="2023-01-01")
        self.card("pika-beach-jp", "Pikachu", dex=[25], language="Japanese", release="2022-12-01")
        self.card("snorlax-bed", "Snorlax", dex=[143], release="2021-01-01", artist="Kouki Saitou")
        self.card("eevee-rain", "Eevee", dex=[133], release="2019-01-01")
        self.card("pika-untagged", "Pikachu", dex=[25])
        self.price("pika-beach", main=12.5)
        self.price("pika-beach-jp", default=3000.0, currency="JPY")  # JPY-only -> unpriced
        self.price("snorlax-bed", default=4.0, currency="USD")
        self.tag("pika-beach", {"pika-beach": "self", "pika-beach-jp": "language_link"}, [
            ("scene", "beach", None, 0.9),
            ("weather_time", "rain", None, 0.4),  # low confidence: must not match
            ("activity", "sleeping", None, 0.8),
            ("pokemon", "25", "main", 0.95),
            ("pokemon", "133", "background", 0.7),
            ("palette", "yellow", None, 1.0),
        ], alt_text="Pikachu dozes on a sunny beach.")
        self.tag("snorlax-bed", {"snorlax-bed": "self"}, [
            ("scene", "bedroom", None, 0.9),
            ("activity", "sleeping", None, 0.95),
            ("mood", "cozy", None, 0.9),
            ("pokemon", "143", "main", 0.9),
        ])
        self.tag("eevee-rain", {"eevee-rain": "self"}, [
            ("weather_time", "rain", None, 0.9),
            ("pokemon", "133", "main", 0.9),
            ("objects", "plants", None, 0.8),
            ("objects", "umbrella", None, 0.5),  # low confidence: must not match
        ], alt_text="Eevee holds a green leaf over its head in the rain.")

    def ids(self, card_filter, **kwargs):
        # Filter semantics per printing; artwork dedupe has its own tests.
        kwargs.setdefault("dedupe_art", False)
        return search_card_ids(self.conn, card_filter, **kwargs)["card_ids"]

    def test_facet_filters_and_low_confidence(self) -> None:
        self.assertEqual(sorted(self.ids({"scene": ["beach"]})), ["pika-beach", "pika-beach-jp"])
        self.assertEqual(self.ids({"weather_time": ["rain"]}), ["eevee-rain"])
        self.assertEqual(sorted(self.ids({"activity": ["sleeping"], "language": "English"})), ["pika-beach", "snorlax-bed"])
        self.assertEqual(self.ids({"activity": ["sleeping"], "mood": ["cozy"]}), ["snorlax-bed"])
        self.assertEqual(self.ids({"palette": ["yellow"], "language": "Japanese"}), ["pika-beach-jp"])
        self.assertEqual(self.ids({"theme": "sleepy", "artist": "saitou"}), ["snorlax-bed"])
        self.assertEqual(self.ids({"rarity_bucket": ["sir"]}), ["pika-beach"])

    def test_unknown_values_raise_with_valid_list(self) -> None:
        with self.assertRaises(ArtFilterError) as ctx:
            search_card_ids(self.conn, {"scene": ["moon"]})
        self.assertIn("beach", str(ctx.exception))
        for bad in ({"theme": "nope"}, {"language": "French"}, {"rarity_bucket": ["mega"]}, {"bogus": 1}):
            with self.assertRaises(ArtFilterError):
                search_card_ids(self.conn, bad)
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {}, sort="random")

    def test_pokemon_roles(self) -> None:
        self.assertEqual(sorted(self.ids({"pokemon": ["Eevee"]})), ["eevee-rain", "pika-beach", "pika-beach-jp"])
        self.assertEqual(sorted(self.ids({"pokemon": [133], "pokemon_role": "background_or_cameo"})), ["pika-beach", "pika-beach-jp"])
        self.assertEqual(self.ids({"pokemon": ["eevee"], "pokemon_role": "main"}), ["eevee-rain"])
        self.assertEqual(self.ids({"pokemon": ["Missingno Prime"]}), [])
        # Untagged printings never appear in art search.
        self.assertNotIn("pika-untagged", self.ids({"pokemon": ["Pikachu"]}))

    def test_free_text(self) -> None:
        self.assertEqual(sorted(self.ids({"text": "Pikachu sleeping"})), ["pika-beach", "pika-beach-jp"])
        self.assertEqual(self.ids({"text": "rainy"}), ["eevee-rain"])
        self.assertEqual(sorted(self.ids({"text": "sunny beach"})), ["pika-beach", "pika-beach-jp"])
        ranked = self.ids({"text": "sleeping"}, sort="relevance")
        self.assertEqual(ranked[0], "snorlax-bed")  # 0.95 beats 0.8

    def test_objects_facet(self) -> None:
        self.assertEqual(self.ids({"objects": ["plants"]}), ["eevee-rain"])
        self.assertEqual(self.ids({"objects": ["umbrella"]}), [])
        self.assertEqual(self.ids({"objects": ["plants"], "pokemon": ["Pikachu"]}), [])
        with self.assertRaises(ArtFilterError) as ctx:
            search_card_ids(self.conn, {"objects": ["spaceship"]})
        self.assertIn("food", str(ctx.exception))
        facets = list_facets(self.conn)["facets"]["objects"]
        self.assertEqual(facets, [{"value": "plants", "count": 1}])

    def test_generation(self) -> None:
        self.assertEqual(sorted(self.ids({"generation": ["Kanto"]})), ["eevee-rain", "pika-beach", "pika-beach-jp", "snorlax-bed"])
        # Eevee (133) is only a background Pokémon on the Pikachu art: main role only.
        self.card("lucario", "Lucario", dex=[448])
        self.tag("lucario", {"lucario": "self"}, [("pokemon", "448", "main", 0.9), ("pokemon", "25", "background", 0.9)])
        self.assertEqual(self.ids({"generation": [4]}), ["lucario"])
        self.assertEqual(self.ids({"generation": ["gen 4"], "art_text": "nothing here"}), [])
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {"generation": [12]})

    def _art_text_cases(self) -> None:
        self.assertEqual(self.ids({"art_text": "green leaf"}), ["eevee-rain"])
        self.assertEqual(self.ids({"art_text": "the leaf with a"}), ["eevee-rain"])  # stopwords dropped
        self.assertEqual(self.ids({"art_text": "green banana"}), [])  # every word must appear
        self.assertEqual(sorted(self.ids({"art_text": "sunny"})), ["pika-beach", "pika-beach-jp"])
        # ANDs with structured filters.
        self.assertEqual(self.ids({"art_text": "sunny", "language": "Japanese"}), ["pika-beach-jp"])
        self.assertEqual(self.ids({"art_text": "sunny", "price_min_usd": 10}), ["pika-beach"])
        self.assertEqual(self.ids({"art_text": "sunny", "price_max_usd": 10}), [])
        self.assertEqual(self.ids({"art_text": "leaf", "pokemon": ["Eevee"], "weather_time": ["rain"]}), ["eevee-rain"])
        self.assertEqual(self.ids({"art_text": "leaf", "pokemon": ["Snorlax"]}), [])
        # FTS syntax in user text is inert.
        self.assertEqual(self.ids({"art_text": 'leaf" OR "beach*'}), [])
        page = search_card_ids(self.conn, {"art_text": "sunny"}, limit=1, dedupe_art=False)
        self.assertEqual(page["total_estimate"], 2)
        rest = search_card_ids(self.conn, {"art_text": "sunny"}, limit=1, cursor=page["next_cursor"], dedupe_art=False)
        self.assertEqual(len(rest["card_ids"]), 1)
        # Default: one card per artwork (the EN/JP pair is one art group).
        self.assertEqual(search_card_ids(self.conn, {"art_text": "sunny"})["card_ids"], ["pika-beach"])

    def test_art_text_without_index_uses_like(self) -> None:
        self.assertFalse(art_search._has_table(self.conn, art_search.ART_TEXT_INDEX_TABLE))
        self._art_text_cases()

    def test_art_text_with_offline_index(self) -> None:
        self.assertEqual(art_search.build_art_text_index(self.conn), 3)
        self._art_text_cases()
        # Porter stemming + confident tag values are indexed too (alt_text empty on Snorlax).
        self.assertEqual(sorted(self.ids({"art_text": "beaches"})), ["pika-beach", "pika-beach-jp"])
        self.assertEqual(self.ids({"art_text": "bedroom"}), ["snorlax-bed"])
        self.assertEqual(self.ids({"art_text": "umbrella"}), [])  # 0.5 tag stays out
        # Rebuild is idempotent.
        self.assertEqual(art_search.build_art_text_index(self.conn), 3)
        self.assertEqual(self.ids({"art_text": "green leaf"}), ["eevee-rain"])

    def test_owned_modes(self) -> None:
        owned = {"snorlax-bed"}
        self.assertEqual(self.ids({"activity": ["sleeping"]}, owned_card_ids=owned, owned_mode="owned"), ["snorlax-bed"])
        self.assertNotIn("snorlax-bed", self.ids({"activity": ["sleeping"]}, owned_card_ids=owned, owned_mode="not_owned"))
        self.assertEqual(self.ids({}, owned_card_ids=None, owned_mode="owned"), [])
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {}, owned_mode="mine")

    def test_usd_only_price_rule(self) -> None:
        self.assertEqual(self.ids({}, sort="price_desc"), ["pika-beach", "snorlax-bed", "eevee-rain", "pika-beach-jp"])
        self.assertEqual(self.ids({}, sort="price_asc")[:2], ["snorlax-bed", "pika-beach"])
        self.assertEqual(sorted(self.ids({"price_min_usd": 1})), ["pika-beach", "snorlax-bed"])
        self.assertEqual(self.ids({"price_min_usd": 100}), [])  # JPY 3000 never counts as $3000
        self.assertEqual(self.ids({"price_max_usd": 5}), ["snorlax-bed"])
        self.assertEqual(self.ids({}, sort="newest")[0], "pika-beach")

    def test_cursor_pagination(self) -> None:
        first = search_card_ids(self.conn, {}, sort="newest", limit=3, dedupe_art=False)
        self.assertEqual(first["total_estimate"], 4)
        self.assertEqual(len(first["card_ids"]), 3)
        second = search_card_ids(self.conn, {}, sort="newest", limit=3, cursor=first["next_cursor"], dedupe_art=False)
        self.assertEqual(len(second["card_ids"]), 1)
        self.assertIsNone(second["next_cursor"])
        self.assertFalse(set(first["card_ids"]) & set(second["card_ids"]))
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {"scene": ["beach"]}, sort="newest", cursor=first["next_cursor"])
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {}, cursor="garbage!!")
        self.assertEqual(len(search_card_ids(self.conn, {}, limit=500, dedupe_art=False)["card_ids"]), 4)
        # A cursor is tied to the dedupe mode too.
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {}, sort="newest", cursor=first["next_cursor"])

    def test_list_facets(self) -> None:
        payload = list_facets(self.conn)
        activity = {item["value"]: item["count"] for item in payload["facets"]["activity"]}
        self.assertEqual(activity, {"sleeping": 2})
        weather = {item["value"]: item["count"] for item in payload["facets"]["weather_time"]}
        self.assertEqual(weather, {"rain": 1})  # the 0.4 tag is ignored
        themes = {t["id"]: t for t in payload["themes"]}
        self.assertEqual(themes["sleepy"]["count"], 2)
        self.assertEqual(themes["sleepy"]["label"], "Sleepy")
        self.assertEqual(themes["beach_day"]["count"], 1)
        self.assertEqual(list_facets(self.conn, game="onepiece")["themes"], [])

    def test_get_card_art_from_any_member(self) -> None:
        self.assertEqual(get_card_art(self.conn, "pika-beach-jp")["art_group_id"], "pika-beach")
        self.assertEqual(get_card_art(self.conn, "pika-beach-jp")["alt_text"], "Pikachu dozes on a sunny beach.")


class _DescribeCase(_DbCase):
    """Fixture for the p2-describe tests: tagged groups + helpers."""

    def setUp(self) -> None:
        super().setUp()
        self.card("hoopa", "Hoopa", dex=[720])
        self.card("rayquaza", "Rayquaza", dex=[384])
        self.card("raichu-tt", "Raichu & Alolan Raichu-GX", dex=[26])
        self.card("raichu", "Raichu", dex=[26])
        self.card("minior", "Minior", dex=[774])
        self.card("untagged", "Pikachu", dex=[25])
        self.tag("hoopa", {"hoopa": "self"}, [("pokemon", "720", "main", 0.9), ("pokemon", "384", "background", 0.8)],
                 alt_text="Hoopa floats above a city while Rayquaza flies behind it.")
        self.tag("raichu-tt", {"raichu-tt": "self"}, [("pokemon", "26", "main", 0.9)],
                 alt_text="Two Raichu surf a wave together.")
        self.tag("minior", {"minior": "self"}, [("pokemon", "774", "main", 0.9)],
                 alt_text="Colorful Minior cores fall through space, one shiny meteor glinting.")
        self.index = art_search.build_pokemon_name_index(self.conn)

    @staticmethod
    def subject(name, role="main", shiny="false", form=None, kind="pokemon", pose="standing", doing=""):
        return {"name": name, "kind": kind, "role": role, "shiny": shiny, "form": form, "pose": pose,
                "holding_doing": doing}

    def describe(self, group_id, subjects, *, flag=False, description="A picture."):
        record, rows = tag_card_art.normalize_description(
            {"subjects": subjects, "same_species_multiple_forms": flag, "description": description},
            name_index=self.index,
        )
        tag_card_art.write_descriptions(
            self.conn, [{"art_group_id": group_id, "record": record, "subjects": rows}], model="claude-sonnet-5-5"
        )
        return record, rows

    def ids(self, card_filter, **kwargs):
        # Filter semantics per printing; artwork dedupe has its own tests.
        kwargs.setdefault("dedupe_art", False)
        return search_card_ids(self.conn, card_filter, **kwargs)["card_ids"]



class DescribePassTests(_DescribeCase):
    """p2-describe: subjects + description pass, its storage and its filters."""

    def test_schema_is_strict_and_uses_only_supported_keywords(self) -> None:
        schema = tag_card_art.describe_output_schema()

        def walk(node):
            if isinstance(node, dict):
                if node.get("type") == "object":
                    self.assertIs(node["additionalProperties"], False)
                    self.assertEqual(set(node["required"]), set(node["properties"]))
                for banned in ("minLength", "maxLength", "minimum", "maximum", "maxItems"):
                    self.assertNotIn(banned, node)
                for value in node.values():
                    walk(value)
            elif isinstance(node, list):
                for value in node:
                    walk(value)

        walk(schema)
        item = schema["properties"]["subjects"]["items"]["properties"]
        self.assertEqual(item["shiny"]["enum"], ["true", "false", "unknown"])
        self.assertEqual(item["role"]["enum"], list(art_search.POKEMON_ROLES))
        self.assertIn({"type": "null"}, item["form"]["anyOf"])
        # p1 schema and prompt are unchanged by the new pass.
        self.assertEqual(tag_card_art.prompt_parts("p1")[0], tag_card_art.SYSTEM_PROMPT)
        self.assertEqual(tag_card_art.prompt_parts("p1")[1], tag_card_art.output_schema())

    def test_normalize_derives_flags(self) -> None:
        record, rows = tag_card_art.normalize_description({
            "subjects": [
                self.subject("Hoopa", shiny="false"),
                self.subject("Rayquaza", role="background", shiny="true", form="none"),
                self.subject("trainer", kind="person", role="cameo", shiny="true"),
                {"name": "  ", "kind": "pokemon"},
                "garbage",
            ],
            "same_species_multiple_forms": "yes",  # not a bool: ignored
            "description": "  Hoopa   floats over a city. ",
        }, name_index=self.index)
        self.assertEqual([r["name"] for r in rows], ["Hoopa", "Rayquaza", "trainer"])
        self.assertEqual([r["dex"] for r in rows], [720, 384, None])
        self.assertIsNone(rows[1]["form"])
        self.assertEqual(rows[2]["shiny"], "unknown")  # people are never shiny
        self.assertEqual(record, {"description": "Hoopa floats over a city.", "same_species_multiple_forms": False,
                                  "multiple_forms": False, "shiny_in_art": True})
        # A shiny MAIN subject alone is not shiny_in_art (rarity_bucket shiny covers it).
        record, _ = tag_card_art.normalize_description(
            {"subjects": [self.subject("Raichu", shiny="true")], "same_species_multiple_forms": False, "description": ""},
            name_index=self.index)
        self.assertFalse(record["shiny_in_art"])
        self.assertIsNone(record["description"])
        # Same species, different form or known shininess -> multiple_forms even if the model said false.
        for second in (self.subject("Raichu", role="secondary", form="Alolan"),
                       self.subject("Raichu", role="secondary", shiny="true")):
            record, _ = tag_card_art.normalize_description(
                {"subjects": [self.subject("Raichu"), second], "same_species_multiple_forms": False, "description": "x"},
                name_index=self.index)
            self.assertTrue(record["multiple_forms"])
            self.assertFalse(record["same_species_multiple_forms"])
        record, _ = tag_card_art.normalize_description(
            {"subjects": [self.subject("Raichu"), self.subject("Raichu", shiny="unknown")],
             "same_species_multiple_forms": False, "description": "x"}, name_index=self.index)
        self.assertFalse(record["multiple_forms"])
        record, rows = tag_card_art.normalize_description(
            {"subjects": [self.subject("Minior")] * 30, "same_species_multiple_forms": True, "description": "x"},
            name_index=self.index)
        self.assertEqual(len(rows), tag_card_art.MAX_SUBJECTS)
        self.assertTrue(record["multiple_forms"])

    def test_write_keeps_p1_tags_and_is_idempotent(self) -> None:
        before = self.conn.execute("SELECT * FROM card_art_tags ORDER BY 1, 2, 3").fetchall()
        group_before = self.conn.execute("SELECT tags_json, alt_text, prompt_version FROM card_art_groups WHERE art_group_id = 'hoopa'").fetchone()
        for _ in range(2):
            self.describe("hoopa", [self.subject("Hoopa"), self.subject("Rayquaza", role="background", shiny="true")])
        self.describe("untagged", [self.subject("Pikachu")])  # no p1 row: skipped
        self.assertEqual(self.conn.execute("SELECT * FROM card_art_tags ORDER BY 1, 2, 3").fetchall(), before)
        self.assertEqual(self.conn.execute("SELECT tags_json, alt_text, prompt_version FROM card_art_groups WHERE art_group_id = 'hoopa'").fetchone(), group_before)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM card_art_subjects").fetchone()[0], 2)
        row = self.conn.execute("SELECT prompt_version, shiny_in_art, multiple_forms FROM card_art_descriptions").fetchall()
        self.assertEqual([tuple(r) for r in row], [("p2-describe", 1, 0)])
        art = get_card_art(self.conn, "hoopa")
        self.assertTrue(art["shiny_in_art"])
        self.assertEqual([s["name"] for s in art["subjects"]], ["Hoopa", "Rayquaza"])
        self.assertNotIn("description", get_card_art(self.conn, "minior"))

    def test_select_describe_groups(self) -> None:
        picked = tag_card_art.select_describe_groups(self.conn)
        self.assertEqual([c.group.art_group_id for c in picked], ["hoopa", "minior", "raichu-tt"])  # untagged never
        self.describe("hoopa", [self.subject("Hoopa")])
        self.assertEqual([c.group.art_group_id for c in tag_card_art.select_describe_groups(self.conn)], ["minior", "raichu-tt"])
        self.assertEqual(len(tag_card_art.select_describe_groups(self.conn, prompt_version="p3")), 3)
        self.assertEqual([c.group.art_group_id for c in tag_card_art.select_describe_groups(self.conn, card_ids={"raichu-tt", "nope"})], ["raichu-tt"])
        self.assertEqual(len(tag_card_art.select_describe_groups(self.conn, limit=1)), 1)

    def test_flag_filters(self) -> None:
        # Nothing described yet: per-group fallback to the p1 alt_text word.
        self.assertEqual(self.ids({"shiny_in_art": True}), ["minior"])
        self.assertEqual(self.ids({"multiple_forms": True}), [])
        self.describe("hoopa", [self.subject("Hoopa"), self.subject("Rayquaza", role="background", shiny="true")],
                      description="Hoopa floats over a city while a black Rayquaza coils behind.")
        self.describe("raichu-tt", [self.subject("Raichu"), self.subject("Raichu", role="secondary", form="Alolan")])
        self.describe("minior", [self.subject("Minior", shiny="unknown")])  # described: the flag wins over alt_text
        self.assertEqual(self.ids({"shiny_in_art": True}), ["hoopa"])
        self.assertEqual(self.ids({"multiple_forms": True}), ["raichu-tt"])
        self.assertEqual(self.ids({"multiple_forms": "true", "pokemon": ["Raichu"]}), ["raichu-tt"])
        self.assertEqual(self.ids({"multiple_forms": True, "shiny_in_art": True}), [])
        self.assertEqual(sorted(self.ids({"shiny_in_art": False})), ["hoopa", "minior", "raichu-tt"])
        with self.assertRaises(ArtFilterError):
            search_card_ids(self.conn, {"shiny_in_art": "maybe"})

    def test_flag_filters_without_tables_fall_back(self) -> None:
        self.conn.executescript("DROP TABLE card_art_subjects; DROP TABLE card_art_descriptions;")
        self.assertEqual(self.ids({"shiny_in_art": True}), ["minior"])
        self.assertEqual(self.ids({"multiple_forms": True}), [])
        self.assertIsNone(get_card_art(self.conn, "hoopa").get("description"))
        self.assertEqual(art_search.build_art_text_index(self.conn), 3)  # details column left empty
        self.assertEqual(self.ids({"art_text": "wave"}), ["raichu-tt"])

    def _group(self, group_id, alt_text="A picture.", members=None):
        self.card(group_id, group_id.title(), dex=[25])
        for member in members or ():
            self.card(member, group_id.title(), dex=[25], language="Japanese")
        self.tag(group_id, {group_id: "self", **{m: "language_link" for m in members or ()}},
                 [("pokemon", "25", "main", 0.9)], alt_text=alt_text)

    def test_confirmed_flag_matches_rank_above_fallback(self) -> None:
        # "zz-" ids sort after the fallback ids, so id order would put them last.
        self._group("aa-fallback", alt_text="A shiny Pikachu waves.")  # undescribed: fallback only
        self._group("zz-confirmed")
        self.describe("zz-confirmed", [self.subject("Pikachu"), self.subject("Raichu", role="background", shiny="true")],
                      description="Pikachu waves; a shiny Raichu peeks in.")
        self.describe("minior", [self.subject("Minior", shiny="unknown")])  # described, no flag: alt_text ignored
        self.assertEqual(self.ids({"shiny_in_art": True}), ["zz-confirmed", "aa-fallback"])
        # The fallback disappears once its group is described.
        self.describe("aa-fallback", [self.subject("Pikachu")])
        self.assertEqual(self.ids({"shiny_in_art": True}), ["zz-confirmed"])

    def test_shiny_relevance_hidden_background_first(self) -> None:
        cue = "Pikachu waves; a shiny Raichu peeks in."
        self._group("aa-shiny-main")  # shiny main: a shiny card (or a tinted picture), never a hidden shiny
        self.describe("aa-shiny-main", [self.subject("Pikachu", shiny="true"),
                                        self.subject("Raichu", role="secondary", shiny="true")], description=cue)
        self._group("bb-secondary")
        self.describe("bb-secondary", [self.subject("Pikachu"), self.subject("Raichu", role="secondary", shiny="true")],
                      description=cue)
        self._group("cc-background")
        self.describe("cc-background", [self.subject("Pikachu"), self.subject("Raichu", role="background", shiny="true")],
                      description=cue)
        # minior: undescribed alt_text fallback, always last.
        self.assertEqual(self.ids({"shiny_in_art": True}), ["cc-background", "bb-secondary", "minior"])

    def test_multiple_forms_relevance_and_one_printing_per_artwork_first(self) -> None:
        self._group("aa-derived", members=["aa-derived-jp"])  # derived from subjects only
        self.describe("aa-derived", [self.subject("Raichu"), self.subject("Raichu", role="secondary", form="Alolan")])
        self._group("bb-both", members=["bb-both-jp"])  # model flag + derived
        self.describe("bb-both", [self.subject("Raichu"), self.subject("Raichu", role="secondary", form="Alolan")], flag=True)
        self._group("cc-both")
        self.describe("cc-both", [self.subject("Raichu"), self.subject("Raichu", role="secondary", form="Alolan")], flag=True)
        self.price("cc-both", main=50.0)
        self.price("bb-both", main=5.0)
        # Equal relevance: one printing per artwork first (pricier artwork
        # first), then the extra printings.
        self.assertEqual(self.ids({"multiple_forms": True}), ["cc-both", "bb-both", "bb-both-jp", "aa-derived", "aa-derived-jp"])
        page = search_card_ids(self.conn, {"multiple_forms": True}, limit=2, dedupe_art=False)
        self.assertEqual(page["card_ids"], ["cc-both", "bb-both"])
        rest = search_card_ids(self.conn, {"multiple_forms": True}, limit=5, cursor=page["next_cursor"],
                               dedupe_art=False)["card_ids"]
        self.assertEqual(rest, ["bb-both-jp", "aa-derived", "aa-derived-jp"])

    def test_art_text_description_words_weigh_less_than_alt_text(self) -> None:
        self._group("zz-alt", alt_text="Pikachu naps in tall grass on a quiet hill near an old white lighthouse by the sea.")
        self._group("aa-details", alt_text="Pikachu naps.")
        self.describe("aa-details", [self.subject("Pikachu")], description="A lighthouse.")
        art_search.build_art_text_index(self.conn)
        self.assertEqual(self.ids({"art_text": "lighthouse"}), ["zz-alt", "aa-details"])

    def test_repeat_printings_follow_other_artworks_of_equal_score(self) -> None:
        self._group("aa-art", members=["aa-art-jp"])
        self._group("bb-art")
        for group in ("aa-art", "bb-art"):
            self.describe(group, [self.subject("Raichu"), self.subject("Raichu", role="secondary", form="Alolan")], flag=True)
        self.price("aa-art", main=9.0)
        self.price("bb-art", main=1.0)
        self.assertEqual(self.ids({"multiple_forms": True}), ["aa-art", "bb-art", "aa-art-jp"])

    def test_text_index_includes_description_and_subjects(self) -> None:
        self.describe("hoopa", [self.subject("Hoopa", pose="both hands raised toward the viewer"),
                                self.subject("Rayquaza", role="background", shiny="true", doing="coiling in the clouds")],
                      description="Hoopa grins over a city skyline at dusk.")
        self.describe("raichu-tt", [self.subject("Raichu"), self.subject("Raichu", role="secondary", form="Alolan")],
                      flag=True, description="Two Raichu ride one surfboard.")
        art_search.build_art_text_index(self.conn)
        self.assertEqual(self.ids({"art_text": "shiny rayquaza"}), ["hoopa"])
        self.assertEqual(self.ids({"art_text": "hands raised"}), ["hoopa"])
        self.assertEqual(self.ids({"art_text": "skyline"}), ["hoopa"])
        self.assertEqual(self.ids({"art_text": "alolan"}), ["raichu-tt"])
        self.assertEqual(self.ids({"art_text": "different forms"}), ["raichu-tt"])
        self.assertEqual(self.ids({"art_text": "wave"}), ["raichu-tt"])  # p1 alt_text still indexed

    def test_dry_run_submit_collect_p2(self) -> None:
        out = Path(self.tempdir.name) / "out"
        with mock.patch.object(tag_card_art, "fetch_image", side_effect=lambda url, **_: _png_bytes()), \
                mock.patch.object(tag_card_art, "urlopen", side_effect=AssertionError("network")), \
                mock.patch.object(tag_card_art, "_api", side_effect=AssertionError("network")):
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--dry-run", "--prompt", "p2-describe", "--out", str(out)]), 0)
        requests = [json.loads(line) for line in next(out.glob("dry-run-*.requests.jsonl")).read_text().splitlines()]
        manifest = json.loads(next(out.glob("dry-run-*.manifest.json")).read_text())
        self.assertEqual(manifest["prompt_version"], "p2-describe")
        self.assertEqual(len(requests), 3)
        params = requests[0]["params"]
        self.assertEqual(params["system"][0]["text"], tag_card_art.DESCRIBE_SYSTEM_PROMPT)
        self.assertEqual(params["output_config"]["format"]["schema"], tag_card_art.describe_output_schema())
        self.assertTrue(params["messages"][0]["content"][1]["text"].endswith("Describe this artwork."))

        calls = []
        payload = {"subjects": [self.subject("Hoopa"), self.subject("Rayquaza", role="background", shiny="true")],
                   "same_species_multiple_forms": False, "description": "Hoopa over a city with a black Rayquaza."}

        def fake_api(method, url, body=None, **_):
            calls.append(method)
            if method == "POST":
                return json.dumps({"id": "msgbatch_p2", "processing_status": "in_progress"}).encode()
            if url.endswith("/msgbatch_p2"):
                return json.dumps({"id": "msgbatch_p2", "processing_status": "ended", "results_url": "https://r/x"}).encode()
            line = {"custom_id": "hoopa", "result": {"type": "succeeded", "message": {"stop_reason": "end_turn",
                    "content": [{"type": "text", "text": json.dumps(payload)}]}}}
            return (json.dumps(line) + "\n").encode()

        ids_file = Path(self.tempdir.name) / "ids.txt"
        ids_file.write_text("hoopa\n")
        # A p1 manifest for the same group must not count as "in flight" for p2.
        (out / "msgbatch_old.manifest.json").write_text(json.dumps({"prompt_version": "p1", "groups": {"hoopa": {}}}))
        tags_before = self.conn.execute("SELECT * FROM card_art_tags ORDER BY 1, 2, 3").fetchall()
        with mock.patch.object(tag_card_art, "_api", side_effect=fake_api), \
                mock.patch.object(tag_card_art, "fetch_image", side_effect=lambda url, **_: _png_bytes()):
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--submit", "--prompt", "p2-describe",
                                                "--card-ids-file", str(ids_file), "--out", str(out)]), 0)
            # Re-submit skips the group already in the p2 batch.
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--submit", "--prompt", "p2-describe",
                                                "--card-ids-file", str(ids_file), "--out", str(out)]), 0)
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--collect", "msgbatch_p2", "--out", str(out)]), 0)
        self.assertEqual(calls, ["POST", "GET", "GET"])
        self.conn.close()
        self.conn = connect(self.db_path)
        self.assertEqual(self.conn.execute("SELECT * FROM card_art_tags ORDER BY 1, 2, 3").fetchall(), tags_before)
        self.assertEqual(self.ids({"shiny_in_art": True}), ["hoopa", "minior"])  # minior: undescribed fallback
        self.assertEqual(self.ids({"art_text": "shiny rayquaza"}), ["hoopa"])  # collect rebuilt the index

    def test_estimate_uses_p2_prompt_and_output(self) -> None:
        est = tag_card_art.estimate_cost(100, model="claude-sonnet-5-5", prompt_version="p2-describe")
        text_per = (len(tag_card_art.DESCRIBE_SYSTEM_PROMPT) / 4 + len(json.dumps(tag_card_art.describe_output_schema())) / 4 + 20)
        image_per = 550 * 768 / 750
        self.assertEqual(est["input_tokens"], int(100 * (image_per + text_per)))
        self.assertEqual(est["output_tokens"], 100 * tag_card_art.EST_OUTPUT_TOKENS_BY_PROMPT["p2-describe"])
        self.assertEqual(est["prompt_version"], "p2-describe")
        self.assertGreater(tag_card_art.EST_OUTPUT_TOKENS_BY_PROMPT["p2-describe"], tag_card_art.EST_OUTPUT_TOKENS)

    def test_schema_sql_matches_module_ddl(self) -> None:
        cols = lambda table: [r[1] for r in self.conn.execute(f"PRAGMA table_info({table})")]  # noqa: E731
        from_schema = {t: cols(t) for t in ("card_art_descriptions", "card_art_subjects")}
        self.conn.executescript("DROP TABLE card_art_subjects; DROP TABLE card_art_descriptions;")
        tag_card_art.ensure_describe_tables(self.conn)
        self.assertEqual({t: cols(t) for t in from_schema}, from_schema)


class ExperimentFlagTests(_DescribeCase):
    """--max-edge / --effort / --tiles / --redescribe and the colorcheck prompt."""

    def test_defaults_unchanged(self) -> None:
        candidate = tag_card_art.select_describe_groups(self.conn)[0]
        request = tag_card_art.build_request(candidate, b"x", model="claude-sonnet-5-5", prompt_version="p2-describe")
        content = request["params"]["messages"][0]["content"]
        self.assertEqual([b["type"] for b in content], ["image", "text"])
        self.assertEqual(request["params"]["output_config"]["effort"], "low")
        self.assertNotIn("zoomed", content[-1]["text"])

    def test_prepare_image_max_edge_and_tiles(self) -> None:
        from PIL import Image

        raw = _png_bytes(size=(733, 1024))
        _, size, _ = tag_card_art.prepare_image(raw)
        self.assertEqual(size, (550, 768))
        _, size, _ = tag_card_art.prepare_image(raw, max_edge=1092)
        self.assertEqual(size, (733, 1024))  # never upscaled
        jpeg, size, palette, tiles = tag_card_art.prepare_image(raw, max_edge=768, tiles=True)
        self.assertEqual(size, (550, 768))
        self.assertEqual(len(tiles), 4)
        for tile in tiles:  # 366x512 quadrant, enlarged (zoom) to the long edge
            self.assertEqual(max(Image.open(io.BytesIO(tile)).size), 768)

    def test_build_request_effort_and_tiles(self) -> None:
        candidate = tag_card_art.select_describe_groups(self.conn)[0]
        request = tag_card_art.build_request(candidate, b"x", model="claude-sonnet-5-5", prompt_version="p2-describe",
                                             effort="high", tiles=[b"1", b"2", b"3", b"4"])
        content = request["params"]["messages"][0]["content"]
        self.assertEqual([b["type"] for b in content], ["image"] * 5 + ["text"])
        self.assertTrue(content[-1]["text"].endswith(tag_card_art.TILE_INSTRUCTION))
        self.assertEqual(request["params"]["output_config"]["effort"], "high")

    def test_colorcheck_prompt_and_schema(self) -> None:
        system, schema, _ = tag_card_art.prompt_parts("p2-describe-colorcheck")
        props = list(schema["properties"]["subjects"]["items"]["properties"])
        self.assertLess(props.index("observed_colors"), props.index("shiny"))
        self.assertEqual(props[:3], ["name", "kind", "role"])
        self.assertEqual(set(schema["properties"]["subjects"]["items"]["required"]), set(props))
        self.assertIn("normal_colors", system)
        self.assertNotIn("compare its colors", system)
        self.assertEqual(tag_card_art.prompt_parts("p2-describe")[1], tag_card_art.describe_output_schema())
        # Extra color fields are ignored by normalization.
        subject = {**self.subject("Rayquaza", role="background", shiny="true"),
                   "normal_colors": "green", "shiny_colors": "black", "observed_colors": "black"}
        record, rows = tag_card_art.normalize_description(
            {"subjects": [self.subject("Hoopa"), subject], "same_species_multiple_forms": False, "description": "x"},
            name_index=self.index)
        self.assertTrue(record["shiny_in_art"])
        self.assertNotIn("observed_colors", rows[1])

    def test_redescribe_and_estimate(self) -> None:
        self.describe("hoopa", [self.subject("Hoopa")])
        self.assertEqual(len(tag_card_art.select_describe_groups(self.conn)), 2)
        self.assertEqual(len(tag_card_art.select_describe_groups(self.conn, redescribe=True)), 3)
        self.assertEqual(len(tag_card_art.select_describe_groups(self.conn, prompt_version="p2-describe-colorcheck")), 3)
        base = tag_card_art.estimate_cost(10, model="claude-sonnet-5-5", prompt_version="p2-describe")
        tiles = tag_card_art.estimate_cost(10, model="claude-sonnet-5-5", prompt_version="p2-describe", tiles=True)
        big = tag_card_art.estimate_cost(10, model="claude-sonnet-5-5", prompt_version="p2-describe", max_edge=1092)
        high = tag_card_art.estimate_cost(10, model="claude-sonnet-5-5", prompt_version="p2-describe", effort="high")
        image = 550 * 768 / 750 * 10
        self.assertAlmostEqual(tiles["input_tokens"] - base["input_tokens"], 4 * image, delta=2)
        self.assertAlmostEqual(big["input_tokens"] - base["input_tokens"], (733 * 1024 - 550 * 768) / 750 * 10, delta=2)
        self.assertEqual(high["output_tokens"], base["output_tokens"] * 4)

    def test_cli_flags_reach_requests_manifest_and_collect(self) -> None:
        self.describe("hoopa", [self.subject("Hoopa")])
        out = Path(self.tempdir.name) / "exp"
        payload = {"subjects": [self.subject("Hoopa"), {**self.subject("Rayquaza", role="background", shiny="true"),
                   "normal_colors": "g", "shiny_colors": "b", "observed_colors": "b"}],
                   "same_species_multiple_forms": False, "description": "Hoopa."}

        def fake_api(method, url, body=None, **_):
            if method == "POST":
                return json.dumps({"id": "msgbatch_cc", "processing_status": "in_progress"}).encode()
            if url.endswith("/msgbatch_cc"):
                return json.dumps({"id": "msgbatch_cc", "processing_status": "ended", "results_url": "https://r/x"}).encode()
            line = {"custom_id": "hoopa", "result": {"type": "succeeded", "message": {"stop_reason": "end_turn",
                    "content": [{"type": "text", "text": json.dumps(payload)}]}}}
            return (json.dumps(line) + "\n").encode()

        ids_file = Path(self.tempdir.name) / "ids.txt"
        ids_file.write_text("hoopa\n")
        with mock.patch.object(tag_card_art, "_api", side_effect=fake_api), \
                mock.patch.object(tag_card_art, "fetch_image", side_effect=lambda url, **_: _png_bytes()):
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--submit", "--prompt", "p2-describe-colorcheck",
                                                "--effort", "high", "--max-edge", "1092", "--tiles", "--card-ids-file", str(ids_file),
                                                "--out", str(out)]), 0)
            request = json.loads((out / "msgbatch_cc.requests.jsonl").read_text().splitlines()[0])
            manifest = json.loads((out / "msgbatch_cc.manifest.json").read_text())
            self.assertEqual((manifest["prompt_version"], manifest["effort"], manifest["max_edge"], manifest["tiles"]),
                             ("p2-describe-colorcheck", "high", 1092, True))
            self.assertEqual(manifest["groups"]["hoopa"]["image_size"], [782, 1092])
            self.assertEqual(sum(1 for b in request["params"]["messages"][0]["content"] if b["type"] == "image"), 5)
            self.assertEqual(request["params"]["output_config"]["effort"], "high")
            self.assertEqual(tag_card_art.main(["--database", str(self.db_path), "--collect", "msgbatch_cc", "--out", str(out)]), 0)
        self.conn.close()
        self.conn = connect(self.db_path)
        row = self.conn.execute("SELECT prompt_version, shiny_in_art FROM card_art_descriptions WHERE art_group_id = 'hoopa'").fetchone()
        self.assertEqual(tuple(row), ("p2-describe-colorcheck", 1))
        with self.assertRaises(SystemExit):
            tag_card_art.main(["--database", str(self.db_path), "--estimate", "--effort", "extreme"])


class ScoreExperimentsTests(_DescribeCase):
    def test_usage_cost_and_scoring(self) -> None:
        import score_p2_experiments as score

        usage = {"input_tokens": 1_000_000, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 1_000_000,
                 "output_tokens": 100_000}
        # (1M x $2 + 1M x $0.2 + 0.1M x $10) / 2
        self.assertAlmostEqual(score.usage_cost(usage, "claude-sonnet-5-5"), 1.6)

        root = Path(self.tempdir.name) / "experiments"
        exp = root / "X"
        exp.mkdir(parents=True)
        labels = Path(self.tempdir.name) / "labels.json"
        labels.write_text(json.dumps([
            {"group": "hoopa", "why": "shiny_in_background:positive"},
            {"group": "minior", "why": "shiny_in_background:negative"},
            {"group": "raichu-tt", "why": "multiple_forms_in_art:positive"},
            {"theme": "multiple_forms_in_art", "kind": "positive", "loose": False, "picked": ["raichu-tt"]},
        ]))
        groups = {g: {"art_group_id": g} for g in ("hoopa", "minior", "raichu-tt")}
        (exp / "msgbatch_x.manifest.json").write_text(json.dumps({"groups": groups}))
        outputs = {
            "hoopa": [self.subject("Hoopa"), self.subject("Rayquaza", role="background", shiny="true")],
            "minior": [self.subject("Minior"), self.subject("Minior", role="secondary", shiny="true")],
            "raichu-tt": [self.subject("Raichu"), self.subject("Raichu", role="secondary", form="Alolan")],
        }
        small = {"input_tokens": 100, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "output_tokens": 10}
        lines = [{"custom_id": g, "result": {"type": "succeeded", "message": {"stop_reason": "end_turn", "usage": small,
                  "content": [{"type": "text", "text": json.dumps({"subjects": s, "same_species_multiple_forms": False,
                                                                  "description": g})}]}}} for g, s in outputs.items()]
        (exp / "results.jsonl").write_text("".join(json.dumps(l) + "\n" for l in lines))
        (exp / "batch.json").write_text(json.dumps({"created_at": "2026-12-01T00:00:00Z", "ended_at": "2026-12-01T00:02:00Z"}))
        (exp / "experiment.json").write_text(json.dumps({"name": "X", "batch_id": "msgbatch_x", "model": "claude-haiku-5-5",
                                                         "prompt": "p2-describe", "max_edge": 768, "effort": "low", "tiles": False}))
        with mock.patch.object(score, "fetch_if_needed", side_effect=AssertionError("network")):
            result = score.score_experiment(exp, self.conn, score.load_labels(labels))
        self.assertEqual(result["shiny"]["tp"], ["hoopa"])
        self.assertEqual(result["shiny"]["fp"], ["minior"])
        self.assertEqual(result["shiny"]["total_flagged"], 2)
        self.assertEqual(result["multi"]["strict_recall"], "1/1")
        self.assertEqual(result["multi"]["fp"], ["minior"])  # shiny + normal of one species counts as forms
        self.assertEqual(result["wall_seconds"], 120)
        self.assertEqual(result["cost"]["avg_output_tokens"], 10)
        self.assertEqual(result["examples"], {})
        self.assertIn("| X |", score.markdown([result]))


class ArtSearchServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        from server import SpotlightScanService

        self.tempdir = tempfile.TemporaryDirectory()
        db_path = Path(self.tempdir.name) / "svc.sqlite"
        conn = connect(db_path)
        apply_schema(conn, BACKEND_ROOT / "schema.sql")
        conn.close()
        self.service = SpotlightScanService(db_path, REPO_ROOT)
        conn = self.service.connection
        for card_id in ("a", "b"):
            upsert_card(conn, card_id=card_id, name="Pikachu", set_name="S", number="1", rarity="Common",
                        variant="Raw", language="English", national_pokedex_numbers=[25],
                        image_url=f"https://x/{card_id}.png", source_payload={"id": card_id})
            tag_card_art.write_tagged_groups(conn, [{
                "art_group_id": card_id, "representative_card_id": card_id, "members": {card_id: "self"},
                "tags": {}, "rows": [("scene", "beach", None, 0.9)], "alt_text": None,
            }], model="claude-sonnet-5-5")
        now = utc_now()
        conn.execute(
            "INSERT INTO deck_entries (id, owner_user_id, identity_key, item_kind, card_id, quantity, added_at, updated_at) "
            "VALUES ('d1', 'user-a', 'a', 'raw', 'a', 1, ?, ?)",
            (now, now),
        )
        conn.commit()

    def tearDown(self) -> None:
        self.service.connection.close()
        self.tempdir.cleanup()

    def test_owned_mode_uses_caller_holdings(self) -> None:
        from request_auth import RequestIdentity

        with self.service.request_identity_context(RequestIdentity(user_id="user-a", auth_source="test")):
            owned = self.service.art_search_cards({"scene": ["beach"]}, owned_mode="owned")
            not_owned = self.service.art_search_cards({"scene": ["beach"]}, owned_mode="not_owned")
        self.assertEqual(owned["cardIds"], ["a"])
        self.assertEqual(owned["cards"][0]["name"], "Pikachu")
        self.assertEqual(not_owned["cardIds"], ["b"])
        facets = self.service.art_facets(game="pokemon")
        self.assertEqual(facets["facets"]["scene"], [{"value": "beach", "count": 2}])

    def test_query_param_mapping(self) -> None:
        from server import _art_filter_from_query

        mapped = _art_filter_from_query({
            "q": ["pikachu"], "scene": ["beach,forest", "cave"], "weatherTime": ["rain"],
            "pokemonRole": ["main"], "priceMaxUsd": ["10"], "rarityBucket": [""],
        })
        self.assertEqual(mapped, {
            "text": "pikachu", "scene": ["beach", "forest", "cave"], "weather_time": ["rain"],
            "pokemon_role": "main", "price_max_usd": "10",
        })
        mapped = _art_filter_from_query({
            "pose": ["hands_raised"], "game": ["onepiece"], "character": ["Luffy,Zoro"],
            "characterRole": ["main"], "objects": ["food"], "artText": ["straw hat"],
        })
        self.assertEqual(mapped, {
            "pose": ["hands_raised"], "game": "onepiece", "character": ["Luffy", "Zoro"],
            "character_role": "main", "objects": ["food"], "art_text": "straw hat",
        })


if __name__ == "__main__":
    unittest.main()
