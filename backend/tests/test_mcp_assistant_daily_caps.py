"""Free-release chat caps (owner, 2026-12-01): 10 questions per signed-in user per UTC
day shared with the app's card grading checks; guests get 0; a chat turn that runs the
worth-grading tool is still ONE question."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import grading_daily_caps as caps  # noqa: E402
from test_mcp_assistant import FOUNDER, GUEST, HAVE_DEPS, USER_A, AssistantCase, bearer  # noqa: E402

if HAVE_DEPS:
    from test_mcp_assistant import message, text, tool_use  # noqa: E402


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class DailyCapTests(AssistantCase):
    def setUp(self) -> None:
        super().setUp()
        self.build(daily_limit=10, guest_daily_limit=0)

    def used(self, user: str = USER_A) -> int:
        return caps.questions_used(self.conn, user, caps.utc_day())

    def test_tenth_question_ok_eleventh_refused(self) -> None:
        for _ in range(10):
            self.assertEqual(self.ask().status_code, 200)
        response = self.ask()
        self.assertEqual(response.status_code, 429)
        body = response.json()
        self.assertEqual(body["error"], "daily_limit")
        self.assertEqual((body["usage"]["limit"], body["usage"]["remaining_today"]), (10, 0))
        self.assertNotIn("paywall", body)
        self.assertEqual(len(self.client.messages.calls), 10)

    def test_card_checks_in_the_app_share_the_ten(self) -> None:
        for _ in range(9):
            self.assertEqual(self.ask().status_code, 200)
        day = caps.utc_day()
        self.assertTrue(caps.charge_card_check(self.conn, USER_A, caps.card_key("ssp-1", None), day))
        response = self.ask()
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.json()["usage"]["used_today"], 10)

    def test_chat_turn_with_the_grading_tool_counts_once_and_marks_the_card(self) -> None:
        self.client.queue(
            message([tool_use("worth_grading", {"card_ids": ["ssp-1"]})], stop_reason="tool_use"),
            message([text("Worth grading.")]),
        )
        response = self.ask("Should I grade my Pikachu ex?")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["usage"]["used_today"], 1)
        self.assertEqual(self.used(), 1)
        # Opening that card's check in the app later today is free.
        self.assertFalse(caps.charge_card_check(self.conn, USER_A, caps.card_key("ssp-1", None), caps.utc_day()))
        self.assertEqual(self.used(), 1)

    def test_guests_get_zero(self) -> None:
        usage = self.http.get("/api/v1/assistant/usage", headers=bearer(GUEST, anonymous=True)).json()
        self.assertEqual((usage["limit"], usage["remaining_today"], usage["is_guest"]), (0, 0, True))
        response = self.ask(user=GUEST, anonymous=True)
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.json()["error"], "daily_limit")
        self.assertEqual(self.client.messages.calls, [])

    def test_unlimited_ids_exempt(self) -> None:
        for _ in range(11):
            self.assertEqual(self.ask(user=FOUNDER).status_code, 200)


if __name__ == "__main__":
    unittest.main()
