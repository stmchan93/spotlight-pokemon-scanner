"""A stated count that introduces a bullet list matches the bullets (prod 2026-12-25: "Here are the next
three:" over two). fix_shown_count sets such counts to the tile count, which includes the card named first."""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path

TESTS_DIR = Path(__file__).resolve().parent
for path in (TESTS_DIR, TESTS_DIR.parent):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, FakeClient, message, text, tool_use  # noqa: E402

from mcp_server.assistant import length_guard  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant.engine import AssistantEngine
    from mcp_server.assistant.tools import AssistantToolbox

GROUDON = (
    "Your biggest gain since you added it is **Primal Groudon-EX** (Ancient Origins 97/98), up **$14.05** to "
    "**$365.56**. Here are the next {}:\n\n"
    "- **Moltres & Zapdos & Articuno-GX** (Hidden Fates 66/68): up **$9.10**\n"
    "- **Moltres & Zapdos & Articuno-GX** (Hidden Fates 69/68): up **$7.25**"
)


def listed(intro: str, bullets: int) -> str:
    return intro + "\n\n" + "\n".join(f"- **Card {chr(65 + i)}**: **$5.00**" for i in range(bullets))


class ListCountTests(unittest.TestCase):
    def check(self, intro: str, bullets: int, want: str) -> None:
        fixed = length_guard.fix_list_counts(listed(intro, bullets))
        self.assertEqual(fixed, listed(want, bullets))
        self.assertEqual(length_guard.fix_list_counts(fixed), fixed)

    def test_production_answer(self) -> None:
        self.assertEqual(length_guard.fix_list_counts(GROUDON.format("three")), GROUDON.format("two"))

    def test_the_tile_count_does_not_overwrite_a_list_count(self) -> None:
        # Three tiles (Groudon and the two bullets) turned a correct "two" into "three".
        right = GROUDON.format("two")
        self.assertEqual(length_guard.fix_shown_count(right, 3), right)
        self.assertEqual(length_guard.stated_shown_counts(right), [])

    def test_words_and_digits_keep_their_style(self) -> None:
        for intro, bullets, want in (
            ("The other 2:", 3, "The other 3:"),
            ("Here are five:", 4, "Here are four:"),
            ("Here's the top 5 by price:", 3, "Here's the top 3 by price:"),
            ("**Here are the next three:**", 2, "**Here are the next two:**"),
            ("Groudon leads, and here are the next 3:", 2, "Groudon leads, and here are the next 2:"),
            ("Your next three biggest gainers are:", 2, "Your next two biggest gainers are:"),
            ("Here are three cards from the past 30 days under $50:", 2,
             "Here are two cards from the past 30 days under $50:"),
            ("There are 18 English versions. Here are the 10 priciest of the 18:", 8,
             "There are 18 English versions. Here are the 8 priciest of the 18:"),
        ):
            with self.subTest(intro):
                self.check(intro, bullets, want)

    def test_one_bullet_reads_right(self) -> None:
        for intro, want in (
            ("Here are the next three:", "Here is the next one:"),
            ("Here are the next 3:", "Here is the next one:"),
            ("The other two are:", "The other one is:"),
            ("Here are 3 cards worth grading:", "Here is 1 card worth grading:"),
            ("Here are three cards that are up:", "Here is one card that is up:"),
            ("Here are two copies you have:", "Here is one copy you have:"),
            ("Here are your top 5 gainers this month:", "Here is your top gainer this month:"),
            ("Here are the 3 cheapest:", "Here is the cheapest:"),
            ("Here are 3 of your cards:", "Here is 1 of your cards:"),
            ("These are two options:", "This is one option:"),
        ):
            with self.subTest(intro):
                self.check(intro, 1, want)

    def test_counts_that_do_not_introduce_the_list_stay(self) -> None:
        for intro in (
            "3 of your cards are worth grading:",
            "There are 18 English versions:",
            "Here are the 10 priciest of the 18.",
            "Here are the past 30 days of moves:",
            "Here are the last 30 days:",
            "Here are the 151 cards:",
            "Here are 1,200 cards:",
            "The top 3 cards make up 60% of the value:",
            "Umbreon (Prismatic Evolutions 161/131) is $900:",
            "Here are 8 cards, including:",
            "Here are the top 3 gainers and losers:",
        ):
            with self.subTest(intro):
                self.check(intro, 2, intro)

    def test_no_list_after_the_count(self) -> None:
        for line in ("Here are the next three:", "Here are three cards worth a look.", "Here are three:\n\nUmbreon."):
            self.assertEqual(length_guard.fix_list_counts(line), line)
        self.assertEqual(length_guard.fix_list_counts(""), "")

    def test_nested_split_and_copy_counts(self) -> None:
        nested = "Here are two:\n\n- **A**\n  - raw $5\n  - PSA 10 $50\n- **B**"
        split = "Here are four:\n\n- **A**\n- **B**\n\nGraded:\n\n- **C**\n- **D**"
        copies = "Here are your 3 cards:\n\n- **A** ×2\n- **B**"
        for line in (nested, split, copies):
            self.assertEqual(length_guard.fix_list_counts(line), line)

    def test_after_a_trim(self) -> None:
        trimmed = length_guard.trim_to_limit(listed("Here are five:", 5), 12)
        self.assertEqual(length_guard.fix_list_counts(trimmed), listed("Here are three:", 3))

    def test_tile_counts_without_a_list_still_follow_the_tiles(self) -> None:
        self.assertEqual(length_guard.fix_shown_count("Here are the first 20 by price.", 12),
                         "Here are the first 12 by price.")


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class ListCountEngineTests(AssistantCase):
    def test_final_text_is_fixed(self) -> None:
        answer = "Pikachu ex leads. Here are the next three:\n\n- **Pikachu ex**: **$120.00**\n- Second pick"
        client = FakeClient([
            message([tool_use("search_cards", {"filter": {"text": "pikachu"}}, "s1")], "tool_use"),
            message([text(answer)]),
        ])
        engine = AssistantEngine(self.config, AssistantToolbox(self.tools), client)
        turn = asyncio.run(engine.run_turn(owner_user_id=USER_A, history=[], question="How is Pikachu ex doing?"))
        self.assertIn("Here are the next two:", turn.text)


if __name__ == "__main__":
    unittest.main()
