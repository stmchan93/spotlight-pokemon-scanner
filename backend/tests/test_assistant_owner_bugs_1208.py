"""Owner-reported chat bugs, staging 2026-12-08.

1. A typed '<show_cards>{...}</show_cards>' block rendered as text under the answer.
2. "What's the most valuable card in my collection?" ran get_my_collection with holding_type=raw,
   so a raw Lorcana card beat three PSA 10 slabs; with two collections the answer says which.
"""

from __future__ import annotations

import asyncio
import sys
import unittest
from unittest import mock
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, FakeClient, message, text, tool_use  # noqa: E402

from catalog_tools import utc_now  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant.engine import (
        SYSTEM_PROMPT,
        AssistantEngine,
        build_messages,
        correct_tool_arguments,
        extract_internal_tags,
        split_suggestions,
        strip_pseudo_calls,
    )
    from mcp_server.assistant.tools import TOOL_DEFINITIONS, AssistantToolbox

# The exact shape the owner saw (multi-line, spaces, label null).
LEAKED_ANSWER = (
    "Your most valuable item is a **PSA 10 1st Edition Shadowless Charizard** (Base 4/102) at **$409,539.86**. "
    "Next are a **PSA 10 Umbreon VMAX** (Evolving Skies 215/203) at **$4,473.73** and a **PSA 10 Poncho-wearing "
    "Pikachu** (XY Promos 203/XY-P) at **$2,229.22**.\n\n"
    "<show_cards>\n"
    '{"cards":[{"card_id":"base1-4","variant":"1st Edition Shadowless Holofoil","grader":"PSA","grade":"10"},'
    '{"card_id":"swsh7-215","variant":"Holofoil","grader":"PSA","grade":"10"},'
    '{"card_id":"xyp_ja-203","variant":"Holofoil","grader":"PSA","grade":"10"}],"label":null}\n'
    "</show_cards>"
)
LEAKED_SPACED = (
    "Your top card is Pikachu ex at $120.00.\n\n< show_cards >\n  {\n    \"cards\": [\n      {\"card_id\": \"ssp-1\", "
    "\"variant\": null, \"grader\": null, \"grade\": null}\n    ],\n    \"label\": null\n  }\n</ show_cards >\n"
)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class LeakedShowCardsTextTests(unittest.TestCase):
    def test_exact_leaked_block_is_stripped_and_parsed(self) -> None:
        clean, cards = extract_internal_tags(LEAKED_ANSWER)
        self.assertNotIn("show_cards", clean)
        self.assertNotIn("{", clean)
        self.assertTrue(clean.endswith("at **$2,229.22**."))
        self.assertEqual([card["card_id"] for card in cards], ["base1-4", "swsh7-215", "xyp_ja-203"])
        self.assertEqual((cards[0]["grader"], cards[0]["grade"]), ("PSA", "10"))

    def test_spaced_tags_and_pretty_json(self) -> None:
        clean, cards = extract_internal_tags(LEAKED_SPACED)
        self.assertEqual(clean, "Your top card is Pikachu ex at $120.00.")
        self.assertEqual([card["card_id"] for card in cards], ["ssp-1"])

    def test_unclosed_empty_and_stray_tags(self) -> None:
        clean, cards = extract_internal_tags('Here you go.\n<show_cards>{"cards":[{"card_id":"ssp-1"')
        self.assertEqual((clean, cards), ("Here you go.", None))
        self.assertEqual(extract_internal_tags("Done.\n\n<show_cards>\n\n</show_cards>"), ("Done.", None))
        self.assertEqual(extract_internal_tags('Shown.\n<show_cards>{"cards":[],"label":null}</show_cards>'),
                         ("Shown.", []))
        self.assertEqual(extract_internal_tags("Done.</show_cards>")[0], "Done.")
        self.assertEqual(
            extract_internal_tags('Done.\n<function_calls><invoke name="x"></invoke></function_calls>')[0], "Done."
        )

    def test_ordinary_angle_brackets_stay(self) -> None:
        line = "Prices < $5 are common; <b>bold</b> stays as written."
        self.assertEqual(extract_internal_tags(line), (line, None))

    def test_backstops_strip_it_too(self) -> None:
        self.assertNotIn("<show_cards>", strip_pseudo_calls(LEAKED_ANSWER))
        visible, suggestions = split_suggestions(LEAKED_ANSWER + "\n<followups>\nIs it worth grading?\n</followups>")
        self.assertEqual(suggestions, ["Is it worth grading?"])
        self.assertNotIn("<show_cards>", strip_pseudo_calls(visible))

    def test_leaked_history_is_not_replayed_to_the_model(self) -> None:
        messages = build_messages(
            [{"role": "user", "text": "most valuable?"}, {"role": "assistant", "text": LEAKED_ANSWER}], "and next?", None
        )
        self.assertNotIn("<show_cards>", messages[1]["content"])
        self.assertIn("$409,539.86", messages[1]["content"])

    def test_prompt_and_tool_say_never_type_it(self) -> None:
        self.assertIn("Never type show_cards, a <show_cards> tag", SYSTEM_PROMPT)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class LeakedShowCardsTurnTests(AssistantCase):
    def turn(self, *script):
        client = FakeClient(list(script))
        engine = AssistantEngine(self.config, AssistantToolbox(self.tools), client)
        return asyncio.run(engine.run_turn(owner_user_id=USER_A, history=[], question="What are my most valuable cards?"))

    def test_typed_block_becomes_tiles_and_never_text(self) -> None:
        typed = (
            "Your most valuable card is **Pikachu ex** at **$120.00**.\n\n<show_cards>\n"
            '{"cards":[{"card_id":"ssp-1","variant":null,"grader":null,"grade":null}],"label":null}\n</show_cards>'
        )
        result = self.turn(
            message([tool_use("get_my_collection", {"sort": "price_desc"}, "c1")], "tool_use"),
            message([text(typed)]),
        )
        self.assertEqual(result.status, "ok")
        self.assertNotIn("show_cards", result.text)
        self.assertNotIn("{", result.text)
        self.assertEqual([card["card_id"] for card in result.cards], ["ssp-1"])

    def test_typed_block_dedupes_with_the_real_call(self) -> None:
        item = {"card_id": "ssp-1", "variant": None, "grader": None, "grade": None}
        typed = (
            "**Pikachu ex** ($120.00) leads, then **Charizard ex** ($8.00).\n<show_cards>"
            '{"cards":[{"card_id":"ssp-1","variant":null,"grader":null,"grade":null},'
            '{"card_id":"ssp-2","variant":null,"grader":null,"grade":null}],"label":null}</show_cards>'
        )
        result = self.turn(
            message([tool_use("get_my_collection", {"sort": "price_desc"}, "c1")], "tool_use"),
            message([text(typed), tool_use("show_cards", {"cards": [item], "label": None}, "sc")], "tool_use"),
        )
        self.assertNotIn("show_cards", result.text)
        ids = [card["card_id"] for card in result.cards]
        self.assertEqual(ids.count("ssp-1"), 1)
        self.assertIn("ssp-2", ids)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class HoldingTypeCorrectionTests(unittest.TestCase):
    def fixed(self, question: str, holding_type: str) -> str:
        args = correct_tool_arguments("get_my_collection", {"sort": "price_desc", "holding_type": holding_type}, question)
        return args["holding_type"]

    def test_card_never_means_raw(self) -> None:
        for question in (
            "What’s the most valuable card in my collection?",
            "what are the most valuable cards I have",
            "What are the most valuable items that I own",
        ):
            self.assertEqual(self.fixed(question, "raw"), "any", question)
            self.assertEqual(self.fixed(question, "graded"), "any", question)

    def test_stated_narrowing_is_kept(self) -> None:
        self.assertEqual(self.fixed("my most valuable raw cards", "raw"), "raw")
        self.assertEqual(self.fixed("my most valuable ungraded cards", "raw"), "raw")
        self.assertEqual(self.fixed("my most valuable slabs", "graded"), "graded")
        self.assertEqual(self.fixed("priciest PSA 10 I own", "graded"), "graded")
        # A graded follow-up that doesn't rank by value keeps the model's choice.
        self.assertEqual(self.fixed("and the cheapest of those?", "graded"), "graded")

    def test_tool_description_defaults_to_any(self) -> None:
        tool = next(t for t in TOOL_DEFINITIONS if t["name"] == "get_my_collection")
        self.assertIn("holding_type defaults to 'any'", tool["description"])
        self.assertIn('holding_type="any", so raw AND graded copies rank together', SYSTEM_PROMPT)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class MostValuableHoldingsTests(AssistantCase):
    """Base seed: USER_A owns raw Pikachu ex ($120), 3x raw Charizard ex ($8) and a PSA 10 Charizard ex."""

    def slab_priced(self, price: float):
        """The slab's graded price (the real lookup is covered by the pricing tests; staging probe
        2026-12-08 showed the owner's PSA 10s priced correctly by this tool)."""
        original = self.tools._holding_summary

        def priced(entry, card, **kwargs):
            item = original(entry, card, **kwargs)
            if item["grader"]:
                item.update(price_usd=price, value_usd=round(price * item["quantity"], 2))
            return item

        return mock.patch.object(self.tools, "_holding_summary", side_effect=priced)

    def two_collections(self) -> None:
        self.conn.execute(
            "INSERT INTO collections (id, owner_user_id, name, created_at, hidden) VALUES "
            "('col-main', ?, 'Main Collection', ?, 0), ('col-test', ?, 'Test', ?, 0)",
            (USER_A, utc_now(), USER_A, utc_now()),
        )
        self.conn.execute("UPDATE deck_entries SET collection_id = 'col-main' WHERE owner_user_id = ?", (USER_A,))
        self.conn.execute("UPDATE deck_entries SET collection_id = 'col-test' WHERE id = 'a1'")
        self.conn.commit()

    def test_slab_ranks_at_its_graded_price_across_collections(self) -> None:
        self.two_collections()
        with self.slab_priced(500.0):
            out = self.tools.get_my_collection(USER_A, sort="price_desc")
        first = out["items"][0]
        self.assertEqual((first["card_id"], first["grader"], first["grade"]), ("ssp-2", "PSA", "10"))
        self.assertGreater(first["price_usd"], 120.0)
        self.assertEqual(out["top_by_unit_price"]["collection"], "Main Collection")
        # Every visible collection: the raw Pikachu in "Test" is still there.
        self.assertIn(("ssp-1", "Test"), [(item["card_id"], item["collection"]) for item in out["items"]])
        self.assertIn("2 collections (Main Collection, Test)", out["collections_note"])

    def test_no_collections_note_when_scoped_or_single(self) -> None:
        self.two_collections()
        scoped = self.tools.get_my_collection(USER_A, sort="price_desc", collection_id="col-main")
        self.assertNotIn("collections_note", scoped)
        self.conn.execute("UPDATE deck_entries SET collection_id = 'col-main' WHERE owner_user_id = ?", (USER_A,))
        self.conn.commit()
        self.assertNotIn("collections_note", self.tools.get_my_collection(USER_A, sort="price_desc", limit=5))

    def test_engine_widens_a_raw_call_for_a_plain_card_question(self) -> None:
        client = FakeClient([
            message([tool_use("get_my_collection", {"sort": "price_desc", "holding_type": "raw"}, "c1")], "tool_use"),
            message([text("Your most valuable card is Charizard ex PSA 10.")]),
        ])
        engine = AssistantEngine(self.config, AssistantToolbox(self.tools), client)
        result = asyncio.run(engine.run_turn(
            owner_user_id=USER_A, history=[], question="What’s the most valuable card in my collection?"
        ))
        self.assertIn("holding_type=any", result.tool_calls[0])


if __name__ == "__main__":
    unittest.main()
