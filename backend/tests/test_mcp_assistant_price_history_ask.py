"""Owner 2026-12-30: "Show its price history" after a one-card answer got "What would you like to know?"."""

from __future__ import annotations

import unittest

from test_mcp_assistant import HAVE_DEPS, message, text, tool_use
from test_mcp_assistant_charts import ChartTests

if HAVE_DEPS:
    from mcp_server.assistant.price_history_ask import can_force, find

GIRAFARIG = {"card_id": "g-1", "name": "Girafarig", "variant": "Holofoil", "price_usd": 10.26}


def after(*cards: dict, **extra) -> list[dict]:
    return [{"role": "user", "text": "girafarig"}, {"role": "assistant", "text": "$10.26", "cards": list(cards), **extra}]


@unittest.skipUnless(HAVE_DEPS, "assistant deps missing")
class FindTests(unittest.TestCase):
    def test_asks_about_the_last_card(self) -> None:
        for question in ("Show its price history", "show it’s price history?", "price history", "Show me the price chart",
                         "Show Girafarig's price history", "Price history for Girafarig", "Its price trend this year",
                         "Show its price history over the past 90 days", "can you show the price history of this card"):
            self.assertEqual(find(after(GIRAFARIG), question), {"card_id": "g-1", "variant": "Holofoil"}, question)

    def test_the_copy_shown_or_named_is_the_one_charted(self) -> None:
        slab = {"card_id": "g-1", "name": "Girafarig", "grader": "PSA", "grade": "9"}
        self.assertEqual(find(after(slab), "Show its price history"), {"card_id": "g-1", "grader": "PSA", "grade": "9"})
        self.assertEqual(find(after(GIRAFARIG), "Show its PSA 10 price history"), {"card_id": "g-1"})
        self.assertEqual(find(after(GIRAFARIG, slab), "Show its price history"), {"card_id": "g-1"})

    def test_left_to_the_model(self) -> None:
        other = {"card_id": "p-1", "name": "Pikachu"}
        for question in ("Show Pikachu's price history", "price history for charizard", "What's my collection's price history?",
                         "Is it worth grading?", "Why did its price history drop?"):
            self.assertIsNone(find(after(GIRAFARIG), question), question)
        self.assertIsNone(find(after(GIRAFARIG, other), "Show its price history"))
        self.assertEqual(find(after(GIRAFARIG, other), "Show Pikachu's price history"), {"card_id": "p-1"})
        self.assertIsNone(find(after(GIRAFARIG, choice={"intent": "pick"}), "Show its price history"))
        self.assertIsNone(find(after(), "Show its price history"))
        self.assertIsNone(find([], "Show its price history"))
        self.assertEqual(find([], "Show its price history", ["g-1"]), {"card_id": "g-1"})  # a card page's chip

    def test_only_models_that_accept_a_forced_call(self) -> None:
        self.assertTrue(can_force("claude-haiku-5-5"))
        self.assertFalse(can_force("claude-sonnet-5-6"))


class TurnTests(ChartTests):
    def test_tapped_suggestion_always_charts_that_card(self) -> None:
        self.client.queue(
            message([tool_use("get_card", {"card_id": "ssp-1"}, "c1")], "tool_use"),
            message([tool_use("show_cards", {"cards": [{"card_id": "ssp-1"}]}, "s1"), text("Pikachu ex is $100.")], "tool_use"),
        )
        first = self.ask("How much is Pikachu ex?", cmid="ph-1").json()
        self.assertEqual([card["card_id"] for card in first["message"]["cards"]], ["ssp-1"])
        before = len(self.client.messages.calls)
        self.client.queue(
            message([tool_use("get_price_history", {"card_id": "wrong-card"}, "h1")], "tool_use"),
            message([text("Pikachu ex is down, now $100.")]),
        )
        reply = self.ask("Show its price history", cmid="ph-2", thread_id=first["thread_id"]).json()["message"]
        self.assertEqual([chart["card_id"] for chart in reply["charts"]], ["ssp-1"])
        calls = self.client.messages.calls[before:]
        self.assertEqual([call["tool_choice"] for call in calls[:2]],
                         [{"type": "tool", "name": "get_price_history"}, {"type": "auto"}])


# Imported for its fixtures only.
del ChartTests

if __name__ == "__main__":
    unittest.main()
