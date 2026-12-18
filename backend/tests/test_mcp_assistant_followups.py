"""Short follow-ups and set lookups (prod thread 2026-12-17, see assistant/followups.py)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, message, text, tool_use  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import followups
    from mcp_server.assistant.store import HISTORY_MESSAGES
    from mcp_server.assistant.tools import THREAD_MEMORY_HEADER, AssistantToolbox

THIRTIETH = "30th Celebration"


def _user(*texts: str) -> list[dict]:
    out: list[dict] = []
    for value in texts:
        out += [{"role": "user", "text": value}, {"role": "assistant", "text": "Answer."}]
    return out


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class FollowupNoteTests(unittest.TestCase):
    def test_fragments(self) -> None:
        for value in ("ex", "EX", "v", "vmax", "psa 10", "japanese", "the japanese one", "full art", "reverse holo"):
            self.assertTrue(followups.is_fragment(value), value)
        for value in ("gengar ex", "the one", "10", "ok", "", "ex7-108", "is it raw", "the first one", "new set"):
            self.assertFalse(followups.is_fragment(value), value)

    def test_bare_names(self) -> None:
        for value in ("gengar ex", "grenijia ex 30th", "30th pikachu ex", "Umbreon VMAX"):
            self.assertTrue(followups.is_bare_name(value), value)
        for value in ("ex", "yes", "okay", "that one", "the raw copy of my card", "what about gengar", "gengar?",
                      "demo@ekalight.com", "add gengar", "Trade for that lucsrio", "4/102"):
            self.assertFalse(followups.is_bare_name(value), value)

    def test_fragment_note_extends_the_last_question(self) -> None:
        note = followups.followup_note(_user("30th charizard price", "30th gengar"), "ex")
        self.assertIn('"30th gengar ex"', note)
        self.assertNotIn("charizard", note)
        sentence = followups.followup_note(_user("How much is my Gengar?"), "psa 10")
        self.assertIn('"How much is my Gengar?"', sentence)

    def test_bare_name_note_lists_recent_lookups_without_taps(self) -> None:
        note = followups.followup_note(
            _user("old one", "30th pikachu ex", "I mean Lugia (X 1/2)", "30th gengar", "ex"), "gengar ex")
        self.assertIn('"30th pikachu ex"; "30th gengar"; "ex"', note)
        self.assertNotIn("I mean", note)
        self.assertNotIn("old one", note)

    def test_no_note_without_history_or_for_sentences(self) -> None:
        self.assertIsNone(followups.followup_note([], "ex"))
        self.assertIsNone(followups.followup_note(_user("30th gengar"), "What's my collection worth?"))

    def test_price_ranked_bullets_are_reordered(self) -> None:
        answer = ("Which one? The most expensive ones are:\n\n- **Gengar ex** (FR 108/112): **$3,519.99**\n"
                  "- **Mega Gengar ex** (AH 284/217): **$615.94**\n- **Gengar-EX** (PF 114/119): **$841.33**\n\nTap a card.")
        out = followups.order_price_ranked_bullets(answer)
        self.assertLess(out.index("$3,519.99"), out.index("$841.33"))
        self.assertLess(out.index("$841.33"), out.index("$615.94"))
        self.assertTrue(out.endswith("\n\nTap a card."))

    def test_other_lists_keep_their_order(self) -> None:
        for answer in (
            "Here they are:\n- A: **$1**\n- B: **$2**",
            "The most expensive are:\n- Raw A: **$1**\n- PSA 10 B: **$2**",
            "The priciest are:\n- A: **$1**, up **$5**\n- B: **$2**",
            "No list here.",
        ):
            self.assertEqual(followups.order_price_ranked_bullets(answer), answer)


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class FollowupThreadTests(AssistantCase):
    def setUp(self) -> None:
        super().setUp()
        self.card("me55c-94", "Gengar", number="94/102", set_name=f"{THIRTIETH}: Classic Collection")
        self.card("me55-154", "Gengar ex", number="154/128", set_name=THIRTIETH)
        self.card("me55-90", "Gengar ex", number="090/128", set_name=THIRTIETH)
        self.card("ex6-108", "Gengar ex", number="108/112", set_name="FireRed & LeafGreen")
        self.card("me55-4", "Charizard", number="4/102", set_name=THIRTIETH)
        for card_id, amount in (("me55c-94", 38.53), ("me55-154", 48.85), ("me55-90", 2.0), ("ex6-108", 3519.99),
                                ("me55-4", 90.0)):
            self.price(card_id, amount)
        self.conn.commit()
        self.build(unlimited_user_ids=frozenset({USER_A}))

    def context(self) -> str:
        content = self.client.messages.calls[-1]["messages"][-1]["content"]
        return "\n".join(block["text"] for block in content[:-1])

    def test_set_lookup_also_gives_the_sets_ex(self) -> None:
        toolbox = AssistantToolbox(self.tools)
        base = {"results": [{"card_id": "me55c-94", "name": "Gengar", "set": f"{THIRTIETH}: Classic Collection"}]}
        out = toolbox._with_set_versions(base, {"text": "gengar 30th", "game": "pokemon"})
        self.assertEqual([card["card_id"] for card in out["other_versions_in_set"]], ["me55-154", "me55-90"])
        self.assertIn("Gengar ex", out["other_versions_note"])
        self.assertEqual(out["results"], base["results"])
        # No set named, or a version already named: unchanged.
        self.assertIs(toolbox._with_set_versions(base, {"text": "gengar"}), base)
        named = {"results": [{"card_id": "me55-154", "name": "Gengar ex", "set": THIRTIETH}]}
        self.assertIs(toolbox._with_set_versions(named, {"text": "gengar ex 30th"}), named)

    def test_set_versions_reach_the_model_through_search(self) -> None:
        self.client.queue(message([tool_use("search_cards", {"filter": {"text": "gengar 30th"}}, "s1")], "tool_use"),
                          message([text("Gengar is $38.53; the set's Gengar ex (154/128) is $48.85.")]))
        response = self.ask("30th gengar")
        self.assertEqual(response.status_code, 200, response.text)
        result = self.client.messages.calls[-1]["messages"][-1]["content"][0]["content"]
        self.assertIn("me55-154", result)

    def test_fragment_drops_older_cards_and_names_the_last_question(self) -> None:
        self.client.queue(message([tool_use("show_cards", {"cards": [{"card_id": "me55-4"}]}, "s1"),
                                   tool_use("search_cards", {"filter": {"text": "charizard"}}, "s2")], "tool_use"),
                          message([text("Charizard (4/102) is $90.")]))
        thread_id = self.ask("30th charizard price").json()["thread_id"]
        for index in range(HISTORY_MESSAGES // 2):
            self.client.queue(message([text(f"Answer {index}.")]))
            self.ask("30th gengar", thread_id=thread_id)
        # The older card is in the memory note for an ordinary question...
        self.client.queue(message([text("It's $90.")]))
        self.ask("What was that Charizard?", thread_id=thread_id)
        self.assertIn(THREAD_MEMORY_HEADER, self.context())
        self.client.queue(message([text("Answer.")]))
        self.ask("30th gengar", thread_id=thread_id)
        # ...and out of the fragment's.
        self.client.queue(message([text("Gengar ex (154/128) is $48.85.")]))
        self.ask("ex", thread_id=thread_id)
        self.assertNotIn("Charizard", self.context())
        self.assertIn('"30th gengar ex"', self.context())


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
