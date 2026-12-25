"""Three production chats (2026-12-20): a playful question refused, a low-confidence photo match given as
the answer, and a "Correction:" label on an answer that corrected nothing."""

from __future__ import annotations

import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, USER_B, AssistantCase, message, text, tool_use  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import followups, photo_scan, shared_answers
    from mcp_server.assistant.engine import ATTACHED_CARDS_HEADER, clean_answer_text, strip_correction_prefix

AGE = "How old do you think I am"
GUESS = "Lots of Sun & Moon GX cards… I'll guess mid-20s. How close am I?"
PROMO, CROWN, OLD = "swshp-SWSH051", "sv7-31", "base3-10"
WANTED = (
    "This looks like a Lapras, but I'm not certain which one. You said it's a 7-Eleven version: that's a stamp on a "
    "regular card, and we don't list the stamped version separately. Which of these matches yours?"
)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class NudgeTests(unittest.TestCase):
    def test_nudges(self) -> None:
        for value in ("please", "Pleaseeeeeee", "pretty please", "plssss", "come on", "Come onnnn!", "c’mon", "just guess",
                      "go on", "go ahead", "keep going", "just guess please", "ok go on", "try again"):
            self.assertTrue(followups.is_nudge(value), value)
            self.assertFalse(followups.is_bare_name(value), value)
        for value in ("", "gengar ex", "Lapras 7elevn", "ex", "Just guess by my collection", "please add gengar", "ok", "no"):
            self.assertFalse(followups.is_nudge(value), value)

    def test_nudge_note_points_at_the_last_real_asks(self) -> None:
        history = [{"role": "user", "text": value} for value in ("old", AGE, "Just guess by my collection", "come on")]
        note = followups.followup_note(history, "Pleaseeeeeee")
        self.assertIn(f'"{AGE}"; then "Just guess by my collection"', note)
        self.assertNotIn("a card name on its own", note)
        self.assertNotIn('"old"', note)
        self.assertIsNone(followups.followup_note([], "please"))

    def test_playful_questions_are_never_shared(self) -> None:
        for value in (AGE, "What kind of collector am I?", "Which Pokemon would I be?", "Roast my binder"):
            self.assertTrue(followups.is_playful(value), value)
            self.assertFalse(shared_answers.request_eligible({"thread_id": None, "text": value}), value)
        for value in ("What am I missing from 151?", "How old is Base Set?", "Which card should I grade?", "please"):
            self.assertFalse(followups.is_playful(value), value)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class CorrectionPrefixTests(unittest.TestCase):
    def test_label_is_dropped_and_the_sentence_recapitalised(self) -> None:
        for raw, clean in (
            ("Correction: Victini had the largest dollar drop.", "Victini had the largest dollar drop."),
            ("correction: your biggest loser is Mew.", "Your biggest loser is Mew."),
            ("**Correction:** victini fell 5%.", "Victini fell 5%."),
            ("**Correction**: victini fell.", "Victini fell."),
            ("Correction: **Victini** fell.", "**Victini** fell."),
            ("**Correction: victini** fell.", "**Victini** fell."),
            ("Quick correction — $5 is right.", "$5 is right."),
        ):
            self.assertEqual(clean_answer_text(raw, "Show my biggest losers this month", []), clean)

    def test_other_text_is_untouched(self) -> None:
        for raw in ("Corrections happen.", "Correction:", "Victini fell. Correction: no.", "A correction in price is normal."):
            self.assertEqual(strip_correction_prefix(raw, "why?"), raw)

    def test_kept_when_the_user_disputes_the_answer(self) -> None:
        raw = "Correction: Victini is $5, not $7."
        for question in ("That's wrong", "are you sure?", "that isn’t right"):
            self.assertEqual(strip_correction_prefix(raw, question), raw)


class ThreadCase(AssistantCase):
    def setUp(self) -> None:
        super().setUp()
        self.card(PROMO, "Lapras", number="SWSH051", set_name="SWSH Black Star Promos")
        self.card(CROWN, "Lapras", number="031/142", set_name="Stellar Crown")
        self.card(OLD, "Lapras", number="10/62", set_name="Fossil")
        self.price(PROMO, 7.68)
        self.price(CROWN, 0.25)
        self.price(OLD, 30.0)
        self.conn.commit()
        self.build(unlimited_user_ids=frozenset({USER_A}))

    def context(self) -> str:
        content = self.client.messages.calls[-1]["messages"][-1]["content"]
        return "\n".join(block["text"] for block in content[:-1])

    def scan(self, *card_ids: str, confidence: str = "low", owner: str = USER_A, minutes_ago: float = 1,
             scan_id: str | None = None) -> None:
        names = {PROMO: ("SWSH Black Star Promos", "SWSH051"), CROWN: ("Stellar Crown", "031/142"), OLD: ("Fossil", "10/62")}
        top = [
            {"rank": i, "candidate": {"id": c, "name": "Lapras" if c in names else c, "setName": names.get(c, ("", ""))[0],
                                      "number": names.get(c, ("", ""))[1]}}
            for i, c in enumerate(card_ids, start=1)
        ]
        self.conn.execute(
            "INSERT INTO scan_events (scan_id, owner_user_id, created_at, request_json, response_json, predicted_card_id, "
            "confidence) VALUES (?, ?, ?, '{}', ?, ?, ?)",
            (scan_id or f"s-{owner}-{minutes_ago}-{card_ids[0]}", owner,
             (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat(),
             json.dumps({"topCandidates": top}), card_ids[0], confidence),
        )
        self.conn.commit()

    def photo(self, question: str = "What cards are in this photo?", ids=(PROMO,), thread_id: str | None = None) -> dict:
        response = self.ask(question, thread_id=thread_id, context={"source": "home", "attached_card_ids": list(ids)})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class PlayfulThreadTests(ThreadCase):
    def test_three_turn_thread_keeps_the_guess_whole(self) -> None:
        self.client.queue(message([text(GUESS)]))
        first = self.ask(AGE).json()
        self.assertEqual(first["message"]["text"], GUESS)  # three short sentences, not cut to two
        self.client.queue(message([text("Fine, mid-20s.")]))
        self.ask("Just guess by my collection", thread_id=first["thread_id"])
        self.client.queue(message([text(GUESS)]))
        last = self.ask("Pleaseeeeeee", thread_id=first["thread_id"]).json()
        self.assertEqual(last["message"]["text"], GUESS)
        self.assertIn("a nudge, not a card name", self.context())
        self.assertIn(AGE, self.context())


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class UnsurePhotoTests(ThreadCase):
    def test_low_confidence_asks_which_with_tiles_and_the_earlier_clue(self) -> None:
        self.scan(PROMO, CROWN, OLD)
        self.client.queue(message([text("I couldn't find that one.")]))
        thread_id = self.ask("Lapras 7elevn").json()["thread_id"]
        self.client.queue(message([
            text(WANTED), tool_use("show_cards", {"cards": [{"card_id": c} for c in (PROMO, CROWN, OLD)]}),
        ], "tool_use"))
        reply = self.photo(thread_id=thread_id)["message"]
        self.assertTrue(reply["text"].startswith(WANTED), reply["text"])
        self.assertEqual([card["card_id"] for card in reply["cards"]], [PROMO, CROWN, OLD])
        self.assertEqual(reply["choice"]["kind"], "pick_printing")
        context = self.context()
        self.assertIn(photo_scan.UNSURE_HEADER, context)
        self.assertNotIn(ATTACHED_CARDS_HEADER, context)
        self.assertIn(f"card_id: {CROWN}", context)
        self.assertIn('"Lapras 7elevn"', context)
        # The tap carries on for exactly that card.
        self.client.queue(message([text("Your Lapras (031/142) is $0.25 as the regular version.")]))
        self.ask("I mean Lapras (Stellar Crown 031/142)", thread_id=thread_id,
                 context={"source": "home", "card_ids": [CROWN]})
        self.assertIn("tapped this card", self.context())

    def test_a_stated_low_confidence_match_is_replaced(self) -> None:
        self.scan(PROMO, CROWN)
        self.client.queue(message([text("The card in your photo is Lapras (SWSH051) at **$7.68**.")]))
        reply = self.photo()["message"]
        self.assertIn("This looks like a Lapras, but I'm not certain which one. Which of these matches yours?", reply["text"])
        self.assertNotIn("$7.68", reply["text"])
        self.assertEqual({card["card_id"] for card in reply["cards"]}, {PROMO, CROWN})
        self.assertIsNotNone(reply["choice"])

    def test_low_confidence_alone_does_not_ask(self) -> None:
        def match(scores, question="What card is this?", earlier=()):
            self.conn.execute("DELETE FROM scan_events")
            self.scan(PROMO, CROWN)
            top = json.loads(self.conn.execute("SELECT response_json FROM scan_events").fetchone()[0])
            for item, score in zip(top["topCandidates"], scores):
                item["finalScore"] = score
            self.conn.execute("UPDATE scan_events SET response_json = ?", (json.dumps(top),))
            self.conn.commit()
            return bool(photo_scan.photo_match(
                self.conn, USER_A, [PROMO], question=question, earlier=list(earlier)).candidates)

        clear = (0.6952, 0.6271)  # the real 7-Eleven Lapras scan
        self.assertFalse(match(clear))
        self.assertFalse(match(clear, earlier=["What's my collection worth?"]))
        self.assertTrue(match((0.70, 0.695)))
        self.assertTrue(match(clear, earlier=["Lapras 7elevn"]))
        self.assertTrue(match(clear, earlier=["I have Lapras 7 eleven"]))
        self.assertTrue(match(clear, question="is this the McDonalds one?"))
        self.assertFalse(match(clear, earlier=["how much is a lapras"]))

    def test_solid_old_foreign_or_picked_matches_are_unchanged(self) -> None:
        self.scan(PROMO, CROWN, owner=USER_B)
        self.scan(PROMO, CROWN, minutes_ago=photo_scan.RECENT_SCAN_MINUTES + 5)
        self.scan(OLD, PROMO, minutes_ago=2)  # the user picked PROMO over this scan's top match
        self.client.queue(message([text("The card in your photo is Lapras (SWSH051) at $7.68.")]))
        self.assertIn("$7.68", self.photo()["message"]["text"])
        self.assertIn(ATTACHED_CARDS_HEADER, self.context())
        self.scan(PROMO, CROWN, minutes_ago=3)
        self.scan(PROMO, CROWN, confidence="high", minutes_ago=1)  # the latest scan of it was sure
        self.client.queue(message([text("ok")]))
        self.photo()
        self.assertIn(ATTACHED_CARDS_HEADER, self.context())

    def test_the_users_own_number_or_set_settles_it(self) -> None:
        self.scan(PROMO, CROWN)
        for question in ("How much is this Lapras 31/142?", "Is my Stellar Crown one worth much?"):
            self.client.queue(message([text("The card in your photo is $0.25.")]))
            self.photo(question)
            self.assertIn(ATTACHED_CARDS_HEADER, self.context())
            self.assertIn(f"card_id: {CROWN}", self.context())
            self.assertNotIn(PROMO, self.context())
        # A set named about something else earlier doesn't.
        match = photo_scan.photo_match(self.conn, USER_A, [PROMO], question="what is this", earlier=["Stellar Crown progress"])
        self.assertIsNone(match.resolved_id)
        self.assertEqual([card["card_id"] for card in match.candidates], [PROMO, CROWN])

    def test_several_cards_mark_only_the_unsure_ones(self) -> None:
        self.scan(PROMO, CROWN)
        self.client.queue(message([text("ok")]))
        self.photo(ids=(PROMO, "ssp-1"))
        self.assertIn(photo_scan.hedge_note([PROMO]), self.context())

    def test_a_card_the_photo_reader_was_unsure_of_is_hedged(self) -> None:
        self.scan(PROMO, CROWN)
        self.scan(CROWN, PROMO, confidence="medium")
        self.client.queue(message([text("ok")]))
        self.photo(ids=(PROMO, CROWN))
        self.assertIn(photo_scan.hedge_note([PROMO]), self.context())
        self.assertIn("estimate", photo_scan.hedge_note([PROMO]))
        # Alone and clearly ahead: no "which one?", but still "looks like".
        self.conn.execute(
            "UPDATE scan_events SET response_json = json_set(response_json, '$.topCandidates[0].finalScore', 0.7, "
            "'$.topCandidates[1].finalScore', 0.5, '$.rawDecisionDebug', json(?))",
            (json.dumps({"visualOnly": {"photoReader": {"outcome": "ask"}}}),),
        )
        self.conn.commit()
        self.client.queue(message([text("ok")]))
        self.photo()
        self.assertIn(photo_scan.hedge_note([PROMO]), self.context())

    def test_every_crop_of_a_full_photo_is_looked_at(self) -> None:
        self.scan(PROMO, CROWN, minutes_ago=2)
        for index in range(59):
            self.scan(OLD, minutes_ago=1, scan_id=f"crop-{index}")
        match = photo_scan.photo_match(self.conn, USER_A, [PROMO, "ssp-1"], question="x", earlier=[])
        self.assertEqual(match.unsure_ids, [PROMO])

    def test_a_broken_scan_row_falls_back(self) -> None:
        self.scan(PROMO, CROWN)
        self.conn.execute("UPDATE scan_events SET response_json = 'not json'")
        self.conn.commit()
        self.assertEqual(photo_scan.photo_match(self.conn, USER_A, [PROMO], question="x", earlier=[]), photo_scan.PhotoMatch())

    def test_recent_scans_use_the_owner_index(self) -> None:
        plan = " ".join(str(row[3]) for row in self.conn.execute(
            "EXPLAIN QUERY PLAN SELECT scan_id, predicted_card_id, confidence FROM scan_events "
            "WHERE owner_user_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?", (USER_A, "2026", 40)))
        self.assertIn("idx_scan_events_owner_user_id", plan)
        self.assertNotIn("TEMP B-TREE", plan)


del ThreadCase, AssistantCase  # imported bases: their tests run in their own modules


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
