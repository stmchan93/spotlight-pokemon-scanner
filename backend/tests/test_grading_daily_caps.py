"""Free-release daily caps (owner, 2026-12-01): chat + single-card grading checks share
the per-user 10/day; "Grade my collection" runs once a day TOTAL across grading modes
(grading_daily_caps.py). Every per-user day is the user's local day (client_day.py)."""

from __future__ import annotations

import json
import os
import sys
import unittest
from http import HTTPStatus
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import anthropic_adapter  # noqa: E402
import client_day  # noqa: E402
import grading_daily_caps as caps  # noqa: E402
import pro_entitlements  # noqa: E402
from request_auth import RequestIdentity  # noqa: E402
from server import SpotlightRequestHandler  # noqa: E402
from backend.tests.test_grading_plan_jobs import JobServiceBase, _ai_lines  # noqa: E402

CAP_ENV = {
    "ASSISTANT_DAILY_LIMIT": "10",
    "ASSISTANT_GUEST_DAILY_LIMIT": "0",
    "ASSISTANT_UNLIMITED_ALL": "0",
    "ASSISTANT_UNLIMITED_USER_IDS": "founder",
    "GRADING_COLLECTION_DAILY_LIMIT": "1",
}


def _card_llm() -> Mock:
    return Mock(return_value={"content": [{"type": "text", "text": json.dumps({
        "reason": "A 9 or better beats selling it raw.",
        "checklist": ["Back corners: whitening"],
    })}]})


class CapsBase(JobServiceBase):
    def setUp(self) -> None:
        super().setUp()
        self.cap_env = patch.dict(os.environ, CAP_ENV)
        self.cap_env.start()
        self.day = caps.utc_day()

    @property
    def conn(self):
        # Inline jobs close the thread's connection when they finish; always take the live one.
        return self.service.connection

    def tearDown(self) -> None:
        self.cap_env.stop()
        super().tearDown()

    def used(self, owner: str = "alice") -> int:
        return caps.questions_used(self.conn, owner, self.day)

    def set_used(self, count: int, owner: str = "alice") -> None:
        self.conn.execute(
            "INSERT INTO assistant_usage (owner_user_id, day, questions, cost_usd) VALUES (?, ?, ?, 0) "
            "ON CONFLICT(owner_user_id, day) DO UPDATE SET questions = excluded.questions",
            (owner, self.day, count),
        )
        self.conn.commit()

    def request(self, path: str, *, user: str | None = "alice", anonymous: bool = False, method: str = "GET",
                body: dict | None = None, tz: str | None = None) -> dict:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {"Authorization": "Bearer t"} if user else {}
        if tz is not None:
            handler.headers["X-Client-Timezone"] = tz
        handler.service = self.service
        captured: dict = {}

        def write_json(status, payload) -> None:
            captured["status"], captured["payload"] = status, payload

        handler._write_json = write_json  # type: ignore[method-assign]
        handler._write_no_content = lambda: captured.__setitem__("status", HTTPStatus.NO_CONTENT)  # type: ignore[method-assign]
        identity = RequestIdentity(user_id=user, auth_source="test", is_anonymous=anonymous) if user else None
        handler._optional_grading_identity = Mock(return_value=identity)  # type: ignore[method-assign]
        handler._require_request_identity = Mock(return_value=identity)  # type: ignore[method-assign]
        handler._read_json_body = Mock(return_value=body or {})  # type: ignore[method-assign]
        with patch.object(self.service, "_current_owner_user_id", return_value=user):
            handler.do_GET() if method == "GET" else handler.do_POST()
        return captured


class LimitRuleTests(CapsBase):
    def test_limits_from_env(self) -> None:
        self.assertEqual(caps.question_limit(self.conn, "alice"), 10)
        self.assertEqual(caps.question_limit(self.conn, "guest", is_guest=True), 0)
        self.assertIsNone(caps.question_limit(self.conn, "founder"))
        self.assertEqual(caps.collection_limit(self.conn, "alice"), 1)
        self.assertIsNone(caps.collection_limit(self.conn, "founder"))
        with patch.dict(os.environ, {"ASSISTANT_UNLIMITED_ALL": "1"}):
            self.assertIsNone(caps.question_limit(self.conn, "alice"))
            self.assertIsNone(caps.collection_limit(self.conn, "alice"))

    def test_paywall_on_pro_gets_pro_limits_and_testers_unchanged(self) -> None:
        pro_entitlements.set_paywall(self.conn, enabled=True)
        self.assertIsNone(caps.month_limit(self.conn, "bob"))  # his app can't buy
        self.assertEqual(caps.collection_limit(self.conn, "bob"), 1)
        pro_entitlements.record_purchase_capable(self.conn, "bob")
        self.assertEqual(caps.month_limit(self.conn, "bob"), 3)
        with patch("pro_entitlements.is_pro", side_effect=lambda conn, owner, **kw: owner == "alice"):
            self.assertEqual(caps.question_limit(self.conn, "alice"), 100)
            self.assertIsNone(caps.collection_limit(self.conn, "alice"))
            self.assertEqual(caps.question_limit(self.conn, "bob"), 10)
            # Free with the paywall on: the top rows are the limit, not one run a day.
            self.assertEqual(caps.collection_limit(self.conn, "bob"), 10)
            # The allowlist stays unlimited with the paywall on.
            self.assertIsNone(caps.question_limit(self.conn, "founder"))
            # ASSISTANT_UNLIMITED_ALL doesn't lift the free cap while the paywall is on.
            with patch.dict(os.environ, {"ASSISTANT_UNLIMITED_ALL": "1"}):
                self.assertEqual(caps.question_limit(self.conn, "bob"), 10)


class CardCheckTests(CapsBase):
    def test_tenth_check_ok_eleventh_refused_without_computing(self) -> None:
        self.set_used(9)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            ok = self.request("/api/v1/cards/c1/grading-plan")
            with patch.object(self.service, "card_grading_plan", wraps=self.service.card_grading_plan) as plan:
                refused = self.request("/api/v1/cards/c2/grading-plan")
        self.assertEqual(ok["status"], HTTPStatus.OK)
        self.assertEqual(refused["status"], HTTPStatus.TOO_MANY_REQUESTS)
        plan.assert_not_called()
        payload = refused["payload"]
        self.assertEqual((payload["errorType"], payload["code"]), ("daily_limit", "daily_limit"))
        self.assertEqual(payload["error"], "You've used today's 10 grading checks and questions. Try again tomorrow.")
        self.assertEqual((payload["usage"]["used_today"], payload["usage"]["remaining_today"]), (10, 0))
        self.assertEqual(self.used(), 10)

    def test_same_card_reopen_is_free_and_makes_no_model_call(self) -> None:
        llm = _card_llm()
        with patch.object(anthropic_adapter, "anthropic_messages_request", llm):
            first = self.request("/api/v1/cards/c1/grading-plan?variant=Holofoil")
            calls = llm.call_count
            # A fresh server cache (restart) must not matter: today's result is stored per user.
            self.service._grading_plan_cache = type(self.service._grading_plan_cache)()
            with patch.object(self.service, "card_grading_plan", wraps=self.service.card_grading_plan) as plan:
                second = self.request("/api/v1/cards/c1/grading-plan?variant=holofoil")
        self.assertGreaterEqual(calls, 1)
        self.assertEqual(llm.call_count, calls)  # no model call on the re-open
        plan.assert_not_called()
        self.assertEqual(second["status"], HTTPStatus.OK)
        self.assertEqual(second["payload"]["verdict"], first["payload"]["verdict"])
        self.assertTrue(second["payload"]["owned"])
        self.assertEqual(self.used(), 1)

    def test_reopen_at_the_cap_still_works_and_analysis_shares_the_card(self) -> None:
        self.set_used(9)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            self.request("/api/v1/cards/c1/grading-plan")
            again = self.request("/api/v1/cards/c1/grading-plan")
            analysis = self.request("/api/v1/cards/c1/grading-analysis")
            analysis_again = self.request("/api/v1/cards/c1/grading-analysis")
        self.assertEqual(again["status"], HTTPStatus.OK)
        self.assertEqual(analysis["status"], HTTPStatus.OK)
        self.assertEqual(analysis_again["payload"], analysis["payload"])
        self.assertEqual(self.used(), 10)

    def test_a_different_printing_counts_again(self) -> None:
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            self.request("/api/v1/cards/c1/grading-plan")
            self.request("/api/v1/cards/c1/grading-plan?variant=Reverse Holofoil")
        self.assertEqual(self.used(), 2)

    def test_unlimited_ids_and_guests_are_not_capped(self) -> None:
        self.set_used(50, owner="founder")
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            founder = self.request("/api/v1/cards/c1/grading-plan", user="founder")
            guest = self.request("/api/v1/cards/c1/grading-plan", user="anon", anonymous=True)
            nobody = self.request("/api/v1/cards/c1/grading-plan", user=None)
        self.assertEqual([r["status"] for r in (founder, guest, nobody)], [HTTPStatus.OK] * 3)
        self.assertEqual(self.used("anon"), 0)

    def test_no_grading_data_is_not_counted(self) -> None:
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            result = self.request("/api/v1/cards/c3/grading-plan")
        self.assertEqual(result["status"], HTTPStatus.NO_CONTENT)
        self.assertEqual(self.used(), 0)

    def test_chat_marked_card_is_free_in_the_app(self) -> None:
        caps.mark_cards_checked(self.conn, "alice", ["c1"], self.day)
        self.set_used(10)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            result = self.request("/api/v1/cards/c1/grading-plan")
        self.assertEqual(result["status"], HTTPStatus.OK)
        self.assertEqual(self.used(), 10)


class MonthlyFreeCheckTests(CapsBase):
    """The Pro paywall's free card checks: a month's allowance, apart from chat questions."""

    def setUp(self) -> None:
        super().setUp()
        self.month_env = patch.dict(os.environ, {"PRO_FREE_GRADING_CHECKS_PER_MONTH": "2"})
        self.month_env.start()
        pro_entitlements.set_paywall_tester(self.conn, "alice", enabled=True)

    def tearDown(self) -> None:
        # Before the base's: patch.dict restores a whole snapshot, so the order matters.
        self.month_env.stop()
        super().tearDown()

    def used_this_month(self) -> int:
        return pro_entitlements.grading_checks_this_month(self.conn, "alice")

    def begin(self, key: str, *, limit: int = 2, month: str | None = None) -> bool:
        return caps.month_check_allowed(self.conn, "alice", key, limit=limit, month=month or self.day[:7])

    def test_counts_cards_once_and_leaves_chat_questions_alone(self) -> None:
        for key in ("a|", "a|", "b|"):
            caps.charge_month_check(self.conn, "alice", key, self.day)
        self.assertEqual((self.used_this_month(), self.used()), (2, 0))
        self.assertTrue(self.begin("a|"))
        self.assertFalse(self.begin("c|"))
        self.assertTrue(self.begin("c|", month="2999-01"))

    def test_limit_applies_only_to_free_users_behind_the_paywall(self) -> None:
        self.assertEqual(caps.month_limit(self.conn, "alice"), 2)
        self.assertIsNone(caps.month_limit(self.conn, "bob"))
        self.assertIsNone(caps.month_limit(self.conn, "founder"))
        pro_entitlements.grant(self.conn, "alice", days=None)
        self.assertIsNone(caps.month_limit(self.conn, "alice"))

    def test_route_refuses_with_the_paywall_marker(self) -> None:
        for key in ("x|", "y|"):
            caps.charge_month_check(self.conn, "alice", key, self.day)
        out = self.request("/api/v1/cards/some-card/grading-plan")
        self.assertEqual(out["status"], HTTPStatus.TOO_MANY_REQUESTS)
        self.assertEqual((out["payload"]["paywall"], out["payload"]["errorType"]), (True, "daily_limit"))
        self.assertEqual(out["payload"]["error"], "You've used your 2 free grading checks this month.")


class ProCheckTests(CapsBase):
    """Pro behind the paywall: card checks and chat questions don't touch each other."""

    def check(self, card: str = "c1") -> dict:
        with patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            return self.request(f"/api/v1/cards/{card}/grading-plan")

    def test_pro_checks_ignore_and_leave_chat_questions(self) -> None:
        pro_entitlements.set_paywall_tester(self.conn, "alice", enabled=True)
        pro_entitlements.grant(self.conn, "alice", days=None)
        self.set_used(100)  # the whole Pro chat day
        self.assertEqual(self.check()["status"], HTTPStatus.OK)
        self.assertEqual(self.used(), 100)
        self.assertEqual(pro_entitlements.grading_checks_this_month(self.conn, "alice"), 0)
        with patch.object(self.service, "card_grading_plan") as plan:
            again = self.check()  # today's stored result
        plan.assert_not_called()
        self.assertEqual(again["status"], HTTPStatus.OK)
        self.assertEqual(self.check("c2")["status"], HTTPStatus.OK)
        self.assertEqual(self.used(), 100)

    def test_pro_with_the_paywall_off_still_shares_the_counter(self) -> None:
        pro_entitlements.grant(self.conn, "alice", days=None)
        self.assertEqual(self.check()["status"], HTTPStatus.OK)
        self.assertEqual(self.used(), 1)
        self.set_used(10)
        self.assertEqual(self.check("c2")["status"], HTTPStatus.TOO_MANY_REQUESTS)


class CollectionRunTests(CapsBase):
    def test_second_new_run_refused_with_the_days_plan(self) -> None:
        self.jobs()
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({"1": "Worth it."})):
            first = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
            # Reopening (the day cache still holds it) and polling don't count.
            reopen = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
            poll = self.request(f"/api/v1/collection/grading-plan/jobs/{first['payload']['jobId']}")
            # Prices moved (cache miss): a new computation, past the cap.
            self.service._collection_grading_plan_cache = type(self.service._collection_grading_plan_cache)()
            capped = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
        self.assertEqual(first["status"], HTTPStatus.OK)
        self.assertEqual(reopen["payload"]["status"], "done")
        self.assertNotIn("dailyLimit", reopen["payload"])
        self.assertEqual(poll["status"], HTTPStatus.OK)
        self.assertEqual(capped["status"], HTTPStatus.OK)
        self.assertEqual(capped["payload"]["status"], "done")
        self.assertEqual(capped["payload"]["dailyLimit"]["error"], "collection_plan_daily_limit")
        self.assertEqual(capped["payload"]["dailyLimit"]["message"],
                         "You can plan your collection once a day. Try again tomorrow.")
        self.assertEqual(capped["payload"]["plan"], reopen["payload"]["plan"])

    def test_second_run_without_a_plan_is_a_429(self) -> None:
        caps.admit_collection_run(self.conn, "alice", "psa", limit=1, day=self.day)
        self.jobs()
        result = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
        self.assertEqual(result["status"], HTTPStatus.TOO_MANY_REQUESTS)
        self.assertEqual(result["payload"]["errorType"], "collection_plan_daily_limit")
        sync = self.request("/api/v1/collection/grading-plan", method="POST", body={"prefer": "psa"})
        self.assertEqual(sync["status"], HTTPStatus.TOO_MANY_REQUESTS)

    def test_one_run_a_day_across_modes(self) -> None:
        self.jobs()
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            psa = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
            # Switching to Best Value Grader after the day's run: no second computation.
            with patch.object(self.service, "collection_grading_entries",
                              wraps=self.service.collection_grading_entries) as entries:
                best = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "best"})
                sync_best = self.request("/api/v1/collection/grading-plan", method="POST", body={"prefer": "best"})
                # Back to PSA: today's plan, a reopen (no notice).
                psa_again = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
        entries.assert_not_called()
        self.assertEqual(psa["status"], HTTPStatus.OK)
        self.assertNotIn("dailyLimit", psa["payload"])
        self.assertEqual(best["status"], HTTPStatus.OK)
        self.assertEqual(best["payload"]["status"], "done")
        self.assertEqual(best["payload"]["dailyLimit"]["message"],
                         "You can plan your collection once a day. Try again tomorrow.")
        # Today's plan keeps showing: the PSA one.
        self.assertEqual(best["payload"]["plan"]["prefer"], "psa")
        self.assertEqual(best["payload"]["plan"], psa_again["payload"]["plan"])
        self.assertEqual(sync_best["payload"]["dailyLimit"]["error"], "collection_plan_daily_limit")
        self.assertNotIn("dailyLimit", psa_again["payload"])
        self.assertEqual(caps.collection_runs_used(self.conn, "alice", self.day), 1)

    def test_other_mode_first_with_no_plan_yet_is_a_429(self) -> None:
        caps.admit_collection_run(self.conn, "alice", "best", limit=1, day=self.day)
        self.jobs()
        result = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
        self.assertEqual(result["status"], HTTPStatus.TOO_MANY_REQUESTS)
        self.assertEqual(result["payload"]["errorType"], "collection_plan_daily_limit")

    def test_per_mode_counts_from_before_the_change_still_count(self) -> None:
        self.conn.execute(
            "INSERT INTO grading_collection_runs (owner_user_id, day, prefer, runs, updated_at) VALUES (?, ?, 'psa', 1, 'x')",
            ("alice", self.day),
        )
        self.conn.commit()
        with self.assertRaises(caps.CollectionPlanDailyLimit):
            caps.admit_collection_run(self.conn, "alice", "best", limit=1, day=self.day)

    def test_unlimited_ids_exempt(self) -> None:
        for prefer in ("psa", "best", "psa"):
            caps.admit_collection_run(self.conn, "founder", prefer, limit=caps.collection_limit(self.conn, "founder"),
                                      day=self.day)
        self.assertEqual(caps.collection_runs_used(self.conn, "founder", self.day), 3)  # never refused

    def test_failed_run_is_refunded(self) -> None:
        self.jobs()
        with patch.object(self.service, "finish_collection_grading_plan", side_effect=RuntimeError("boom")):
            failed = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
        poll = self.request(f"/api/v1/collection/grading-plan/jobs/{failed['payload']['jobId']}")
        self.assertEqual(poll["payload"]["status"], "failed")
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            retry = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
        self.assertEqual(retry["status"], HTTPStatus.OK)
        self.assertNotIn("dailyLimit", retry["payload"])


LA = "America/Los_Angeles"
# 5 PM PT on Dec 1 = 01:00 UTC on Dec 2.
PT_5PM = datetime(2026, 12, 2, 1, 0, tzinfo=timezone.utc)
PT_MIDNIGHT = datetime(2026, 12, 2, 8, 0, tzinfo=timezone.utc)


class ClientDayTests(unittest.TestCase):
    def test_local_day_and_reset(self) -> None:
        self.assertEqual(client_day.local_day(LA, PT_5PM), "2026-12-01")
        self.assertEqual(client_day.next_local_midnight(LA, PT_5PM), "2026-12-02T00:00:00-08:00")
        self.assertEqual(client_day.local_day(LA, PT_MIDNIGHT), "2026-12-02")
        self.assertEqual(client_day.local_day("Asia/Tokyo", PT_5PM), "2026-12-02")
        # DST: the summer offset.
        self.assertEqual(client_day.next_local_midnight(LA, datetime(2026, 7, 1, 12, tzinfo=timezone.utc)),
                         "2026-07-02T00:00:00-07:00")

    def test_missing_or_invalid_is_utc(self) -> None:
        for raw in (None, "", "Mars/Olympus", "../../etc/passwd", "/etc/localtime", "x" * 100, "America/Los Angeles"):
            self.assertEqual(client_day.normalize_timezone(raw), "UTC", raw)
            self.assertEqual(client_day.local_day(raw, PT_5PM), "2026-12-02")
            self.assertEqual(client_day.next_local_midnight(raw, PT_5PM), "2026-12-03T00:00:00Z")
        self.assertEqual(client_day.header_timezone({}), "UTC")
        self.assertEqual(client_day.header_timezone({"X-Client-Timezone": LA}), LA)

    def test_scope_binds_and_resets(self) -> None:
        with client_day.client_timezone_scope(LA):
            self.assertEqual(client_day.usage_day(PT_5PM), "2026-12-01")
        self.assertEqual(client_day.usage_day(PT_5PM), "2026-12-02")


class LocalDayCapTests(CapsBase):
    """Caps follow the user's own midnight, not UTC's."""

    def at(self, moment: datetime):
        return patch.object(client_day, "_utcnow", return_value=moment)

    def test_card_checks_count_on_the_local_day(self) -> None:
        self.day = "2026-12-01"  # LA's day at 5 PM PT (UTC is already Dec 2)
        self.set_used(9)
        with self.at(PT_5PM), patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            ok = self.request("/api/v1/cards/c1/grading-plan", tz=LA)
            refused = self.request("/api/v1/cards/c2/grading-plan", tz=LA)
        self.assertEqual(ok["status"], HTTPStatus.OK)
        self.assertEqual(refused["status"], HTTPStatus.TOO_MANY_REQUESTS)
        self.assertEqual(refused["payload"]["usage"]["used_today"], 10)
        self.assertEqual(refused["payload"]["usage"]["resets_at"], "2026-12-02T00:00:00-08:00")
        # Local midnight: a fresh day.
        with self.at(PT_MIDNIGHT), patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            next_day = self.request("/api/v1/cards/c2/grading-plan", tz=LA)
        self.assertEqual(next_day["status"], HTTPStatus.OK)
        self.assertEqual(caps.questions_used(self.conn, "alice", "2026-12-02"), 1)

    def test_no_header_is_the_utc_day(self) -> None:
        self.day = "2026-12-01"
        self.set_used(10)
        with self.at(PT_5PM), patch.object(anthropic_adapter, "anthropic_messages_request", _card_llm()):
            utc = self.request("/api/v1/cards/c1/grading-plan")
            bogus = self.request("/api/v1/cards/c2/grading-plan", tz="Not/AZone")
        self.assertEqual((utc["status"], bogus["status"]), (HTTPStatus.OK, HTTPStatus.OK))
        self.assertEqual(caps.questions_used(self.conn, "alice", "2026-12-02"), 2)

    def test_collection_run_resets_at_local_midnight(self) -> None:
        self.jobs()
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            with self.at(PT_5PM):
                first = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"}, tz=LA)
                capped = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "best"}, tz=LA)
            with self.at(PT_MIDNIGHT):
                tomorrow = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "best"}, tz=LA)
        self.assertNotIn("dailyLimit", first["payload"])
        self.assertEqual(capped["payload"]["dailyLimit"]["resetsAt"], "2026-12-02T00:00:00-08:00")
        self.assertEqual(capped["payload"]["jobId"], "daily-limit-2026-12-01")
        self.assertEqual(tomorrow["status"], HTTPStatus.OK)
        self.assertNotIn("dailyLimit", tomorrow["payload"])
        self.assertEqual(caps.collection_runs_used(self.conn, "alice", "2026-12-01"), 1)
        self.assertEqual(caps.collection_runs_used(self.conn, "alice", "2026-12-02"), 1)

    def test_entitlements_chat_today_is_the_local_day(self) -> None:
        self.day = "2026-12-01"
        self.set_used(4)
        # `now` is passed: chat_used_today reads its own clock, not client_day's.
        self.assertEqual(pro_entitlements.chat_used_today(self.conn, "alice", now=PT_5PM, time_zone=LA), 4)
        self.assertEqual(pro_entitlements.chat_used_today(self.conn, "alice", now=PT_5PM), 0)


if __name__ == "__main__":
    unittest.main()
