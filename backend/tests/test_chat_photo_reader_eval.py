"""backend/tools/chat_photo_reader_eval.py: scoring, cost, the budget stop and the
outputs, all with a fake client (no API call)."""

from __future__ import annotations

import contextlib
import io
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from PIL import Image

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for folder in (BACKEND_ROOT, BACKEND_ROOT / "tools"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

import chat_photo_reader_eval as reader  # noqa: E402

SONNET, OPUS = "claude-sonnet-5-6", "claude-opus-5-6"


def _card(name: str = "Magikarp", number: str | None = "203/193", **extra) -> dict:
    return {
        "name": name, "name_english": None, "number": number, "set": None, "game": "pokemon",
        "language": "English", "graded_slab": False, "box": {"x0": 0, "y0": 0, "x1": 280, "y1": 400},
        "confidence": 0.9, "partly_hidden": False, **extra,
    }


def _response(cards: list[dict], *, stop_reason: str = "end_turn", tokens=(1000, 500)) -> dict:
    return {
        "stop_reason": stop_reason,
        "content": [
            {"type": "thinking", "thinking": ""},
            {"type": "text", "text": json.dumps({"cards": cards})},
        ],
        "usage": {"input_tokens": tokens[0], "output_tokens": tokens[1]},
    }


class SizeAndCostTests(unittest.TestCase):
    def test_image_tokens_match_the_docs(self) -> None:
        self.assertEqual(reader.image_tokens(1000, 1000), 1296)
        self.assertEqual(reader.fitted_size(1920, 1080), (1920, 1080))
        self.assertEqual(reader.fitted_size(3840, 2160), (2576, 1449))
        self.assertEqual(reader.fitted_size(920, 2000), (920, 2000))

    def test_fitted_size_respects_both_limits(self) -> None:
        for size in ((3024, 4032), (4032, 3024), (1290, 6000), (3000, 3000)):
            width, height = reader.fitted_size(*size)
            self.assertLessEqual(max(width, height), reader.MAX_EDGE)
            self.assertLessEqual(reader.image_tokens(width, height), reader.MAX_IMAGE_TOKENS)
            self.assertAlmostEqual(width / height, size[0] / size[1], places=2)

    def test_cost(self) -> None:
        self.assertAlmostEqual(reader.cost_usd(SONNET, 1_000_000, 1_000_000), 12.0)
        self.assertAlmostEqual(reader.cost_usd(OPUS, 1_000_000, 1_000_000), 24.0)
        self.assertAlmostEqual(reader.cost_usd("claude-haiku-5-5", 1_000_000, 1_000_000), 0.6)


class ScoringTests(unittest.TestCase):
    def test_numbers_ignore_leading_zeros_and_a_missing_total(self) -> None:
        self.assertTrue(reader.same_number("063/193", "63/193"))
        self.assertTrue(reader.same_number("63", "063/193"))
        self.assertTrue(reader.same_number("OP05-074", "op05-074"))
        self.assertFalse(reader.same_number("63/193", "63/198"))
        self.assertFalse(reader.same_number(None, None))

    def test_right_name_only_missed_and_extra(self) -> None:
        read = [_card("Magikarp"), _card("Seaking", None), _card("Pikachu", "1/1")]
        labels = [
            {"name": "magikarp", "number": "203/193"},
            {"name": "Seaking", "number": "46/193"},
            {"name": "Mew", "number": "151/165"},
        ]
        self.assertEqual(
            reader.score_cards(read, labels), {"right": 1, "name_only": 1, "missed": 1, "extra": 1}
        )

    def test_an_exact_match_is_not_used_up_by_a_wrong_number(self) -> None:
        read = [_card("Pikachu", "1/10"), _card("Pikachu", "2/10")]
        labels = [{"name": "Pikachu", "number": "9/10"}, {"name": "Pikachu", "number": "1/10"}]
        self.assertEqual(
            reader.score_cards(read, labels), {"right": 1, "name_only": 1, "missed": 0, "extra": 0}
        )

    def test_two_copies_need_two_reads(self) -> None:
        labels = [{"name": "Magikarp", "number": "203/193"}] * 2
        self.assertEqual(reader.score_cards([_card()], labels)["missed"], 1)

    def test_a_japanese_card_scores_by_its_english_name(self) -> None:
        read = [_card("コイキング", "80/73", name_english="Magikarp")]
        self.assertEqual(reader.score_cards(read, [{"name": "Magikarp", "number": "080/073"}])["right"], 1)


class ParseTests(unittest.TestCase):
    def test_boxes_become_fractions_and_stay_inside(self) -> None:
        card = _card(box={"x0": 100, "y0": 50, "x1": 1200, "y1": 500}, game="Pokemon")
        parsed = reader.parse_cards(_response([card]), 1000, 1000)[0]
        self.assertEqual(parsed["box"], [0.1, 0.05, 1.0, 0.5])
        self.assertEqual(parsed["game"], "pokemon")

    def test_a_cut_off_or_refused_answer_is_an_error(self) -> None:
        for reason in ("max_tokens", "refusal", "schema_enforcement_failed"):
            with self.assertRaises(reader.AnthropicResponseError):
                reader.parse_cards(_response([_card()], stop_reason=reason), 100, 100)

    def test_every_schema_object_is_closed_and_lists_all_fields(self) -> None:
        item = reader.RESPONSE_SCHEMA["properties"]["cards"]["items"]
        for node in (reader.RESPONSE_SCHEMA, item, item["properties"]["box"]):
            self.assertIs(node["additionalProperties"], False)
            self.assertEqual(set(node["required"]), set(node["properties"]))


class RunTests(unittest.TestCase):
    def setUp(self) -> None:
        tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(tempdir.cleanup)
        self.folder = Path(tempdir.name)
        for name in ("a.png", "b.jpg"):
            Image.new("RGB", (560, 800), (30, 30, 30)).save(self.folder / name)
        self.requests: list[dict] = []

    def _run(self, client, **options):
        settings = {"models": [SONNET, OPUS], "labels": {}, "max_usd": 2.0, **options}
        return reader.run_eval(
            reader.list_photos(self.folder), client=client, baseline=lambda _image: {"cards": 3}, **settings
        )

    def _client(self, payload, *, timeout):  # noqa: ARG002
        self.requests.append(payload)
        return _response([_card()])

    def test_run_scores_totals_and_request_shape(self) -> None:
        result = self._run(self._client, labels={"a.png": [{"name": "Magikarp", "number": "203/193"}]})
        self.assertEqual([request["model"] for request in self.requests], [SONNET, OPUS] * 2)
        config = self.requests[0]["output_config"]
        self.assertEqual((config["effort"], config["format"]["type"]), ("medium", "json_schema"))
        self.assertEqual(result["totals"][SONNET]["cards"], 2)
        self.assertEqual(result["totals"][SONNET]["score"]["right"], 1)
        self.assertAlmostEqual(result["totals"][OPUS]["usd"], 2 * 0.014)
        self.assertEqual(result["totals"]["opencv"]["cards"], 6)
        self.assertFalse(result["stopped_by_budget"])

    def test_stops_before_a_call_that_could_pass_the_limit(self) -> None:
        worst = reader.worst_case_usd(SONNET, 560, 800)
        result = self._run(self._client, models=[SONNET], max_usd=worst + 0.001)
        self.assertEqual(len(self.requests), 1)
        self.assertTrue(result["stopped_by_budget"])
        self.assertLessEqual(result["counted_usd"], result["max_usd"])
        # The baseline still runs on the photos the models did not reach.
        self.assertEqual(result["photos"][1]["opencv"], {"cards": 3})

    def test_a_limit_below_one_call_makes_no_call(self) -> None:
        self.assertTrue(self._run(self._client, max_usd=0.0001)["stopped_by_budget"])
        self.assertEqual(self.requests, [])

    def test_a_timeout_counts_as_spent_and_a_rejection_does_not(self) -> None:
        def timeout(_payload, *, timeout):  # noqa: ARG001
            raise TimeoutError("timed out")

        def rejected(_payload, *, timeout):  # noqa: ARG001
            raise HTTPError("https://api.anthropic.com", 400, "Bad Request", {}, None)

        self.assertGreater(self._run(timeout, models=[SONNET])["counted_usd"], 0)
        result = self._run(rejected, models=[SONNET])
        self.assertEqual(result["counted_usd"], 0)
        self.assertEqual(result["totals"][SONNET]["errors"], 2)

    def test_outputs_hold_no_image_data_or_key(self) -> None:
        def leaky(payload, *, timeout):  # noqa: ARG001
            self.requests.append(payload)
            raise RuntimeError("bad key sk-test-secret")

        with patch.dict("os.environ", {"ANTHROPIC_API_KEY": "sk-test-secret"}):
            result = self._run(leaky)
        text = json.dumps(result) + reader.render_report(result)
        self.assertNotIn("sk-test-secret", text)
        image_data = self.requests[0]["messages"][0]["content"][0]["source"]["data"]
        self.assertNotIn(image_data[:40], text)

    def test_catalog_lookup_is_scoped_to_the_game(self) -> None:
        path = self.folder / "catalog.sqlite"
        connection = sqlite3.connect(path)
        connection.execute("CREATE TABLE cards (game TEXT, name TEXT, number TEXT)")
        connection.execute("INSERT INTO cards VALUES ('pokemon', 'Magikarp', '203/193')")
        connection.commit()
        connection.close()
        catalog = reader.Catalog(path)
        self.addCleanup(catalog.close)
        self.assertEqual(catalog.match(_card(number="203/193")), "exact")
        self.assertEqual(catalog.match(_card(number=None)), "name_only")
        self.assertEqual(catalog.match(_card(game="lorcana")), "none")
        result = self._run(self._client, catalog=catalog)
        self.assertEqual(result["totals"][SONNET]["catalog"], {"exact": 2, "name_only": 0, "none": 0})
        self.assertIn("Magikarp", reader.render_report(result))

    def test_production_reader_uses_the_servers_code_and_the_same_guard(self) -> None:
        from test_photo_card_reader import FakeClient, ai_card, events  # noqa: PLC0415

        clients: list[FakeClient] = []

        def factory() -> FakeClient:
            clients.append(FakeClient(events([ai_card("Magikarp", number="203/193", finish="reverse?")])))
            return clients[-1]

        labels = {"a.png": [{"name": "Magikarp", "number": "203/193"}]}
        result = self._run(
            self._client, models=[SONNET], labels=labels, effort="low", production_timeout=5.0, production_client=factory
        )
        self.assertEqual(self.requests, [])
        self.assertEqual(clients[0].requests[0]["output_config"]["effort"], "low")
        entry = result["photos"][0]["models"][SONNET]
        self.assertEqual((entry["outcome"], entry["usd"], entry["score"]["right"]), ("ok", 0.014, 1))
        self.assertEqual(entry["cards"][0]["finish"], "reverse?")
        self.assertIn("| reverse? |", reader.render_report(result))
        stopped = self._run(
            self._client, models=[SONNET], max_usd=0.01, production_timeout=5.0, production_client=factory
        )
        self.assertTrue(stopped["stopped_by_budget"])
        self.assertEqual(len(clients), 2)

    def test_dry_run_makes_no_call(self) -> None:
        printed = io.StringIO()
        with patch.object(reader, "anthropic_messages_request", side_effect=AssertionError("called")):
            with contextlib.redirect_stdout(printed):
                self.assertEqual(reader.main(["--photos", str(self.folder), "--dry-run"]), 0)
        self.assertIn("a.png: 560x800", printed.getvalue())
        self.assertIn("No API call was made", printed.getvalue())


if __name__ == "__main__":
    unittest.main()
