"""The user's own top movers, ten at a time (owner 2026-12-22): "Show my biggest losers this month"
lists 10, "more" lists the next 10, and so on until they run out."""

from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT / "tests") not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT / "tests"))

from test_mcp_assistant import HAVE_DEPS, USER_A, AssistantCase, message, text, tool_use  # noqa: E402
from test_mcp_tools import _days_ago  # noqa: E402

from catalog_tools import RAW_PRICING_MODE, upsert_price_history_daily  # noqa: E402
from mcp_server import portfolio_movers  # noqa: E402

if HAVE_DEPS:
    from mcp_server.assistant import followups, mover_pages
    from mcp_server.assistant.engine import summarize_tool_call
    from mcp_server.assistant.tools import AssistantToolbox

LOSERS = "Show my biggest losers this month"


def mover(card_id: str, change: float, *, start: float = 100.0, quantity: int = 1, **extra: Any) -> dict[str, Any]:
    return {"card_id": card_id, "name": card_id.title(), "holding_id": f"h-{card_id}", "quantity": quantity,
            "from_usd": start, "to_usd": start + change / quantity, "change_usd": change,
            "change_pct": round(change / (start * quantity) * 100, 2), "baseline_date": "2026-01-01", **extra}


def ids(items: list[dict[str, Any]]) -> list[str]:
    return [item["card_id"] for item in items]


class RankingTests(unittest.TestCase):
    def test_each_side_holds_only_cards_that_moved_that_way(self) -> None:
        movers = [mover("a", -5), mover("b", 7), mover("c", 0), mover("d", -20), mover("e", 3)]
        self.assertEqual(ids(portfolio_movers.rank(movers, direction="down")), ["d", "a"])
        self.assertEqual(ids(portfolio_movers.rank(movers, direction="up")), ["b", "e"])
        self.assertEqual(ids(portfolio_movers.rank(movers, direction="both")), ["d", "b", "a", "e"])

    def test_pages_cover_the_ranking_once_even_with_ties(self) -> None:
        movers = [mover(f"c{i:02d}", -5.0 if i % 2 else -9.0) for i in range(23)]
        for direction in ("down", "split", "both"):
            ranked = portfolio_movers.rank(list(reversed(movers)), direction=direction)
            seen, offset = [], 0
            while True:
                result = portfolio_movers.page(ranked, direction=direction, by="usd", offset=offset)
                seen += ids(result["movers"])
                offset = result["movers_page"]["last"]
                if not result["movers_page"]["has_more"]:
                    break
            self.assertEqual(len(seen), 23)
            self.assertEqual(len(set(seen)), 23)

    def test_same_card_in_two_holdings_is_one_line(self) -> None:
        a = mover("a", -10, quantity=1)
        b = {**mover("a", -40, quantity=2), "holding_id": "h-a2"}
        slab = mover("a", -5, grader="PSA", grade="10")
        ranked = portfolio_movers.rank([a, b, slab], direction="down")
        self.assertEqual([(m["change_usd"], m["quantity"], m["grader"]) for m in ranked], [(-50, 3, None), (-5, 1, "PSA")])
        self.assertAlmostEqual(ranked[0]["change_pct"], -16.67)

    def test_percent_ranking_keeps_the_price_floor(self) -> None:
        movers = [mover("penny", -0.4, start=0.5), mover("real", -30)]
        self.assertEqual(ids(portfolio_movers.rank(movers, direction="down", by="pct", min_price_usd=3)), ["real"])
        self.assertEqual(ids(portfolio_movers.rank(movers, direction="down", min_price_usd=3)), ["real", "penny"])

    def test_split_page_shows_both_sides(self) -> None:
        movers = [mover(f"u{i}", 50 + i) for i in range(8)] + [mover(f"d{i}", -1 - i) for i in range(8)]
        first = portfolio_movers.page(portfolio_movers.rank(movers, direction="split"), direction="split", by="usd")
        self.assertEqual(ids(first["movers"]), ["u7", "u6", "u5", "u4", "u3", "d7", "d6", "d5", "d4", "d3"])


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class QuestionTests(unittest.TestCase):
    def history(self, call: str, answer: str = "List.\n\nWant the next 10?") -> list[dict[str, Any]]:
        return [{"role": "user", "text": LOSERS}, {"role": "assistant", "text": answer, "tool_calls": [call]}]

    def recorded(self, **overrides: Any) -> str:
        args = {**mover_pages.first_page({"range": "30d"}, LOSERS), **overrides}
        return summarize_tool_call("get_portfolio_summary", args)

    def test_direction_count_and_kind_come_from_the_question(self) -> None:
        for question, direction, count in (
            (LOSERS, "down", 10),
            ("What were my biggest gainers this month?", "up", 10),
            ("Which of my cards dropped the most in the last 90 days?", "down", 10),
            ("biggest gainers and losers", "split", 10),
            ("my top 5 losers", "down", 5),
            ("What's my biggest loser this month?", "down", 1),
            ("which card of mine went up the most", "up", 1),
            ("top 20 losers", "down", 10),
        ):
            page = mover_pages.first_page({"direction": "both"}, question)
            self.assertEqual((page["direction"], page["count"]), (direction, count), question)
        self.assertEqual(mover_pages.first_page({}, "my biggest movers")["direction"], "both")
        self.assertEqual(mover_pages.first_page({"direction": "down"}, "my biggest movers")["direction"], "down")
        self.assertTrue(mover_pages.first_page({}, "Which of my cards fell the most?")["singles_only"])
        self.assertFalse(mover_pages.first_page({}, LOSERS)["singles_only"])
        self.assertEqual(mover_pages.first_page({}, "my biggest losers by percent")["rank_by"], "pct")

    def test_more_continues_from_the_recorded_page(self) -> None:
        history = self.history(self.recorded(range="90d", singles_only=True))
        for question in ("more", "More", "show more", "show me more", "next", "next 10", "the next ten", "next 10 please",
                         "10 more", "ok show me the next 10", "keep going", "the rest", "more losers", "can you show more?",
                         "what else?", "yes", "sure"):
            page = mover_pages.next_page(history, question)
            self.assertIsNotNone(page, question)
            self.assertEqual((page["range"], page["direction"], page["singles_only"], page["offset"], page["count"]),
                             ("90d", "down", True, 10, 10), question)
        self.assertEqual(mover_pages.next_page(history, "next 5")["count"], 5)
        self.assertIn('range="90d"', followups.followup_note(history, "next 10"))

    def test_other_messages_start_fresh(self) -> None:
        history = self.history(self.recorded())
        for question in ("more gainers", "what about gainers?", "How much is my Gengar?", "is it worth more now?",
                         "tell me more about the first one", "Show my biggest losers this week"):
            self.assertIsNone(mover_pages.next_page(history, question), question)
        # "yes" only answers our own offer, and a list two answers ago is not the last list.
        self.assertIsNone(mover_pages.next_page(self.history(self.recorded(), "That's all of them."), "yes"))
        self.assertIsNone(mover_pages.next_page([*history, {"role": "assistant", "text": "Hi"}], "more"))
        self.assertIsNone(mover_pages.next_page([], "more"))
        for call in ("get_portfolio_summary(range=30d, focus=movers)", "get_portfolio_summary", "search_cards(text=x)"):
            self.assertIsNone(mover_pages.next_page(self.history(call), "more"), call)

    def test_a_new_side_keeps_the_window(self) -> None:
        previous = mover_pages.previous_page(self.history(self.recorded(range="7d")))
        self.assertEqual(mover_pages.first_page({}, "what about gainers?", previous)["range"], "7d")
        self.assertEqual(mover_pages.first_page({"range": "1y"}, "gainers this year?", previous)["range"], "1y")

    def test_short_history_is_recently(self) -> None:
        items = [{**mover("a", -5), "baseline_date": _days_ago(3)}]
        content = {"range": "30d", "movers": items,
                   "movers_page": {"direction": "down", "ranked_by": "usd", "first": 1, "last": 1, "total": 1, "has_more": False}}
        self.assertIn("recently", mover_pages.answer(content))
        self.assertNotIn("30 days", mover_pages.answer(content))


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class MoverListThreadTests(AssistantCase):
    FELL = 23

    def _seed(self) -> None:
        super()._seed()
        for i in range(self.FELL):
            self.add(f"fall-{i:02d}", f"Faller {i:02d}", 200.0, 200.0 - (i + 1))
        for i in range(4):
            self.add(f"rise-{i}", f"Riser {i}", 50.0, 60.0 + i)
        self.add("flat-1", "Flat One", 80.0, 80.0)
        self.conn.commit()

    def add(self, card_id: str, name: str, start: float, now: float) -> None:
        self.card(card_id, name, number=card_id.split("-")[1] + "/99")
        self.price(card_id, now)
        for days, value in ((30, start), (1, now)):
            upsert_price_history_daily(
                self.conn, card_id=card_id, pricing_mode=RAW_PRICING_MODE, provider="scrydex", price_date=_days_ago(days),
                currency_code="USD", variant="Normal", condition="NM", low_price=value, market_price=value, mid_price=value,
                high_price=value, direct_low_price=value, trend_price=value, payload={"provider": "scrydex"},
            )
        self.holding(f"h-{card_id}", USER_A, card_id)

    def setUp(self) -> None:
        super().setUp()
        self.build(unlimited_user_ids=frozenset({USER_A}))

    def say(self, question: str, args: dict[str, Any] | None = None, *, thread_id: str | None = None,
            answer: str = "Here are a few of them.") -> dict[str, Any]:
        self.client.queue(message([tool_use("get_portfolio_summary", args or {"focus": "movers"}, "p1")], "tool_use"),
                          message([text(answer)]))
        response = self.ask(question, thread_id=thread_id)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def bullets(self, reply: dict[str, Any]) -> list[str]:
        return re.findall(r"^- \*\*(.+?)\*\*", reply["message"]["text"], re.MULTILINE)

    def check(self, reply: dict[str, Any], names: list[str]) -> None:
        self.assertEqual(self.bullets(reply), names)
        self.assertEqual([card["name"] for card in reply["message"]["cards"]], names)

    def test_losers_ten_at_a_time_until_they_run_out(self) -> None:
        falls = [f"Faller {i:02d}" for i in reversed(range(self.FELL))]
        first = self.say(LOSERS)
        self.check(first, falls[:10])
        body = first["message"]["text"]
        self.assertTrue(body.startswith("Your 10 biggest losers over the past 30 days, by dollars:"), body)
        self.assertIn("- **Faller 22** (Surging Sparks 22/99): **$177.00**, down **$23.00** (**11.5%**)", body)
        self.assertTrue(body.endswith("Want the next 10?"), body)
        self.assertEqual(first["message"]["suggestions"][0], "Show the next 10")
        self.assertEqual(first["message"]["cards"][0]["price_usd"], 177.0)
        thread = first["thread_id"]
        # The model's own arguments (and a cut-down answer) can't change which cards come next.
        second = self.say("more", {"focus": "movers", "range": "7d", "direction": "up"}, thread_id=thread)
        self.check(second, falls[10:20])
        self.assertIn("(11–20 of 23)", second["message"]["text"])
        self.assertTrue(second["message"]["text"].endswith("Want the last 3?"))
        third = self.say("yes", thread_id=thread)
        self.check(third, falls[20:])
        self.assertTrue(third["message"]["text"].endswith("That's all of them: 23 of your cards fell over the past 30 days."))
        done = self.say("next 10", thread_id=thread)
        self.check(done, [])
        self.assertEqual(done["message"]["text"], "That's all of them: 23 of your cards fell over the past 30 days.")

    def test_fewer_than_ten_says_so(self) -> None:
        reply = self.say("What were my biggest gainers this month?")
        self.check(reply, ["Riser 3", "Riser 2", "Riser 1", "Riser 0"])
        self.assertTrue(reply["message"]["text"].startswith("Only 4 of your cards rose over the past 30 days"))
        self.assertNotIn("Want the", reply["message"]["text"])

    def test_card_without_an_image_still_has_its_tile(self) -> None:
        self.conn.execute("UPDATE cards SET image_small_url = NULL, image_url = NULL WHERE id = 'rise-3'")
        self.conn.commit()
        reply = self.say("What were my biggest gainers this month?")
        self.check(reply, ["Riser 3", "Riser 2", "Riser 1", "Riser 0"])

    def test_ten_card_answer_is_not_trimmed_or_flagged(self) -> None:
        self.say(LOSERS)
        self.assertEqual(len(self.client.messages.calls), 2)  # no rewrite call
        flags = self.conn.execute("SELECT flags_json FROM assistant_messages WHERE role = 'assistant'").fetchone()[0]
        self.assertNotIn("long_answer", flags or "")

    def test_one_loser_keeps_the_models_sentence(self) -> None:
        reply = self.say("What's my biggest loser this month?", answer="**Faller 22** fell the most, down **$23.00**.")
        self.assertEqual(reply["message"]["text"], "**Faller 22** fell the most, down **$23.00**.")
        self.assertEqual([c["card_id"] for c in reply["message"]["cards"]], ["fall-22"])

    def test_why_question_keeps_the_models_answer(self) -> None:
        answer = "Prices cooled across the board, led by **Faller 22**."
        self.assertEqual(self.say("Why are my biggest losers down?", answer=answer)["message"]["text"], answer)

    def test_other_users_holdings_stay_out(self) -> None:
        outcome = AssistantToolbox(self.tools).run(
            "get_portfolio_summary", {"focus": "movers", "direction": "down"}, owner_user_id="user-b")
        self.assertEqual(outcome.content["movers"], [])


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
