"""Per-turn card attachments: a chat photo the scanner identified rides any turn
as context.attached_card_ids, separate from the scan tray's card_ids."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, bearer, message, text  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import shared_answers
    from mcp_server.assistant.engine import ATTACHED_CARDS_HEADER, ATTACHED_CARDS_MULTI_HEADER, attached_cards_context


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class AttachedCardsTests(AssistantCase):
    def last_context(self) -> str:
        return self.client.messages.calls[-1]["messages"][-1]["content"][0]["text"]

    def test_follow_up_turn_carries_attached_cards(self) -> None:
        self.client.queue(message([text("Hi.")]), message([text("The card in your photo is $120.00.")]))
        first = self.ask("hello", context={"source": "home"}).json()
        response = self.ask(
            "Is this worth grading?", thread_id=first["thread_id"],
            context={"source": "home", "attached_card_ids": ["ssp-1"]},
        )
        self.assertEqual(response.status_code, 200)
        context = self.last_context()
        self.assertIn(ATTACHED_CARDS_HEADER, context)
        self.assertIn("Pikachu ex · Surging Sparks · #238 · $120.00 (card_id: ssp-1)", context)
        self.assertNotIn("The user's scan tray contains:", context)

    def test_tray_and_attachment_stay_separate(self) -> None:
        self.client.queue(message([text("ok")]))
        response = self.ask(
            "Compare these", context={"source": "scanner", "card_ids": ["ssp-2"], "attached_card_ids": ["ssp-1"]},
        )
        self.assertEqual(response.status_code, 200)
        context = self.last_context()
        tray, _, attached = context.partition(ATTACHED_CARDS_HEADER)
        self.assertIn("The user's scan tray contains:", tray)
        self.assertIn("ssp-2", tray)
        self.assertIn("ssp-1", attached)
        self.assertNotIn("ssp-2", attached)

    def test_old_clients_without_attachments_unchanged(self) -> None:
        self.client.queue(message([text("ok")]))
        response = self.ask("Which is worth the most?", context={"source": "scanner", "card_ids": ["ssp-1"]})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(ATTACHED_CARDS_HEADER, self.last_context())

    def test_unknown_attached_ids_add_no_note(self) -> None:
        self.client.queue(message([text("ok")]))
        response = self.ask("What is this?", context={"source": "home", "attached_card_ids": ["nope"]})
        self.assertEqual(response.status_code, 200)
        content = self.client.messages.calls[-1]["messages"][-1]["content"]
        self.assertFalse(any(ATTACHED_CARDS_HEADER in block["text"] for block in content))

    def test_rejects_bad_attached_ids(self) -> None:
        bad = self.ask("x", context={"source": "home", "attached_card_ids": "ssp-1"})
        self.assertEqual(bad.status_code, 400)
        too_many = self.ask("x", context={"source": "home", "attached_card_ids": [f"c{i}" for i in range(31)]})
        self.assertEqual(too_many.status_code, 400)

    def test_attachment_turn_never_uses_shared_answers(self) -> None:
        self.assertFalse(shared_answers.request_eligible(
            {"thread_id": None, "card_ids": [], "attached_card_ids": ["ssp-1"], "text": "Undervalued cards"}
        ))

    def test_attached_cards_context_helper(self) -> None:
        self.assertIsNone(attached_cards_context(None))
        self.assertIsNone(attached_cards_context("header only"))
        note = attached_cards_context("The user's scan tray contains:\n- A (card_id: a)")
        assert note is not None
        self.assertTrue(note.startswith(ATTACHED_CARDS_HEADER))
        self.assertIn("- A (card_id: a)", note)
        self.assertNotIn("scan tray", note)

    def test_user_message_reports_its_photo_in_the_reply_and_in_history(self) -> None:
        self.client.queue(message([text("That is Pikachu ex.")]), message([text("Sure.")]))
        sent = self.ask("What is this?", context={"source": "home", "attached_card_ids": ["ssp-1", "ssp-2"]}).json()
        self.assertEqual(sent["user_message"]["photo_card_count"], 2)
        self.assertEqual(sent["message"]["photo_card_count"], 0)
        self.ask("thanks", thread_id=sent["thread_id"], context={"source": "home"})
        history = self.http.get(
            f"/api/v1/assistant/threads/{sent['thread_id']}/messages", headers=bearer(USER_A)
        ).json()["messages"]
        self.assertEqual([item["photo_card_count"] for item in history], [2, 0, 0, 0])

    def test_several_attached_cards_get_the_multi_card_note(self) -> None:
        note = attached_cards_context("The user's scan tray contains:\n- A (card_id: a)\n- B (card_id: b)")
        assert note is not None
        self.assertTrue(note.startswith(ATTACHED_CARDS_MULTI_HEADER))
        self.assertIn("- B (card_id: b)", note)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()


class PhotoLengthLimitTests(unittest.TestCase):
    def test_several_photo_cards_lift_the_no_tools_cap(self):
        from mcp_server.assistant import length_guard

        question = "how much are these worth and which cards are they"
        self.assertEqual(length_guard.limit_for(question, []), 40)
        self.assertEqual(length_guard.sentence_limit_for(question, []), 2)
        self.assertEqual(length_guard.limit_for(question, [], photo_cards=9), 30 + 20 * 9)
        self.assertIsNone(length_guard.sentence_limit_for(question, [], photo_cards=9))
        # One card keeps the ordinary caps.
        self.assertEqual(length_guard.limit_for(question, [], photo_cards=1), 40)


class PhotoTileOrderTests(unittest.TestCase):
    def test_tiles_follow_the_bullet_order_and_split_same_name_by_number(self):
        from mcp_server.assistant.engine import tiles_in_text_order

        text = (
            "These 4 cards are worth about **$100**.\n\n"
            "- **Umbreon-GX** (SM Black Star Promos SM36): **$49.35**\n"
            "- **Umbreon-GX** (Sun & Moon 80/149): **$23.44**\n"
            "- **Flareon-GX** (SM Black Star Promos SM171): **$15.18**"
        )
        cards = [
            {"card_id": "smp-SM171", "name": "Flareon-GX", "number": "SM171"},
            {"card_id": "sm1-80", "name": "Umbreon-GX", "number": "80/149"},
            {"card_id": "x", "name": "Not Named", "number": "1"},
            {"card_id": "smp-SM36", "name": "Umbreon-GX", "number": "SM36"},
        ]
        self.assertEqual(
            [card["card_id"] for card in tiles_in_text_order(cards, text)],
            ["smp-SM36", "sm1-80", "smp-SM171", "x"],
        )
