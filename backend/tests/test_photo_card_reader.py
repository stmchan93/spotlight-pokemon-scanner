"""The AI chat-photo reader (photo_card_reader.py) and how a crop's card is chosen from it
(photo_card_choice.py). Every client here is fake: nothing reaches Anthropic."""

from __future__ import annotations

import base64
import io
import json
import sys
import threading
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

import numpy as np
from PIL import Image

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for folder in (BACKEND_ROOT, BACKEND_ROOT / "tests", BACKEND_ROOT / "tools"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

import photo_card_choice as choice  # noqa: E402
import photo_card_reader as reader  # noqa: E402
import server as server_module  # noqa: E402
from catalog_tools import upsert_catalog_card  # noqa: E402
from raw_visual_index import RawVisualSearchMatch  # noqa: E402
from raw_visual_matcher import RawVisualMatcher  # noqa: E402
from server import SpotlightScanService  # noqa: E402
from test_binder_page_prepare import REPO_ROOT, BinderPageStoreTestCase  # noqa: E402
from test_photo_cards_prepare import _photo  # noqa: E402
from test_scan_two_phase_phase8 import catalog_card, raw_payload  # noqa: E402

SONNET = "claude-sonnet-5-6"
ON = {"PHOTO_AI_READER": "sonnet", "ANTHROPIC_API_KEY": "sk-test-secret"}
RESPONSE_KEYS = {"pageToken", "pocketCount", "emptyPocketIndexes", "cards", "expiresInSeconds"}


def ai_card(name: str | None = "Charizard ex", **extra) -> dict:
    return {
        "name": name, "english": None, "number": "223/197", "language": "en", "top": "up",
        "box": [40, 40, 240, 320], "confidence": 0.9, **extra,
    }


def wire(card):
    """The card as the model writes it: "ビードル | Weedle", lang, and sure as a percentage."""
    if not isinstance(card, dict):
        return card
    names = [name for name in (card["name"], card["english"]) if name is not None]
    return {
        "name": " | ".join(names) if names else None, "number": card["number"], "lang": card["language"],
        "top": card["top"], "box": card["box"], "finish": card.get("finish"), "sure": round(card["confidence"] * 100),
    }


def events(cards: list[dict], *, stop: str | None = "end_turn", tokens=(5000, 400), size: int = 7) -> list:
    text = json.dumps({"cards": [wire(card) for card in cards]}, ensure_ascii=False)
    out = [NS(type="message_start", message=NS(usage=NS(input_tokens=tokens[0])))]
    out += [
        NS(type="content_block_delta", delta=NS(type="text_delta", text=text[start:start + size]))
        for start in range(0, len(text), size)
    ]
    if stop:
        out.append(NS(type="message_delta", delta=NS(stop_reason=stop), usage=NS(output_tokens=tokens[1])))
    return out


class FakeClient:
    """client.messages.stream(...) over a list; an exception in it is raised, a number is a pause."""

    def __init__(self, items: list) -> None:
        self.items = items
        self.requests: list[dict] = []
        self.messages = self

    def stream(self, **request):
        self.requests.append(request)
        return self

    def __enter__(self):
        return self._play()

    def __exit__(self, *_args) -> None:
        return None

    def _play(self):
        for item in self.items:
            if isinstance(item, Exception):
                raise item
            if isinstance(item, (int, float)):
                time.sleep(item)
                continue
            yield item


class StatusError(Exception):
    status_code = 529


def read(items: list, *, seconds: float = 5.0) -> reader.ReadResult:
    settings = reader.ReaderSettings(SONNET)
    photo = np.zeros((1000, 760, 3), dtype=np.uint8)
    return reader.PhotoRead(
        photo, settings, deadline=time.monotonic() + seconds, client_factory=lambda: FakeClient(items)
    ).start().result()


class ReadTests(unittest.TestCase):
    def test_success_with_the_real_cost(self) -> None:
        result = read(events([ai_card(), ai_card("Mew")]))
        self.assertEqual((result.outcome, [card["name"] for card in result.cards]), ("ok", ["Charizard ex", "Mew"]))
        self.assertTrue(result.exact_cost)
        self.assertAlmostEqual(result.usd, (5000 * 2 + 400 * 10) / 1e6)
        self.assertEqual(result.cards[0]["box"], [0.0526, 0.04, 0.3158, 0.32])

    def test_finished_cards_survive_the_time_limit(self) -> None:
        full = events([ai_card(), ai_card("Mew"), ai_card("Pikachu")])
        started = time.monotonic()
        result = read([*full[: len(full) // 2], 3.0, *full[len(full) // 2:]], seconds=0.4)
        self.assertLess(time.monotonic() - started, 1.5)
        self.assertEqual((result.outcome, len(result.cards)), ("partial", 1))
        # No final count came: the reserved amount stays.
        self.assertFalse(result.exact_cost)
        self.assertGreater(result.usd, 0.03)

    def test_nothing_finished_is_a_timeout(self) -> None:
        self.assertEqual(read([2.0], seconds=0.2).outcome, "timeout")

    def test_a_rejected_call_is_free_and_a_dropped_one_is_not(self) -> None:
        rejected = read([StatusError("sk-test-secret")])
        self.assertEqual((rejected.outcome, rejected.usd, rejected.rejected), ("error", 0.0, True))
        self.assertEqual(rejected.error, "StatusError:529")  # never the message
        dropped = read([*events([ai_card()], stop=None), OSError("gone")])
        self.assertEqual((dropped.outcome, len(dropped.cards), dropped.rejected), ("partial", 1, False))
        self.assertGreater(dropped.usd, 0)

    def test_a_refusal_or_schema_failure_discards_the_answer(self) -> None:
        for stop in ("refusal", "schema_enforcement_failed"):
            result = read(events([ai_card()], stop=stop))
            self.assertEqual((result.outcome, result.cards, result.error), ("error", [], stop))
            self.assertTrue(result.exact_cost)

    def test_max_tokens_keeps_the_finished_cards(self) -> None:
        self.assertEqual(read(events([ai_card()], stop="max_tokens")).outcome, "partial")

    def test_bad_cards_are_skipped(self) -> None:
        bad = [
            ai_card(box=[1, 2, 3]), ai_card(box=[50, 50, 40, 300]), ai_card(box=None), ai_card(box=[0, 0, 3, 300]),
            "text", ai_card(number="unknown", language="Klingon", top="sideways", name="  "),
        ]
        (card,) = read(events(bad)).cards
        self.assertEqual([card[key] for key in ("name", "number", "language", "top")], [None] * 4)
        garbage = NS(type="content_block_delta", delta=NS(type="text_delta", text="sorry, no { cards ["))
        self.assertEqual(read([garbage]).outcome, "error")

    def test_the_short_form_keeps_every_value(self) -> None:
        cards = [
            ai_card("ビードル", english="Weedle", number="No.013", language="ja", confidence=0.95),
            ai_card("Mew", english="mew", number=None), ai_card(None, confidence=0.0),
        ]
        weedle, mew, nameless = read(events(cards)).cards
        self.assertEqual(
            [weedle[key] for key in ("name", "english", "number", "language", "top", "confidence")],
            ["ビードル", "Weedle", "No.013", "ja", "up", 0.95],
        )
        self.assertEqual((mew["name"], mew["english"], mew["number"]), ("Mew", None, None))
        self.assertEqual((nameless["name"], nameless["english"], nameless["confidence"]), (None, None, 0.0))
        self.assertEqual(reader._names(" | Weedle"), (None, "Weedle"))

    def test_card_backs_are_dropped(self) -> None:
        backs = ["Pokémon (card back)", "Unknown (card back showing)", "Pokémon", "POKEMON Trainer Deck A", "Card Back"]
        kept = ["Pokémon Catcher", "Pokémon Trainer's Mail", "Backpacker", "Mew"]
        result = read(events([ai_card(name) for name in [*backs, *kept]]))
        self.assertEqual([card["name"] for card in result.cards], kept)

    def test_cards_come_out_of_any_chunking(self) -> None:
        text = json.dumps({"cards": [{"name": 'a "}{" b'}, {"name": "c", "box": [1]}]}, indent=1)
        for size in (1, 2, 5, 1000):
            stream, out = reader.CardStream(), []
            for start in range(0, len(text), size):
                out += stream.feed(text[start:start + size])
            self.assertEqual([item["name"] for item in out], ['a "}{" b', "c"], size)

    def test_schema_is_closed_and_the_request_has_no_retired_settings(self) -> None:
        item = reader.RESPONSE_SCHEMA["properties"]["cards"]["items"]
        for node in (reader.RESPONSE_SCHEMA, item):
            self.assertIs(node["additionalProperties"], False)
            self.assertEqual(set(node["required"]), set(node["properties"]))
        request = reader.build_request(reader.ReaderSettings(SONNET), b"jpeg", 10, 10)
        self.assertEqual(set(request), {"model", "max_tokens", "output_config", "messages"})
        self.assertEqual(request["output_config"]["effort"], "low")

    def test_the_real_sdk_streams_into_it(self) -> None:
        try:
            import anthropic
            import httpx2
        except ImportError:
            self.skipTest("anthropic is not installed")
        text = json.dumps({"cards": [wire(ai_card()), wire(ai_card("Mew"))]})
        body = [
            {"type": "message_start", "message": {
                "id": "m", "type": "message", "role": "assistant", "model": SONNET, "content": [], "stop_reason": None,
                "stop_sequence": None, "usage": {"input_tokens": 100, "output_tokens": 1}}},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
            {"type": "ping"},
            *({"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text[i:i + 20]}}
              for i in range(0, len(text), 20)),
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None},
             "usage": {"output_tokens": 50}},
            {"type": "message_stop"},
        ]
        sse = "".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in body)
        sent: list = []

        def answer(request):
            sent.append(json.loads(request.content))
            return httpx2.Response(200, headers={"content-type": "text/event-stream"}, text=sse)

        def factory():
            return anthropic.Anthropic(
                api_key="test", max_retries=0,
                http_client=anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(answer)),
            )

        result = reader.PhotoRead(
            np.zeros((400, 300, 3), dtype=np.uint8), reader.ReaderSettings(SONNET),
            deadline=time.monotonic() + 10, client_factory=factory,
        ).start().result()
        self.assertEqual((result.outcome, result.error, len(result.cards)), ("ok", None, 2))
        self.assertAlmostEqual(result.usd, (100 * 2 + 50 * 10) / 1e6)
        self.assertTrue(sent[0]["stream"])


class SettingsTests(unittest.TestCase):
    def test_off_by_default_and_bad_values_are_safe(self) -> None:
        settings = reader.ReaderSettings.from_env({})
        self.assertEqual(
            (settings.model, settings.timeout_seconds, settings.daily_cap_usd, settings.user_daily_limit, settings.effort),
            (None, 12.0, 1.0, 3, "low"),
        )
        bad = {"PHOTO_AI_READER": "gpt", "PHOTO_AI_TIMEOUT_SECONDS": "60", "PHOTO_AI_DAILY_CAP_USD": "nan",
               "PHOTO_AI_USER_DAILY_LIMIT": "x", "PHOTO_AI_EFFORT": "ultra"}
        self.assertEqual(reader.ReaderSettings.from_env(bad), settings)
        self.assertEqual(reader.ReaderSettings.from_env({"PHOTO_AI_READER": "Opus"}).model, "claude-opus-5-6")
        self.assertEqual(reader.ReaderSettings.from_env({"PHOTO_AI_DAILY_CAP_USD": "0"}).daily_cap_usd, 0)


class CropTests(unittest.TestCase):
    def test_one_turn_when_the_top_is_known_else_two(self) -> None:
        tall, wide, square = [0, 0, 0.5, 0.7], [0, 0, 0.7, 0.5], [0, 0, 0.5, 0.5]
        for top, box, turns in (
            ("up", tall, (0,)), ("down", tall, (2,)), ("right", wide, (1,)), ("left", wide, (3,)),
            (None, tall, (0, 2)), (None, wide, (1, 3)), (None, square, (0, 2)), ("left", square, (3,)),
            ("up", wide, (1, 3)), ("left", tall, (0, 2)),  # contradicts the box: not trusted
        ):
            self.assertEqual(reader.card_turns({"top": top, "box": box}, 1000, 1000), turns, (top, box))

    def test_the_limit_keeps_readable_cards_in_reading_order(self) -> None:
        cards = [
            {"name": None if index == 0 else f"c{index}", "confidence": 0.1 if index == 1 else 0.9,
             "box": [(index % 4) * 0.2, (index // 4) * 0.1, (index % 4) * 0.2 + 0.1, (index // 4) * 0.1 + 0.09]}
            for index in range(32)
        ]
        self.assertEqual([card["name"] for card in reader.pick_cards(cards, 1000, 1000)], [f"c{i}" for i in range(2, 32)])
        self.assertEqual(reader.pick_cards([], 10, 10), [])


class MissedBoxesTests(unittest.TestCase):
    # Three 200x280 cards read in a 1000x1000 photo.
    READ = [[0.0, 0.0, 0.2, 0.28], [0.25, 0.0, 0.45, 0.28], [0.5, 0.0, 0.7, 0.28]]

    def missed(self, *boxes, read=None) -> list[int]:
        found = [box if isinstance(box, tuple) else (box, False) for box in boxes]
        return reader.missed_boxes(self.READ if read is None else read, found, 1000, 1000)

    def test_only_card_sized_boxes_on_no_read_card(self) -> None:
        same, edge_touch = [0.01, 0.01, 0.21, 0.29], [0.68, 0.0, 0.88, 0.28]
        free, sideways = [0.0, 0.4, 0.2, 0.68], [0.3, 0.4, 0.58, 0.6]
        art_window, panel = [0.7, 0.5, 0.87, 0.63], [0.0, 0.7, 0.9, 1.0]
        self.assertEqual(self.missed(same, edge_touch, free, sideways, art_window, panel), [1, 2, 3])

    def test_an_artwork_window_inside_a_read_card_is_not_added(self) -> None:
        self.assertEqual(self.missed([0.02, 0.04, 0.17, 0.25]), [])

    def test_seen_edges_come_before_guessed_cells(self) -> None:
        free, on_it = [0.0, 0.4, 0.2, 0.68], [0.05, 0.42, 0.25, 0.7]
        self.assertEqual(self.missed((on_it, True), (free, False)), [1])

    def test_with_little_room_the_cells_below_come_first(self) -> None:
        # Cut off in the third row: cells beside the rows already read are likely empty.
        def cell(column: int, row: int) -> list[float]:
            return [column * 0.1, row * 0.1, column * 0.1 + 0.07, row * 0.1 + 0.095]

        read_boxes = [cell(column, row) for row in range(3) for column in range(9)]
        found = [(cell(9, 0), True), (cell(9, 3), True), *((cell(column, 3), True) for column in range(5))]
        self.assertEqual(self.missed(*found, read=read_boxes), [2, 3, 4])

    def test_never_more_than_the_card_limit(self) -> None:
        grid = [[x * 0.1, y * 0.1, x * 0.1 + 0.07, y * 0.1 + 0.095] for y in range(10) for x in range(10)]
        self.assertEqual(len(self.missed(*grid[28:], read=grid[:28])), 2)
        self.assertEqual(self.missed(*grid[30:], read=grid[:30]), [])
        self.assertEqual(self.missed(*grid, read=[]), [])


def entry(card_id: str, name: str, number: str = "1/10", language: str = "English", **extra) -> dict:
    return {"providerCardId": card_id, "name": name, "collectorNumber": number, "language": language, **extra}


def match(card_id: str, score: float, **fields) -> RawVisualSearchMatch:
    return RawVisualSearchMatch(0, score, entry(card_id, fields.pop("name", "Pikachu"), **fields))


class ChoiceTests(unittest.TestCase):
    def choose(self, scanner: list, named: list, *, name_match: str = "exact", limit: int = 30, related=(), card_back=False,
               **card) -> choice.Choice:
        return choice.choose(
            scanner, named, name_match=name_match, known_ids={choice.match_id(item) for item in named},
            read={"language": "en", "number": None, "confidence": 0.9, "cardWidth": 200, **card},
            is_japanese=SpotlightScanService._candidate_is_japanese, limit=limit, related=related, card_back=card_back,
        )

    def test_confirmed_needs_every_condition(self) -> None:
        a, b = match("a", 0.70), match("b", 0.60)
        other = match("z", 0.8, name="Mew")
        for reason, result in (
            ("agree", self.choose([a, b], [a, b])),
            ("low_score", self.choose([match("a", 0.54)], [match("a", 0.54)])),
            ("small_card", self.choose([a, b], [a, b], cardWidth=109)),
            ("printing_close", self.choose([a, match("b", 0.63)], [a, match("b", 0.63)])),
            ("disagree", self.choose([other, a], [a, b])),
            ("species_only", self.choose([a, b], [a, b], name_match="species")),
            ("language_unknown", self.choose([a, b], [a, b], language=None)),
            ("language_not_in_catalog", self.choose([a, b], [a, b], language="ja")),
        ):
            self.assertEqual((result.reason, result.outcome), (reason, "confirmed" if reason == "agree" else "ask"))
            self.assertEqual(choice.match_id(result.matches[0]), "a")

    def test_no_usable_name(self) -> None:
        self.assertEqual(self.choose([match("a", 0.54)], []).outcome, "unreadable")
        self.assertEqual(self.choose([], []).outcome, "unreadable")
        kept = self.choose([match("a", 0.56), match("b", 0.5)], [])
        self.assertEqual((kept.outcome, [choice.match_id(item) for item in kept.matches]), ("ask", ["a", "b"]))
        # A weak scanner with a name in the catalog still has something to show.
        self.assertEqual(self.choose([match("z", 0.3)], [match("a", 0.2)]).outcome, "ask")

    def test_language_comes_before_the_score(self) -> None:
        english, japanese = match("en", 0.8), match("jp", 0.6, language="Japanese")
        result = self.choose([english, japanese], [english, japanese], language="ja")
        self.assertEqual([choice.match_id(item) for item in result.matches], ["jp", "en"])
        self.assertEqual(result.outcome, "ask")
        self.assertEqual(self.choose([japanese, english], [japanese, english], language="ja").outcome, "confirmed")

    def test_a_clear_number_settles_the_printing(self) -> None:
        a, b = match("a", 0.70, number="001/010"), match("b", 0.68, number="2/10")
        result = self.choose([a, b], [a, b], number="002/010")
        self.assertEqual((choice.match_id(result.matches[0]), result.number_used), ("b", True))
        for unsure in ({"number": "9/10"}, {"number": "2/10", "confidence": 0.5}):
            self.assertEqual(choice.match_id(self.choose([a, b], [a, b], **unsure).matches[0]), "a")
        twin = match("c", 0.5, number="2/10")
        self.assertFalse(self.choose([a, b], [a, b, twin], number="2/10").number_used)

    def test_a_number_needs_the_same_total(self) -> None:
        for read_number, catalog, same in (
            ("104/103", "104/103", True), ("4/102", "004/102", True), ("134/132", "134/086", False),
            ("4/102", "4", False), ("199", "199/165", True), ("SWSH051", "swsh051", True), ("TG12/TG30", "TG12/TG30", True),
            ("No.013", "No.013", False), ("#13", "13/102", False), ("13", "No.013", False), (None, "1/2", False),
        ):
            self.assertIs(choice.number_settles(read_number, catalog), same, (read_number, catalog))

    def test_a_misread_number_is_ignored(self) -> None:
        # Masquerain 104/103 read as 134/132.
        right, other = match("me6-104", 0.70, number="104/103"), match("sv4-2", 0.55, number="002/182")
        for wrong in ("134/132", "104/132"):
            result = self.choose([right, other], [right, other], number=wrong)
            self.assertEqual((choice.match_id(result.matches[0]), result.number_used), ("me6-104", False))
        # It happens to be another printing's number, but the picture is clearly not that one.
        far = match("far", 0.57, number="134/132")
        result = self.choose([right, far], [right, far], number="134/132")
        self.assertEqual((choice.match_id(result.matches[0]), result.number_used), ("me6-104", False))
        near = match("near", 0.60, number="134/132")
        result = self.choose([right, near], [right, near], number="134/132")
        self.assertEqual((choice.match_id(result.matches[0]), result.number_used, result.outcome), ("near", True, "ask"))

    def test_a_pokedex_number_ranks_but_never_settles(self) -> None:
        def ja(card_id: str, score: float, number: str):
            return match(card_id, score, number=number, language="Japanese")

        modern, first, second = ja("sv", 0.66, "023/190"), ja("base1_ja", 0.62, "No.086"), ja("vnd2_ja", 0.60, "No.086")
        everything = [modern, first, second]
        result = self.choose(everything, everything, number="No.086", language="ja")
        self.assertEqual([choice.match_id(item) for item in result.matches], ["base1_ja", "vnd2_ja", "sv"])
        self.assertEqual((result.number_used, result.outcome), (False, "ask"))
        # The only old printing in the catalog is still not settled by it.
        self.assertEqual(self.choose([modern, first], [modern, first], number="No.086", language="ja").outcome, "ask")
        # The four digits on a modern card, an old number the catalog lacks, and a far worse picture change nothing.
        for number, cards in (
            ("NO. 0086", everything), ("No.087", everything), ("No.086", [ja("sv", 0.80, "023/190"), second]),
        ):
            self.assertEqual(choice.match_id(self.choose(cards, cards, number=number, language="ja").matches[0]), "sv")
        # Read without its No.: it must not pick the card numbered 86 of another set.
        neo = ja("neo", 0.60, "86/111")
        self.assertFalse(self.choose([first, neo], [first, neo], number="086", language="ja").number_used)
        # The scanner can still confirm on its own.
        clear = ja("base1_ja", 0.80, "No.086")
        self.assertEqual(self.choose([clear, modern], [clear, modern], number="No.086", language="ja").outcome, "confirmed")

    def test_a_related_name_goes_first_only_when_clearly_better(self) -> None:
        alolan, meowth = match("alolan", 0.45, name="Alolan Meowth"), match("meowth", 0.70, name="Meowth")
        result = self.choose([meowth], [alolan], related=[meowth])
        self.assertEqual([choice.match_id(item) for item in result.matches], ["meowth", "alolan"])
        self.assertEqual((result.outcome, result.reason), ("ask", "related_name"))
        close = match("meowth", 0.50, name="Meowth")
        result = self.choose([alolan, close], [alolan], related=[close])
        self.assertEqual((choice.match_id(result.matches[0]), result.outcome), ("alolan", "ask"))
        # Even when everything else agrees.
        sure = match("alolan", 0.8)
        self.assertEqual(self.choose([sure], [sure], related=[close]).reason, "related_name")
        # Behind many printings of the name read, it is still among the ten shown.
        many = [match(f"p{index}", 0.5 - index / 100) for index in range(20)]
        shown = self.choose([many[0]], many, related=[close, meowth]).matches[:10]
        self.assertIn("meowth", [choice.match_id(item) for item in shown])

    def test_a_card_back_is_unreadable_whatever_the_score(self) -> None:
        result = self.choose([match("a", 0.6)], [], card_back=True)
        self.assertEqual((result.outcome, result.reason), ("unreadable", "card_back"))
        self.assertEqual(self.choose([match("a", 0.6)], [], card_back=False).outcome, "ask")

    def test_a_card_back_is_told_by_the_pictureless_catalog_cards(self) -> None:
        index = NS(
            matrix=np.array([[1, 0], [0, 1]], dtype=np.float32), entries=[entry("face", "Mew"), entry("mcd14-1", "Muk")],
            denylist_ids=frozenset({"mcd14-1"}),
        )
        back, face = np.array([0.45, 0.62], dtype=np.float32), np.array([0.7, 0.4], dtype=np.float32)
        self.assertTrue(choice.looks_like_card_back(index, back, 0.45))
        self.assertFalse(choice.looks_like_card_back(index, back, 0.65))
        self.assertFalse(choice.looks_like_card_back(index, face, 0.3))
        index.denylist_ids = frozenset()
        self.assertFalse(choice.looks_like_card_back(index, back, 0.45))

    def test_the_scanners_own_first_stays_within_the_ten_shown(self) -> None:
        named = [match(f"p{index}", 0.5 - index / 100) for index in range(40)]
        result = self.choose([match("mew", 0.6, name="Mew")], named)
        self.assertEqual(choice.match_id(result.matches[choice.NAMED_FIRST]), "mew")
        self.assertEqual(len(result.matches), 30)

    def test_species_is_tried_when_the_full_name_is_missing(self) -> None:
        entries = [
            entry("a", "Crobat"), entry("b", "Team Rocket's Crobat ex"), entry("c", "Mew", titleAliases=["ミュウ"]),
        ]
        lookup = choice.NameLookup.build(entries)
        self.assertEqual(choice.named_rows(lookup, entries, ["Crobat ex"]), ("species", [1], []))
        self.assertEqual(choice.named_rows(lookup, entries, ["Dark Crobat"]), ("species", [0, 1], []))
        self.assertEqual(choice.named_rows(lookup, entries, ["Crobat"]), ("exact", [0], [0]))
        self.assertEqual(choice.named_rows(lookup, entries, ["ミュウ"]), ("exact", [2], [2]))
        self.assertEqual(choice.named_rows(lookup, entries, ["Nobody"]), ("none", [], []))
        # An older "Crobat ex" exists too: the owner's card is still scored.
        entries.append(entry("d", "Crobat ex"))
        lookup = choice.NameLookup.build(entries)
        self.assertEqual(choice.named_rows(lookup, entries, ["Crobat ex"]), ("exact", [1, 3], [3]))
        self.assertEqual(choice.related_rows(lookup, ["Crobat ex"], [1, 3]), [0])

    def test_related_names_seen_in_real_reads(self) -> None:
        for read_name, right in (
            ("Alolan Meowth", "Meowth"), ("Emolga", "Emolga-EX"), ("Dragonite ex", "Mega Dragonite ex"),
            ("Galarian Yveltal V", "Yveltal-EX"),
        ):
            entries = [entry("read", read_name), entry("right", right), entry("other", "Mew")]
            lookup = choice.NameLookup.build(entries)
            self.assertEqual(choice.related_rows(lookup, [read_name], [0]), [1], read_name)

    def test_lookup_is_rebuilt_after_a_reload(self) -> None:
        class Index:
            entries = [entry("a", "Mew")]
            generation = 1

        index = Index()
        self.assertIs(choice.lookup_for(index), choice.lookup_for(index))
        index.entries, index.generation = [entry("b", "Muk")], 2
        self.assertEqual(choice.lookup_for(index).rows(["Muk"])[0], [0])


class MatchRowsTests(unittest.TestCase):
    def test_scores_only_those_rows_with_the_language(self) -> None:
        matcher = object.__new__(RawVisualMatcher)
        vectors = np.array([[1, 0], [0.8, 0.6], [0.8, 0.6], [0.6, 0.8]], dtype=np.float32)
        entries = [
            entry("top", "Mew"), entry("en", "Muk"), entry("jp", "Muk", language="Japanese"), entry("back", "Muk"),
        ]
        index = NS(matrix=vectors, entries=entries, denylist_ids=frozenset({"back"}))
        matcher.index_for_game = lambda _game: index
        matcher.alt_reference_penalty, matcher.language_bonus, matcher.language_penalty = 0.0, 0.03, 0.05
        matcher.user_photo_rerank_enabled = False
        prepared = NS(base_embedding=np.array([1, 0], dtype=np.float32))
        found = matcher.match_rows({}, [1, 2, 3, 99], prepared=prepared, language="Japanese")
        self.assertEqual([item.entry["providerCardId"] for item in found], ["jp", "en"])
        self.assertAlmostEqual(found[0].similarity, 0.83, places=5)
        self.assertAlmostEqual(found[1].similarity, 0.75, places=5)
        self.assertEqual(matcher.match_rows({}, [3], prepared=prepared), [])


class NamedMatcher:
    """Fixed scores per card; records what it was asked."""

    def __init__(self, scores: dict[str, float], entries: list[dict]) -> None:
        self.scores = scores
        self.index = NS(entries=entries, generation=1)
        self.calls: list[str] = []
        self.languages: list[str | None] = []

    @staticmethod
    def game_for_payload(_payload) -> str:
        return "pokemon"

    def index_for_game(self, _game):
        return self.index_object

    @property
    def index_object(self):
        if not hasattr(self, "_index"):
            self._index = type("Index", (), {"entries": self.index.entries, "generation": 1})()
        return self._index

    def _ranked(self, rows) -> list[RawVisualSearchMatch]:
        entries = self.index.entries
        found = [RawVisualSearchMatch(row, self.scores[entries[row]["providerCardId"]], dict(entries[row])) for row in rows]
        return sorted(found, key=lambda item: -item.similarity)

    def prepare_queries_batch(self, payloads):
        self.calls.append("prepare")
        return ["embedded" for _ in payloads], {}

    def match_payload(self, _payload, *, top_k=10, prepared=None, **_kwargs):
        self.calls.append(f"match:{prepared}")
        return self._ranked(range(len(self.index.entries)))[:2], {"timings": {}}

    def match_rows(self, _payload, rows, *, prepared, language=None):
        self.calls.append(f"rows:{prepared}")
        self.languages.append(language)
        return self._ranked(rows)


def _other_photo(shade: int) -> bytes:
    """The usual photo with one corner recoloured: another file, the same cards."""
    with Image.open(io.BytesIO(_photo())) as image:
        image = image.convert("RGB")
        image.paste((40 * shade, 90, 200), (0, 0, 16, 16))
        out = io.BytesIO()
        image.save(out, format="JPEG")
    return out.getvalue()


class ServerCase(BinderPageStoreTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.logs: list[dict] = []
        for patcher in (
            patch.object(SpotlightScanService, "_emit_structured_log", lambda _self, payload: self.logs.append(payload)),
            patch.dict("os.environ", ON),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.clients: list[FakeClient] = []

    def answer(self, items: list) -> None:
        def factory() -> FakeClient:
            self.clients.append(FakeClient(items))
            return self.clients[-1]

        self.service.photo_ai_client_factory = factory

    def prepare(self, jpeg: bytes | None = None, *, reuse: bool = False) -> dict:
        if not reuse:  # tests send one photo with many answers
            self.service._recent_photo_reads = reader.RecentReads()
        response = self.service.prepare_binder_page(
            {"detectCards": True, "pageImage": {"jpegBase64": base64.b64encode(jpeg or _photo()).decode("ascii")}}
        )
        for thread in threading.enumerate():
            if thread.name == "photo-ai-read":
                thread.join(10)
        return response

    def log(self) -> dict:
        return [entry for entry in self.logs if entry["event"] == "photo_cards_prepare"][-1]

    def ledger(self) -> list[tuple]:
        return [tuple(row) for row in self.service.connection.execute(
            "SELECT model, owner_user_id, calls, ROUND(usd, 6) FROM assistant_photo_reads"
        )]


class PrepareTests(ServerCase):
    def test_ai_cards_in_the_same_response_shape(self) -> None:
        with patch.dict("os.environ", {"PHOTO_AI_READER": "off"}):
            before = self.prepare()
        self.answer(events([ai_card(), ai_card("Mew", box=[270, 40, 470, 320], top=None)]))
        response = self.prepare()
        self.assertEqual(set(response), RESPONSE_KEYS)
        self.assertEqual(set(response), set(before))
        self.assertEqual([set(card) for card in response["cards"]], [set(before["cards"][0])] * 2)
        self.assertEqual([card["pocketIndexes"] for card in response["cards"]], [[0], [1, 2]])
        self.assertEqual(response["pocketCount"], 3)
        self.assertEqual((response["emptyPocketIndexes"], response["cards"][0]["inferred"]), ([], False))
        for pocket in server_module._binder_page_store[response["pageToken"]]["pockets"]:
            with Image.open(io.BytesIO(pocket)) as decoded:
                self.assertEqual(decoded.size, (630, 880))
        # Read and paid for, but not one of the user's photos until it is sent.
        self.assertEqual(self.ledger(), [(SONNET, self.service._current_owner_user_id(), 0, 0.014)])
        self.assertEqual((self.log()["source"], self.log()["aiOutcome"], self.log()["aiUsd"]), ("ai", "ok", 0.014))

    def test_a_turned_card_is_cut_upright(self) -> None:
        photo = np.full((800, 1000, 3), 30, dtype=np.uint8)
        photo[100:300, 100:380] = 90
        photo[100:300, 340:380] = 250  # lies on its side, top edge to the right
        photo[400:680, 100:300] = 90
        photo[640:680, 100:300] = 250  # upside down
        out = io.BytesIO()
        Image.fromarray(photo).save(out, format="PNG")
        self.answer(events([ai_card(box=[100, 100, 380, 300], top="right"), ai_card(box=[100, 400, 300, 680], top="down")]))
        response = self.prepare(out.getvalue())
        self.assertEqual(response["pocketCount"], 2)
        for pocket in server_module._binder_page_store[response["pageToken"]]["pockets"]:
            pixels = np.asarray(Image.open(io.BytesIO(pocket)).convert("L"))
            self.assertGreater(pixels[10:90].mean(), 230)
            self.assertLess(pixels[200:].mean(), 110)

    def test_a_cut_off_read_is_filled_up_by_the_finder(self) -> None:
        # Two of the nine cards were read before the connection dropped.
        two = [ai_card(), ai_card("Mew", box=[270, 40, 470, 320])]
        self.answer([*events(two, stop=None), OSError("gone")])
        response = self.prepare()
        self.assertEqual(len(response["cards"]), 9)
        self.assertEqual((self.log()["aiOutcome"], self.log()["source"], self.log()["finderAddedCount"]), ("partial", "ai", 7))
        stored = server_module._binder_page_store[response["pageToken"]]
        kinds = [
            (index < len(stored["readers"]), stored["needs_confident_match"][index])
            for card in response["cards"] for index in card["pocketIndexes"]
        ]
        # In reading order; an added card needs a confident match to be shown.
        self.assertEqual(kinds, [(True, False)] * 2 + [(False, True)] * 7)

    def test_a_complete_read_is_never_filled_up(self) -> None:
        self.answer(events([ai_card(), ai_card("Mew", box=[270, 40, 470, 320])]))
        self.assertEqual(len(self.prepare()["cards"]), 2)
        self.assertEqual((self.log()["finderCardCount"], self.log()["finderAddedCount"]), (9, 0))

    def test_a_filled_up_photo_stays_within_the_crop_limit(self) -> None:
        # Sideways cards take two crops each: 30 cards are 60 crops.
        from photo_card_detector import PhotoCard  # noqa: PLC0415

        def quad(index: int) -> np.ndarray:
            x, y = 10 + (index % 8) * 92, 10 + (index // 8) * 70
            return np.array([[x, y], [x + 84, y], [x + 84, y + 60], [x, y + 60]], dtype=np.float32)

        read_cards = [ai_card(f"c{i}", top=None, box=[int(v) for v in (*quad(i)[0], *quad(i)[2])]) for i in range(5)]
        self.answer([*events(read_cards, stop=None), OSError("gone")])
        with patch("photo_card_detector.find_photo_cards", return_value=[PhotoCard(quad(i), False, True) for i in range(40)]):
            response = self.prepare()
        self.assertEqual((len(response["cards"]), response["pocketCount"]), (30, server_module.PHOTO_CARDS_MAX_POCKETS))

    def test_every_reason_to_use_the_finder(self) -> None:
        self.answer(events([ai_card()]))
        for reason, env in (
            ("off", {"PHOTO_AI_READER": "off"}), ("missing_key", {"ANTHROPIC_API_KEY": ""}),
            ("daily_cap", {"PHOTO_AI_DAILY_CAP_USD": "0.01"}), ("user_limit", {"PHOTO_AI_USER_DAILY_LIMIT": "0"}),
        ):
            with patch.dict("os.environ", env):
                self.assertEqual(len(self.prepare()["cards"]), 9, reason)
            self.assertEqual((self.log()["source"], self.log()["fallbackReason"]), ("finder", reason))
        self.assertEqual((self.clients, self.ledger()), ([], []))
        for reason, items in (
            ("no_cards", events([])), ("error", [StatusError("no")]), ("error", events([ai_card()], stop="refusal")),
        ):
            self.answer(items)
            self.assertEqual(len(self.prepare()["cards"]), 9, reason)
            self.assertEqual(self.log()["fallbackReason"], reason)
        # Two were billed; none delivered a card, so none counts for the user.
        self.assertEqual(self.ledger()[0][2:], (0, 0.028))

    def test_a_missing_ledger_table_means_no_call(self) -> None:
        self.service.connection.execute("DROP TABLE assistant_photo_reads")
        self.service.connection.commit()
        self.answer(events([ai_card()]))
        self.assertEqual(len(self.prepare()["cards"]), 9)
        self.assertEqual((self.log()["fallbackReason"], self.clients), ("ledger_unavailable", []))

    def test_a_stuck_call_is_left_behind_at_the_limit(self) -> None:
        self.answer([3.0])
        with patch.dict("os.environ", {"PHOTO_AI_TIMEOUT_SECONDS": "1"}):
            started = time.monotonic()
            response = self.service.prepare_binder_page(
                {"detectCards": True, "pageImage": {"jpegBase64": base64.b64encode(_photo()).decode("ascii")}}
            )
        self.assertLess(time.monotonic() - started, 2.5)
        self.assertEqual((len(response["cards"]), self.log()["fallbackReason"]), (9, "timeout"))
        self.assertEqual(self.ledger()[0][2], 0)
        self.assertGreater(self.ledger()[0][3], 0.03)
        for thread in threading.enumerate():
            if thread.name == "photo-ai-read":
                thread.join(10)

    def test_nothing_read_is_logged(self) -> None:
        self.answer(events([ai_card("Charizard ex")]))
        self.prepare()
        text = json.dumps(self.logs)
        for secret in ("Charizard", "223/197", "sk-test-secret", self.service._current_owner_user_id()):
            self.assertNotIn(secret, text)


class SentPhotoTests(ServerCase):
    """A photo counts for its owner when it is sent, not when it is attached (prod 2026-12-30:
    three reads were gone before the first question)."""

    def setUp(self) -> None:
        super().setUp()
        self.owner = self.service._current_owner_user_id()

    def calls(self) -> int:
        return sum(row[2] for row in self.ledger())

    def send(self) -> bool:
        return reader.mark_sent(self.service.connection, self.owner)

    def test_counts_once_when_sent(self) -> None:
        self.answer(events([ai_card()]))
        self.prepare()
        self.assertEqual(self.calls(), 0)
        self.assertEqual([self.send(), self.send()], [True, False])
        self.assertEqual(self.calls(), 1)

    def test_unsent_photos_leave_the_daily_reads_alone(self) -> None:
        self.answer(events([ai_card()]))
        for shade in range(4):
            self.prepare(_other_photo(shade))
        self.assertEqual((self.log()["source"], self.calls()), ("ai", 0))
        self.assertTrue(self.send())
        self.assertEqual(self.calls(), 1)

    def test_same_photo_again_is_free_and_counts_once(self) -> None:
        self.answer(events([ai_card()]))
        first = self.prepare(reuse=True)
        self.assertTrue(self.send())
        again = self.prepare(reuse=True)
        self.assertEqual(again["cards"], first["cards"])
        self.assertEqual((len(self.clients), self.log()["source"], self.log()["aiUsd"]), (1, "ai", 0.0))
        self.assertFalse(self.send())
        self.assertEqual(self.ledger(), [(SONNET, self.owner, 1, 0.014)])

    def test_a_read_that_found_nothing_never_counts(self) -> None:
        self.answer(events([]))
        self.prepare()
        self.assertFalse(self.send())
        self.assertEqual(self.calls(), 0)

    def test_a_photo_past_the_limit_does_not_count_the_one_before(self) -> None:
        self.answer(events([ai_card()]))
        self.prepare()
        with patch.dict("os.environ", {"PHOTO_AI_USER_DAILY_LIMIT": "0"}):
            self.prepare(_other_photo(1))
        self.assertFalse(self.send())

    def test_attaching_has_its_own_limit(self) -> None:
        settings = reader.ReaderSettings(SONNET, user_daily_limit=3)
        reasons = [
            reader.reserve(self.database_path, "u", settings, 0.001, photo_hash=str(index))[1] for index in range(10)
        ]
        self.assertEqual(reasons, [None] * 9 + ["attach_limit"])
        self.assertIn("a lot of photos", reader.limit_message(self.service.connection, "u"))

    def test_only_a_hash_and_a_count_are_stored(self) -> None:
        self.answer(events([ai_card("Charizard ex")]))
        self.prepare()
        rows = [dict(row) for row in self.service.connection.execute("SELECT * FROM assistant_photo_attachments")]
        self.assertEqual([row["card_count"] for row in rows], [1])
        self.assertNotIn("Charizard", json.dumps(rows))
        self.assertIn(
            ("assistant_photo_attachments", "owner_user_id = :owner"),
            SpotlightScanService._ACCOUNT_DELETION_TABLE_PREDICATES,
        )


class LedgerTests(ServerCase):
    def test_concurrent_reservations_stop_at_the_cap(self) -> None:
        settings = reader.ReaderSettings(SONNET, daily_cap_usd=0.25, user_daily_limit=100)
        got: list = []
        barrier = threading.Barrier(12)

        def run(index: int) -> None:
            barrier.wait()
            got.append(reader.reserve(self.database_path, f"user-{index % 3}", settings, 0.05))

        threads = [threading.Thread(target=run, args=(index,)) for index in range(12)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(sum(1 for reservation, _ in got if reservation), 5)
        self.assertEqual({reason for reservation, reason in got if not reservation}, {"daily_cap"})
        self.assertAlmostEqual(sum(row[3] for row in self.ledger()), 0.25)

    def test_the_user_limit_counts_every_model_and_resets_next_day(self) -> None:
        def reserve(model: str, day: int, owner: str = "u"):
            return reader.reserve(
                self.database_path, owner, reader.ReaderSettings(model, user_daily_limit=2), 0.01,
                now=datetime(2026, 12, day, tzinfo=timezone.utc),
            )[1]

        self.assertEqual([reserve(SONNET, 1), reserve("claude-opus-5-6", 1), reserve(SONNET, 1)], [None, None, "user_limit"])
        self.assertIsNone(reserve(SONNET, 1, "other"))
        self.assertIsNone(reserve(SONNET, 2))

    def test_free_and_pro_allowances_behind_the_paywall(self) -> None:
        import pro_entitlements

        connection = self.service.connection
        settings = reader.ReaderSettings(model="claude-sonnet-5-6", pro_monthly_limit=2, daily_cap_usd=0.05)
        for owner in ("free-user", "pro-user"):
            pro_entitlements.set_paywall_tester(connection, owner, enabled=True)
        pro_entitlements.grant(connection, "pro-user", days=None)

        def ask(owner: str, day: int = 10):
            return reader.reserve(self.service.database_path, owner, settings, 0.02,
                                  now=datetime(2026, 12, day, tzinfo=timezone.utc))[1]

        self.assertEqual([ask("free-user"), ask("free-user")], [None, "user_limit"])
        self.assertEqual([ask("pro-user", 10), ask("pro-user", 11), ask("pro-user", 12)], [None, None, "month_limit"])
        self.assertIsNone(ask("free-user", 11))
        # Pro's spending never uses up the shared cap: 0.02 + 0.02 fits under 0.05 beside it.
        self.assertIsNone(ask("someone-else", 11))

    def test_a_refusal_is_remembered_until_a_photo_is_read(self) -> None:
        def limits() -> list[tuple]:
            return [tuple(row) for row in self.service.connection.execute(
                "SELECT owner_user_id, reason FROM assistant_photo_limits"
            )]

        reader.reserve(self.database_path, "u", reader.ReaderSettings(SONNET, daily_cap_usd=0.001), 0.01)
        self.assertEqual(limits(), [("u", "daily_cap")])
        self.assertIsNotNone(reader.reserve(self.database_path, "u", reader.ReaderSettings(SONNET), 0.01)[0])
        self.assertEqual(limits(), [])
        self.assertAlmostEqual(reader.usd_today(self.database_path), 0.01)

    def test_each_photo_is_one_cost_event(self) -> None:
        sent: list = []
        with patch.dict("os.environ", {"ASSISTANT_POSTHOG_API_KEY": "k"}), patch(
            "mcp_server.assistant.analytics.TurnAnalytics.capture_from_thread",
            lambda _self, owner, properties, event: sent.append((event, properties)),
        ):
            self.answer(events([ai_card()]))
            self.prepare()
            with patch.dict("os.environ", {"PHOTO_AI_USER_DAILY_LIMIT": "0"}):
                self.prepare()
        self.assertEqual([(event, item["outcome"], item["cost_usd"]) for event, item in sent],
                         [("assistant_photo_read", "ok", 0.014), ("assistant_photo_read", "user_limit", 0.0)])
        self.assertEqual((sent[0][1]["day_cost_usd"], sent[0][1]["daily_cap_usd"]), (0.014, 1.0))
        self.assertNotIn("Charizard", json.dumps(sent))

    def test_settling_a_deleted_account_adds_no_row(self) -> None:
        reservation, _ = reader.reserve(self.database_path, "gone", reader.ReaderSettings(SONNET), 0.05)
        self.service.connection.execute("DELETE FROM assistant_photo_reads")
        self.service.connection.commit()
        self.assertTrue(reader.settle(self.database_path, reservation, 0.02))
        self.assertEqual(self.ledger(), [])

    def test_account_deletion_covers_the_table(self) -> None:
        self.assertIn(
            ("assistant_photo_reads", "owner_user_id = :owner"), SpotlightScanService._ACCOUNT_DELETION_TABLE_PREDICATES
        )


class ScanTests(ServerCase):
    def setUp(self) -> None:
        super().setUp()
        cards = (
            ("obf-223", "Charizard ex", "223/197", 42.0), ("mew-199", "Charizard ex", "199/165", 90.0),
            ("sv1-1", "Mew ex", "1/198", 3.0),
        )
        for card_id, name, number, price in cards[1:]:
            upsert_catalog_card(
                self.service.connection,
                catalog_card(card_id=card_id, name=name, set_name="Set", number=number, set_id=card_id.split("-")[0],
                             market_price=price),
                REPO_ROOT, "2026-04-09T04:00:00Z", refresh_embeddings=False,
            )
        self.service.connection.commit()
        self.entries = [entry(card_id, name, number) for card_id, name, number, _ in cards]

    def scan(self, scores: dict[str, float], *, card: dict | None = None, jpeg: bytes | None = None) -> dict:
        self.matcher = NamedMatcher(scores, self.entries)
        self.service._raw_visual_matcher = self.matcher
        self.answer(events([card or ai_card()]))
        token = self.prepare(jpeg)["pageToken"]
        payload = raw_payload(scan_id="scan-ai", jpeg_base64=None)
        payload["binderPage"] = {"pageToken": token, "pocketIndex": 0}
        return self.service.visual_match_scan(payload)

    def saved(self) -> tuple:
        row = self.service.connection.execute(
            "SELECT predicted_card_id, confidence, response_json FROM scan_events WHERE scan_id = 'scan-ai'"
        ).fetchone()
        first = self.service.connection.execute(
            "SELECT card_id FROM scan_prediction_candidates WHERE scan_id = 'scan-ai' ORDER BY rank LIMIT 1"
        ).fetchone()
        return row[0], row[1], first[0], json.loads(row[2])["rawDecisionDebug"]["visualOnly"]["photoReader"]

    def test_confirmed(self) -> None:
        response = self.scan({"obf-223": 0.68, "mew-199": 0.5, "sv1-1": 0.4})
        self.assertEqual((response["confidence"], response["reviewDisposition"]), ("medium", "ready"))
        self.assertNotIn("emptyPocket", response)
        predicted, confidence, first, debug = self.saved()
        self.assertEqual((predicted, confidence, first), ("obf-223", "medium", "obf-223"))
        self.assertEqual((debug["outcome"], debug["nameMatch"], debug["cardWidthPx"]), ("confirmed", "exact", 200))
        # Embedded once, used by both searches.
        self.assertEqual(self.matcher.calls, ["prepare", "match:embedded", "rows:embedded"])
        self.assertEqual(self.matcher.languages, ["English"])

    def test_ask_puts_the_named_card_first_everywhere(self) -> None:
        response = self.scan({"sv1-1": 0.9, "obf-223": 0.5, "mew-199": 0.45}, card=ai_card(number=None))
        top = response["topCandidates"][0]
        self.assertEqual((top["candidate"]["id"], response["confidence"]), ("obf-223", "low"))
        self.assertEqual(top["candidate"]["pricing"]["market"], 42.0)
        self.assertEqual({row["candidate"]["id"] for row in response["topCandidates"]}, {"obf-223", "mew-199", "sv1-1"})
        predicted, confidence, first, debug = self.saved()
        self.assertEqual((predicted, confidence, first), ("obf-223", "low", "obf-223"))
        self.assertEqual((debug["reason"], debug["scannerTopCardId"]), ("disagree", "sv1-1"))
        self.assertNotIn("Charizard", json.dumps(debug))

    def test_a_dropped_owner_is_found_but_never_confirmed(self) -> None:
        self.entries[1] = entry("mew-199", "Team Rocket's Charizard ex", "199/165")
        response = self.scan({"mew-199": 0.8, "obf-223": 0.5, "sv1-1": 0.4}, card=ai_card(number=None))
        self.assertEqual((response["topCandidates"][0]["candidate"]["id"], response["confidence"]), ("mew-199", "low"))
        self.assertEqual(self.saved()[3]["reason"], "disagree")

    def test_a_wrong_form_is_found_among_its_relatives(self) -> None:
        self.entries[0] = entry("obf-223", "Alolan Meowth", "223/197")
        self.entries[1] = entry("mew-199", "Meowth", "199/165")
        card = ai_card("Alolan Meowth", number=None)
        for right, wrong in ((0.72, 0.40), (0.72, 0.60)):  # the name's cards are weak, or just beaten
            response = self.scan({"mew-199": right, "obf-223": wrong, "sv1-1": 0.3}, card=card)
            self.assertEqual((response["topCandidates"][0]["candidate"]["id"], response["confidence"]), ("mew-199", "low"))
            self.assertEqual(self.saved()[3]["reason"], "related_name")
        # A good match for the name read does not look further.
        response = self.scan({"obf-223": 0.72, "mew-199": 0.5, "sv1-1": 0.3}, card=card)
        self.assertEqual(self.matcher.calls.count("rows:embedded"), 1)
        self.assertEqual(self.saved()[3]["outcome"], "confirmed")

    def test_a_card_with_no_name_needs_a_strong_scanner(self) -> None:
        strong = {"obf-223": 0.6, "mew-199": 0.45, "sv1-1": 0.4}
        nameless = ai_card(None, number=None)
        response = self.scan(strong, card=nameless)
        self.assertNotIn("emptyPocket", response)
        self.assertEqual((response["topCandidates"][0]["candidate"]["id"], response["confidence"]), ("obf-223", "low"))
        with patch.object(choice, "looks_like_card_back", return_value=True):
            self.assertTrue(self.scan(strong, card=nameless)["emptyPocket"])
            self.assertEqual(self.saved()[3]["reason"], "card_back")
            self.assertNotIn("emptyPocket", self.scan(strong))  # a card with a name is not checked

    def test_the_number_settles_the_printing(self) -> None:
        response = self.scan({"obf-223": 0.70, "mew-199": 0.69, "sv1-1": 0.4}, card=ai_card(number="199/165"))
        self.assertEqual(response["topCandidates"][0]["candidate"]["id"], "mew-199")
        self.assertTrue(self.saved()[3]["numberUsed"])

    def test_unreadable_is_dropped_by_the_app(self) -> None:
        weak = {"obf-223": 0.5, "mew-199": 0.45, "sv1-1": 0.4}
        self.assertTrue(self.scan(weak, card=ai_card(None, number=None))["emptyPocket"])
        self.assertTrue(self.scan(weak, card=ai_card("Not A Card"))["emptyPocket"])
        self.assertNotIn("emptyPocket", self.scan(weak))

    def test_a_broken_name_search_keeps_the_scanners_answer_unsure(self) -> None:
        with patch.object(NamedMatcher, "match_rows", side_effect=RuntimeError("x")):
            response = self.scan({"obf-223": 0.9, "mew-199": 0.5, "sv1-1": 0.4})
        self.assertEqual((response["topCandidates"][0]["candidate"]["id"], response["confidence"]), ("obf-223", "low"))
        with patch.object(NamedMatcher, "prepare_queries_batch", side_effect=RuntimeError("x")):
            response = self.scan({"obf-223": 0.9, "mew-199": 0.5, "sv1-1": 0.4})
        self.assertEqual(response["topCandidates"][0]["candidate"]["id"], "obf-223")
        self.assertEqual(self.matcher.calls, ["match:None"])

    def test_duplicate_rows_still_collapse(self) -> None:
        self.entries.append(entry("tcgplayer-9", "Charizard ex", "223/197"))
        collapse = {"tcgplayer-9": "obf-223"}
        with patch.object(server_module, "canonical_ids", lambda _connection, ids: {
            card_id: collapse[card_id] for card_id in ids if card_id in collapse
        }):
            response = self.scan({"tcgplayer-9": 0.75, "obf-223": 0.7, "mew-199": 0.5, "sv1-1": 0.4})
        self.assertEqual([row["candidate"]["id"] for row in response["topCandidates"]].count("obf-223"), 1)
        self.assertEqual((self.saved()[0], self.saved()[3]["outcome"]), ("obf-223", "confirmed"))

    def test_other_scans_never_reach_the_reader(self) -> None:
        scores = {"obf-223": 0.9, "mew-199": 0.5, "sv1-1": 0.4}
        self.matcher = NamedMatcher(scores, self.entries)
        self.service._raw_visual_matcher = self.matcher
        jpeg = base64.b64encode(_photo()).decode("ascii")
        camera = self.service.visual_match_scan(raw_payload(scan_id="scan-camera", jpeg_base64=jpeg))
        binder = self.service.prepare_binder_page({"pageImage": {"jpegBase64": jpeg}})
        with patch.dict("os.environ", {"PHOTO_AI_READER": "off"}):
            photo = self.prepare()
        for scan_id, token in (("scan-binder", binder["pageToken"]), ("scan-finder", photo["pageToken"])):
            self.assertEqual(server_module._binder_page_store[token]["readers"], [])
            payload = raw_payload(scan_id=scan_id, jpeg_base64=None)
            payload["binderPage"] = {"pageToken": token, "pocketIndex": 0}
            response = self.service.visual_match_scan(payload)
            for key in ("confidence", "reviewDisposition", "ambiguityFlags"):
                self.assertEqual(response[key], camera[key])
            self.assertEqual(
                [row["finalScore"] for row in response["topCandidates"]],
                [row["finalScore"] for row in camera["topCandidates"]],
            )
            self.assertNotIn("photoReader", response["rawDecisionDebug"]["visualOnly"])
        self.assertEqual(self.matcher.calls, ["match:None"] * 3)
        self.assertEqual(self.clients, [])


if __name__ == "__main__":
    unittest.main()
