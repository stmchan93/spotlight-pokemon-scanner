"""Free-release chat caps (owner, 2026-12-01): 10 questions per signed-in user per LOCAL
day (the app's X-Client-Timezone; no header = UTC) shared with the app's card grading
checks; guests get 0; a chat turn that runs the worth-grading tool is still ONE question."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import client_day  # noqa: E402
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


LA = "America/Los_Angeles"
PT_5PM = datetime(2026, 12, 2, 1, 0, tzinfo=timezone.utc)  # Dec 1, 5 PM PT
PT_MIDNIGHT = datetime(2026, 12, 2, 8, 0, tzinfo=timezone.utc)  # Dec 2, 12 AM PT


@unittest.skipUnless(HAVE_DEPS, "anthropic / mcp not installed")
class LocalDayTests(AssistantCase):
    def setUp(self) -> None:
        super().setUp()
        self.build(daily_limit=10, guest_daily_limit=0)

    def ask_in(self, zone: str | None, text_value: str = "What is my collection worth?"):
        headers = bearer(USER_A)
        if zone is not None:
            headers["X-Client-Timezone"] = zone
        body = {"thread_id": None, "client_message_id": f"cm-{datetime.now().timestamp()}-{id(headers)}",
                "text": text_value}
        return self.http.post("/api/v1/assistant/messages", json=body, headers=headers)

    def seed(self, day: str, questions: int) -> None:
        self.conn.execute(
            "INSERT INTO assistant_usage (owner_user_id, day, questions, cost_usd) VALUES (?, ?, ?, 0)",
            (USER_A, day, questions),
        )
        self.conn.commit()

    def test_count_carries_through_utc_midnight_and_resets_at_local_midnight(self) -> None:
        # 9 questions earlier on LA's Dec 1; 5 PM PT is already Dec 2 in UTC.
        self.seed("2026-12-01", 9)
        with patch.object(client_day, "_utcnow", return_value=PT_5PM):
            tenth = self.ask_in(LA)
            eleventh = self.ask_in(LA)
        self.assertEqual(tenth.status_code, 200)
        self.assertEqual(tenth.json()["usage"]["used_today"], 10)
        self.assertEqual(tenth.json()["usage"]["resets_at"], "2026-12-02T00:00:00-08:00")
        self.assertEqual(eleventh.status_code, 429)
        with patch.object(client_day, "_utcnow", return_value=PT_MIDNIGHT):
            fresh = self.ask_in(LA)
            usage = self.http.get("/api/v1/assistant/usage",
                                  headers={**bearer(USER_A), "X-Client-Timezone": LA}).json()
        self.assertEqual(fresh.status_code, 200)
        self.assertEqual((usage["used_today"], usage["resets_at"]), (1, "2026-12-03T00:00:00-08:00"))

    def test_missing_or_invalid_header_is_utc(self) -> None:
        self.seed("2026-12-01", 10)
        with patch.object(client_day, "_utcnow", return_value=PT_5PM):
            missing = self.ask_in(None)
            invalid = self.ask_in("Not/AZone")
        self.assertEqual((missing.status_code, invalid.status_code), (200, 200))
        self.assertEqual(invalid.json()["usage"]["resets_at"], "2026-12-03T00:00:00Z")
        self.assertEqual(caps.questions_used(self.conn, USER_A, "2026-12-02"), 2)

    def test_worth_grading_tool_marks_the_local_day(self) -> None:
        self.client.queue(
            message([tool_use("worth_grading", {"card_ids": ["ssp-1"]})], stop_reason="tool_use"),
            message([text("Worth grading.")]),
        )
        with patch.object(client_day, "_utcnow", return_value=PT_5PM):
            self.assertEqual(self.ask_in(LA, "Should I grade my Pikachu ex?").status_code, 200)
        self.assertTrue(caps.card_checked(self.conn, USER_A, caps.card_key("ssp-1", None), "2026-12-01"))

    def test_global_spend_cap_stays_on_utc(self) -> None:
        # A user's local-day row doesn't hide today's (UTC) spend from the server budget.
        with patch.object(client_day, "_utcnow", return_value=PT_5PM):
            self.assertEqual(self.ask_in(LA).status_code, 200)
            spent_utc = self.assistant.store.spend_today("2026-12-02")
        self.assertGreater(spent_utc, 0)
        ledger = self.conn.execute("SELECT cost_usd FROM assistant_spend_daily WHERE day = '2026-12-02'").fetchone()
        self.assertGreater(ledger[0], 0)
        self.assertEqual(
            self.conn.execute("SELECT day FROM assistant_usage WHERE owner_user_id = ?", (USER_A,)).fetchone()[0],
            "2026-12-01",
        )


if __name__ == "__main__":
    unittest.main()
