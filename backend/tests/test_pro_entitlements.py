"""Ekalight Pro (docs/ekalight-pro-revenuecat-plan-2026-11-29.md): entitlements table,
RevenueCat webhook, ops grant + paywall flag, the free-tier helpers. No network."""

from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch
from urllib.parse import urlparse

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import pro_entitlements as pe  # noqa: E402
from catalog_tools import apply_schema, connect  # noqa: E402
from server import SpotlightRequestHandler, SpotlightScanService  # noqa: E402

REPO_ROOT = BACKEND_ROOT.parent
NOW = datetime(2026, 11, 29, 12, 0, tzinfo=timezone.utc)
AUTH = "Bearer test-webhook-secret"


def _ms(moment: datetime) -> int:
    return int(moment.timestamp() * 1000)


def _event(event_type: str, *, event_id: str, user: str = "alice", expires: datetime | None = None,
           at: datetime = NOW, **extra) -> dict:
    event = {
        "id": event_id,
        "type": event_type,
        "app_user_id": user,
        "entitlement_ids": ["pro"],
        "product_id": "ekalight_pro_monthly",
        "period_type": "NORMAL",
        "store": "APP_STORE",
        "environment": "SANDBOX",
        "event_timestamp_ms": _ms(at),
    }
    if expires is not None:
        event["expiration_at_ms"] = _ms(expires)
    event.update(extra)
    return {"api_version": "1.0", "event": event}


class DbCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.conn = connect(Path(self.tempdir.name) / "pro.sqlite")
        self.addCleanup(self.conn.close)
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")
        pe.ensure_schema(self.conn)
        self.conn.commit()

    def row(self, owner: str = "alice", source: str = pe.SOURCE_REVENUECAT):
        return self.conn.execute(
            "SELECT * FROM pro_entitlements WHERE owner_user_id = ? AND source = ?", (owner, source)
        ).fetchone()


class FlagTests(DbCase):
    def test_default_off_and_toggle(self) -> None:
        self.assertFalse(pe.paywall_enabled(self.conn))
        self.assertTrue(pe.set_paywall(self.conn, enabled=True, note="launch")["enabled"])
        self.assertTrue(pe.paywall_enabled(self.conn))
        self.assertFalse(pe.set_paywall(self.conn, enabled=False)["enabled"])

    def test_missing_tables_read_as_off_and_free(self) -> None:
        bare = sqlite3.connect(":memory:")
        self.addCleanup(bare.close)
        self.assertFalse(pe.paywall_enabled(bare))
        self.assertFalse(pe.is_pro(bare, "alice"))
        self.assertEqual(pe.pro_owner_ids(bare), set())
        self.assertFalse(pe.alert_scope(bare).enabled)
        self.assertFalse(pe.gated(bare, "alice"))

    def test_gated_only_when_on_and_not_pro(self) -> None:
        self.assertFalse(pe.gated(self.conn, "alice"))
        pe.record_purchase_capable(self.conn, "alice")
        self.assertFalse(pe.gated(self.conn, "alice"))  # capable, but the flag is off
        self.assertIsNone(pe.tier(self.conn, "alice"))
        self.assertFalse(pe.alert_scope(self.conn).enabled)
        pe.set_paywall(self.conn, enabled=True)
        self.assertTrue(pe.gated(self.conn, "alice"))
        self.assertFalse(pe.gated(self.conn, None))  # guests are never paywalled
        pe.grant(self.conn, "alice", days=None)
        self.assertFalse(pe.gated(self.conn, "alice"))

    def test_flag_on_leaves_owners_who_cannot_buy_alone(self) -> None:
        pe.set_paywall(self.conn, enabled=True)
        self.assertFalse(pe.gated(self.conn, "android"))
        self.assertIsNone(pe.tier(self.conn, "android"))
        self.assertFalse(pe.is_pro(self.conn, "android"))  # not limited, but not Pro either
        pe.set_paywall_tester(self.conn, "tess", enabled=True)
        self.assertEqual(pe.tier(self.conn, "tess"), "free")  # a tester needs no signal
        self.assertEqual(pe.paywall_owner_ids(self.conn), {"tess"})
        # A comped Pro on a build that can't buy still gets the Pro limits.
        pe.grant(self.conn, "android", days=None)
        self.assertEqual(pe.tier(self.conn, "android"), "pro")
        pe.grant(self.conn, "android", days=None, revoke=True)
        self.assertIsNone(pe.tier(self.conn, "android"))

    def test_capability_is_written_once_and_survives_a_missing_table(self) -> None:
        pe.record_purchase_capable(self.conn, "alice")
        before = self.conn.total_changes
        pe.record_purchase_capable(self.conn, "alice")
        self.assertEqual(self.conn.total_changes, before)
        self.conn.execute("DROP TABLE pro_purchase_capable_owners")
        pe.set_paywall(self.conn, enabled=True)
        pe.record_purchase_capable(self.conn, "alice")
        self.assertFalse(pe.gated(self.conn, "alice"))
        self.assertEqual(pe.paywall_owner_ids(self.conn), frozenset())

    def test_tester_gets_the_paywall_while_the_flag_is_off(self) -> None:
        self.assertEqual(pe.paywall_testers(self.conn), frozenset())
        state = pe.set_paywall_tester(self.conn, "alice", enabled=True)
        self.assertEqual((state["enabled"], state["testers"]), (False, ["alice"]))
        self.assertFalse(pe.paywall_enabled(self.conn))  # the global flag is untouched
        self.assertTrue(pe.paywall_enabled_for(self.conn, "alice"))
        self.assertFalse(pe.paywall_enabled_for(self.conn, "bob"))
        self.assertFalse(pe.paywall_enabled_for(self.conn, None))  # never guests
        self.assertTrue(pe.gated(self.conn, "alice"))
        self.assertFalse(pe.gated(self.conn, "bob"))
        self.assertFalse(pe.gated(self.conn, None))
        pe.grant(self.conn, "alice", days=None)
        self.assertFalse(pe.gated(self.conn, "alice"))  # a Pro tester sees Pro
        pe.set_paywall_tester(self.conn, "alice", enabled=False)
        self.assertFalse(pe.paywall_enabled_for(self.conn, "alice"))
        with self.assertRaises(ValueError):
            pe.set_paywall_tester(self.conn, "  ", enabled=True)

    def test_limits_from_env(self) -> None:
        self.assertEqual(pe.free_limits({}), {
            "chatPerDay": 3, "priceAlertCards": 3, "gradingPlanFreeRows": 3, "gradingChecksPerMonth": 3, "photosPerDay": 1,
            "binderScansPerMonth": 3,
        })
        self.assertEqual(pe.free_limits({"ASSISTANT_DAILY_LIMIT": "10", "PRO_FREE_CHAT_PER_DAY": "3"})["chatPerDay"], 3)
        env = {"ASSISTANT_DAILY_LIMIT": "5", "PRO_FREE_PRICE_ALERT_CARDS": "2", "PRO_FREE_GRADING_PLAN_ROWS": "x"}
        limits = pe.free_limits(env)
        self.assertEqual((limits["chatPerDay"], limits["priceAlertCards"], limits["gradingPlanFreeRows"]), (5, 2, 3))
        self.assertEqual(pe.free_limits({}, is_guest=True)["chatPerDay"], 1)


class GrantTests(DbCase):
    def test_grant_days_forever_and_revoke(self) -> None:
        result = pe.grant(self.conn, "alice", days=7, note="tester", now=NOW)
        self.assertEqual(result, {"userId": "alice", "pro": True, "source": "grant",
                                  "expiresAt": "2026-12-06T12:00:00Z"})
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW + timedelta(days=8)))
        self.assertTrue(pe.grant(self.conn, "alice", days=None, now=NOW)["pro"])
        self.assertIsNone(pe.entitlement(self.conn, "alice", now=NOW + timedelta(days=999))["expiresAt"])
        self.assertFalse(pe.grant(self.conn, "alice", days=None, revoke=True, now=NOW)["pro"])
        with self.assertRaises(ValueError):
            pe.grant(self.conn, "", days=1)
        with self.assertRaises(ValueError):
            pe.grant(self.conn, "bob", days=0)

    def test_owner_scoped(self) -> None:
        pe.grant(self.conn, "alice", days=None)
        self.assertTrue(pe.is_pro(self.conn, "alice"))
        self.assertFalse(pe.is_pro(self.conn, "bob"))
        self.assertEqual(pe.pro_owner_ids(self.conn), {"alice"})

    def test_revenuecat_wins_over_grant(self) -> None:
        pe.grant(self.conn, "alice", days=None)
        pe.apply_webhook(self.conn, _event("INITIAL_PURCHASE", event_id="e1", expires=NOW + timedelta(days=30)))
        ent = pe.entitlement(self.conn, "alice", now=NOW)
        self.assertEqual((ent["source"], ent["expiresAt"]), ("revenuecat", "2026-12-29T12:00:00Z"))
        pe.apply_webhook(self.conn, _event("EXPIRATION", event_id="e2", expires=NOW, at=NOW + timedelta(hours=1)))
        # The grant still holds after the subscription ends.
        self.assertEqual(pe.entitlement(self.conn, "alice", now=NOW)["source"], "grant")


class WebhookTests(DbCase):
    def test_auth_fail_closed(self) -> None:
        with self.assertRaises(pe.WebhookError) as missing:
            pe.check_webhook_auth(AUTH, environ={})
        self.assertEqual(missing.exception.status, 503)
        with self.assertRaises(pe.WebhookError) as wrong:
            pe.check_webhook_auth("Bearer nope", environ={pe.WEBHOOK_AUTH_ENV: AUTH})
        self.assertEqual(wrong.exception.status, 401)
        with self.assertRaises(pe.WebhookError):
            pe.check_webhook_auth(None, environ={pe.WEBHOOK_AUTH_ENV: AUTH})
        pe.check_webhook_auth(AUTH, environ={pe.WEBHOOK_AUTH_ENV: AUTH})

    def test_trial_purchase_then_idempotent(self) -> None:
        body = _event("INITIAL_PURCHASE", event_id="e1", expires=NOW + timedelta(days=7), period_type="TRIAL")
        first = pe.apply_webhook(self.conn, body)
        self.assertEqual((first["duplicate"], first["outcome"]), (False, "active"))
        row = self.row()
        self.assertEqual(
            (row["active"], row["period_type"], row["store"], row["product_id"], row["environment"]),
            (1, "trial", "app_store", "ekalight_pro_monthly", "sandbox"),
        )
        self.assertEqual(row["last_event_at"], "2026-11-29T12:00:00Z")
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))
        # The same event id again changes nothing, even with different contents.
        body["event"]["type"] = "EXPIRATION"
        self.assertTrue(pe.apply_webhook(self.conn, body)["duplicate"])
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM revenuecat_webhook_events").fetchone()[0], 1)

    def test_lifecycle(self) -> None:
        later = lambda hours: NOW + timedelta(hours=hours)  # noqa: E731
        pe.apply_webhook(self.conn, _event("INITIAL_PURCHASE", event_id="e1", expires=NOW + timedelta(days=30)))
        pe.apply_webhook(self.conn, _event("RENEWAL", event_id="e2", expires=NOW + timedelta(days=60), at=later(1)))
        self.assertEqual(self.row()["period_type"], "normal")
        # Cancellation keeps Pro until the paid period ends.
        out = pe.apply_webhook(self.conn, _event("CANCELLATION", event_id="e3", expires=NOW + timedelta(days=60), at=later(2)))
        self.assertEqual(out["outcome"], "active_until_expiry")
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW + timedelta(days=59)))
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW + timedelta(days=61)))
        pe.apply_webhook(self.conn, _event("UNCANCELLATION", event_id="e4", expires=NOW + timedelta(days=60), at=later(3)))
        pe.apply_webhook(self.conn, _event("PRODUCT_CHANGE", event_id="e5", expires=NOW + timedelta(days=60), at=later(4),
                                           new_product_id="ekalight_pro_annual"))
        self.assertEqual(self.row()["product_id"], "ekalight_pro_annual")
        # Billing issue: the grace period extends access.
        pe.apply_webhook(self.conn, _event("BILLING_ISSUE", event_id="e6", expires=NOW + timedelta(days=60), at=later(5),
                                           grace_period_expiration_at_ms=_ms(NOW + timedelta(days=76))))
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW + timedelta(days=70)))
        pe.apply_webhook(self.conn, _event("EXPIRATION", event_id="e7", expires=NOW, at=later(6)))
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        self.assertEqual(self.row()["last_event_type"], "EXPIRATION")

    def test_out_of_order_event_is_logged_not_applied(self) -> None:
        pe.apply_webhook(self.conn, _event("RENEWAL", event_id="new", expires=NOW + timedelta(days=30),
                                           at=NOW + timedelta(hours=2)))
        out = pe.apply_webhook(self.conn, _event("EXPIRATION", event_id="old", expires=NOW, at=NOW))
        self.assertEqual(out["outcome"], "stale")
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))

    def test_transfer_moves_the_subscription(self) -> None:
        pe.apply_webhook(self.conn, _event("INITIAL_PURCHASE", event_id="e1", expires=NOW + timedelta(days=30)))
        out = pe.apply_webhook(self.conn, _event(
            "TRANSFER", event_id="t1", user="", at=NOW + timedelta(hours=1),
            transferred_from=["alice"], transferred_to=["bob", "$RCAnonymousID:abc"],
        ))
        self.assertEqual(out["outcome"], "transferred:1")
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        self.assertTrue(pe.is_pro(self.conn, "bob", now=NOW))

    def _sub(self, user: str, event_id: str, days: int, *, at: datetime = NOW, kind: str = "INITIAL_PURCHASE", **extra):
        return pe.apply_webhook(self.conn, _event(kind, event_id=event_id, user=user, at=at,
                                                  expires=NOW + timedelta(days=days), **extra), now=NOW)

    def _transfer(self, event_id: str = "t1", hours: int = 5) -> dict:
        return pe.apply_webhook(self.conn, _event(
            "TRANSFER", event_id=event_id, user="", at=NOW + timedelta(hours=hours),
            transferred_from=["alice"], transferred_to=["bob"],
        ), now=NOW)

    def _expires(self, owner: str) -> str | None:
        return pe.entitlement(self.conn, owner, now=NOW)["expiresAt"]

    def test_transfer_never_replaces_live_access_with_an_expired_row(self) -> None:
        self._sub("bob", "b1", 30)
        self._sub("alice", "a1", -1)  # past its expiry, still flagged active
        self.assertEqual(self._transfer()["outcome"], "transferred:1")
        self.assertEqual(self._expires("bob"), "2026-12-29T12:00:00Z")
        self._sub("alice", "a2", 60, at=NOW + timedelta(hours=6))
        self._sub("alice", "a3", 60, at=NOW + timedelta(hours=7), kind="EXPIRATION")  # inactive
        self._transfer("t2", 8)
        self.assertEqual(self._expires("bob"), "2026-12-29T12:00:00Z")

    def test_transfer_keeps_the_later_expiry_and_is_idempotent(self) -> None:
        self._sub("bob", "b1", 60)
        self._sub("alice", "a1", 30)
        self._transfer()
        self.assertEqual(self._expires("bob"), "2027-01-28T12:00:00Z")
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        self._sub("alice", "a2", 90, at=NOW + timedelta(hours=6))
        self._transfer("t2", 7)
        self.assertEqual(self._expires("bob"), "2027-02-27T12:00:00Z")
        self.assertTrue(self._transfer("t2", 7)["duplicate"])
        self.assertEqual(self._expires("bob"), "2027-02-27T12:00:00Z")

    def test_renewal_stamped_before_a_transfer_still_extends_access(self) -> None:
        self._sub("alice", "a1", 30)
        self._transfer(hours=5)
        out = self._sub("bob", "r1", 60, at=NOW + timedelta(hours=4), kind="RENEWAL")
        self.assertEqual(out["outcome"], "active")
        self.assertEqual(self._expires("bob"), "2027-01-28T12:00:00Z")
        # The account it left stays without Pro.
        late = self._sub("alice", "r2", 60, at=NOW + timedelta(hours=4), kind="RENEWAL")
        self.assertEqual(late["outcome"], "stale")
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))

    def _refund(self, *, days: int = 30, **extra) -> dict:
        body = _event("CANCELLATION", event_id="ref", expires=NOW + timedelta(days=days),
                      at=NOW + timedelta(hours=2), cancel_reason="CUSTOMER_SUPPORT", **extra)
        self.assertEqual(pe.apply_webhook(self.conn, body, now=NOW)["outcome"], pe.REFUND_RECHECK)
        return body["event"]

    def _settle(self, event: dict, fetch, **kwargs) -> str:
        return pe.settle_refund(self.conn, event, fetch=fetch, environ={pe.SECRET_API_KEY_ENV: "sk_test"},
                                now=NOW, **kwargs)

    def test_refund_ends_pro_even_right_after_an_app_recheck(self) -> None:
        self._sub("alice", "s1", 30)
        with patch.dict(pe._recheck_last, {"alice": pe.time.monotonic()}, clear=True):
            fetch = Mock(return_value={"subscriber": {"entitlements": {
                "pro": {"expires_date": "2026-11-29T11:00:00Z", "product_identifier": "ekalight_pro_monthly"}}}})
            self.assertEqual(self._settle(self._refund(), fetch), "rechecked")
        fetch.assert_called_once()
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))

    def test_refund_keeps_pro_for_another_valid_purchase(self) -> None:
        self._sub("alice", "s1", 30)
        event = self._refund(days=-1)
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))  # nothing removed before the answer
        fetch = Mock(return_value={"subscriber": {"entitlements": {
            "pro": {"expires_date": "2027-11-29T12:00:00Z", "product_identifier": "ekalight_pro_annual"}}}})
        self._settle(event, fetch)
        self.assertEqual(self._expires("alice"), "2027-11-29T12:00:00Z")

    def test_refund_without_revenuecat_ends_only_the_refunded_purchase(self) -> None:
        down = Mock(side_effect=OSError("down"))
        self._sub("alice", "s1", 30)
        waits: list[float] = []
        event = self._refund()
        self.assertEqual(self._settle(event, down, sleep=waits.append), "ended")
        self.assertEqual((down.call_count, waits), (3, [5.0, 30.0]))
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        # A late, older renewal of the refunded purchase doesn't bring it back.
        self.assertEqual(self._sub("alice", "old", 30, at=NOW + timedelta(hours=1), kind="RENEWAL")["outcome"], "stale")
        # A grant is not the refunded purchase.
        pe.grant(self.conn, "alice", days=None)
        self.assertEqual(self._settle(event, down, sleep=waits.append), "ended")
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))

    def test_refund_of_an_old_product_or_before_a_new_purchase_keeps_pro(self) -> None:
        down = Mock(side_effect=OSError("down"))
        self._sub("alice", "s1", 365, product_id="ekalight_pro_annual")
        self.assertEqual(self._settle(self._refund(), down, sleep=Mock()), "no_change")
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))
        self._sub("bob", "b1", 30)
        event = self._refund(user="bob", id="ref2")
        self._sub("bob", "b2", 60, at=NOW + timedelta(hours=3), kind="RENEWAL")
        self.assertEqual(self._settle(event, down, sleep=Mock()), "no_change")
        self.assertTrue(pe.is_pro(self.conn, "bob", now=NOW))

    def test_unsubscribe_keeps_access_until_expiry(self) -> None:
        self._sub("alice", "s1", 30)
        out = self._sub("alice", "c1", 30, at=NOW + timedelta(hours=1), kind="CANCELLATION", cancel_reason="UNSUBSCRIBE")
        self.assertEqual(out["outcome"], "active_until_expiry")
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW + timedelta(days=29)))

    def test_refund_reversed_restores_only_unexpired_access(self) -> None:
        self._sub("alice", "s1", 30)
        pe.settle_refund(self.conn, self._refund(), environ={}, now=NOW)
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        later = NOW + timedelta(hours=4)
        self.assertEqual(self._sub("alice", "v0", -1, at=later, kind="REFUND_REVERSED")["outcome"], "no_change")
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        self.assertEqual(self._sub("alice", "v1", 30, at=later, kind="REFUND_REVERSED")["outcome"], "active")
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))
        # Never shortens a longer purchase.
        self._sub("alice", "s2", 90, at=NOW + timedelta(hours=5), kind="RENEWAL")
        self._sub("alice", "v2", 30, at=NOW + timedelta(hours=6), kind="REFUND_REVERSED")
        self.assertEqual(self._expires("alice"), "2027-02-27T12:00:00Z")

    def test_lifetime_refund_reversed(self) -> None:
        pe.apply_webhook(self.conn, self._lifetime(event_id="l1"))
        pe.apply_webhook(self.conn, self._lifetime("CANCELLATION", event_id="l2", hours=2,
                                                   cancel_reason="CUSTOMER_SUPPORT"))
        pe.apply_webhook(self.conn, self._lifetime("REFUND_REVERSED", event_id="l3", hours=3))
        self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))

    def _lifetime(self, event_type: str = "NON_RENEWING_PURCHASE", *, event_id: str, hours: int = 0, **extra) -> dict:
        return _event(event_type, event_id=event_id, at=NOW + timedelta(hours=hours),
                      product_id="ekalight_pro_lifetime", **extra)

    def test_lifetime_never_expires_and_outlives_an_old_subscription(self) -> None:
        pe.apply_webhook(self.conn, _event("INITIAL_PURCHASE", event_id="s1", expires=NOW + timedelta(days=30)))
        out = pe.apply_webhook(self.conn, self._lifetime(event_id="l1", hours=1))
        self.assertEqual(out["outcome"], "active")
        pe.apply_webhook(self.conn, _event("EXPIRATION", event_id="s2", expires=NOW + timedelta(days=30),
                                           at=NOW + timedelta(days=30)))
        self.assertEqual(
            pe.entitlement(self.conn, "alice", now=NOW + timedelta(days=4000)),
            {"pro": True, "source": "revenuecat", "expiresAt": None},
        )
        self.assertIn("alice", pe.pro_owner_ids(self.conn, now=NOW + timedelta(days=4000)))

    def test_lifetime_refund_ends_pro(self) -> None:
        pe.apply_webhook(self.conn, self._lifetime(event_id="l1"))
        out = pe.apply_webhook(self.conn, self._lifetime("CANCELLATION", event_id="l2", hours=2,
                                                         cancel_reason="CUSTOMER_SUPPORT"))
        self.assertEqual(out["outcome"], "refunded")
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))

    def test_lifetime_transfers(self) -> None:
        pe.apply_webhook(self.conn, self._lifetime(event_id="l1"))
        pe.apply_webhook(self.conn, _event("TRANSFER", event_id="t1", user="", at=NOW + timedelta(hours=1),
                                           transferred_from=["alice"], transferred_to=["bob"]))
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        self.assertTrue(pe.is_pro(self.conn, "bob", now=NOW))

    def test_recheck_finds_lifetime_then_its_refund(self) -> None:
        env = {pe.SECRET_API_KEY_ENV: "sk_test"}
        owned = {"subscriber": {
            "entitlements": {"pro": {"expires_date": None, "product_identifier": "ekalight_pro_lifetime"}},
            "non_subscriptions": {"ekalight_pro_lifetime": [{"store": "app_store"}]},
        }}
        with patch.dict(pe._recheck_last, {}, clear=True):
            pe.recheck(self.conn, "alice", fetch=lambda *_: owned, environ=env, clock=lambda: 1000.0, now=NOW)
            self.assertEqual(self.row(source=pe.SOURCE_LIFETIME)["active"], 1)
            pe.apply_webhook(self.conn, _event("EXPIRATION", event_id="s1", expires=NOW))
            self.assertTrue(pe.is_pro(self.conn, "alice", now=NOW))
            pe.recheck(self.conn, "alice", fetch=lambda *_: {"subscriber": {"entitlements": {}}}, environ=env,
                       clock=lambda: 2000.0, now=NOW)
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))

    def test_ignored_events(self) -> None:
        cases = [
            (_event("SUBSCRIBER_ALIAS", event_id="a1"), "logged"),
            (_event("TEST", event_id="a2"), "ignored_type"),
            (_event("INITIAL_PURCHASE", event_id="a4", user="$RCAnonymousID:x", expires=NOW + timedelta(days=1)),
             "ignored_anonymous"),
            (_event("INITIAL_PURCHASE", event_id="a5", expires=NOW + timedelta(days=1), entitlement_ids=["other"]),
             "ignored_entitlement"),
        ]
        for body, outcome in cases:
            with self.subTest(outcome=outcome):
                self.assertEqual(pe.apply_webhook(self.conn, body)["outcome"], outcome)
        self.assertFalse(pe.is_pro(self.conn, "alice", now=NOW))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM pro_entitlements").fetchone()[0], 0)

    def test_bad_bodies(self) -> None:
        for body in (None, {}, {"event": {"type": "RENEWAL"}}, {"event": {"id": "x"}}):
            with self.assertRaises(pe.WebhookError):
                pe.apply_webhook(self.conn, body)


class SubscriptionAnalyticsTests(DbCase):
    """Sales counted from the store's own webhook: a sandbox purchase is never a sale."""

    def counted(self, body: dict):
        return pe.subscription_analytics(body["event"], pe.apply_webhook(self.conn, body, now=NOW))

    def test_a_real_sale_and_a_test_one(self) -> None:
        month = NOW + timedelta(days=30)
        owner, sale = self.counted(_event("INITIAL_PURCHASE", event_id="1", expires=month,
                                          environment="PRODUCTION", price=6.99))
        self.assertEqual((owner, sale["is_test"], sale["price_usd"], sale["store"]), ("alice", False, 6.99, "app_store"))
        _, test = self.counted(_event("INITIAL_PURCHASE", event_id="2", user="reviewer", expires=month, price=6.99))
        self.assertTrue(test["is_test"])
        _, unknown = self.counted(_event("RENEWAL", event_id="3", expires=month, environment=None))
        self.assertTrue(unknown["is_test"])

    def test_refund_keeps_its_negative_amount(self) -> None:
        _, refund = self.counted(_event("CANCELLATION", event_id="4", expires=NOW, environment="PRODUCTION",
                                        cancel_reason="CUSTOMER_SUPPORT", price=-6.99))
        self.assertEqual((refund["price_usd"], refund["cancel_reason"]), (-6.99, "CUSTOMER_SUPPORT"))

    def test_repeats_and_bookkeeping_are_not_counted(self) -> None:
        body = _event("INITIAL_PURCHASE", event_id="5", expires=NOW + timedelta(days=30), environment="PRODUCTION")
        self.assertIsNotNone(self.counted(body))
        self.assertIsNone(self.counted(body))
        self.assertIsNone(self.counted(_event("TEST", event_id="6")))
        self.assertIsNone(self.counted(_event("RENEWAL", event_id="7", user="$RCAnonymousID:x")))

    def test_a_failed_send_never_breaks_the_webhook(self) -> None:
        with patch("mcp_server.assistant.analytics.TurnAnalytics.from_env", side_effect=RuntimeError):
            pe.report_subscription_event(_event("RENEWAL", event_id="8")["event"], {"outcome": "active"})


class RecheckTests(DbCase):
    def test_no_key_means_no_network(self) -> None:
        fetch = Mock(side_effect=AssertionError("no network"))
        out = pe.recheck(self.conn, "alice", fetch=fetch, environ={})
        self.assertEqual((out["checked"], out["reason"], out["pro"]), (False, "not_configured", False))
        fetch.assert_not_called()

    def test_recheck_stores_and_throttles(self) -> None:
        pe._recheck_last.clear()
        clock = Mock(return_value=1000.0)
        fetch = Mock(return_value={"subscriber": {
            "entitlements": {"pro": {"expires_date": "2026-12-29T12:00:00Z", "product_identifier": "ekalight_pro_monthly"}},
            "subscriptions": {"ekalight_pro_monthly": {"store": "play_store", "period_type": "trial"}},
        }})
        env = {pe.SECRET_API_KEY_ENV: "sk_test"}
        out = pe.recheck(self.conn, "alice", fetch=fetch, environ=env, clock=clock, now=NOW)
        self.assertEqual((out["checked"], out["pro"], out["source"]), (True, True, "revenuecat"))
        url, headers, _ = fetch.call_args.args
        self.assertTrue(url.endswith("/subscribers/alice"))
        self.assertEqual(headers["Authorization"], "Bearer sk_test")
        self.assertEqual((self.row()["store"], self.row()["period_type"]), ("play_store", "trial"))
        again = pe.recheck(self.conn, "alice", fetch=fetch, environ=env, clock=clock, now=NOW)
        self.assertEqual(again["reason"], "throttled")
        self.assertEqual(fetch.call_count, 1)
        # Entitlement gone at RevenueCat -> the stored row turns off.
        clock.return_value = 2000.0
        fetch.return_value = {"subscriber": {"entitlements": {}}}
        self.assertFalse(pe.recheck(self.conn, "alice", fetch=fetch, environ=env, clock=clock, now=NOW)["pro"])

    def test_network_failure_is_safe(self) -> None:
        pe._recheck_last.clear()
        fetch = Mock(side_effect=OSError("down"))
        out = pe.recheck(self.conn, "carol", fetch=fetch, environ={pe.SECRET_API_KEY_ENV: "k"})
        self.assertEqual((out["checked"], out["reason"]), (False, "unavailable"))


class PayloadTests(DbCase):
    def favorite(self, owner: str, card_id: str, target: int | None, created: str, variant: str = "") -> None:
        self.conn.execute(
            "INSERT INTO card_favorites (owner_user_id, card_id, variant_key, created_at, target_price_cents) "
            "VALUES (?, ?, ?, ?, ?)",
            (owner, card_id, variant, created, target),
        )

    def setUp(self) -> None:
        super().setUp()
        from server import _apply_watch_deal_radar_schema_patch

        _apply_watch_deal_radar_schema_patch(self.conn)
        self.conn.execute("PRAGMA foreign_keys = OFF")
        for i, card in enumerate(["a", "b", "c", "d"]):
            self.favorite("alice", card, 1000 + i, f"2026-11-0{i + 1}T00:00:00Z")
        self.favorite("alice", "e", None, "2026-11-09T00:00:00Z")
        self.conn.execute(
            "INSERT INTO assistant_usage (owner_user_id, day, questions, cost_usd) VALUES ('alice', ?, 2, 0)",
            (NOW.date().isoformat(),),
        )
        self.conn.commit()

    def test_entitlements_shape(self) -> None:
        payload = pe.entitlements_payload(self.conn, "alice", is_guest=False, now=NOW, environ={})
        self.assertEqual(payload, {
            "pro": False, "source": None, "expiresAt": None, "paywallEnabled": False,
            "limits": {"chatPerDay": 3, "priceAlertCards": 3, "gradingPlanFreeRows": 3, "gradingChecksPerMonth": 3,
                       "photosPerDay": 1, "binderScansPerMonth": 3},
            "usage": {"chatToday": 2, "priceAlertCards": 4, "gradingChecksThisMonth": 0, "photosToday": 0,
                      "binderScansThisMonth": 0},
        })
        guest = pe.entitlements_payload(self.conn, None, is_guest=True, now=NOW, environ={})
        self.assertEqual((guest["pro"], guest["usage"], guest["limits"]["chatPerDay"]),
                         (False, {"chatToday": 0, "priceAlertCards": 0, "gradingChecksThisMonth": 0, "photosToday": 0,
                                  "binderScansThisMonth": 0}, 1))
        pe.grant(self.conn, "anon-1", days=None)
        self.assertFalse(pe.entitlements_payload(self.conn, "anon-1", is_guest=True)["pro"])

    def test_alerts_locked_off_on_pro(self) -> None:
        entries = [{"watchKey": f"{c}|", "targetPriceCents": None if c == "e" else 1} for c in "abcde"]
        off = pe.mark_alerts_locked(self.conn, "alice", entries)
        self.assertEqual([r["alertsLocked"] for r in off], [False] * 5)
        self.assertNotIn("alertsLocked", entries[0])  # input rows untouched (cached payload)
        pe.set_paywall(self.conn, enabled=True)
        unknown = pe.mark_alerts_locked(self.conn, "alice", entries)
        self.assertEqual([r["alertsLocked"] for r in unknown], [False] * 5)
        for owner in ("alice", "bob"):
            pe.record_purchase_capable(self.conn, owner)
        on = pe.mark_alerts_locked(self.conn, "alice", entries)
        # a, b, c = the three oldest targeted watches; d is the 4th; e has no target but
        # the three are used, so a new target there would be locked too.
        self.assertEqual([r["alertsLocked"] for r in on], [False, False, False, True, True])
        scope = pe.alert_scope(self.conn)
        self.assertTrue(scope.watch_allowed("alice", "c", ""))
        self.assertFalse(scope.watch_allowed("alice", "d", ""))
        self.assertFalse(scope.watch_allowed("bob", "anything", ""))  # bob has no targeted watch
        self.assertFalse(scope.unrestricted("bob"))
        self.assertTrue(scope.unrestricted("android"))  # never said it can buy
        pe.grant(self.conn, "alice", days=None)
        pro = pe.mark_alerts_locked(self.conn, "alice", entries)
        self.assertEqual([r["alertsLocked"] for r in pro], [False] * 5)

    def test_tester_alert_limits_leave_everyone_else_alone(self) -> None:
        for i, card in enumerate(["a", "b", "c", "d"]):
            self.favorite("bob", card, 1000 + i, f"2026-11-0{i + 1}T00:00:00Z")
        self.conn.commit()
        pe.set_paywall_tester(self.conn, "alice", enabled=True)
        entries = [{"watchKey": f"{c}|", "targetPriceCents": 1} for c in "abcd"]
        self.assertEqual([r["alertsLocked"] for r in pe.mark_alerts_locked(self.conn, "alice", entries)],
                         [False, False, False, True])
        self.assertEqual([r["alertsLocked"] for r in pe.mark_alerts_locked(self.conn, "bob", entries)],
                         [False] * 4)
        scope = pe.alert_scope(self.conn)  # the hourly job's whole-run read
        self.assertFalse(scope.watch_allowed("alice", "d", ""))
        self.assertTrue(scope.watch_allowed("bob", "d", ""))
        self.assertTrue(scope.unrestricted("carol"))
        payload = pe.entitlements_payload(self.conn, "alice", is_guest=False, now=NOW, environ={})
        self.assertTrue(payload["paywallEnabled"])
        self.assertFalse(pe.entitlements_payload(self.conn, "bob", is_guest=False, now=NOW, environ={})["paywallEnabled"])

    def test_truncate_collection_plan(self) -> None:
        rows = [{"cardId": f"c{i}", "netAt9Usd": 10.0 * i, "netAt10Usd": 99.0} for i in range(1, 6)]
        rows[4]["netAt9Usd"] = None  # falls back to the 10
        plan = {"groups": {"grade": rows, "sell_raw": [{"cardId": "s"}]}, "summary": {"gradeCount": 5}}
        out = pe.truncate_collection_plan(plan, 3)
        self.assertEqual([r["cardId"] for r in out["groups"]["grade"]], ["c1", "c2", "c3"])
        self.assertEqual(out["locked"], {"count": 2, "expectedProfitUsd": 139.0})
        self.assertEqual(out["groups"]["sell_raw"], [{"cardId": "s"}])
        self.assertEqual(len(plan["groups"]["grade"]), 5)  # input untouched
        self.assertIsNone(pe.truncate_collection_plan({"groups": {"grade": rows[:2]}}, 3)["locked"])
        job = pe.gate_collection_job({"jobId": "j", "status": "running", "plan": plan}, 3)
        self.assertEqual(job["plan"]["locked"]["count"], 2)
        self.assertEqual(pe.gate_collection_job({"jobId": "j", "plan": None}, 3)["plan"], None)
        submission = {**plan, "suggestedSubmission": {"cardIds": ["c1", "c4", "c5"], "expectedProfitUsd": 200.0}}
        gated = pe.truncate_collection_plan(submission, 3)["suggestedSubmission"]
        self.assertEqual((gated["cardIds"], gated["cardCount"], gated["expectedProfitUsd"]), (["c1"], 3, 200.0))

    def test_gate_card_plan(self) -> None:
        plan = {"verdict": {"grader": "PSA"}, "graders": [
            {"grader": "PSA", "best": True}, {"grader": "CGC", "best": False}]}
        out = pe.gate_card_plan(plan, prefer_locked=True)
        self.assertEqual(out["graders"], [{"grader": "PSA", "best": True}])
        self.assertEqual((out["gradersLocked"], out["preferLocked"]), (True, True))
        self.assertNotIn("preferLocked", pe.gate_card_plan(plan))


class ServiceAndRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        db = Path(self.tempdir.name) / "svc.sqlite"
        conn = connect(db)
        apply_schema(conn, BACKEND_ROOT / "schema.sql")
        conn.close()
        self.service = SpotlightScanService(db, REPO_ROOT)
        self.addCleanup(self.service.connection.close)

    def handler(self, path: str, *, body=None, auth: str | None = None, can_buy: bool = False):
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {"Authorization": auth} if auth else {}
        if can_buy:
            handler.headers[pe.PURCHASES_HEADER] = "1"
        handler.service = self.service
        handler._read_json_body = Mock(return_value=body if body is not None else {})  # type: ignore[method-assign]
        captured: dict = {}
        handler._write_json = lambda status, payload: captured.update(status=status, payload=payload)  # type: ignore[method-assign]
        return handler, captured

    def test_schema_at_startup_and_account_deletion(self) -> None:
        columns = {r[1] for r in self.service.connection.execute("PRAGMA table_info(pro_entitlements)")}
        self.assertTrue({"owner_user_id", "source", "active", "expires_at", "period_type", "last_event_at"} <= columns)
        source = (BACKEND_ROOT / "server.py").read_text(encoding="utf-8")
        self.assertIn("*pro_entitlements.OWNER_SCOPED_TABLES", source)

    def test_guest_entitlements(self) -> None:
        handler, captured = self.handler("/api/v1/me/entitlements")
        handler.do_GET()
        self.assertEqual(captured["status"], HTTPStatus.OK)
        self.assertEqual((captured["payload"]["pro"], captured["payload"]["paywallEnabled"]), (False, False))

    def test_signed_in_entitlements_and_bad_token(self) -> None:
        pe.grant(self.service.connection, "u1", days=None)
        handler, captured = self.handler("/api/v1/me/entitlements", auth="Bearer t")
        self.service.authenticator = MagicMock()
        self.service.authenticator.resolve_identity.return_value = Mock(user_id="u1", is_anonymous=False)
        handler.do_GET()
        self.assertEqual((captured["payload"]["pro"], captured["payload"]["source"]), (True, "grant"))
        handler, captured = self.handler("/api/v1/me/entitlements", auth="Bearer bad")
        self.service.authenticator.resolve_identity.side_effect = RuntimeError("bad token")
        handler.do_GET()
        self.assertEqual(captured["status"], HTTPStatus.UNAUTHORIZED)

    def test_the_purchase_signal_counts_in_its_own_answer(self) -> None:
        conn = self.service.connection
        pe.set_paywall(conn, enabled=True)
        self.service.authenticator = MagicMock()

        def ask(user: str, *, can_buy: bool, guest: bool = False, refresh: bool = False) -> bool:
            identity = Mock(user_id=user, is_anonymous=guest)
            self.service.authenticator.resolve_identity.return_value = identity
            path = pe.REFRESH_PATH if refresh else pe.ENTITLEMENTS_PATH
            handler, captured = self.handler(path, auth="Bearer t", can_buy=can_buy)
            handler._require_request_identity = Mock(return_value=identity)
            handler.do_POST() if refresh else handler.do_GET()
            self.assertEqual(captured["status"], HTTPStatus.OK)
            self.assertFalse(captured["payload"]["pro"])
            return captured["payload"]["paywallEnabled"]

        self.assertFalse(ask("u1", can_buy=False))
        self.assertTrue(ask("u1", can_buy=True))
        self.assertTrue(ask("u1", can_buy=False))  # remembered
        self.assertTrue(ask("u2", can_buy=True, refresh=True))
        for refresh in (False, True):
            self.assertFalse(ask("anon", can_buy=True, guest=True, refresh=refresh))
        handler, captured = self.handler(pe.ENTITLEMENTS_PATH, can_buy=True)  # no session at all
        handler.do_GET()
        self.assertFalse(captured["payload"]["paywallEnabled"])
        self.assertEqual(pe.paywall_owner_ids(conn), {"u1", "u2"})

    def test_webhook_route(self) -> None:
        body = _event("INITIAL_PURCHASE", event_id="w1", expires=datetime.now(timezone.utc) + timedelta(days=3))
        with patch.dict(os.environ, {pe.WEBHOOK_AUTH_ENV: AUTH}):
            handler, captured = self.handler("/api/v1/webhooks/revenuecat", body=body, auth="Bearer wrong")
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.UNAUTHORIZED)
            handler._read_json_body.assert_called_once()  # body drained
            handler, captured = self.handler("/api/v1/webhooks/revenuecat", body=body, auth=AUTH)
            handler.do_POST()
            self.assertEqual((captured["status"], captured["payload"]["outcome"]), (HTTPStatus.OK, "active"))
            handler, captured = self.handler("/api/v1/webhooks/revenuecat", body=body, auth=AUTH)
            handler.do_POST()
            self.assertTrue(captured["payload"]["duplicate"])
        self.assertTrue(pe.is_pro(self.service.connection, "alice"))
        with patch.dict(os.environ, {pe.WEBHOOK_AUTH_ENV: ""}):
            handler, captured = self.handler("/api/v1/webhooks/revenuecat", body=body, auth=AUTH)
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.SERVICE_UNAVAILABLE)

    def test_refund_webhook_answers_before_the_background_check(self) -> None:
        soon = datetime.now(timezone.utc)
        with patch.dict(os.environ, {pe.WEBHOOK_AUTH_ENV: AUTH, pe.SECRET_API_KEY_ENV: ""}):
            for body in (
                _event("INITIAL_PURCHASE", event_id="w1", expires=soon + timedelta(days=3), at=soon),
                _event("CANCELLATION", event_id="w2", expires=soon + timedelta(days=3),
                       at=soon + timedelta(seconds=5), cancel_reason="CUSTOMER_SUPPORT"),
            ):
                handler, captured = self.handler("/api/v1/webhooks/revenuecat", body=body, auth=AUTH)
                started: list = []

                def start(service, event, _real=pe.start_refund_check):
                    self.assertEqual(captured["status"], HTTPStatus.OK)
                    started.append(_real(service, event))

                with patch.object(pe, "start_refund_check", side_effect=start):
                    handler.do_POST()
            started[0].join(timeout=10)
        self.assertFalse(pe.is_pro(self.service.connection, "alice"))

    def test_admin_routes_need_the_ops_token(self) -> None:
        with patch.dict(os.environ, {pe.OPS_TOKEN_ENV: ""}):
            handler, captured = self.handler("/api/v1/admin/pro-grant", body={"userId": "u2", "days": None})
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.UNAUTHORIZED)  # fail closed
        with patch.dict(os.environ, {pe.OPS_TOKEN_ENV: "ops"}):
            handler, captured = self.handler("/api/v1/admin/pro-grant?token=nope", body={"userId": "u2"})
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.UNAUTHORIZED)
            handler, captured = self.handler("/api/v1/admin/pro-grant?token=ops", body={"userId": "u2", "days": 30})
            handler.do_POST()
            self.assertEqual((captured["status"], captured["payload"]["pro"]), (HTTPStatus.OK, True))
            handler, captured = self.handler("/api/v1/admin/pro-grant?token=ops", body={"userId": "u2", "days": "x"})
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.BAD_REQUEST)
            handler, captured = self.handler("/api/v1/admin/pro-paywall?token=ops", body={"enabled": True})
            handler.do_POST()
            self.assertTrue(captured["payload"]["enabled"])
            self.assertTrue(pe.paywall_enabled(self.service.connection))
            handler, captured = self.handler("/api/v1/admin/pro-paywall?token=ops", body={"enabled": "yes"})
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.BAD_REQUEST)
            handler, captured = self.handler(
                "/api/v1/admin/pro-paywall-tester?token=ops", body={"userId": "u3", "enabled": True}
            )
            handler.do_POST()
            self.assertEqual((captured["status"], captured["payload"]["testers"]), (HTTPStatus.OK, ["u3"]))
            handler, captured = self.handler("/api/v1/admin/pro-paywall-tester?token=ops", body={"userId": "u3"})
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.BAD_REQUEST)
            handler, captured = self.handler(
                "/api/v1/admin/pro-paywall-tester?token=nope", body={"userId": "u4", "enabled": True}
            )
            handler.do_POST()
            self.assertEqual(captured["status"], HTTPStatus.UNAUTHORIZED)

    def test_refresh_route_without_key_skips_network(self) -> None:
        handler, captured = self.handler("/api/v1/me/entitlements/refresh", auth="Bearer t")
        handler._require_request_identity = Mock(return_value=Mock(user_id="u3", is_anonymous=False))  # type: ignore[method-assign]
        with patch.dict(os.environ, {pe.SECRET_API_KEY_ENV: ""}), \
                patch.object(pe, "_default_fetch", side_effect=AssertionError("no network")):
            handler.do_POST()
        self.assertEqual((captured["payload"]["checked"], captured["payload"]["reason"]), (False, "not_configured"))

    def test_unrelated_paths_fall_through(self) -> None:
        handler, _ = self.handler("/api/v1/me/entitlementsx")
        self.assertFalse(pe.handle_http(handler, "GET", urlparse(handler.path)))


if __name__ == "__main__":
    unittest.main()
