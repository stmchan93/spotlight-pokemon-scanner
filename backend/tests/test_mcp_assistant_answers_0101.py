"""Real chat failures of 2026-12-31 / 2027-01-01: cut mover lists, an empty collection called flat, a 1st Edition
answered with the Unlimited price, a photo answered as another set's card, and the AI repeating shipping notes."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, message, text, tool_use  # noqa: E402
import collection_grading  # noqa: E402
import test_mcp_assistant_mover_pages as movers_case  # noqa: E402
import test_mcp_assistant_playful_photo as photo_case  # noqa: E402
import test_mcp_assistant_real_questions_1225 as real_case  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import followups, length_guard, mover_pages, photo_scan
    from mcp_server.assistant.tools import asked_edition


class WordingTests(unittest.TestCase):
    def test_asks_for_the_cards_that_moved(self) -> None:
        for question in ("Which of my cards went up this week?", "Any go down?", "what went down?",
                         "Did any of my cards drop this month", "which cards in my collection rose",
                         "Which of my cards went up in value this week?", "Which of my cards lost value?",
                         "Anything in my collection go up?", "Show me the ones that went down"):
            self.assertTrue(mover_pages.asks_list(question), question)
        for question in ("Did my Umbreon go up?", "How much did my collection go up?", "What's my collection up this week?",
                         "Why did my cards go down?", "Which of my Japanese cards went up?", "What's my collection worth?",
                         "Which cards haven't gone up?", "Which of my cards will go up next year?", "Which Charizard cards went up?",
                         "Which of my cards went up over $12?", "Which of my cards are up for sale?",
                         "Which cards in my Japanese binder went up?"):
            self.assertFalse(mover_pages.asks_list(question), question)

    def test_asks_if_the_collection_is_worth_grading(self) -> None:
        for question in ("Is my collection worth grading?", "What cards r worth grading", "Any of my cards worth grading now"):
            self.assertTrue(followups.asks_worth_grading(question), question)
        for question in ("Which grader is best for these?", "Is Reshiram worth grading?", "What should I grade first?",
                         "Which of these cards are worth grading?", "Are my cards worth grading at BGS?",
                         "Which of my cards aren't worth grading?", "Which cards are not worth grading?",
                         "Are any of my Japanese cards worth grading?", "Which cards are worth grading over $100?",
                         "Are my cards worth grading, and what would I make in total?"):
            self.assertFalse(followups.asks_worth_grading(question), question)

    def test_editions(self) -> None:
        for question, want in (("Shining celebi 1st es", "firstedition"), ("first edition charizard", "firstedition"),
                               ("shining celebi 1st", "firstedition"), ("1st ed shadowless zard", "firstedition shadowless"), ("drilbur reverse holo", "reverse"),
                               ("1st place trophy card", None), ("my 1st charizard", None),
                               ("just pulled my 1st charizard! how much is it worth", None), ("charizard not 1st edition", None),
                               ("is 1st edition celebi worth more than unlimited", None), ("1st edition celebi psa 10 price", None),
                               ("trade my 1st edition celebi for a blastoise?", None),
                               ("most expensive reverse holos in Surging Sparks", None), ("charizard", None)):
            self.assertEqual(asked_edition(question), want, question)

    def test_ways_count(self) -> None:
        line = "You can add a card in {} ways:\n\n- **Scan it:** now\n- **Ask me:** a name\n\nWhich card?"
        self.assertEqual(length_guard.fix_list_counts(line.format("three")), line.format("two"))
        self.assertEqual(length_guard.fix_list_counts(line.format("two")), line.format("two"))
        more = line.format("three").replace("Which card?", "Or just tell me its name here.")
        self.assertEqual(length_guard.fix_list_counts(more), more)

    def test_next_page_starts_after_the_cards_shown(self) -> None:
        call = "get_portfolio_summary(range=7d, focus=movers, direction=up, rank_by=usd, singles_only=true, offset=0, count=10)"
        history = [{"role": "assistant", "tool_calls": [call], "text": "Top 6:\n\n" + "\n".join(["- **A**: $1"] * 6)}]
        self.assertEqual(mover_pages.next_page(history, "Show the next 2")["offset"], 6)

    def test_answering_which_card_to_add(self) -> None:
        asked = [{"role": "user", "text": "How do i add"},
                 {"role": "assistant", "text": "I'll add it for you.\n\nWhich card would you like to start with?"}]
        self.assertTrue(followups.answers_add_ask(asked, "Shining celebi 1st es"))
        self.assertTrue(followups.answers_add_ask(asked, "shining celebi neo destiny 1st edition"))
        for reply in ("nevermind", "maybe later", "by photo", "nah"):
            self.assertFalse(followups.answers_add_ask(asked, reply), reply)
        watch = [{"role": "assistant", "text": "Which card would you like to add to your watchlist?"}]
        self.assertFalse(followups.answers_add_ask(watch, "celebi"))
        self.assertFalse(followups.answers_add_ask(asked, "what's my collection worth"))
        self.assertFalse(followups.answers_add_ask([{"role": "assistant", "text": "Which card do you mean?"}], "celebi"))

    def test_grading_sentence(self) -> None:
        def line(count: int, lower: int, singles: int = 9, checked: int = 9) -> str:
            cards = [{"name": f"Card {i}", "best_grade": "PSA 10", "next_grade": "PSA 9",
                      "next_grade_gain_vs_raw_usd": 5 if i < lower else -5} for i in range(count)]
            return collection_grading.list_sentence({
                "worth_grading": cards, "worth_grading_count": count, "raw_singles_count": singles, "checked_count": checked,
                "worth_grading_even_at_next_grade_count": lower})

        self.assertEqual(line(46, 3), "**46 of your cards** are worth grading if they come back PSA 10. "
                                      "**3** still gain at a PSA 9.")
        self.assertEqual(line(1, 0), "**1 of your cards** is worth grading if it comes back PSA 10: **Card 0**. "
                                     "It loses money at a PSA 9.")
        self.assertEqual(line(0, 0), "None of your raw cards are worth grading right now.")
        self.assertIn("don't have PSA prices", line(0, 0, 9, 0))
        self.assertEqual(line(0, 0, 0), "There are no raw single cards in your collection to check yet.")


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class MoverWordingTests(movers_case.MoverListThreadTests):
    def test_went_up_wording_gets_the_whole_list_and_the_right_next_page(self) -> None:
        for i in range(8):
            self.add(f"more-{i}", f"More {i}", 50.0, 51.0 + i / 10)
        self.conn.commit()
        names = ["Riser 3", "Riser 2", "Riser 1", "Riser 0", *(f"More {i}" for i in reversed(range(8)))]
        first = self.say("Which of my cards went up this month?", {"focus": "movers", "range": "30d"},
                         answer="**12 of your cards** rose. These are the top 6.")
        self.check(first, names[:10])
        self.check(self.say("Show the next 2", thread_id=first["thread_id"]), names[10:])
        self.assertEqual(len(self.bullets(self.say("Any go down?", {"focus": "movers", "range": "30d"}))), 10)

    def test_empty_collection(self) -> None:
        self.conn.execute("DELETE FROM deck_entries WHERE owner_user_id = ?", (USER_A,))
        self.conn.commit()
        reply = self.say("Which of my cards went up this week?", answer="Prices may have stayed flat.")["message"]
        self.assertEqual(reply["text"], mover_pages.EMPTY_ANSWER)
        self.assertEqual(reply["suggestions"], [mover_pages.EMPTY_SUGGESTION])


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class NamedPrintingTests(real_case.RealQuestionCase):
    def setUp(self) -> None:
        super().setUp()
        self.add("neo4-106", "Shining Celebi", "Neo Destiny", "106/105", "Rare Shining", 949.99)
        self.add("smp-SM79", "Shining Celebi", "SM Black Star Promos", "SM79", "Promo", 20.0)
        contexts = {"variants": {label: {"conditions": {"NM": {"market": price, "currencyCode": currency}}}
                                 for label, price, currency in (("First Edition Holofoil", 3000.0, "USD"),
                                                                ("Unlimited Holofoil", 949.99, "USD"))}}
        self.conn.execute("UPDATE card_price_snapshots SET raw_contexts_json = ? WHERE card_id = 'neo4-106'",
                          (json.dumps(contexts),))
        self.conn.commit()

    def results(self) -> str:
        return json.dumps(self.client.messages.calls[-1]["messages"][-1]["content"], default=str)

    def test_first_edition_price_reaches_the_answer_and_the_tile(self) -> None:
        reply = self.reply("Shining celebi 1st es", self.search("Shining Celebi"), message([
            text("**Shining Celebi** (Neo Destiny 106/105), 1st Edition, is **$3,000.00**."),
            tool_use("show_cards", {"cards": [{"card_id": "neo4-106"}]}, "s2")], "tool_use"))
        self.assertIn("call its price the raw 1st Edition Holofoil price", self.results())
        self.assertEqual([(c["card_id"], c["price_usd"]) for c in reply["cards"]], [("neo4-106", 3000.0)])

    def test_a_first_edition_below_unlimited_is_withheld(self) -> None:
        self.conn.execute("UPDATE card_price_snapshots SET raw_contexts_json = replace(raw_contexts_json, '3000.0', '310.0')")
        self.conn.commit()
        self.reply("Shining celebi 1st edition", self.search("Shining Celebi"), message([text("No reliable price.")]))
        self.assertIn("no reliable price for it", self.results())
        self.assertNotIn("310", self.results())

    def test_an_old_price_is_withheld(self) -> None:
        self.conn.execute("UPDATE card_price_snapshots SET updated_at = '2026-01-01T00:00:00+00:00'")
        self.conn.commit()
        self.reply("Shining celebi 1st edition", self.search("Shining Celebi"), message([text("No reliable price.")]))
        self.assertNotIn("3000", self.results())

    def test_a_graded_only_copy_keeps_its_own_note(self) -> None:
        self.holding("h-slab", USER_A, "neo4-106", grader="PSA", grade="9")
        self.conn.commit()
        self.reply("how much is my 1st edition shining celebi worth", self.search("Shining Celebi"), message([text("ok")]))
        self.assertIn("Their only copy is graded", self.results())
        self.assertNotIn("3000", self.results())

    def test_a_first_edition_off_the_page_is_found(self) -> None:
        self.reply("1st edition shining celebi", self.search("Shining Celebi", limit=1, sort="price_asc"), message([text("ok")]))
        self.assertIn("neo4-106", self.results())
        self.assertIn("3000", self.results())

    def test_cards_they_miss_never_start_with_an_owned_one(self) -> None:
        self.add("lor-76", "Hisuian Zoroark", "Lost Origin", "076/196", price=5.0)
        self.add("dp-83", "Hisuian Zoroark V", "Lost Origin", "083/071", price=5.0)
        self.holding("h-zoroark", USER_A, "dp-83")
        self.conn.commit()
        self.reply("which hisuian zoroark am I missing", self.search("Hisuian Zoroark", owned="not_owned"), message([text("ok")]))
        self.assertNotIn("The user owns", self.results())

    def test_a_yen_price_is_never_used(self) -> None:
        self.conn.execute("UPDATE card_price_snapshots SET raw_contexts_json = replace(raw_contexts_json, 'USD', 'JPY')")
        self.conn.commit()
        self.reply("Shining celebi 1st edition", self.search("Shining Celebi"), message([text("No 1st Edition price.")]))
        self.assertNotIn("3000", self.results())

    def test_the_owned_v_leads_the_choices(self) -> None:
        for card_id, name, number in (("lor-76", "Hisuian Zoroark", "076/196"), ("cel-123", "Hisuian Zoroark", "123/128"),
                                      ("dp-83", "Hisuian Zoroark V", "083/071")):
            self.add(card_id, name, "Lost Origin", number, price=5.0)
        self.holding("h-zoroark", USER_A, "dp-83")
        self.conn.commit()
        show = tool_use("show_cards", {"cards": [{"card_id": "lor-76"}, {"card_id": "cel-123"}]}, "s2")
        reply = self.reply("What abt the hisuan zorak", self.search("Hisuian Zoroark"),
                           message([text("You own **Hisuian Zoroark V**. Which one do you mean?"), show], "tool_use"))
        self.assertIn("The user owns Hisuian Zoroark V", self.results())
        self.assertEqual(self.ids(reply), ["dp-83", "lor-76", "cel-123"])
        self.assertIsNotNone(reply["choice"])


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class PhotoClueTests(photo_case.UnsurePhotoTests):
    TOP, PAGE = "cel25c-4_A", "me55c-4"

    def match(self, page_ids=(), *, second: float = 0.6403, finish: str = "", question: str = "Worth grading?"):
        self.conn.execute("DELETE FROM scan_events")
        self.scan(self.TOP, self.PAGE)
        response = {
            "topCandidates": [
                {"candidate": {"id": self.TOP, "name": "Charizard", "setName": "Celebrations: Classic Collection", "number": "4"},
                 "finalScore": 0.6657},
                {"candidate": {"id": self.PAGE, "name": "Charizard", "setName": "30th Celebration: Classic Collection",
                               "number": "4/102"}, "finalScore": second}],
            "rawDecisionDebug": {"visualOnly": {"photoReader": {"outcome": "ask", "finish": finish}}}}
        self.conn.execute("UPDATE scan_events SET response_json = ?", (json.dumps(response),))
        self.conn.commit()
        return photo_scan.photo_match(self.conn, USER_A, [self.TOP], question=question, earlier=[],
                                      page_ids=list(page_ids))

    def test_the_open_page_settles_a_close_match(self) -> None:
        found = self.match([self.PAGE])
        self.assertEqual((found.resolved_id, found.unsure_ids), (self.PAGE, [self.PAGE]))
        self.assertIsNone(self.match([self.PAGE], second=0.5).resolved_id)
        self.assertIsNone(self.match(["base1-4"]).resolved_id)
        self.assertIsNone(self.match([self.PAGE], finish="stamp: 25th anniversary").resolved_id)
        self.assertIsNone(self.match([self.PAGE], question="is this the same card as this page?").resolved_id)
        self.assertEqual(self.match([self.PAGE], finish="stamp: 30th anniversary").resolved_id, self.PAGE)

    def test_a_stamp_from_another_set_asks(self) -> None:
        found = self.match(finish="stamp: 30th anniversary pikachu")
        self.assertEqual([card["card_id"] for card in found.candidates], [self.PAGE, self.TOP])
        self.assertEqual(self.match(finish="holo").unsure_ids, [self.TOP])


del AssistantCase
if __name__ == "__main__":  # pragma: no cover
    unittest.main()
