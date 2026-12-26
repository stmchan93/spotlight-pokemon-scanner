"""A chat photo's cards use the printing the photo shows: the finish the AI read, mapped to one of the
card's own printings, through the scan response and the chat. Every client here is fake."""

from __future__ import annotations

import base64
import json
import sys
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for folder in (BACKEND_ROOT, BACKEND_ROOT / "tests"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

import photo_card_choice as choice  # noqa: E402
import photo_card_reader as reader  # noqa: E402
import photo_printing as printing  # noqa: E402
from catalog_tools import upsert_catalog_card, utc_now  # noqa: E402
from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, bearer, message, text, tool_use  # noqa: E402
from test_photo_card_reader import (  # noqa: E402
    REPO_ROOT, NamedMatcher, ServerCase, ai_card, catalog_card, entry, events, raw_payload, read,
)
from test_photo_cards_prepare import _photo  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import photo_followup, photo_scan
    from mcp_server.assistant.direct_add import TurnWrites

TCGCSV = {"RAW_MAIN_PRICE_SOURCE": "tcgcsv"}
CENTER = "Pokemon Center Stamp"
DRILBUR = ("Normal", {"Normal": 0.17, "Reverse Holofoil": 0.55})
ZORUA = ("Holofoil", {"Holofoil": 7.61, CENTER: 35.99})
ZARUDE = ("Holofoil", {"Holofoil": 0.85, CENTER: 15.04})


def prices(printings: dict[str, float]) -> dict:
    # Stamped versions are their own product, sold there as a Holofoil.
    return {
        label: {"subTypeName": "Holofoil" if "Stamp" in label else label, "market": market, "low": market}
        for label, market in printings.items()
    }


def set_prices(connection, card_id: str, main: str, printings: dict[str, float]) -> None:
    connection.execute(
        "UPDATE card_price_snapshots SET main_raw_market_price = ?, main_raw_variant = ?, main_raw_updated_at = ?, "
        "main_raw_printings_json = ? WHERE card_id = ?",
        (printings[main], main, utc_now(), json.dumps(prices(printings)), card_id),
    )
    connection.commit()


class FinishTests(unittest.TestCase):
    def pick(self, finish: str | None, main: str, *labels: str) -> str | None:
        return printing.visible_printing(printing.parse_finish(finish)[0], prices(dict.fromkeys(labels, 1.0)), main)

    def test_parse(self) -> None:
        for raw, wanted in (
            ("reverse", ("reverse", False)), ("Reverse holo?", ("reverse", True)), ("holo", ("holo", False)),
            ("regular", ("regular", False)), ("non-holo", ("regular", False)), ("1st", ("1st edition", False)),
            ("stamp: 1st Edition", ("1st edition", False)), ("stamp: Pokémon Center", ("stamp: pokemon center", False)),
            ("stamp", ("stamp", False)), ("shiny", (None, False)), ("", (None, False)), (None, (None, False)),
            (7, (None, False)), ("?", (None, False)),
        ):
            self.assertEqual(printing.parse_finish(raw), wanted, raw)

    def test_foil(self) -> None:
        drilbur = ("Normal", "Normal", "Reverse Holofoil")
        self.assertEqual(self.pick("reverse", *drilbur), "Reverse Holofoil")
        for finish in ("regular", "holo", None, "shiny", "stamp: Prerelease"):
            self.assertIsNone(self.pick(finish, *drilbur), finish)
        # Two reverse patterns: the word alone does not say which.
        self.assertIsNone(self.pick("reverse", *drilbur, "Master Ball Reverse Holofoil"))
        self.assertIsNone(self.pick("holo", "Normal", "Normal", "Manga Alt Art Holofoil"))

    def test_edition(self) -> None:
        girafarig = ("First Edition", "Unlimited")
        self.assertEqual(self.pick("1st", "Unlimited", *girafarig), "First Edition")
        self.assertEqual(self.pick("regular", "1st Edition", *girafarig), "Unlimited")
        self.assertEqual(self.pick("holo", "First Edition", *girafarig), "Unlimited")
        self.assertIsNone(self.pick("regular", "Unlimited", *girafarig))
        self.assertIsNone(self.pick(None, "First Edition", *girafarig))

    def test_a_stamp_must_be_that_stamp(self) -> None:
        meltan = ("Holofoil", "Holofoil", "Expansion Stamp")
        for finish in ("stamp: set logo", "stamp: expansion", "stamp: set symbol"):
            self.assertEqual(self.pick(finish, *meltan), "Expansion Stamp", finish)
        zorua = ("Holofoil", *ZORUA[1])
        self.assertEqual(self.pick("stamp: Pokémon Center logo", *zorua), CENTER)
        for finish in ("stamp", "stamp: Prerelease", "stamp: Pokemon", "holo", "regular", None):
            self.assertIsNone(self.pick(finish, *zorua), finish)
        staff = ("Normal", "Normal", "Prerelease Stamp", "Prerelease Staff Stamp")
        self.assertEqual(self.pick("stamp: prerelease staff", *staff), "Prerelease Staff Stamp")
        self.assertEqual(self.pick("stamp: Staff Prerelease", *staff), "Prerelease Staff Stamp")
        self.assertEqual(self.pick("stamp: Prerelease", *staff), "Prerelease Stamp")
        self.assertIsNone(self.pick("stamp: Prerelease", "Normal", "Normal", "Prerelease Staff Stamp"))
        for said, label in (
            ("Build-A-Bear", "Build Abear Stamp"), ("7-Eleven", "Seven Eleven Stamp"), ("GameStop", "Gamestop Stamp"),
            ("Toys R Us", "Toys Rus Stamp"), ("Play! Pokémon", "Play Pokemon Stamp"),
        ):
            self.assertEqual(self.pick(f"stamp: {said}", "Normal", "Normal", label), label)

    def test_one_printing_ignores_the_finish(self) -> None:
        for finish in ("reverse", "stamp: Pokemon Center", None):
            self.assertIsNone(self.pick(finish, "Holofoil", "Holofoil"))
        # The main printing is one of them even when the map lacks it.
        self.assertIsNone(self.pick("regular", "Normal", CENTER))
        self.assertIsNone(self.pick("reverse", ""))

    def test_unpriced_and_broken_prices_are_no_printing(self) -> None:
        self.assertEqual(printing.printing_entries('{"Normal": {"market": null}, "Foil": {"market": 0}, "X": 3}'), {})
        self.assertEqual((printing.printing_entries("nope"), printing.printing_entries("[]")), ({}, {}))

    def test_big_difference_needs_both(self) -> None:
        self.assertTrue(printing.big_difference(35.99, 7.61))
        self.assertTrue(printing.big_difference(2.0, 40.0))
        self.assertFalse(printing.big_difference(0.55, 0.17))
        self.assertFalse(printing.big_difference(60.0, 40.0))
        self.assertTrue(printing.big_difference(9.0, None))

    def test_spoken(self) -> None:
        self.assertEqual(printing.spoken_printing("Reverse Holofoil"), "reverse holo")
        self.assertEqual(printing.spoken_printing("First Edition"), "1st Edition")


class ReaderFinishTests(unittest.TestCase):
    def test_the_finish_is_read_and_required(self) -> None:
        cards = [ai_card(finish="reverse"), ai_card(finish="stamp: Pokémon Center?"), ai_card(), ai_card(finish="shiny")]
        self.assertEqual(
            [(card["finish"], card["finishUnsure"]) for card in read(events(cards)).cards],
            [("reverse", False), ("stamp: pokemon center", True), (None, False), (None, False)],
        )
        item = reader.RESPONSE_SCHEMA["properties"]["cards"]["items"]
        self.assertIn("finish", item["required"])
        self.assertEqual(item["properties"]["finish"]["anyOf"], [{"type": "string"}, {"type": "null"}])


class ScanPrintingTests(ServerCase):
    def setUp(self) -> None:
        super().setUp()
        env = patch.dict("os.environ", {**TCGCSV, "PHOTO_AI_USER_DAILY_LIMIT": "50"})
        env.start()
        self.addCleanup(env.stop)
        self.entries = []
        for card_id, name, number in (
            ("swsh4-91", "Drilbur", "091/185"), ("svp-189", "N's Zorua", "189"), ("mep-88", "Zarude", "088"),
        ):
            upsert_catalog_card(
                self.service.connection,
                catalog_card(card_id=card_id, name=name, set_name="Set", number=number, set_id=card_id.split("-")[0],
                             market_price=1.0),
                REPO_ROOT, "2026-04-09T04:00:00Z", refresh_embeddings=False,
            )
            self.entries.append(entry(card_id, name, number))
        for card_id, (main, printings) in (("swsh4-91", DRILBUR), ("svp-189", ZORUA), ("mep-88", ZARUDE)):
            set_prices(self.service.connection, card_id, main, printings)

    def scan(self, *cards: dict, scores: dict[str, float] | None = None) -> list[dict]:
        """One response per card of one photo; each looks most like the card of its name."""
        self.answer(events([{**card, "box": [40 + 230 * i, 40, 240 + 230 * i, 320]} for i, card in enumerate(cards)]))
        token, out = self.prepare()["pageToken"], []
        for index, card in enumerate(cards):
            own = scores or {row["providerCardId"]: 0.8 if row["name"] == card["name"] else 0.3 for row in self.entries}
            self.service._raw_visual_matcher = NamedMatcher(own, self.entries)
            payload = raw_payload(scan_id=f"scan-{index}", jpeg_base64=None)
            payload["binderPage"] = {"pageToken": token, "pocketIndex": index}
            out.append(self.service.visual_match_scan(payload))
        return out

    def debug(self, response: dict) -> dict:
        return response["rawDecisionDebug"]["visualOnly"]["photoReader"]

    def test_a_reverse_holo_gets_its_own_name_and_price(self) -> None:
        (response,) = self.scan(ai_card("Drilbur", number="091/185", finish="reverse"))
        top = response["topCandidates"][0]
        pricing = top["candidate"]["pricing"]
        self.assertEqual((pricing["variant"], pricing["market"], pricing["currencyCode"]), ("Reverse Holofoil", 0.55, "USD"))
        self.assertEqual(top["matchedVariant"], {
            "label": "Reverse Holofoil", "tcgplayerProductId": None, "imageUrl": None, "source": "photo",
        })
        self.assertEqual(self.debug(response)["outcome"], "confirmed")
        row = self.service.connection.execute("SELECT response_json FROM scan_events WHERE scan_id = 'scan-0'").fetchone()
        saved = json.loads(row[0])
        self.assertEqual(saved["topCandidates"][0]["candidate"]["pricing"]["market"], 0.55)
        self.assertEqual((self.debug(saved)["finish"], self.debug(saved)["printing"]), ("reverse", "Reverse Holofoil"))

    def test_the_real_photo_stamped_zorua_plain_zorua_and_zarude(self) -> None:
        stamped, plain, zarude = self.scan(
            ai_card("N's Zorua", number="189", finish="stamp: Pokemon Center"),
            ai_card("N's Zorua", number="189", finish="holo"), ai_card("Zarude", number="088", finish="holo"),
        )
        self.assertEqual(
            [response["topCandidates"][0]["candidate"]["pricing"]["market"] for response in (stamped, plain, zarude)],
            [35.99, 7.61, 0.85],
        )
        self.assertEqual(stamped["topCandidates"][0]["matchedVariant"]["label"], CENTER)
        for response in (plain, zarude):
            self.assertNotIn("matchedVariant", response["topCandidates"][0])
            self.assertNotIn("printing", self.debug(response))
        if HAVE_DEPS:
            owner = self.service._current_owner_user_id()
            self.assertEqual(
                photo_scan.photo_printings(self.service.connection, owner, ["svp-189", "mep-88"]), {"svp-189": ["", CENTER]}
            )

    def test_an_unclear_look_at_a_much_dearer_printing_is_unsure(self) -> None:
        for finish, confidence, wanted in (
            ("stamp: Pokemon Center?", 0.95, "ask"), ("stamp: Pokemon Center", 0.7, "ask"),
            ("stamp: Pokemon Center", 0.95, "confirmed"),
        ):
            (response,) = self.scan(ai_card("N's Zorua", number="189", finish=finish, confidence=confidence))
            self.assertEqual(self.debug(response)["outcome"], wanted, finish)
            self.assertEqual(response["confidence"] == "low", wanted == "ask")
            self.assertEqual(response["topCandidates"][0]["candidate"]["pricing"]["market"], 35.99)
        # Cents apart: not worth a "looks like".
        (response,) = self.scan(ai_card("Drilbur", number="091/185", finish="reverse?"))
        self.assertEqual(self.debug(response)["outcome"], "confirmed")

    def test_no_current_printing_prices_keeps_the_main_one(self) -> None:
        card = ai_card("Drilbur", number="091/185", finish="reverse")
        with patch.dict("os.environ", {"RAW_MAIN_PRICE_SOURCE": "scrydex"}):
            (response,) = self.scan(card)
        self.assertNotIn("matchedVariant", response["topCandidates"][0])
        self.assertEqual(response["topCandidates"][0]["candidate"]["pricing"]["market"], 1.0)

    def test_other_scans_keep_the_main_printing(self) -> None:
        self.service._raw_visual_matcher = NamedMatcher({"swsh4-91": 0.9, "svp-189": 0.3, "mep-88": 0.2}, self.entries)
        jpeg = base64.b64encode(_photo()).decode("ascii")
        with patch.object(self.service, "_apply_photo_printing", side_effect=AssertionError("called")):
            response = self.service.visual_match_scan(raw_payload(scan_id="camera", jpeg_base64=jpeg))
        self.assertEqual(response["topCandidates"][0]["candidate"]["pricing"]["market"], 0.17)
        self.assertNotIn("matchedVariant", response["topCandidates"][0])

    def test_a_pocket_card_is_never_in_a_photo(self) -> None:
        digital, other = entry("tcgp-B4b-351", "Raticate", "351"), entry("pokemon~tcgp-A1-1", "Mew", "1")
        self.entries += [digital, other, entry("me3-99", "Raticate", "099/088")]
        scores = {"tcgp-B4b-351": 0.9, "pokemon~tcgp-A1-1": 0.4, "me3-99": 0.6, "swsh4-91": 0.3, "svp-189": 0.2, "mep-88": 0.1}
        for card in (ai_card("Raticate", number=None), ai_card(None, number=None)):
            (response,) = self.scan(card, scores=scores)
            shown = [row["candidate"]["id"] for row in response["topCandidates"]]
            self.assertEqual(shown[0], "me3-99")
            self.assertFalse([card_id for card_id in shown if "tcgp-" in card_id])
        self.assertTrue(choice.is_digital(other))
        self.assertEqual(choice.NameLookup.build([digital]).rows(["Raticate"]), ([], []))
        # Nothing else left: unreadable, which the app drops.
        self.entries = [digital]
        (response,) = self.scan(ai_card("Raticate", number=None), scores={"tcgp-B4b-351": 0.9})
        self.assertTrue(response["emptyPocket"])
        self.assertEqual(self.debug(response)["reason"], "digital_only")
        # An ordinary scan still shows it.
        jpeg = base64.b64encode(_photo()).decode("ascii")
        camera = self.service.visual_match_scan(raw_payload(scan_id="camera", jpeg_base64=jpeg))
        self.assertEqual(camera["topCandidates"][0]["candidate"]["id"], "tcgp-B4b-351")


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class ChatPrintingTests(AssistantCase):
    def setUp(self) -> None:
        super().setUp()
        env = patch.dict("os.environ", TCGCSV)
        env.start()
        self.addCleanup(env.stop)
        for card_id, name, number, (main, printings) in (
            ("swsh4-91", "Drilbur", "091/185", DRILBUR), ("svp-189", "N's Zorua", "189", ZORUA),
        ):
            self.card(card_id, name, number=number, set_name="Vivid Voltage")
            self.price(card_id, printings[main])
            set_prices(self.conn, card_id, main, printings)
        self.build(unlimited_user_ids=frozenset({USER_A}))

    def scanned(self, card_id: str, label: str | None, *, photo: str = "p1", minutes_ago: float = 1, outcome="confirmed") -> None:
        debug = {"outcome": outcome, **({"printing": label} if label else {})}
        self.conn.execute(
            "INSERT INTO scan_events (scan_id, owner_user_id, created_at, request_json, response_json, predicted_card_id, "
            "confidence) VALUES (?, ?, ?, ?, ?, ?, 'medium')",
            (f"s{self.count('scan_events')}", USER_A,
             (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat(),
             json.dumps({"binderPage": {"pageToken": photo}}),
             json.dumps({"topCandidates": [], "rawDecisionDebug": {"visualOnly": {"photoReader": debug}}}), card_id),
        )
        self.conn.commit()

    def context(self) -> str:
        # A rewrite call may follow the answer; the notes are on the question's own call.
        contents = [call["messages"][-1]["content"] for call in self.client.messages.calls]
        blocks = [content for content in contents if isinstance(content, list) and "text" in content[0]][-1]
        return "\n".join(block["text"] for block in blocks[:-1])

    def send(self, question: str, ids: list[str], thread_id: str | None = None) -> dict:
        response = self.ask(question, thread_id=thread_id, context={"source": "home", "attached_card_ids": ids})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_lines_tiles_and_follow_ups_use_the_printing(self) -> None:
        self.scanned("swsh4-91", "Reverse Holofoil")
        answer = "They are worth **$120.55**:\n- **Pikachu ex**: **$120.00**\n- **Drilbur**, reverse holo: **$0.55**"
        shown = tool_use("show_cards", {"cards": [{"card_id": "ssp-1"}, {"card_id": "swsh4-91"}]})
        self.client.queue(message([text(answer), shown], "tool_use"))
        first = self.send("What are these worth?", ["ssp-1", "swsh4-91"])
        self.assertIn(
            'Drilbur · Vivid Voltage · #091/185 · reverse holo (variant "Reverse Holofoil") · $0.55 (card_id: swsh4-91)',
            self.context(),
        )
        self.assertIn(photo_scan.PRINTING_RULE, self.context())
        tiles = {card["card_id"]: (card.get("variant"), card["price_usd"]) for card in first["message"]["cards"]}
        self.assertEqual(tiles, {"ssp-1": (None, 120.0), "swsh4-91": ("Reverse Holofoil", 0.55)})

        # The scan rows are gone: the question row remembers the printing.
        self.conn.execute("DELETE FROM scan_events")
        self.conn.commit()
        self.client.queue(message([text("**Eevee** is **$1.00**.")]))
        later = self.ask("all the cards", thread_id=first["thread_id"]).json()["message"]
        self.assertIn('reverse holo (variant "Reverse Holofoil") · $0.55', self.context())
        self.assertIn(("Reverse Holofoil", 0.55), [(card.get("variant"), card["price_usd"]) for card in later["cards"]])

    def test_a_lookup_in_the_turn_does_not_bring_the_main_price_back(self) -> None:
        self.scanned("swsh4-91", "Reverse Holofoil")
        self.client.queue(
            message([tool_use("get_card", {"card_id": "swsh4-91"})], "tool_use"),
            message([text("The card in your photo is **Drilbur**, reverse holo: **$0.55**.")]),
        )
        (tile,) = self.send("What is this worth?", ["swsh4-91"])["message"]["cards"]
        self.assertEqual((tile["variant"], tile["price_usd"]), ("Reverse Holofoil", 0.55))

    def test_one_card_in_two_printings_gets_two_lines(self) -> None:
        self.scanned("svp-189", CENTER)
        self.scanned("svp-189", None)
        self.client.queue(message([text("Two **N's Zorua**.")]))
        self.send("What are these worth?", ["svp-189"])
        self.assertIn("#189 · main printing · $7.61", self.context())
        self.assertIn(f'#189 · {CENTER} (variant "{CENTER}") · $35.99', self.context())
        refs = self.assistant.toolbox._named_extra_refs(
            self.assistant.toolbox.photo_refs(["svp-189"], {"svp-189": ["", CENTER]})
        )
        listing = photo_followup.listing(refs)
        self.assertIn("**$43.60**", listing)
        self.assertIn(f"(Vivid Voltage 189), {CENTER}: **$35.99**", listing)

    def test_only_the_latest_photo_and_readable_crops_count(self) -> None:
        self.scanned("swsh4-91", "Reverse Holofoil", photo="old", minutes_ago=5)
        self.scanned("swsh4-91", None, photo="new")
        self.scanned("svp-189", CENTER)
        self.scanned("svp-189", None, outcome="unreadable")
        both = ["swsh4-91", "svp-189"]
        self.assertEqual(photo_scan.photo_printings(self.conn, USER_A, both), {"svp-189": [CENTER]})
        self.assertEqual(photo_scan.photo_printings(self.conn, "someone-else", both), {})
        self.assertEqual(photo_scan.photo_printings(self.conn, USER_A, []), {})
        later = datetime.now(timezone.utc) + timedelta(minutes=photo_scan.RECENT_SCAN_MINUTES + 5)
        self.assertEqual(photo_scan.photo_printings(self.conn, USER_A, both, later), {})

    def test_an_add_that_names_no_printing_is_the_one_in_the_photo(self) -> None:
        toolbox = self.assistant.toolbox

        def add(name: str, args: dict, **turn) -> None:
            writes = TurnWrites(
                client_message_id=f"m-{len(turn)}-{name}", question="add it, 1 near mint",
                photo_printings={"swsh4-91": "Reverse Holofoil"}, **turn,
            )
            outcome = toolbox.run(name, args, owner_user_id=USER_A, turn=writes)
            self.assertFalse(outcome.is_error, outcome.content)

        def owned() -> list[str | None]:
            return [row[0] for row in self.conn.execute(
                "SELECT variant_name FROM deck_entries WHERE card_id = 'swsh4-91' ORDER BY added_at"
            )]

        add("add_to_collection_now", {"card_id": "swsh4-91", "quantity": 1, "condition": "NM"})
        self.assertEqual(owned(), ["Reverse Holofoil"])
        self.conn.execute("DELETE FROM deck_entries WHERE card_id = 'swsh4-91'")
        self.conn.commit()
        add("add_to_collection", {"cards": [{"card_id": "swsh4-91"}]}, bulk=True)
        self.assertEqual(owned(), ["Reverse Holofoil"])

    def ask_app(self, question: str, thread_id: str | None = None, *, origin: str = "typed", **context) -> dict:
        body = {
            "thread_id": thread_id, "client_message_id": f"cm-{time.monotonic_ns()}", "text": question, "origin": origin,
            "context": {"source": "home", **context}, "capabilities": ["direct_add", "bulk_actions"],
        }
        response = self.http.post("/api/v1/assistant/messages", json=body, headers=bearer(USER_A))
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def owned(self) -> list[tuple]:
        return [tuple(row) for row in self.conn.execute(
            "SELECT card_id, variant_name, quantity FROM deck_entries WHERE owner_user_id = ? "
            "AND card_id IN ('swsh4-91', 'svp-189') ORDER BY card_id", (USER_A,)
        )]

    def test_the_suggestion_adds_the_whole_photo_without_a_model_call(self) -> None:
        self.scanned("swsh4-91", "Reverse Holofoil")
        self.scanned("svp-189", None)
        self.conn.execute("UPDATE scan_events SET confidence = 'low' WHERE predicted_card_id = 'svp-189'")
        self.conn.commit()
        self.client.queue(message([text(
            "**Drilbur**, reverse holo: **$0.55**. **N's Zorua**: **$7.61**."
            "\n<followups>\nAdd these to my collection\nWhich is worth grading?\n</followups>"
        )]))
        first = self.ask_app("What cards are in this photo?", attached_card_ids=["swsh4-91", "svp-189"])
        self.assertEqual(first["message"]["suggestions"], ["Add all 2 to my collection", "Which is worth grading?"])
        self.assertEqual(self.owned(), [])
        calls = len(self.client.messages.calls)
        added = self.ask_app("Add all 2 to my collection", first["thread_id"], origin="app_prompt")["message"]
        self.assertEqual(len(self.client.messages.calls), calls)
        self.assertEqual([row[0] for row in self.owned()], ["svp-189", "swsh4-91"])
        self.assertEqual(self.owned()[1][1:], ("Reverse Holofoil", 1))
        self.assertEqual(
            added["text"], "Added 2 cards to your Collection, as Near Mint. I wasn't certain about **N's Zorua**, so please check it."
        )
        self.assertEqual({card["card_id"] for card in added["cards"]}, {"swsh4-91", "svp-189"})
        self.assertEqual((added["actions"][0]["state"], added["actions"][0]["undo"]["count"]), ("done", 2))

    def test_a_photo_is_never_called_the_scan_tray(self) -> None:
        self.client.queue(message([text("Of the 2 cards in your scan tray, the total is **$8.16**.")]))
        reply = self.send("What are these worth?", ["swsh4-91", "svp-189"])["message"]
        self.assertTrue(reply["text"].startswith("Of the 2 cards in your photo, the total"), reply["text"])
        self.client.queue(message([text("Of the 2 cards in your scan tray, the total is **$8.16**.")]))
        tray = self.ask("What are these worth?", context={"source": "scanner", "card_ids": ["swsh4-91", "svp-189"]})
        self.assertIn("scan tray", tray.json()["message"]["text"])

    def test_an_older_app_gets_no_add_suggestion(self) -> None:
        self.scanned("swsh4-91", None)
        self.client.queue(message([text("**Drilbur**: **$0.17**.")]))
        reply = self.send("What cards are in this photo?", ["swsh4-91"])["message"]
        self.assertNotIn("Add it to my collection", reply["suggestions"])

    def test_only_the_photos_own_count_or_a_clear_pointer_adds_everything(self) -> None:
        photo = photo_followup.PhotoFollowup(["a", "b"], False, False, {"a": ["", CENTER]})
        for question, wanted in (
            ("Add all 3 to my collection", True), ("add all 2 to my collection", False), ("Add these to my collection!", True),
            ("add them all to my collection", True), ("add all the cards to my collection", True),
            ("add it to my collection", False), ("add Drilbur to my collection", False), ("add all to my watchlist", False),
            ("don't add these to my collection", False),
        ):
            self.assertEqual(photo_followup.wants_all_added(photo, question), wanted, question)
        moved = photo_followup.PhotoFollowup(["a", "b"], False, True)
        self.assertTrue(photo_followup.wants_all_added(moved, "Add all 2 to my collection"))
        self.assertFalse(photo_followup.wants_all_added(moved, "add these to my collection"))

    def test_a_photo_past_the_limit_says_so(self) -> None:
        for reason, words in (("daily_cap", "Ekalight has reached today's limit"), ("user_limit", "You've used your 3 detailed photo reads")):
            self.conn.execute(
                "INSERT OR REPLACE INTO assistant_photo_limits VALUES (?, ?, ?)",
                (USER_A, reason, datetime.now(timezone.utc).isoformat()),
            )
            self.conn.commit()
            self.client.queue(message([text("**Drilbur**: **$0.17**.")]))
            self.assertIn(words, self.send("What cards are in this photo?", ["swsh4-91"])["message"]["text"], reason)
        self.client.queue(message([text("It is a common.")]))
        self.assertNotIn("limit", self.ask_app("is Drilbur a common card")["message"]["text"])
        self.assertIsNone(reader.limit_message(self.conn, "someone-else"))
        later = datetime.now(timezone.utc) + timedelta(minutes=reader.LIMIT_NOTE_MINUTES + 1)
        self.assertIsNone(reader.limit_message(self.conn, USER_A, now=later))


if __name__ == "__main__":
    unittest.main()
