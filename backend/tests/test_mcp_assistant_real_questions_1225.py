"""Real chat failures of 2026-12-23/24, one long production thread: a name with missing printings, "gold one",
a photo forgotten a message later, and a new card answered inside yesterday's set."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, message, text, tool_use  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import finish, followups, photo_followup, printings
    from mcp_server.assistant.choice import TAP_HINT
    from mcp_server.assistant.engine import SYSTEM_PROMPT

NAME = "Mega Charizard X ex"
FLAMES, PROMOS = "Phantasmal Flames", "Mega Evolution Black Star Promos"
ENGLISH = (  # id, set, number, rarity, price
    ("me2-13", FLAMES, "013/094", "Double Rare", 6.5),
    ("me2-109", FLAMES, "109/094", "Ultra Rare", 30.0),
    ("me2-125", FLAMES, "125/094", "Special Illustration Rare", 512.35),
    ("me2-130", FLAMES, "130/094", "Mega Hyper Rare", 179.89),
    ("mep-23", PROMOS, "023", "Promo", 22.04),
    ("mep-29", PROMOS, "029", "Promo", 4.83),
)
PRICIEST_FIRST = ["me2-125", "me2-130", "me2-109", "mep-23", "me2-13", "mep-29"]
WHICH = f"Which {NAME} do you mean?"


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class RealQuestionCase(AssistantCase):
    def setUp(self) -> None:
        super().setUp()
        for card_id, set_name, number, rarity, price in ENGLISH:
            self.add(card_id, NAME, set_name, number, rarity, price)
        self.add("m2_ja-110", NAME, "Inferno X", "110/080", "Special Art Rare", 300.0, language="Japanese")
        self.add("m2_ja-116", NAME, "Inferno X", "116/080", "Mega Ultra Rare", 90.0, language="Japanese")
        self.add("tcgp-B2b-9", NAME, "Mega Shine", "9", "4 Diamond", None)
        self.build(unlimited_user_ids=frozenset({USER_A}))

    def add(self, card_id, name, set_name, number, rarity="Common", price=None, *, language="English",
            tcgplayer_id=None, supertype="Pokémon") -> None:
        self.card(card_id, name, number=number, set_name=set_name)
        self.conn.execute(
            "UPDATE cards SET rarity = ?, language = ?, tcgplayer_id = ?, supertype = ? WHERE id = ?",
            (rarity, language, tcgplayer_id, supertype, card_id),
        )
        if price is not None:
            self.price(card_id, price)
        self.conn.commit()

    def search(self, words: str = NAME, **extra):
        return message([tool_use("search_cards", {"filter": {"text": words}, "limit": 10, **extra}, "s1")], "tool_use")

    def reply(self, question: str, *script, thread_id=None, context=None) -> dict:
        self.client.queue(*script)
        response = self.ask(question, thread_id=thread_id, context=context)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["message"]

    def turn_context(self) -> str:
        """The turn notes of the last question the model read (never its question text)."""
        for call in reversed(self.client.messages.calls):
            content = call["messages"][-1]["content"]
            if isinstance(content, list) and content[0].get("type") == "text":
                return "\n".join(block["text"] for block in content[:-1])
        return ""

    @staticmethod
    def ids(reply: dict) -> list[str]:
        return [card["card_id"] for card in reply["cards"]]


class AllPrintingsTests(RealQuestionCase):
    def test_a_name_alone_shows_every_english_printing(self) -> None:
        partial = message([
            text(f"The English ones are 125/094, 130/094 and 109/094. {WHICH}"),
            tool_use("show_cards", {"cards": [{"card_id": i} for i in ("me2-125", "me2-130", "me2-109")]}, "s2"),
        ], "tool_use")
        reply = self.reply("mega charizard x ex", self.search(), partial)
        self.assertEqual(self.ids(reply), PRICIEST_FIRST)
        self.assertEqual(
            reply["text"], f"There are 6 English versions of **{NAME}**, from **$4.83** to **$512.35**. {TAP_HINT}")
        self.assertEqual((reply["choice"]["kind"], reply["choice"]["intent"]), ("pick_printing", "pick"))

    def test_a_partial_list_without_a_question_is_completed(self) -> None:
        reply = self.reply("mega charizard x ex", self.search(),
                           message([text("The English ones are 125/094, 130/094 and 109/094.")]))
        self.assertEqual(self.ids(reply), PRICIEST_FIRST)
        self.assertIsNotNone(reply["choice"])

    def test_printings_missing_from_the_search_page_are_listed(self) -> None:
        reply = self.reply("Show me the mega charizard x ex card", self.search(limit=1), message([text(WHICH)]))
        self.assertEqual(self.ids(reply), PRICIEST_FIRST)

    def test_both_spellings_of_an_ex_name_are_one_card(self) -> None:
        self.add("ex4-92", "Raikou ex", "Team Magma vs Team Aqua", "92/95", "Rare", 339.99)
        self.add("bw5-105", "Raikou-EX", "Dark Explorers", "105/108", "Ultra Rare", 322.07)
        self.add("tcgp-A4a-25", "Raikou ex", "Secluded Springs", "25", "4 Diamond", None)
        reply = self.reply("raikou ex", self.search("raikou ex", limit=1),
                           message([text("None are from 30th Celebration. Which Raikou ex do you mean?")]))
        self.assertEqual(self.ids(reply), ["ex4-92", "bw5-105"])
        self.assertEqual(
            reply["text"], f"There are 2 English versions of **Raikou ex**, from **$322.07** to **$339.99**. {TAP_HINT}")

    def test_the_set_they_were_asking_about_leads(self) -> None:
        self.add("me55-154", "Gengar ex", "30th Celebration", "154/128", "Special Illustration Rare", 48.85)
        self.add("ex6-108", "Gengar ex", "FireRed & LeafGreen", "108/112", "Ultra Rare", 5499.99)
        self.add("sv5-193", "Gengar ex", "Temporal Forces", "193/162", "Special Illustration Rare", 44.85)
        first = self.reply("30th gengar", message([text("Gengar (30th Celebration 94/102) is $38.53.")]))
        reply = self.reply("gengar ex", self.search("gengar ex"), message([text("Which Gengar ex do you mean?")]),
                           thread_id=first["thread_id"])
        self.assertEqual(self.ids(reply), ["me55-154", "ex6-108", "sv5-193"])
        self.assertEqual(reply["text"], "**Gengar ex** (30th Celebration 154/128) is **$48.85**. "
                                        f"There are 2 other English versions from other sets. {TAP_HINT}")
        # Hours later it is a fresh question: the plain list.
        self.conn.execute("UPDATE assistant_messages SET created_at = ?",
                          ((datetime.now(timezone.utc) - timedelta(hours=20)).isoformat(),))
        self.conn.commit()
        later = self.reply("gengar ex", self.search("gengar ex"), message([text("Which Gengar ex do you mean?")]),
                           thread_id=first["thread_id"])
        self.assertTrue(later["text"].startswith("There are 3 English versions of **Gengar ex**"), later["text"])

    def test_price_filler_words_count_as_the_name_alone(self) -> None:
        for question in ("how much is mega charizard x ex", "Mega Charizard X ex price?", "what's mega charizard x ex worth"):
            reply = self.reply(question, self.search(), message([text(WHICH)]))
            self.assertEqual(len(reply["cards"]), 6, question)

    def test_a_tap_on_a_listed_card_is_a_pick(self) -> None:
        first = self.reply("mega charizard x ex", self.search(), message([text(WHICH)]))
        self.reply(f"I mean {NAME} ({PROMOS} 029)", message([text("It's $4.83.")]), thread_id=first["thread_id"],
                   context={"source": "home", "card_ids": ["mep-29"]})
        self.assertIn("The user tapped this card to pick it", self.turn_context())

    def test_a_direct_answer_is_left_alone(self) -> None:
        first = self.reply("Any Charizard promos?", message([text("Yes, a few.")]))
        reply = self.reply("mega charizard x ex", self.search(),
                           message([text(f"The {NAME} promo (#023) is $22.04.")]), thread_id=first["thread_id"])
        self.assertEqual(reply["text"], f"The {NAME} promo (#023) is $22.04.")
        self.assertEqual(self.ids(reply), ["mep-23"])
        self.assertIsNone(reply["choice"])

    def test_more_than_a_name_keeps_the_models_own_question(self) -> None:
        reply = self.reply("is mega charizard x ex from the promos any good", self.search(), message([text(WHICH)]))
        self.assertNotIn("There are 6", reply["text"])

    def test_japanese_only_when_asked(self) -> None:
        # Japanese USD prices count only from TCGplayer; these have none, so they show unpriced.
        reply = self.reply("mega charizard x ex japanese", self.search(), message([text(WHICH)]))
        self.assertEqual(set(self.ids(reply)), {"m2_ja-110", "m2_ja-116"})
        self.assertIn("There are 2 Japanese versions", reply["text"])
        self.assertIn("none has a price right now", reply["text"])

    def test_more_than_ten_shows_the_ten_priciest(self) -> None:
        for index in range(14):
            self.add(f"gen-{index}", "Snorlax", f"Set {index}", str(index + 1), price=float(index + 1))
        reply = self.reply("snorlax", self.search("Snorlax"), message([text("Which Snorlax do you mean?")]))
        self.assertEqual(self.ids(reply), [f"gen-{index}" for index in range(13, 3, -1)])
        self.assertIn("There are 14 English versions of **Snorlax**, from **$1.00** to **$14.00**.", reply["text"])
        self.assertIn("Here are the 10 priciest of the 14.", reply["text"])

    def test_one_row_per_card_no_sealed_unpriced_last(self) -> None:
        self.add("neo-1", "Lugia", "Neo Genesis", "9/111", price=300.0, tcgplayer_id="555")
        self.add("tcgplayer-555", "Lugia", "Neo Genesis TCGplayer", "009/111", price=299.0, tcgplayer_id="555")
        self.add("tcgplayer-777", "Lugia", "League Promo", "", price=12.0, tcgplayer_id="777")
        self.add("aqua-1", "Lugia", "Aquapolis", "149/147")
        self.add("box-1", "Lugia", "Lugia Box", "", price=80.0, supertype="Sealed")
        self.conn.execute("UPDATE cards SET supertype = ? WHERE id = 'box-1'", (printings_sealed(),))
        self.conn.commit()
        reply = self.reply("lugia", self.search("Lugia"), message([text("Which Lugia do you mean?")]))
        self.assertEqual(self.ids(reply), ["neo-1", "tcgplayer-777", "aqua-1"])
        self.assertIn("There are 3 English versions", reply["text"])
        self.assertIn("1 of them has no price right now.", reply["text"])

    def test_owned_and_default_printing_rules_still_answer_directly(self) -> None:
        self.holding("own", USER_A, "me2-13")
        self.conn.commit()
        answer = f"Your {NAME} (013/094) is $6.50."
        reply = self.reply("how much is mega charizard x ex", self.search(), message([text(answer)]))
        self.assertEqual((reply["text"], self.ids(reply), reply["choice"]), (answer, ["me2-13"], None))
        self.add("svx-1", "Umbreon ex", "Prismatic", "60/131", price=5.0)
        self.add("svx-2", "Umbreon ex", "Prismatic", "161/131", price=900.0)
        self.add("svx-3", "Umbreon ex", "Prismatic", "140/131", price=20.0)
        answer = "Umbreon ex (161/131) is $900.00. There are also 60/131 and 140/131."
        reply = self.reply("umbreon ex price", self.search("Umbreon ex"), message([text(answer)]))
        self.assertEqual(reply["text"], answer)
        self.assertIsNone(reply["choice"])

    def test_an_add_keeps_its_own_flow(self) -> None:
        reply = self.reply("add mega charizard x ex to my collection", self.search(), message([text(WHICH)]))
        self.assertEqual(reply["choice"]["intent"], "add")
        self.assertNotIn("There are 6", reply["text"])


def printings_sealed() -> str:
    from mcp_server.tools import SEALED_SUPERTYPE

    return SEALED_SUPERTYPE


class GoldTests(RealQuestionCase):
    def test_results_mark_only_gold_cards(self) -> None:
        self.add("swsh-1", NAME, "Sword Set", "200/198", "Rare Rainbow", 9.0)
        self.add("sm_ja-1", NAME, "SM Set", "100/095", "Hyper Rare", language="Japanese")
        self.reply("mega charizard x ex gold", self.search(limit=20), message([text("It's $179.89.")]))
        result = self.client.messages.calls[1]["messages"][-1]["content"][0]["content"]
        self.assertEqual(result.count('"finish":"gold"'), 2, result)  # me2-130 and the Japanese Mega Ultra Rare
        self.assertEqual(finish.gold_ids(self.conn, ["me2-130", "m2_ja-116", "me2-125", "swsh-1", "sm_ja-1"]),
                         {"me2-130", "m2_ja-116"})

    def test_gold_one_names_the_card_just_shown(self) -> None:
        first = self.reply("mega charizard x ex", self.search(), message([text(WHICH)]))
        reply = self.reply("gold one", message([text(f"The gold {NAME} (130/094) is $179.89.")]),
                           thread_id=first["thread_id"])
        self.assertIn("The gold card they mean is one you just showed", self.turn_context())
        self.assertIn("card_id: me2-130", self.turn_context())
        self.assertEqual(self.ids(reply), ["me2-130"])

    def test_no_gold_note_for_other_words_or_no_gold_card(self) -> None:
        history = [{"role": "assistant", "text": "x", "cards": [{"card_id": "me2-130", "name": NAME}]}]
        self.assertIsNotNone(finish.gold_note(self.conn, history, "the gold one"))
        for question in ("gold star charizard", "raikou ex", "gold magikarp"):
            self.assertIsNone(finish.gold_note(self.conn, history, question), question)
        history[0]["cards"] = [{"card_id": "me2-125", "name": NAME}]
        self.assertIsNone(finish.gold_note(self.conn, history, "gold one"))

    def test_prompt_rule(self) -> None:
        self.assertIn('marks finish "gold"', SYSTEM_PROMPT)
        self.assertIn("in the same answer that gives it", SYSTEM_PROMPT)


class PhotoFollowupTests(RealQuestionCase):
    def setUp(self) -> None:
        super().setUp()
        self.add("clb-6", "Magikarp", "Classic Blastoise", "006/034", price=2.5)
        self.add("sv6-45", "Seaking", "Twilight Masquerade", "045/167", price=0.2)
        self.add("rai-1", "Raikou ex", "Team Magma", "92/95", price=70.0)

    def photo(self, ids=("clb-6", "sv6-45"), thread_id=None, answer="Magikarp and Seaking.") -> dict:
        return self.reply("What cards are in this photo?", message([text(answer)]), thread_id=thread_id,
                          context={"source": "home", "attached_card_ids": list(ids)})

    def thread_with_photo(self) -> str:
        first = self.reply("mega charizard x ex", self.search(), message([text(WHICH)]))
        return self.photo(thread_id=first["thread_id"])["thread_id"]

    def test_all_the_cards_means_the_photo(self) -> None:
        thread_id = self.thread_with_photo()
        wrong = message([
            text(f"Here are the cards: {NAME} (125/094) is $512.35 and {NAME} (130/094) is $179.89."),
            tool_use("show_cards", {"cards": [{"card_id": i} for i in PRICIEST_FIRST]}, "s1"),
        ], "tool_use")
        for question in ("all the cards", "get me all the price"):
            reply = self.reply(question, wrong, thread_id=thread_id)
            self.assertEqual(set(self.ids(reply)), {"clb-6", "sv6-45"}, question)
            self.assertIn("Magikarp", reply["text"])
            self.assertNotIn("Charizard", reply["text"])
            self.assertIsNone(reply["choice"])
            context = self.turn_context()
            self.assertIn("showed exactly these 2 cards", context)
            self.assertIn("no older cards", context)
            self.assertIn("suggest a closer or straighter photo", context)
            self.assertNotIn("Charizard", context)

    def test_a_good_answer_keeps_its_words(self) -> None:
        thread_id = self.thread_with_photo()
        answer = "I could only read these 2: Magikarp ($2.50) and Seaking ($0.20). Try a closer photo for the rest."
        reply = self.reply("all of them", message([text(answer)]), thread_id=thread_id)
        self.assertEqual(reply["text"], answer)
        self.assertEqual(self.ids(reply), ["clb-6", "sv6-45"])

    def test_an_unrelated_question_is_not_forced_onto_the_photo(self) -> None:
        thread_id = self.thread_with_photo()
        reply = self.reply("how much is raikou ex", self.search("Raikou ex"),
                           message([text("Raikou ex (92/95) is $70.00.")]), thread_id=thread_id)
        self.assertEqual(self.ids(reply), ["rai-1"])
        self.assertIn("clearly about something else, ignore this note", self.turn_context())

    def test_the_newest_photo_wins(self) -> None:
        thread_id = self.thread_with_photo()
        self.photo(ids=("rai-1",), thread_id=thread_id, answer="That's Raikou ex.")
        reply = self.reply("all the cards", message([text("Raikou ex is $70.00.")]), thread_id=thread_id)
        self.assertEqual(self.ids(reply), ["rai-1"])
        self.assertIn("showed exactly this 1 card", self.turn_context())
        self.assertNotIn("Magikarp", self.turn_context())

    def test_the_photo_is_forgotten_after_three_messages(self) -> None:
        thread_id = self.thread_with_photo()
        for _ in range(3):
            self.reply("thanks", message([text("Anytime.")]), thread_id=thread_id)
        self.reply("all the cards", message([text("Which ones?")]), thread_id=thread_id)
        self.assertNotIn("The last photo they sent", self.turn_context())

    def test_rules_without_a_thread(self) -> None:
        photo = {"role": "user", "text": "?", "attached": ["a", "b"]}
        answer = {"role": "assistant", "text": "A, B", "cards": [{"card_id": "a"}]}
        other = [{"role": "user", "text": "raikou"}, {"role": "assistant", "text": "R", "cards": [{"card_id": "r"}]}]
        for question in ("all the cards", "all of them", "get me all the price", "how much are they all?"):
            self.assertTrue(photo_followup.find([photo, answer], question).whole, question)
        for question in ("all my cards", "all the charizards", "add all of them", "raikou ex", "the prices"):
            self.assertFalse(photo_followup.find([photo, answer], question).whole, question)
        # Other cards were shown since: "all of them" could be those, "the photo" can't.
        moved = photo_followup.find([photo, answer, *other], "all of them")
        self.assertEqual((moved.whole, moved.moved_on), (False, True))
        self.assertTrue(photo_followup.find([photo, answer, *other], "all the cards in the photo").whole)
        # One card we asked about ("which of these is yours?") was never identified.
        unsure = [{**photo, "attached": ["a"]}, {**answer, "choice": {"kind": "pick_printing"}}]
        self.assertIsNone(photo_followup.find(unsure, "all the cards"))


class OldTopicTests(RealQuestionCase):
    def test_a_new_name_is_searched_alone(self) -> None:
        first = self.reply("30th celebration pikachu", message([text("It's $5.")]))
        self.reply("raikou ex", message([text("Raikou ex is $70.")]), thread_id=first["thread_id"])
        context = self.turn_context()
        self.assertIn("search the name alone: a set they named before is only a hint", context)
        self.assertIn("about this same card in a set, keep that set", context)
        self.assertNotIn("they still mean that set", context)
        self.assertNotIn("previous message was about", context)

    def test_the_age_of_the_last_message_is_a_turn_note_only(self) -> None:
        first = self.reply("30th celebration pikachu", message([text("It's $5.")]))
        old = (datetime.now(timezone.utc) - timedelta(hours=22)).isoformat()
        self.conn.execute("UPDATE assistant_messages SET created_at = ?", (old,))
        self.conn.commit()
        self.reply("how much is lugia right now", message([text("Which Lugia?")]), thread_id=first["thread_id"])
        call = self.client.messages.calls[-1]
        self.assertIn("previous message was about 22 hours ago", self.turn_context())
        self.assertNotIn("hours ago", str(call["messages"][:-1]) + str(call["system"]))

    def test_age_note_limits(self) -> None:
        now = datetime(2026, 12, 25, 12, tzinfo=timezone.utc)
        at = lambda hours: [{"role": "assistant", "created_at": (now - timedelta(hours=hours)).isoformat()}]  # noqa: E731
        self.assertIsNone(followups.age_note(at(2), now))
        self.assertIn("3 days", followups.age_note(at(72), now))
        self.assertIsNone(followups.age_note([], now))
        self.assertIsNone(followups.age_note([{"role": "user"}], now))

    def test_a_sentence_that_points_back_gets_no_new_card_note(self) -> None:
        first = self.reply("what's in the 30th celebration set", message([text("Pikachu and more.")]))
        self.reply("and umbreon?", message([text("Umbreon is $9.")]), thread_id=first["thread_id"])
        self.assertNotIn("a card name on its own", self.turn_context())

    def test_prompt_rule(self) -> None:
        self.assertIn("is a hint, not a filter", SYSTEM_PROMPT)
        self.assertIn("Never open with not finding something they didn't ask for", SYSTEM_PROMPT)
        self.assertIn('"and Umbreon?" right after a set question keep the earlier subject', SYSTEM_PROMPT)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class NameOnlyTests(unittest.TestCase):
    def asked(self, question: str, *names: str) -> list[str]:
        return [ref["name"] for ref in printings._asked_names(question, [{"name": name} for name in names])]

    def test_name_only_messages(self) -> None:
        self.assertEqual(self.asked("kyogre ex", "Kyogre-EX", "Kyogre"), ["Kyogre-EX"])
        self.assertEqual(self.asked("charizard ex", "Charizard-EX", "Charizard ex"), ["Charizard ex", "Charizard-EX"])
        self.assertEqual(self.asked("How much is N's Zoroark ex right now?", "N's Zoroark ex"), ["N's Zoroark ex"])
        for question in ("my charizard", "charizard from 151", "charizard ex psa 10", "is charizard rare", "charizards"):
            self.assertEqual(self.asked(question, "Charizard"), [], question)

    def test_unpriced_sentences(self) -> None:
        cards = [{"price_usd": None}, {"price_usd": None}]
        self.assertEqual(printings._sentence("Mew", "English", cards),
                         f"There are 2 English versions of **Mew**, but none has a price right now. {TAP_HINT}")
        self.assertIn(", at **$3.00**. 1 of them has no price", printings._sentence("Mew", "English", [
            {"price_usd": 3.0}, {"price_usd": None}]))
        self.assertIn("Here are 10 of the 12, priciest first.", printings._sentence(
            "Mew", "English", [{"price_usd": 1.0}] * 4 + [{"price_usd": None}] * 8))


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
