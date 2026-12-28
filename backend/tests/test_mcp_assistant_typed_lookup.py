"""Short typed lookups read against the catalog (see assistant/typed_lookup.py)."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, message, text  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import typed_lookup

THIRTIETH = "30th Celebration"
CARDS = (
    ("hgss4-35", "Haunter", "35/102", "HS—Triumphant"),
    ("base1-35", "Magikarp", "35/102", "Base"),
    ("base1-4", "Charizard", "4/102", "Base"),
    ("base4-4", "Charizard", "4/130", "Base Set 2"),
    ("me55-95", "Zorua", "095/128", THIRTIETH),
    ("me55-151", "Mew", "151/128", THIRTIETH),
    ("swsh7-102", "Zorua", "102/203", "Evolving Skies"),
    ("swsh7-215", "Umbreon VMAX", "215/203", "Evolving Skies"),
    ("me4-116", "Mega Greninja ex", "116/086", "Chaos Rising"),
    ("me4-10", "Ho-Oh", "010/086", "Chaos Rising"),
    ("pl4-1", "Arceus", "1/99", "Arceus"),
    ("sv10-81", "Team Rocket's Mewtwo ex", "081/182", "Destined Rivals"),
    ("base5-1", "Dark Alakazam", "1/82", "Team Rocket"),
    ("base3-5", "Gengar", "5/62", "Fossil"),
    ("sv3pt5-25", "Pikachu", "025/165", "151"),
    ("swsh4-151", "Pikachu", "151/185", "Vivid Voltage"),
    ("tcgp-A1-35", "Magikarp", "35/102", "Genetic Apex"),
)


def _asked(*texts: str, cards: list[dict] | None = None, hours: float = 0) -> list[dict]:
    at = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
    out: list[dict] = []
    for value in texts:
        out += [{"role": "user", "text": value, "created_at": at},
                {"role": "assistant", "text": "Answer.", "cards": cards or [], "created_at": at}]
    return out


class TypedCase(AssistantCase):
    def setUp(self) -> None:
        super().setUp()
        for card_id, name, number, set_name in CARDS:
            self.card(card_id, name, number=number, set_name=set_name)
        self.card("sealed-1", "30th", number="", set_name=THIRTIETH)
        self.conn.execute("UPDATE cards SET supertype = 'Sealed Product' WHERE id = 'sealed-1'")
        self.conn.commit()

    def add(self, card_id: str, name: str, number: str, set_name: str, **columns: str) -> None:
        self.card(card_id, name, number=number, set_name=set_name)
        for column, value in columns.items():
            self.conn.execute(f"UPDATE cards SET {column} = ? WHERE id = ?", (value, card_id))
        self.conn.commit()

    def note(self, question: str, history: list[dict] | None = None, game: str | None = "pokemon") -> str | None:
        return typed_lookup.note(self.conn, history or [], question, game=game)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class NumberTests(TypedCase):
    def test_a_number_alone_offers_the_cards_that_have_it(self) -> None:
        for question in ("35/102", "#35/102", "035/102", "# 35 / 102", "how much is 35/102?"):
            note = self.note(question)
            self.assertIn("hgss4-35", note, question)
            self.assertIn("base1-35", note, question)
            self.assertIn("ask which one they mean", note, question)
            self.assertNotIn("tcgp-", note, question)

    def test_leading_zeros_in_the_catalog(self) -> None:
        self.assertIn("me55-95", self.note("95/128"))
        self.assertIn("me4-10", self.note("10/86"))

    def test_a_number_after_a_name_narrows_that_card(self) -> None:
        for question in ("35/102", "#35", "35"):
            note = self.note(question, _asked("magikarp"))
            self.assertIn("base1-35", note, question)
            self.assertNotIn("hgss4-35", note, question)
        # Another card's number is still a number.
        self.assertIn("hgss4-35", self.note("35/102", _asked("zorua")))

    def test_a_number_on_a_card_just_shown(self) -> None:
        note = self.note("35/102", _asked("show me some water cards", cards=[{"card_id": "base1-35", "name": "Magikarp"}]))
        self.assertNotIn("hgss4-35", note)

    def test_english_first_and_no_copies(self) -> None:
        self.add("x_ja-35", "Vikavolt", "035/102", "ステラミラクル", language="Japanese")
        self.add("tcgplayer-9", "Magikarp", "035/102", "Base Set")
        note = self.note("35/102")
        self.assertNotIn("x_ja-35", note)
        self.assertNotIn("tcgplayer-9", note)
        self.assertIn("x_ja-35", self.note("japanese 35/102"))

    def test_the_turns_game_comes_first(self) -> None:
        self.add("lorcana~1", "Elsa", "35/102", "The First Chapter", game="lorcana")
        self.assertNotIn("lorcana~1", self.note("35/102"))
        self.assertNotIn("base1-35", self.note("35/102", game="lorcana"))
        self.assertIn("lorcana~1", self.note("35/102", game=None))

    def test_many_matches_are_capped(self) -> None:
        for index in range(10):
            self.add(f"cap-{index}", f"Card {index}", "77/88", f"Set {index}")
        self.assertIn("and 4 more", self.note("77/88"))

    def test_other_numbers_are_left_alone(self) -> None:
        for question in ("10", "35", "#35", "2", "psa 10", "999/998", "$35/102", "magikarp 35/102"):
            self.assertIsNone(self.note(question), question)
        self.assertIsNone(self.note("10", _asked("magikarp")))


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class SetNameTests(TypedCase):
    def test_a_set_after_a_name_narrows_that_card(self) -> None:
        for question, card_id in (("30th", "me55-95"), ("the 30th one", "me55-95"), ("evolving skies", "swsh7-102"),
                                  ("evolvng skies", "swsh7-102"), ("evolving", "swsh7-102")):
            note = self.note(question, _asked("zorua"))
            self.assertIn(card_id, note, question)
            self.assertNotIn("me55-151", note, question)
        self.assertIn("base1-4", self.note("base set", _asked("how much is charizard?")))
        self.assertNotIn("base4-4", self.note("base set", _asked("charizard")))

    def test_many_sets_share_the_word(self) -> None:
        # Production's catalog (2026-12-27): seven "30th" sets, four of them Japanese.
        self.add("me55c-1", "Mew", "1/30", f"{THIRTIETH}: Classic Collection")
        self.add("tcgplayer-1", "Hisuian Zorua", "145/128", f"ME: {THIRTIETH}")
        for index, name in enumerate(("30th セレブレーション", "30th セレブレーション デッキ", "M6a: 30th", "MF: 30th Deck")):
            self.add(f"x{index}_ja-1", "Eevee", "1/21", name, language="Japanese")
        note = self.note("30th", _asked("zorua"))
        self.assertIn("me55-95", note)
        self.assertNotIn("_ja-", note)

    def test_the_next_set_and_a_fragment_keep_the_card(self) -> None:
        self.assertIn("swsh7-102", self.note("evolving skies", _asked("zorua", "30th")))
        self.assertIn("swsh7-215", self.note("vmax", _asked("umbreon", "evolving skies")))
        self.assertIn("swsh7-215", self.note("evolving skies", _asked("umbreon", "vmax")))
        self.assertIn("no gengar ex in that set", self.note("ex", _asked("gengar", "fossil")))

    def test_a_misspelled_name_comes_from_the_reply(self) -> None:
        history = _asked("zoruaa", cards=[{"card_id": "me55-95", "name": "Zorua"}])
        self.assertIn("swsh7-102", self.note("evolving skies", history))

    def test_the_card_is_not_in_that_set(self) -> None:
        self.assertIn("no zorua in that set", self.note("base set", _asked("zorua")))
        self.assertIsNone(self.note("chaos", _asked("zorua")))  # one plain word, and nothing to back it up

    def test_a_set_with_no_card_before_it_is_the_set(self) -> None:
        for history in ([], _asked("top risers this month"), _asked("zorua", hours=30)):
            for question in ("30th", "evolving skies", "base set", "chaos rising"):
                note = self.note(question, history)
                self.assertIn("is the name of a set", note, question)
                self.assertNotIn("card_id", note, question)

    def test_a_set_can_continue_the_last_question(self) -> None:
        note = self.note("evolving skies", _asked("what's rising in Chaos Rising"))
        self.assertIn('continues their last question ("what\'s rising in Chaos Rising")', note)
        self.assertNotIn("last question", self.note("evolving skies", _asked("top risers", hours=30)))

    def test_the_set_151_is_not_a_number(self) -> None:
        note = self.note("151", _asked("pikachu"))
        self.assertIn("sv3pt5-25", note)
        self.assertNotIn("swsh4-151", note)

    def test_a_card_name_is_still_a_card_name(self) -> None:
        for question in ("arceus", "zorua", "umbreon vmax", "mew"):
            self.assertIsNone(self.note(question, _asked("30th zorua")), question)

    def test_everyday_words_are_left_alone(self) -> None:
        for question in ("ex", "perfect", "next", "rising", "please", "thanks", "gold one", "show me more", "skies cards"):
            self.assertIsNone(self.note(question, _asked("zorua")), question)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class CardAndSetTests(TypedCase):
    def test_a_set_name_with_a_price_word_is_not_a_mover_question(self) -> None:
        for question in ("mega green ninja ex choas rising", "greninja chaos rising", "chaos rising mega greninja ex",
                         "how much is mega greninja ex from chaos rising"):
            note = self.note(question)
            self.assertIn("me4-116", note, question)
            self.assertIn("not a question about price movement", note, question)
            self.assertNotIn("me4-10)", note, question)
        self.assertIn('"psa 10" version', self.note("greninja chaos rising psa 10"))

    def test_real_mover_and_set_questions_get_no_note(self) -> None:
        for question in ("what's rising in Chaos Rising", "top risers this month", "chaos rising risers",
                         "is greninja chaos rising going up", "is chaos rising going up", "chaos rising booster box",
                         "trending in chaos rising", "add greninja chaos rising", "chaos rising release date"):
            self.assertIsNone(self.note(question), question)

    def test_the_card_is_not_in_the_named_set(self) -> None:
        self.assertIn("no zorua in that set", self.note("zorua chaos rising"))
        self.assertIn("no gengar ex in that set", self.note_for_gengar_ex())

    def note_for_gengar_ex(self) -> str:
        self.add("ex6-108", "Gengar ex", "108/112", "FireRed & LeafGreen")
        return str(self.note("gengar ex fossil"))

    def test_words_that_open_a_card_name_are_not_the_set(self) -> None:
        self.assertIsNone(self.note("team rocket mewtwo ex"))


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class TypedThreadTests(TypedCase):
    """Through the HTTP route: the note reaches the model, and only one of them does."""

    def setUp(self) -> None:
        super().setUp()
        self.build(unlimited_user_ids=frozenset({USER_A}))

    def context(self, *questions: str) -> str:
        thread_id = None
        for question in questions:
            self.client.queue(message([text("Answer.")]))
            response = self.ask(question, thread_id=thread_id)
            self.assertEqual(response.status_code, 200, response.text)
            thread_id = response.json()["thread_id"]
        content = self.client.messages.calls[-1]["messages"][-1]["content"]
        return "\n".join(block["text"] for block in content[:-1])

    def test_number(self) -> None:
        self.assertIn("base1-35", self.context("35/102"))

    def test_set_after_name_replaces_the_card_name_note(self) -> None:
        context = self.context("zorua", "30th")
        self.assertIn("me55-95", context)
        self.assertNotIn("a card name on its own", context)

    def test_card_and_set(self) -> None:
        self.assertIn("me4-116", self.context("mega green ninja ex choas rising"))

    def test_a_name_after_a_set_keeps_the_card_name_note(self) -> None:
        context = self.context("30th", "umbreon vmax")
        self.assertIn("a card name on its own", context)
        self.assertNotIn("names a set", context)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
