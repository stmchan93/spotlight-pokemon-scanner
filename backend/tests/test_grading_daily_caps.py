"""Free-release daily caps (owner, 2026-12-01): chat + single-card grading checks share
the per-user 10/day; "Grade my collection" runs once a day per mode (grading_daily_caps.py)."""

from __future__ import annotations

import json
import os
import sys
import unittest
from http import HTTPStatus
from pathlib import Path
from unittest.mock import Mock, patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import anthropic_adapter  # noqa: E402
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
                body: dict | None = None) -> dict:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {"Authorization": "Bearer t"} if user else {}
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
        with patch("pro_entitlements.is_pro", side_effect=lambda conn, owner, **kw: owner == "alice"):
            self.assertEqual(caps.question_limit(self.conn, "alice"), 100)
            self.assertIsNone(caps.collection_limit(self.conn, "alice"))
            self.assertEqual(caps.question_limit(self.conn, "bob"), 10)
            self.assertEqual(caps.collection_limit(self.conn, "bob"), 1)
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

    def test_each_mode_once_and_unlimited_ids_exempt(self) -> None:
        self.jobs()
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            psa = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "psa"})
            best = self.request("/api/v1/collection/grading-plan/jobs", method="POST", body={"prefer": "best"})
            for _ in range(2):
                caps.admit_collection_run(self.conn, "founder", "psa", limit=caps.collection_limit(self.conn, "founder"),
                                          day=self.day)
        self.assertEqual((psa["status"], best["status"]), (HTTPStatus.OK, HTTPStatus.OK))
        self.assertNotIn("dailyLimit", best["payload"])
        runs = self.conn.execute(
            "SELECT runs FROM grading_collection_runs WHERE owner_user_id = 'founder' AND day = ?", (self.day,)
        ).fetchone()[0]
        self.assertEqual(runs, 2)  # past the cap of 1, never refused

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


if __name__ == "__main__":
    unittest.main()
