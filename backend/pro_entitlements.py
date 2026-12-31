"""Ekalight Pro: who is Pro, whether the paywall is on, and the free-tier limits.

Contract: docs/ekalight-pro-revenuecat-plan-2026-11-29.md ("Contract", "Backend as built").

- ``pro_entitlements``: one row per (owner, source). ``revenuecat`` rows come from the
  RevenueCat webhook (or the optional on-demand re-check); ``grant`` rows from the ops
  admin route (comps/testers). Pro = any active row not past its ``expires_at``.
- ``revenuecat_webhook_events``: one row per RevenueCat event id = the idempotency key.
- The paywall flag is the ``pro_paywall_enabled`` runtime setting, DEFAULT OFF (absent
  row = off). Every enforcement helper here is a no-op while it is off, so production
  behaves exactly as before until the owner flips it.
- ``pro_paywall_testers`` (runtime setting): user ids that get the paywall even while the
  flag is off, so the owner can test every limit on their own account without limiting
  anyone else.
- ``pro_purchase_capable_owners``: owners whose app said it can really buy (the
  ``X-Purchases-Available: 1`` header on the entitlements routes). ``paywall_enabled_for(owner)``
  = tester OR (flag on AND (purchase-capable OR already Pro)). Unknown = NOT limited. Guests
  are never paywalled: they keep the normal guest limits, which signing in lifts.
- Every read tolerates missing tables (the MCP assistant process and the hourly
  market-alerts job share the DB but may start before the server's ensure_schema).

Secrets (``REVENUECAT_WEBHOOK_AUTH``, ``REVENUECAT_SECRET_API_KEY``) come from the box's
env-scoped secrets file only, never the repo.
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import client_day
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterable, Mapping

logger = logging.getLogger("ekalight.pro")

PAYWALL_SETTING_KEY = "pro_paywall_enabled"
PAYWALL_TESTERS_SETTING_KEY = "pro_paywall_testers"
PURCHASES_HEADER = "X-Purchases-Available"  # "1" = this app build can buy Pro
ENTITLEMENT_ID = "pro"

SOURCE_REVENUECAT = "revenuecat"
# A one-time (lifetime) purchase keeps its own row, so a subscription the same person had
# before can expire without taking it away. Reported to the app as "revenuecat".
SOURCE_LIFETIME = "revenuecat_lifetime"
REVENUECAT_SOURCES = (SOURCE_REVENUECAT, SOURCE_LIFETIME)
SOURCE_GRANT = "grant"

WEBHOOK_AUTH_ENV = "REVENUECAT_WEBHOOK_AUTH"
SECRET_API_KEY_ENV = "REVENUECAT_SECRET_API_KEY"
OPS_TOKEN_ENV = "SPOTLIGHT_OPS_REFRESH_TOKEN"

FREE_PRICE_ALERT_CARDS_ENV = "PRO_FREE_PRICE_ALERT_CARDS"
FREE_GRADING_PLAN_ROWS_ENV = "PRO_FREE_GRADING_PLAN_ROWS"
FREE_CHAT_PER_DAY_ENV = "ASSISTANT_DAILY_LIMIT"  # the assistant's per-user limit while everything is free
PAYWALLED_CHAT_PER_DAY_ENV = "PRO_FREE_CHAT_PER_DAY"  # the free cap once the paywall is on; unset = the one above
FREE_GRADING_CHECKS_ENV = "PRO_FREE_GRADING_CHECKS_PER_MONTH"
FREE_PHOTOS_PER_DAY_ENV = "PRO_FREE_PHOTOS_PER_DAY"
DEFAULT_FREE_PHOTOS_PER_DAY = 1
FREE_BINDER_SCANS_ENV = "PRO_FREE_BINDER_SCANS_PER_MONTH"
GUEST_CHAT_PER_DAY_ENV = "ASSISTANT_GUEST_DAILY_LIMIT"
DEFAULT_FREE_LIMIT = 3
DEFAULT_GUEST_CHAT_PER_DAY = 1

REVENUECAT_API_BASE = "https://api.revenuecat.com/v1"
RECHECK_TIMEOUT_SECONDS = 6.0
RECHECK_MIN_INTERVAL_SECONDS = 60.0
# Waits before each try at re-reading a refunded subscriber (background thread).
REFUND_RECHECK_DELAYS_SECONDS = (0.0, 5.0, 30.0)

ACTIVE_EVENTS = {"INITIAL_PURCHASE", "RENEWAL", "PRODUCT_CHANGE", "UNCANCELLATION"}
# Access continues until expires_at (CANCELLATION = auto-renew off; BILLING_ISSUE =
# grace period, if any, extends it).
KEEP_UNTIL_EXPIRY_EVENTS = {"CANCELLATION", "BILLING_ISSUE"}
REFUND_REASON = "CUSTOMER_SUPPORT"  # CANCELLATION.cancel_reason when the store refunded
REFUND_RECHECK = "refund_recheck"  # webhook outcome: start_refund_check settles it
HANDLED_EVENTS = ACTIVE_EVENTS | KEEP_UNTIL_EXPIRY_EVENTS | {
    "EXPIRATION", "TRANSFER", "SUBSCRIBER_ALIAS", "NON_RENEWING_PURCHASE", "REFUND_REVERSED",
}

DDL = (
    """CREATE TABLE IF NOT EXISTS pro_entitlements (
  owner_user_id TEXT NOT NULL,
  source TEXT NOT NULL,
  entitlement TEXT NOT NULL DEFAULT 'pro',
  active INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  store TEXT,
  product_id TEXT,
  period_type TEXT,
  environment TEXT,
  last_event_type TEXT,
  last_event_id TEXT,
  last_event_at TEXT,
  note TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, source)
);""",
    """CREATE TABLE IF NOT EXISTS revenuecat_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  app_user_id TEXT,
  event_at TEXT,
  environment TEXT,
  outcome TEXT,
  received_at TEXT NOT NULL
);""",
    """CREATE TABLE IF NOT EXISTS pro_purchase_capable_owners (
  owner_user_id TEXT PRIMARY KEY,
  first_seen_at TEXT NOT NULL
);""",
)

# For account deletion (server.py's owner-scoped table list). The tables start empty
# and stay tiny, so no index beyond the primary keys is needed.
OWNER_SCOPED_TABLES = (
    ("pro_entitlements", "owner_user_id = :owner"),
    ("revenuecat_webhook_events", "app_user_id = :owner"),
    ("pro_purchase_capable_owners", "owner_user_id = :owner"),
)


def ensure_schema(connection: sqlite3.Connection) -> None:
    for statement in DDL:
        connection.execute(statement)


# --- small helpers -------------------------------------------------------------------


def _now(now: datetime | None = None) -> datetime:
    moment = now or datetime.now(timezone.utc)
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)


def _iso(moment: datetime | None) -> str | None:
    if moment is None:
        return None
    return _now(moment).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse(value: Any) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)


def _from_ms(value: Any) -> datetime | None:
    try:
        millis = int(value)
    except (TypeError, ValueError):
        return None
    if millis <= 0:
        return None
    return datetime.fromtimestamp(millis / 1000.0, tz=timezone.utc)


def _env_int(name: str, default: int, environ: Mapping[str, str] | None = None) -> int:
    raw = str((environ if environ is not None else os.environ).get(name) or "").strip()
    try:
        return max(0, int(raw)) if raw else default
    except ValueError:
        return default


def _table_exists(connection: sqlite3.Connection, table: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1", (table,)
    ).fetchone()
    return row is not None


def _secret(name: str) -> str:
    return str(os.environ.get(name) or "").strip()


# --- the paywall flag --------------------------------------------------------------


def paywall_state(connection: sqlite3.Connection) -> dict[str, Any]:
    """The runtime flag, FAIL-CLOSED to OFF: an absent row, a missing table or a read
    error all read as disabled (today's behaviour)."""
    try:
        row = connection.execute(
            "SELECT value_json FROM runtime_settings WHERE key = ? LIMIT 1", (PAYWALL_SETTING_KEY,)
        ).fetchone()
    except sqlite3.Error:
        row = None
    payload: Any = {}
    if row is not None:
        try:
            payload = json.loads(row[0] or "{}")
        except (TypeError, ValueError):
            payload = {}
    if not isinstance(payload, dict):
        payload = {}
    return {
        "enabled": payload.get("enabled") is True,
        "setAt": str(payload.get("setAt") or "").strip() or None,
        "note": str(payload.get("note") or "").strip() or None,
    }


def paywall_enabled(connection: sqlite3.Connection) -> bool:
    """The GLOBAL flag. Per-caller checks use ``paywall_enabled_for``."""
    return bool(paywall_state(connection)["enabled"])


def paywall_testers(connection: sqlite3.Connection) -> frozenset[str]:
    """User ids that get the paywall while the global flag is off. Fail-closed to empty."""
    try:
        row = connection.execute(
            "SELECT value_json FROM runtime_settings WHERE key = ? LIMIT 1", (PAYWALL_TESTERS_SETTING_KEY,)
        ).fetchone()
        payload = json.loads(row[0] or "{}") if row is not None else {}
    except (sqlite3.Error, TypeError, ValueError):
        return frozenset()
    ids = payload.get("userIds") if isinstance(payload, dict) else None
    if not isinstance(ids, list):
        return frozenset()
    return frozenset(str(i).strip() for i in ids if str(i or "").strip())


def paywall_enabled_for(connection: sqlite3.Connection, owner_user_id: str | None) -> bool:
    """The paywall applies to this caller: a tester, or the flag is on and their app can
    buy (or they're already Pro, so Pro limits hold on any device). Never a guest (None)."""
    if not owner_user_id:
        return False
    if paywall_enabled(connection) and (
        purchase_capable(connection, owner_user_id) or is_pro(connection, owner_user_id)
    ):
        return True
    return str(owner_user_id) in paywall_testers(connection)


def purchase_capable(connection: sqlite3.Connection, owner_user_id: str) -> bool:
    try:
        return connection.execute(
            "SELECT 1 FROM pro_purchase_capable_owners WHERE owner_user_id = ?", (str(owner_user_id),)
        ).fetchone() is not None
    except sqlite3.Error:
        return False


def record_purchase_capable(connection: sqlite3.Connection, owner_user_id: str) -> None:
    """Writes once per owner. A failed write just leaves them unlimited until the next read."""
    if purchase_capable(connection, owner_user_id):
        return
    try:
        connection.execute(
            "INSERT OR IGNORE INTO pro_purchase_capable_owners (owner_user_id, first_seen_at) VALUES (?, ?)",
            (str(owner_user_id), _iso(_now())),
        )
        connection.commit()
    except sqlite3.Error:
        connection.rollback()


def paywall_owner_ids(connection: sqlite3.Connection) -> frozenset[str]:
    """Everyone the free limits can apply to, for jobs with no request (Pro owners not removed)."""
    testers = paywall_testers(connection)
    if not paywall_enabled(connection):
        return testers
    try:
        rows = connection.execute("SELECT owner_user_id FROM pro_purchase_capable_owners").fetchall()
    except sqlite3.Error:
        return testers
    return testers | {str(row[0]) for row in rows}


def set_paywall_tester(connection: sqlite3.Connection, owner_user_id: str, *, enabled: bool) -> dict[str, Any]:
    owner = str(owner_user_id or "").strip()
    if not owner:
        raise ValueError("userId is required")
    current = set(paywall_testers(connection))
    if enabled:
        current.add(owner)
    else:
        current.discard(owner)
    stamp = _iso(_now())
    connection.execute(
        """
        INSERT INTO runtime_settings (key, value_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (PAYWALL_TESTERS_SETTING_KEY, json.dumps({"userIds": sorted(current), "updatedAt": stamp}), stamp),
    )
    connection.commit()
    return {**paywall_state(connection), "testers": sorted(current)}


def set_paywall(connection: sqlite3.Connection, *, enabled: bool, note: str | None = None) -> dict[str, Any]:
    stamp = _iso(_now())
    connection.execute(
        """
        INSERT INTO runtime_settings (key, value_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        """,
        (
            PAYWALL_SETTING_KEY,
            json.dumps({"enabled": bool(enabled), "setAt": stamp, "note": str(note or "").strip() or None}),
            stamp,
        ),
    )
    connection.commit()
    return paywall_state(connection)


# --- limits --------------------------------------------------------------------------


def free_limits(environ: Mapping[str, str] | None = None, *, is_guest: bool = False) -> dict[str, int]:
    """The free tier's limits (the app shows them in paywall copy; Pro ignores them)."""
    chat = (
        _env_int(GUEST_CHAT_PER_DAY_ENV, DEFAULT_GUEST_CHAT_PER_DAY, environ)
        if is_guest
        else _env_int(
            PAYWALLED_CHAT_PER_DAY_ENV, _env_int(FREE_CHAT_PER_DAY_ENV, DEFAULT_FREE_LIMIT, environ), environ
        )
    )
    return {
        "chatPerDay": chat,
        "priceAlertCards": _env_int(FREE_PRICE_ALERT_CARDS_ENV, DEFAULT_FREE_LIMIT, environ),
        "gradingPlanFreeRows": _env_int(FREE_GRADING_PLAN_ROWS_ENV, DEFAULT_FREE_LIMIT, environ),
        "gradingChecksPerMonth": _env_int(FREE_GRADING_CHECKS_ENV, DEFAULT_FREE_LIMIT, environ),
        "photosPerDay": _env_int(FREE_PHOTOS_PER_DAY_ENV, DEFAULT_FREE_PHOTOS_PER_DAY, environ),
        "binderScansPerMonth": _env_int(FREE_BINDER_SCANS_ENV, DEFAULT_FREE_LIMIT, environ),
    }


# --- who is Pro ----------------------------------------------------------------------


def _rows(connection: sqlite3.Connection, owner_user_id: str) -> list[sqlite3.Row | tuple]:
    try:
        return connection.execute(
            "SELECT source, active, expires_at FROM pro_entitlements WHERE owner_user_id = ?",
            (str(owner_user_id),),
        ).fetchall()
    except sqlite3.Error:
        return []


def entitlement(
    connection: sqlite3.Connection, owner_user_id: str | None, *, now: datetime | None = None
) -> dict[str, Any]:
    """``{pro, source, expiresAt}`` for one owner. A live RevenueCat row wins over a
    grant; among live rows the later expiry (None = never) is reported."""
    if not owner_user_id:
        return {"pro": False, "source": None, "expiresAt": None}
    moment = _now(now)
    live: list[tuple[str, datetime | None]] = []
    for row in _rows(connection, owner_user_id):
        source, active, expires_raw = str(row[0]), int(row[1] or 0), row[2]
        if not active:
            continue
        expires = _parse(expires_raw)
        if expires_raw and expires is None:
            continue  # unreadable expiry: never grant on a bad row
        if expires is not None and expires <= moment:
            continue
        live.append((source, expires))
    if not live:
        return {"pro": False, "source": None, "expiresAt": None}
    live.sort(key=lambda item: (item[0] not in REVENUECAT_SOURCES, item[1] is not None, -(item[1].timestamp() if item[1] else 0)))
    source, expires = live[0]
    return {
        "pro": True,
        "source": SOURCE_REVENUECAT if source in REVENUECAT_SOURCES else source,
        "expiresAt": _iso(expires),
    }


def is_pro(connection: sqlite3.Connection, owner_user_id: str | None, *, now: datetime | None = None) -> bool:
    return bool(entitlement(connection, owner_user_id, now=now)["pro"])


TRIAL_REMINDER_WINDOW = timedelta(hours=48)
# The stores need a cancellation at least 24 hours before the trial ends, so a later
# reminder would arrive too late to act on.
TRIAL_REMINDER_CUTOFF = timedelta(hours=24)


def trial_ending_at(
    connection: sqlite3.Connection, owner_user_id: str, *, now: datetime | None = None
) -> datetime | None:
    """When this owner's free trial turns into a paid plan, if that is 24 to 48 hours away.
    None when they already cancelled the trial or own lifetime."""
    moment = _now(now)
    try:
        rows = {
            str(row[0]): row
            for row in connection.execute(
                "SELECT source, active, expires_at, period_type FROM pro_entitlements WHERE owner_user_id = ?",
                (str(owner_user_id),),
            ).fetchall()
        }
        trial, lifetime = rows.get(SOURCE_REVENUECAT), rows.get(SOURCE_LIFETIME)
        if trial is None or not trial[1] or trial[3] != "trial" or (lifetime is not None and lifetime[1]):
            return None
        expires = _parse(trial[2])
        if expires is None or not TRIAL_REMINDER_CUTOFF < expires - moment <= TRIAL_REMINDER_WINDOW:
            return None
        # From the event log, not the row: a re-check overwrites the row's last event.
        latest = connection.execute(
            "SELECT event_type FROM revenuecat_webhook_events WHERE app_user_id = ? "
            "AND event_type IN ('INITIAL_PURCHASE', 'CANCELLATION', 'UNCANCELLATION') "
            "ORDER BY event_at DESC, received_at DESC LIMIT 1",
            (str(owner_user_id),),
        ).fetchone()
    except sqlite3.Error:
        return None
    return None if latest is not None and latest[0] == "CANCELLATION" else expires


def pro_owner_ids(connection: sqlite3.Connection, *, now: datetime | None = None) -> set[str]:
    """Every owner who is Pro right now (the table is tiny: one row per subscriber)."""
    moment = _now(now)
    try:
        rows = connection.execute(
            "SELECT owner_user_id, expires_at FROM pro_entitlements WHERE active = 1"
        ).fetchall()
    except sqlite3.Error:
        return set()
    out: set[str] = set()
    for owner, expires_raw in rows:
        expires = _parse(expires_raw)
        if expires_raw and expires is None:
            continue
        if expires is None or expires > moment:
            out.add(str(owner))
    return out


def gated(connection: sqlite3.Connection, owner_user_id: str | None) -> bool:
    """True = apply the free-tier limits to this caller (paywall on for them and not Pro)."""
    if not paywall_enabled_for(connection, owner_user_id):
        return False
    return not is_pro(connection, owner_user_id)


def tier(connection: sqlite3.Connection, owner_user_id: str | None) -> str | None:
    """"free" | "pro" while the paywall applies to this caller, else None (no Pro limits)."""
    if not paywall_enabled_for(connection, owner_user_id):
        return None
    return "pro" if is_pro(connection, owner_user_id) else "free"


# --- price alerts: the first N alert-enabled watches ----------------------------------


@dataclass
class AlertScope:
    """Which watches may alert. ``enabled`` False = no restriction for anyone."""

    enabled: bool = False
    limit: int = DEFAULT_FREE_LIMIT
    pro_owners: frozenset[str] = frozenset()
    allowed: dict[str, frozenset[tuple[str, str]]] = field(default_factory=dict)
    # Only these owners (paywall_owner_ids) are restricted.
    only_owners: frozenset[str] = frozenset()

    def unrestricted(self, owner_user_id: str) -> bool:
        if not self.enabled or str(owner_user_id) in self.pro_owners:
            return True
        return str(owner_user_id) not in self.only_owners

    def watch_allowed(self, owner_user_id: str, card_id: str, variant_key: str | None = "") -> bool:
        if self.unrestricted(owner_user_id):
            return True
        return (str(card_id), str(variant_key or "")) in self.allowed.get(str(owner_user_id), frozenset())

    def allowed_count(self, owner_user_id: str) -> int:
        return len(self.allowed.get(str(owner_user_id), frozenset()))


def _first_targeted_watches(
    connection: sqlite3.Connection, limit: int, owner_user_ids: Iterable[str] | None = None
) -> dict[str, frozenset[tuple[str, str]]]:
    """owner -> their first ``limit`` alert-enabled watches (a watch with a target),
    oldest watch first (card_favorites.created_at, then card id / printing)."""
    if limit <= 0 or not _table_exists(connection, "card_favorites"):
        return {}
    columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(card_favorites)").fetchall()}
    if "target_price_cents" not in columns:
        return {}
    variant = "COALESCE(variant_key, '')" if "variant_key" in columns else "''"
    params: list[Any] = []
    owner_clause = ""
    owners = sorted({str(o) for o in owner_user_ids}) if owner_user_ids is not None else None
    if owners is not None:
        if not owners:
            return {}
        owner_clause = f" AND owner_user_id IN ({','.join('?' for _ in owners)})"
        params.extend(owners)
    params.append(int(limit))
    rows = connection.execute(
        f"""
        SELECT owner_user_id, card_id, variant_key FROM (
            SELECT owner_user_id, card_id, {variant} AS variant_key,
                   ROW_NUMBER() OVER (
                       PARTITION BY owner_user_id ORDER BY created_at ASC, card_id ASC, {variant} ASC
                   ) AS rn
            FROM card_favorites
            WHERE target_price_cents IS NOT NULL AND target_price_cents > 0{owner_clause}
        ) WHERE rn <= ?
        """,
        params,
    ).fetchall()
    out: dict[str, set[tuple[str, str]]] = {}
    for owner, card_id, variant_key in rows:
        out.setdefault(str(owner), set()).add((str(card_id), str(variant_key or "")))
    return {owner: frozenset(keys) for owner, keys in out.items()}


def alert_scope(
    connection: sqlite3.Connection,
    owner_user_ids: Iterable[str] | None = None,
    *,
    environ: Mapping[str, str] | None = None,
    now: datetime | None = None,
) -> AlertScope:
    """One read for a whole job run (or one owner's request)."""
    only_owners = paywall_owner_ids(connection)
    if not only_owners:
        return AlertScope(enabled=False)
    limit = free_limits(environ)["priceAlertCards"]
    pros = frozenset(pro_owner_ids(connection, now=now))
    owners = None if owner_user_ids is None else ({str(o) for o in owner_user_ids} & only_owners) - pros
    try:
        allowed = _first_targeted_watches(connection, limit, owners)
    except sqlite3.Error:
        allowed = {}
    return AlertScope(enabled=True, limit=limit, pro_owners=pros, allowed=allowed, only_owners=only_owners)


def targeted_watch_count(connection: sqlite3.Connection, owner_user_id: str | None) -> int:
    if not owner_user_id or not _table_exists(connection, "card_favorites"):
        return 0
    try:
        row = connection.execute(
            "SELECT COUNT(*) FROM card_favorites WHERE owner_user_id = ? "
            "AND target_price_cents IS NOT NULL AND target_price_cents > 0",
            (str(owner_user_id),),
        ).fetchone()
    except sqlite3.Error:
        return 0
    return int(row[0] or 0) if row else 0


def mark_alerts_locked(
    connection: sqlite3.Connection, owner_user_id: str, entries: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """The watchlist rows with ``alertsLocked`` (always present; False when the paywall
    is off or the owner is Pro). Locked = not one of the owner's first N targeted
    watches; an untargeted row is locked once the N are used (a new target there would
    not alert). Returns NEW dicts: the input rows may be a shared cached payload."""
    scope = alert_scope(connection, [owner_user_id])
    used = scope.allowed_count(owner_user_id)
    out: list[dict[str, Any]] = []
    for entry in entries:
        row = dict(entry)
        if scope.unrestricted(owner_user_id):
            row["alertsLocked"] = False
        else:
            card_id, _, variant_key = str(row.get("watchKey") or "").partition("|")
            if not card_id:
                card_id = str(row.get("cardID") or row.get("cardId") or "")
            if scope.watch_allowed(owner_user_id, card_id, variant_key):
                row["alertsLocked"] = False
            elif row.get("targetPriceCents"):
                row["alertsLocked"] = True
            else:
                row["alertsLocked"] = used >= scope.limit
        out.append(row)
    return out


# --- grading plan truncation -----------------------------------------------------------


def _row_expected_usd(row: Mapping[str, Any]) -> float:
    # The row's net at the hoped grade (9 when priced) — the same number the plan's
    # summary adds up; falls back to the 10 when there is no 9.
    for key in ("expectedNetUsd", "netAt9Usd", "netAt10Usd"):
        value = row.get(key)
        if isinstance(value, (int, float)):
            return float(value)
    return 0.0


def truncate_collection_plan(plan: dict[str, Any] | None, free_rows: int) -> dict[str, Any] | None:
    """A copy with the GRADE group cut to ``free_rows`` and ``locked: {count,
    expectedProfitUsd}`` (the hidden rows' total). Other groups, the summary and the
    headline stay whole (the summary IS the teaser). ``locked`` is None when nothing
    was hidden."""
    if not isinstance(plan, dict):
        return plan
    out = dict(plan)
    groups = dict(plan.get("groups") or {})
    grade_rows = list(groups.get("grade") or [])
    hidden = grade_rows[max(0, int(free_rows)) :]
    groups["grade"] = grade_rows[: max(0, int(free_rows))]
    out["groups"] = groups
    suggestion = plan.get("suggestedSubmission")
    if hidden and isinstance(suggestion, dict) and isinstance(suggestion.get("cardIds"), list):
        # The package's card ids would name the hidden rows; keep the visible ones only
        # (its count and profit stay: they are the teaser, like the summary).
        visible = {str(row.get("cardId")) for row in groups["grade"] if isinstance(row, dict)}
        out["suggestedSubmission"] = {
            **suggestion,
            "cardIds": [card_id for card_id in suggestion["cardIds"] if str(card_id) in visible],
            "cardCount": len(suggestion["cardIds"]),
        }
    out["locked"] = (
        {"count": len(hidden), "expectedProfitUsd": round(sum(_row_expected_usd(r) for r in hidden), 2)}
        if hidden
        else None
    )
    return out


def gate_collection_job(job: dict[str, Any] | None, free_rows: int) -> dict[str, Any] | None:
    """A job view (start / poll) with its partial or final ``plan`` truncated."""
    if not isinstance(job, dict) or not isinstance(job.get("plan"), dict):
        return job
    out = dict(job)
    out["plan"] = truncate_collection_plan(job["plan"], free_rows)
    return out


def gate_card_plan(plan: dict[str, Any] | None, *, prefer_locked: bool = False) -> dict[str, Any] | None:
    """A copy with ``graders`` cut to the verdict's grader + ``gradersLocked: true``
    (and ``preferLocked`` when the caller asked for best and got PSA)."""
    if not isinstance(plan, dict):
        return plan
    out = dict(plan)
    graders = [g for g in (plan.get("graders") or []) if isinstance(g, dict)]
    verdict_grader = str((plan.get("verdict") or {}).get("grader") or "")
    kept = [g for g in graders if g.get("best")] or [g for g in graders if g.get("grader") == verdict_grader][:1]
    out["graders"] = kept
    out["gradersLocked"] = True
    if prefer_locked:
        out["preferLocked"] = True
    return out


# --- chat usage --------------------------------------------------------------------


def chat_used_today(
    connection: sqlite3.Connection, owner_user_id: str | None, *, now: datetime | None = None,
    time_zone: str | None = None,
) -> int:
    """Questions used on the caller's local day (``time_zone``; missing/invalid = UTC)."""
    if not owner_user_id:
        return 0
    day = client_day.local_day(time_zone, _now(now))
    try:
        row = connection.execute(
            "SELECT questions FROM assistant_usage WHERE owner_user_id = ? AND day = ?",
            (str(owner_user_id), day),
        ).fetchone()
    except sqlite3.Error:
        return 0
    return int(row[0] or 0) if row else 0


def _count(connection: sqlite3.Connection, sql: str, params: tuple[Any, ...]) -> int:
    try:
        row = connection.execute(sql, params).fetchone()
    except sqlite3.Error:
        return 0
    return int(row[0] or 0) if row else 0


def grading_checks_this_month(
    connection: sqlite3.Connection, owner_user_id: str | None, *, now: datetime | None = None, time_zone: str | None = None
) -> int:
    """Cards checked in the user's calendar month (written by grading_daily_caps)."""
    month = client_day.local_day(time_zone, now)[:7]
    return _count(
        connection, "SELECT COUNT(*) FROM grading_month_checks WHERE owner_user_id = ? AND month = ?",
        (str(owner_user_id or ""), month),
    )


def binder_scans_this_month(
    connection: sqlite3.Connection, owner_user_id: str | None, *, now: datetime | None = None, time_zone: str | None = None
) -> int:
    """Binder pages scanned in the user's calendar month (written by binder_scan_caps)."""
    return _count(
        connection, "SELECT scans FROM binder_month_scans WHERE owner_user_id = ? AND month = ?",
        (str(owner_user_id or ""), client_day.local_day(time_zone, now)[:7]),
    )


def photos_today(connection: sqlite3.Connection, owner_user_id: str | None, *, now: datetime | None = None) -> int:
    """Chat photos the AI read today (UTC, like the photo ledger)."""
    return _count(
        connection, "SELECT SUM(calls) FROM assistant_photo_reads WHERE owner_user_id = ? AND day = ?",
        (str(owner_user_id or ""), _now(now).strftime("%Y-%m-%d")),
    )


def entitlements_payload(
    connection: sqlite3.Connection,
    owner_user_id: str | None,
    *,
    is_guest: bool,
    now: datetime | None = None,
    environ: Mapping[str, str] | None = None,
    time_zone: str | None = None,
) -> dict[str, Any]:
    """GET /api/v1/me/entitlements. A guest is never Pro (purchases need sign-in)."""
    ent = (
        {"pro": False, "source": None, "expiresAt": None}
        if is_guest or not owner_user_id
        else entitlement(connection, owner_user_id, now=now)
    )
    return {
        **ent,
        "paywallEnabled": paywall_enabled_for(connection, None if is_guest else owner_user_id),
        "limits": free_limits(environ, is_guest=is_guest),
        "usage": {
            "chatToday": chat_used_today(connection, owner_user_id, now=now, time_zone=time_zone),
            "priceAlertCards": 0 if is_guest else targeted_watch_count(connection, owner_user_id),
            "gradingChecksThisMonth": 0 if is_guest else grading_checks_this_month(
                connection, owner_user_id, now=now, time_zone=time_zone
            ),
            "photosToday": 0 if is_guest else photos_today(connection, owner_user_id, now=now),
            "binderScansThisMonth": 0 if is_guest else binder_scans_this_month(
                connection, owner_user_id, now=now, time_zone=time_zone
            ),
        },
    }


# --- writes -------------------------------------------------------------------------


def _upsert(
    connection: sqlite3.Connection,
    owner_user_id: str,
    source: str,
    *,
    active: bool,
    expires_at: str | None,
    store: str | None = None,
    product_id: str | None = None,
    period_type: str | None = None,
    environment: str | None = None,
    event_type: str | None = None,
    event_id: str | None = None,
    event_at: str | None = None,
    note: str | None = None,
) -> None:
    connection.execute(
        """
        INSERT INTO pro_entitlements
            (owner_user_id, source, entitlement, active, expires_at, store, product_id, period_type,
             environment, last_event_type, last_event_id, last_event_at, note, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_user_id, source) DO UPDATE SET
            active = excluded.active,
            expires_at = excluded.expires_at,
            store = COALESCE(excluded.store, pro_entitlements.store),
            product_id = COALESCE(excluded.product_id, pro_entitlements.product_id),
            period_type = COALESCE(excluded.period_type, pro_entitlements.period_type),
            environment = COALESCE(excluded.environment, pro_entitlements.environment),
            last_event_type = excluded.last_event_type,
            last_event_id = excluded.last_event_id,
            last_event_at = COALESCE(excluded.last_event_at, pro_entitlements.last_event_at),
            note = COALESCE(excluded.note, pro_entitlements.note),
            updated_at = excluded.updated_at
        """,
        (
            str(owner_user_id), source, ENTITLEMENT_ID, 1 if active else 0, expires_at, store, product_id,
            period_type, environment, event_type, event_id, event_at, note, _iso(_now()),
        ),
    )


def grant(
    connection: sqlite3.Connection,
    owner_user_id: str,
    *,
    days: float | None,
    note: str | None = None,
    revoke: bool = False,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Ops comp/tester grant. ``days`` None = no expiry; ``revoke`` turns it off."""
    owner = str(owner_user_id or "").strip()
    if not owner:
        raise ValueError("userId is required")
    expires = None
    if not revoke and days is not None:
        if days <= 0:
            raise ValueError("days must be positive or null")
        expires = _iso(_now(now) + timedelta(days=float(days)))
    _upsert(
        connection, owner, SOURCE_GRANT, active=not revoke, expires_at=expires,
        event_type="ADMIN_REVOKE" if revoke else "ADMIN_GRANT", note=str(note or "").strip() or None,
        event_at=_iso(now),
    )
    connection.commit()
    return {"userId": owner, **entitlement(connection, owner, now=now)}


def _period(value: Any) -> str | None:
    text = str(value or "").strip().lower()
    if not text:
        return None
    # RevenueCat: TRIAL | INTRO | NORMAL | PROMOTIONAL | PREPAID. The free trial is the
    # distinction that matters; the rest are stored as sent.
    return text


def _is_anonymous_rc_id(app_user_id: str) -> bool:
    return app_user_id.startswith("$RCAnonymousID:")


class WebhookError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def check_webhook_auth(header_value: str | None, environ: Mapping[str, str] | None = None) -> None:
    """Raise WebhookError unless the Authorization header equals the configured secret.
    No secret configured = 503 (fail closed: an unconfigured box never accepts events)."""
    expected = str((environ if environ is not None else os.environ).get(WEBHOOK_AUTH_ENV) or "").strip()
    if not expected:
        raise WebhookError(503, "webhook not configured")
    provided = str(header_value or "").strip()
    if not provided or not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        raise WebhookError(401, "unauthorized")


def _newer_or_equal(
    connection: sqlite3.Connection, owner: str, event_at: datetime | None, source: str = SOURCE_REVENUECAT
) -> bool:
    """Out-of-order guard: an event older than the row's last applied event is logged
    but does not change state."""
    if event_at is None:
        return True
    row = connection.execute(
        "SELECT last_event_at FROM pro_entitlements WHERE owner_user_id = ? AND source = ?",
        (owner, source),
    ).fetchone()
    last = _parse(row[0]) if row else None
    return last is None or event_at >= last


def _is_lifetime_product(connection: sqlite3.Connection, owner: str, product_id: Any) -> bool:
    row = connection.execute(
        "SELECT product_id FROM pro_entitlements WHERE owner_user_id = ? AND source = ?", (owner, SOURCE_LIFETIME)
    ).fetchone()
    return bool(row and row[0]) and str(row[0]) == str(product_id or "").strip()


def _live_until(active: Any, expires_raw: Any, now: datetime) -> datetime | None:
    """When a row's access ends (no expiry = datetime.max), or None if it gives none now."""
    expires = _parse(expires_raw)
    if not active or (expires_raw and expires is None):
        return None
    if expires is None:
        return datetime.max.replace(tzinfo=timezone.utc)
    return expires if expires > now else None


def _copy_revenuecat_row(
    connection: sqlite3.Connection, from_owner: str, to_owner: str, *, event: dict[str, Any],
    entitlement_source: str = SOURCE_REVENUECAT, now: datetime | None = None,
) -> bool:
    query = (
        "SELECT active, expires_at, store, product_id, period_type, environment, last_event_at "
        "FROM pro_entitlements WHERE owner_user_id = ? AND source = ?"
    )
    row = connection.execute(query, (from_owner, entitlement_source)).fetchone()
    if row is None:
        return False
    event_at = _iso(_from_ms(event.get("event_timestamp_ms")))
    target = connection.execute(query, (to_owner, entitlement_source)).fetchone()
    moment = _now(now)
    source_until = _live_until(row[0], row[1], moment)
    target_until = _live_until(target[0], target[1], moment) if target is not None else None
    # The target's own live access stays unless the incoming purchase lasts longer.
    if target_until is None or (source_until is not None and source_until > target_until):
        # last_event_at is the purchase's own, not the transfer's: a renewal delivered
        # after the transfer but stamped before it must still apply.
        _upsert(
            connection, to_owner, entitlement_source, active=bool(row[0]), expires_at=row[1], store=row[2],
            product_id=row[3], period_type=row[4], environment=row[5], event_type="TRANSFER",
            event_id=str(event.get("id") or ""), event_at=row[6],
        )
    _upsert(
        connection, from_owner, entitlement_source, active=False, expires_at=row[1], event_type="TRANSFER",
        event_id=str(event.get("id") or ""), event_at=event_at,
    )
    return True


def apply_webhook(connection: sqlite3.Connection, body: Any, *, now: datetime | None = None) -> dict[str, Any]:
    """Apply one RevenueCat webhook body. Idempotent on ``event.id``: a repeat is a 200
    with ``duplicate: true`` and changes nothing. Commits. Outcome ``refund_recheck`` =
    the caller must run ``start_refund_check`` after answering."""
    if not isinstance(body, dict) or not isinstance(body.get("event"), dict):
        raise WebhookError(400, "body.event is required")
    event = body["event"]
    event_id = str(event.get("id") or "").strip()
    event_type = str(event.get("type") or "").strip().upper()
    if not event_id or not event_type:
        raise WebhookError(400, "event.id and event.type are required")
    app_user_id = str(event.get("app_user_id") or "").strip()
    event_at_dt = _from_ms(event.get("event_timestamp_ms"))
    environment = str(event.get("environment") or "").strip().lower() or None
    ensure_schema(connection)
    cursor = connection.execute(
        "INSERT OR IGNORE INTO revenuecat_webhook_events "
        "(event_id, event_type, app_user_id, event_at, environment, outcome, received_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (event_id, event_type, app_user_id or None, _iso(event_at_dt), environment, "pending", _iso(_now())),
    )
    if cursor.rowcount == 0:
        connection.commit()
        return {"ok": True, "duplicate": True, "eventId": event_id}

    outcome = _apply_event(connection, event, event_type, app_user_id, event_at_dt, environment, now=now)
    connection.execute(
        "UPDATE revenuecat_webhook_events SET outcome = ? WHERE event_id = ?", (outcome, event_id)
    )
    connection.commit()
    return {"ok": True, "duplicate": False, "eventId": event_id, "outcome": outcome}


# RevenueCat types that say what happened to a subscription; the rest are bookkeeping.
REPORTED_EVENTS = frozenset({
    "INITIAL_PURCHASE", "NON_RENEWING_PURCHASE", "RENEWAL", "CANCELLATION", "UNCANCELLATION",
    "BILLING_ISSUE", "EXPIRATION", "PRODUCT_CHANGE", "REFUND_REVERSED",
})
SUBSCRIPTION_ANALYTICS_EVENT = "pro_subscription_event"


def subscription_analytics(event: Mapping[str, Any], result: Mapping[str, Any]) -> tuple[str, dict[str, Any]] | None:
    """(user id, PostHog properties) for a webhook worth counting, else None. The app's own
    purchase_completed can't tell a sale from a sandbox one (App Review, TestFlight); the store can."""
    owner = str(event.get("app_user_id") or "").strip()
    kind = str(event.get("type") or "").strip().upper()
    if result.get("duplicate") or kind not in REPORTED_EVENTS or not owner or _is_anonymous_rc_id(owner):
        return None
    if str(result.get("outcome") or "").startswith("ignored"):
        return None
    price = event.get("price")
    return owner, {
        "event_type": kind,
        # Anything not plainly a store sale is a test, so a missing field never counts as money.
        "is_test": str(event.get("environment") or "").strip().upper() != "PRODUCTION",
        "store": str(event.get("store") or "").strip().lower() or None,
        "product_id": event.get("product_id"),
        "period_type": _period(event.get("period_type")),
        # RevenueCat's `price` is USD before the store's cut; negative on a refund.
        "price_usd": float(price) if isinstance(price, (int, float)) and not isinstance(price, bool) else None,
        "cancel_reason": event.get("cancel_reason"),
        "trial_converted": event.get("is_trial_conversion") is True,
    }


def report_subscription_event(event: Mapping[str, Any], result: Mapping[str, Any]) -> None:
    """Send it from a thread of its own; analytics never delays or fails a webhook."""
    try:
        counted = subscription_analytics(event, result)
        if counted is not None:
            from mcp_server.assistant.analytics import TurnAnalytics  # noqa: PLC0415

            TurnAnalytics.from_env().capture_from_thread(*counted, SUBSCRIPTION_ANALYTICS_EVENT)
    except Exception as error:  # noqa: BLE001
        print(f"[pro] subscription analytics failed: {type(error).__name__}", flush=True)


def _apply_event(
    connection: sqlite3.Connection,
    event: dict[str, Any],
    event_type: str,
    app_user_id: str,
    event_at_dt: datetime | None,
    environment: str | None,
    *,
    now: datetime | None = None,
) -> str:
    if event_type not in HANDLED_EVENTS:
        return "ignored_type"
    entitlement_ids = event.get("entitlement_ids")
    if entitlement_ids is None and event.get("entitlement_id"):
        entitlement_ids = [event.get("entitlement_id")]
    if isinstance(entitlement_ids, list) and entitlement_ids and ENTITLEMENT_ID not in entitlement_ids:
        if event_type not in ("TRANSFER", "SUBSCRIBER_ALIAS"):
            return "ignored_entitlement"

    if event_type == "TRANSFER":
        sources = [str(x) for x in (event.get("transferred_from") or []) if str(x or "").strip()]
        targets = [str(x) for x in (event.get("transferred_to") or []) if str(x or "").strip()]
        targets = [t for t in targets if not _is_anonymous_rc_id(t)]
        moved = 0
        for source in sources:
            for target in targets:
                if source == target:
                    continue
                for kind in REVENUECAT_SOURCES:
                    if _copy_revenuecat_row(connection, source, target, event=event, entitlement_source=kind, now=now):
                        moved += 1
        return f"transferred:{moved}"

    if event_type == "SUBSCRIBER_ALIAS":
        # appUserID is always the Supabase user id (configured after sign-in), so an
        # alias never carries a subscription to move. Logged only.
        return "logged"

    if not app_user_id or _is_anonymous_rc_id(app_user_id):
        return "ignored_anonymous"
    # A one-time purchase never renews or expires, so any later CANCELLATION / EXPIRATION
    # for that product is a refund.
    lifetime_product = event_type in ("CANCELLATION", "EXPIRATION", "REFUND_REVERSED") and _is_lifetime_product(
        connection, app_user_id, event.get("product_id")
    )
    lifetime_refund = lifetime_product and event_type != "REFUND_REVERSED"
    row_source = (
        SOURCE_LIFETIME if lifetime_product or event_type == "NON_RENEWING_PURCHASE" else SOURCE_REVENUECAT
    )
    if (
        event_type == "CANCELLATION" and not lifetime_product
        and str(event.get("cancel_reason") or "").strip().upper() == REFUND_REASON
    ):
        # They may own another valid purchase, so access changes only in settle_refund.
        # Marking the refunded purchase's row makes an older, late event for it stale.
        if _newer_or_equal(connection, app_user_id, event_at_dt):
            connection.execute(
                "UPDATE pro_entitlements SET last_event_type = ?, last_event_id = ?, "
                "last_event_at = COALESCE(?, last_event_at), updated_at = ? "
                "WHERE owner_user_id = ? AND source = ? AND product_id = ?",
                (event_type, str(event.get("id") or ""), _iso(event_at_dt), _iso(_now()), app_user_id,
                 SOURCE_REVENUECAT, str(event.get("product_id") or "").strip()),
            )
        return REFUND_RECHECK
    if not _newer_or_equal(connection, app_user_id, event_at_dt, row_source):
        return "stale"

    expires = _from_ms(event.get("expiration_at_ms"))
    grace = _from_ms(event.get("grace_period_expiration_at_ms"))
    if grace is not None and (expires is None or grace > expires):
        expires = grace
    common = dict(
        store=str(event.get("store") or "").strip().lower() or None,
        product_id=str(event.get("new_product_id") or event.get("product_id") or "").strip() or None,
        period_type=_period(event.get("period_type")),
        environment=environment,
        event_type=event_type,
        event_id=str(event.get("id") or ""),
        event_at=_iso(event_at_dt),
    )
    if row_source == SOURCE_LIFETIME:
        _upsert(
            connection, app_user_id, SOURCE_LIFETIME, active=not lifetime_refund, expires_at=_iso(expires), **common
        )
        return "refunded" if lifetime_refund else "active"
    if event_type == "REFUND_REVERSED":
        until = _live_until(1, _iso(expires), _now(now)) if expires is not None else None
        current = connection.execute(
            "SELECT active, expires_at FROM pro_entitlements WHERE owner_user_id = ? AND source = ?",
            (app_user_id, SOURCE_REVENUECAT),
        ).fetchone()
        current_until = _live_until(current[0], current[1], _now(now)) if current is not None else None
        if until is None or (current_until is not None and current_until >= until):
            return "no_change"
        _upsert(connection, app_user_id, SOURCE_REVENUECAT, active=True, expires_at=_iso(expires), **common)
        return "active"
    if event_type in ACTIVE_EVENTS:
        _upsert(connection, app_user_id, SOURCE_REVENUECAT, active=True, expires_at=_iso(expires), **common)
        return "active"
    if event_type in KEEP_UNTIL_EXPIRY_EVENTS:
        existing = connection.execute(
            "SELECT active, expires_at FROM pro_entitlements WHERE owner_user_id = ? AND source = ?",
            (app_user_id, SOURCE_REVENUECAT),
        ).fetchone()
        keep_expiry = _iso(expires) if expires is not None else (existing[1] if existing else None)
        if existing is None and expires is None:
            return "no_change"
        _upsert(connection, app_user_id, SOURCE_REVENUECAT, active=True, expires_at=keep_expiry, **common)
        return "active_until_expiry"
    # EXPIRATION
    _upsert(connection, app_user_id, SOURCE_REVENUECAT, active=False, expires_at=_iso(expires), **common)
    return "expired"


# --- optional on-demand re-check (never in a hot path) --------------------------------

FetchJson = Callable[[str, Mapping[str, str], float], Any]


def _default_fetch(url: str, headers: Mapping[str, str], timeout: float) -> Any:
    request = urllib.request.Request(url, headers=dict(headers), method="GET")
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - fixed https host
        return json.loads(response.read().decode("utf-8"))


def _deactivate_rechecked(connection: sqlite3.Connection, owner: str, sources: Iterable[str]) -> None:
    for source in sources:
        connection.execute(
            "UPDATE pro_entitlements SET active = 0, last_event_type = 'RECHECK', updated_at = ? "
            "WHERE owner_user_id = ? AND source = ?",
            (_iso(_now()), owner, source),
        )


_recheck_lock = threading.Lock()
_recheck_last: dict[str, float] = {}


def recheck(
    connection: sqlite3.Connection,
    owner_user_id: str,
    *,
    fetch: FetchJson | None = None,
    environ: Mapping[str, str] | None = None,
    clock: Callable[[], float] = time.monotonic,
    now: datetime | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Ask RevenueCat for this subscriber's ``pro`` entitlement and store it (for a
    missed webhook). Skips the network when REVENUECAT_SECRET_API_KEY is absent;
    at most once per owner per RECHECK_MIN_INTERVAL_SECONDS unless ``force``. Returns
    ``{"checked": bool, "reason"?: str, **entitlement}``."""
    owner = str(owner_user_id or "").strip()
    key = str((environ if environ is not None else os.environ).get(SECRET_API_KEY_ENV) or "").strip()
    if not owner or not key:
        return {"checked": False, "reason": "not_configured", **entitlement(connection, owner, now=now)}
    with _recheck_lock:
        last = _recheck_last.get(owner)
        if not force and last is not None and clock() - last < RECHECK_MIN_INTERVAL_SECONDS:
            return {"checked": False, "reason": "throttled", **entitlement(connection, owner, now=now)}
        _recheck_last[owner] = clock()
    url = f"{REVENUECAT_API_BASE}/subscribers/{urllib.parse.quote(owner, safe='')}"
    try:
        payload = (fetch or _default_fetch)(url, {"Authorization": f"Bearer {key}", "Accept": "application/json"}, RECHECK_TIMEOUT_SECONDS)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        return {"checked": False, "reason": "unavailable", **entitlement(connection, owner, now=now)}
    subscriber = payload.get("subscriber") if isinstance(payload, dict) else None
    entitlements = (subscriber or {}).get("entitlements") if isinstance(subscriber, dict) else None
    pro = entitlements.get(ENTITLEMENT_ID) if isinstance(entitlements, dict) else None
    ensure_schema(connection)
    if isinstance(pro, dict):
        expires_raw = pro.get("expires_date")
        expires = _parse(expires_raw)
        product = str(pro.get("product_identifier") or "").strip() or None
        sub = ((subscriber or {}).get("subscriptions") or {}).get(product or "", {}) if product else {}
        sub = sub if isinstance(sub, dict) else {}
        active = expires_raw is None or (expires is not None and expires > _now(now))
        one_time = bool(product) and product in ((subscriber or {}).get("non_subscriptions") or {})
        if not one_time:
            # RevenueCat reports the longest-lasting purchase: no lifetime here means none is owned.
            _deactivate_rechecked(connection, owner, (SOURCE_LIFETIME,))
        _upsert(
            connection, owner, SOURCE_LIFETIME if one_time else SOURCE_REVENUECAT, active=active, expires_at=_iso(expires),
            store=str(sub.get("store") or "").strip().lower() or None, product_id=product,
            period_type=_period(sub.get("period_type")), event_type="RECHECK", event_id=None,
            event_at=None,
        )
    else:
        _deactivate_rechecked(connection, owner, REVENUECAT_SOURCES)
    connection.commit()
    return {"checked": True, **entitlement(connection, owner, now=now)}


def settle_refund(
    connection: sqlite3.Connection,
    event: Mapping[str, Any],
    *,
    fetch: FetchJson | None = None,
    environ: Mapping[str, str] | None = None,
    sleep: Callable[[float], None] = time.sleep,
    now: datetime | None = None,
) -> str:
    """After a refund, store what RevenueCat says this person still owns. When it can't be
    asked, end only the refunded purchase (grants and lifetime have their own rows), and only
    if nothing newer reached its row."""
    owner = str(event.get("app_user_id") or "").strip()
    for delay in REFUND_RECHECK_DELAYS_SECONDS:
        if delay:
            sleep(delay)
        result = recheck(connection, owner, fetch=fetch, environ=environ, now=now, force=True)
        if result["checked"]:
            return "rechecked"
        if result.get("reason") == "not_configured":
            break
    cursor = connection.execute(
        "UPDATE pro_entitlements SET active = 0, updated_at = ? "
        "WHERE owner_user_id = ? AND source = ? AND last_event_id = ?",
        (_iso(_now()), owner, SOURCE_REVENUECAT, str(event.get("id") or "")),
    )
    connection.commit()
    logger.warning("refund settled without RevenueCat user=%s ended=%d", owner, cursor.rowcount)
    return "ended" if cursor.rowcount else "no_change"


def start_refund_check(service: Any, event: Mapping[str, Any]) -> threading.Thread:
    """settle_refund in the background, so the webhook's answer never waits on RevenueCat."""

    def run() -> None:
        try:
            settle_refund(service.connection, event)
        except Exception:  # noqa: BLE001 - nobody is waiting on this thread
            logger.exception("refund check failed event=%s", event.get("id"))
        finally:
            service.close_thread_connection()

    thread = threading.Thread(target=run, name="pro-refund-check", daemon=True)
    thread.start()
    return thread


# --- HTTP -------------------------------------------------------------------------


ENTITLEMENTS_PATH = "/api/v1/me/entitlements"
REFRESH_PATH = "/api/v1/me/entitlements/refresh"
WEBHOOK_PATH = "/api/v1/webhooks/revenuecat"
ADMIN_GRANT_PATH = "/api/v1/admin/pro-grant"
ADMIN_PAYWALL_PATH = "/api/v1/admin/pro-paywall"
ADMIN_PAYWALL_TESTER_PATH = "/api/v1/admin/pro-paywall-tester"


def _ops_token_ok(handler: Any, parsed: Any) -> bool:
    """FAIL-CLOSED ops-token check (unlike the older toggles): these routes grant paid
    features, so a box with no SPOTLIGHT_OPS_REFRESH_TOKEN refuses them."""
    from http import HTTPStatus  # noqa: PLC0415
    from urllib.parse import parse_qs  # noqa: PLC0415

    expected = _secret(OPS_TOKEN_ENV)
    provided = parse_qs(parsed.query).get("token", [""])[0].strip()
    if not expected or not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        handler._write_json(HTTPStatus.UNAUTHORIZED, {"error": "invalid ops token"})
        return False
    return True


def _read_body(handler: Any) -> dict[str, Any] | None:
    from http import HTTPStatus  # noqa: PLC0415

    body = handler._read_json_body()
    if body is None or not isinstance(body, dict):
        handler._write_json(
            getattr(handler, "_json_body_error_status", None) or HTTPStatus.BAD_REQUEST,
            {"error": getattr(handler, "_json_body_error_message", None) or "Invalid JSON body"},
        )
        return None
    return body


def handle_http(handler: Any, method: str, parsed: Any) -> bool:
    """Routes the Pro endpoints. True = handled."""
    from http import HTTPStatus  # noqa: PLC0415

    path = parsed.path.rstrip("/")
    if path not in (
        ENTITLEMENTS_PATH, REFRESH_PATH, WEBHOOK_PATH, ADMIN_GRANT_PATH, ADMIN_PAYWALL_PATH, ADMIN_PAYWALL_TESTER_PATH,
    ):
        return False
    service = handler.service
    connection = service.connection
    # The app's zone: "chatToday" counts the user's local day, like the chat's own cap.
    time_zone = client_day.header_timezone(getattr(handler, "headers", None))
    can_buy = str(handler.headers.get(PURCHASES_HEADER) or "").strip() == "1"

    if path == ENTITLEMENTS_PATH and method == "GET":
        owner, is_guest, ok = _caller(handler)
        if not ok:
            return True
        if owner and not is_guest and can_buy:
            record_purchase_capable(connection, owner)  # before this answer is computed
        handler._write_json(HTTPStatus.OK, entitlements_payload(connection, owner, is_guest=is_guest, time_zone=time_zone))
        return True

    if path == REFRESH_PATH and method == "POST":
        identity = handler._require_request_identity()
        if identity is None:
            return True
        if _read_body(handler) is None:
            return True
        if identity.is_anonymous:
            handler._write_json(HTTPStatus.OK, {"checked": False, "reason": "guest",
                                                **entitlements_payload(connection, identity.user_id, is_guest=True, time_zone=time_zone)})
            return True
        if can_buy:
            record_purchase_capable(connection, identity.user_id)
        result = recheck(connection, identity.user_id)
        payload = entitlements_payload(connection, identity.user_id, is_guest=False, time_zone=time_zone)
        payload["checked"] = result.get("checked", False)
        if result.get("reason"):
            payload["reason"] = result["reason"]
        handler._write_json(HTTPStatus.OK, payload)
        return True

    if path == WEBHOOK_PATH and method == "POST":
        try:
            check_webhook_auth(handler.headers.get("Authorization"))
        except WebhookError as error:
            # Drain the body so keep-alive stays in sync, then refuse.
            handler._read_json_body()
            handler._write_json(HTTPStatus(error.status), {"error": str(error)})
            return True
        body = _read_body(handler)
        if body is None:
            return True
        try:
            result = apply_webhook(connection, body)
        except WebhookError as error:
            handler._write_json(HTTPStatus(error.status), {"error": str(error)})
            return True
        handler._write_json(HTTPStatus.OK, result)
        report_subscription_event(body["event"], result)
        if result.get("outcome") == REFUND_RECHECK:
            start_refund_check(service, body["event"])
        return True

    if path == ADMIN_GRANT_PATH and method == "POST":
        body = _read_body(handler)
        if body is None or not _ops_token_ok(handler, parsed):
            return True
        days = body.get("days")
        if days is not None and (isinstance(days, bool) or not isinstance(days, (int, float))):
            handler._write_json(HTTPStatus.BAD_REQUEST, {"error": "days must be a number or null"})
            return True
        revoke = body.get("revoke") is True
        try:
            result = grant(
                connection, str(body.get("userId") or ""), days=days, note=body.get("note"), revoke=revoke,
            )
        except ValueError as error:
            handler._write_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return True
        handler._write_json(HTTPStatus.OK, result)
        return True

    if path == ADMIN_PAYWALL_PATH and method == "POST":
        body = _read_body(handler)
        if body is None or not _ops_token_ok(handler, parsed):
            return True
        enabled = body.get("enabled")
        if not isinstance(enabled, bool):
            handler._write_json(HTTPStatus.BAD_REQUEST, {"error": "enabled must be a boolean"})
            return True
        handler._write_json(HTTPStatus.OK, set_paywall(connection, enabled=enabled, note=body.get("note")))
        return True

    if path == ADMIN_PAYWALL_TESTER_PATH and method == "POST":
        # {"userId": "...", "enabled": true|false}: the paywall for ONE account (testing).
        body = _read_body(handler)
        if body is None or not _ops_token_ok(handler, parsed):
            return True
        enabled = body.get("enabled")
        if not isinstance(enabled, bool):
            handler._write_json(HTTPStatus.BAD_REQUEST, {"error": "enabled must be a boolean"})
            return True
        try:
            result = set_paywall_tester(connection, str(body.get("userId") or ""), enabled=enabled)
        except ValueError as error:
            handler._write_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return True
        handler._write_json(HTTPStatus.OK, result)
        return True

    handler._write_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
    return True


def _caller(handler: Any) -> tuple[str | None, bool, bool]:
    """(owner or None, is_guest, ok). No header = guest; an anonymous session = guest
    (its own chat usage still counts); a bad token = 401."""
    from http import HTTPStatus  # noqa: PLC0415

    header = handler.headers.get("Authorization")
    if not str(header or "").strip():
        return None, True, True
    try:
        identity = handler.service.authenticator.resolve_identity(header)
    except Exception as error:  # noqa: BLE001 - RequestAuthError; avoid importing server deps
        handler._write_json(HTTPStatus.UNAUTHORIZED, {"error": str(error)})
        return None, True, False
    return identity.user_id, bool(identity.is_anonymous), True
