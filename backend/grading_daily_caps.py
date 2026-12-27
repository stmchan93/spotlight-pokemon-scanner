"""Daily caps on the AI features while everything ships free (owner, 2026-12-01).

Every per-user "day" here is the user's OWN local day (client_day.py: the app's
X-Client-Timezone header; missing/invalid = UTC), so caps reset at their midnight.

- Ask Ekalight + single-card grading checks share ONE per-user counter per day:
  ``assistant_usage.questions`` (the chat's own table). A chat question is 1; the
  worth-grading tool inside that turn adds nothing. Opening a card's grading check in
  the app (card page "Grade" sheet / "Should I grade this?") is 1 the first time that
  card + printing is opened that day; re-opening it is free and served from the
  stored result (no recompute, no model call).
- "Grade my collection": one NEW computation per user per day TOTAL, whatever the
  grading mode (owner, 2026-12-01: switching PSA only -> Best Value Grader after the
  day's run is not a second run). Rejoining a running job, polling, or reopening a plan
  the day cache still holds never counts; a failed run is refunded. Past the cap the
  day's plan comes back (the asked mode's, else the latest of any mode), or a 429 when
  there is none.

Limits come from the environment (the assistant's own variables, so chat and the app
can't drift): ASSISTANT_DAILY_LIMIT / ASSISTANT_GUEST_DAILY_LIMIT / ASSISTANT_PRO_DAILY_LIMIT,
ASSISTANT_UNLIMITED_USER_IDS and ASSISTANT_UNLIMITED_ALL exempt, and
GRADING_COLLECTION_DAILY_LIMIT (default 1; 0 or below = no cap). While the Ekalight Pro
paywall flag is on, Pro gets the Pro chat ceiling and no collection cap; everyone else
is limited by the top rows they see (PRO_FREE_GRADING_PLAN_ROWS), so their runs only have
a cost ceiling (PRO_FREE_COLLECTION_RUNS_PER_DAY, owner 2026-12-26).

While the paywall applies to someone who isn't Pro, card grading checks have their own
MONTHLY allowance instead (PRO_FREE_GRADING_CHECKS_PER_MONTH, owner 2026-12-26) and no
longer use up chat questions. A card already checked that month re-opens free. Pro card
checks are unlimited and don't use up chat questions either.

Reads fail open: a broken read never blocks a feature.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping

import client_day
import pro_entitlements

logger = logging.getLogger("ekalight.daily_caps")

DAILY_LIMIT_ERROR = "daily_limit"
COLLECTION_LIMIT_ERROR = "collection_plan_daily_limit"
CARD_LIMIT_MESSAGE = "You've used today's {limit} grading checks and questions. Try again tomorrow."
MONTH_LIMIT_MESSAGE = "You've used your {limit} free grading checks this month."
COLLECTION_LIMIT_MESSAGE = "You can plan your collection once a day. Try again tomorrow."

DEFAULT_QUESTION_LIMIT = 10  # mirrors AssistantConfig.daily_limit
DEFAULT_GUEST_QUESTION_LIMIT = 3
DEFAULT_PRO_QUESTION_LIMIT = 100
DEFAULT_COLLECTION_LIMIT = 1
DEFAULT_PAYWALLED_COLLECTION_LIMIT = 10
# grading_collection_runs row that counts the day's runs across every mode; the per-mode
# rows only hold that mode's plan.
ALL_MODES = "*"
# Stored per-card results older than this are dropped when the owner checks a new card.
KEEP_DAYS = 2

DDL = (
    """CREATE TABLE IF NOT EXISTS grading_card_checks (
  owner_user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  card_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, day, card_key)
);""",
    """CREATE TABLE IF NOT EXISTS grading_month_checks (
  owner_user_id TEXT NOT NULL,
  month TEXT NOT NULL,
  card_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, month, card_key)
);""",
    """CREATE TABLE IF NOT EXISTS grading_card_results (
  owner_user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  card_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, day, card_key, kind)
);""",
    """CREATE TABLE IF NOT EXISTS grading_collection_runs (
  owner_user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  prefer TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  plan_json TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, day, prefer)
);""",
)

OWNER_SCOPED_TABLES = (
    ("grading_card_checks", "owner_user_id = :owner"),
    ("grading_month_checks", "owner_user_id = :owner"),
    ("grading_card_results", "owner_user_id = :owner"),
    ("grading_collection_runs", "owner_user_id = :owner"),
)


class CollectionPlanDailyLimit(Exception):
    """A new collection plan run past the day's cap. ``plan`` = the last plan of the day."""

    def __init__(self, plan: dict[str, Any] | None, limit: int) -> None:
        super().__init__(COLLECTION_LIMIT_MESSAGE)
        self.plan = plan
        self.limit = limit


def ensure_schema(connection: sqlite3.Connection) -> None:
    for statement in DDL:
        connection.execute(statement)


# --- time + keys ---------------------------------------------------------------------


def utc_day(now: datetime | None = None) -> str:
    return client_day.utc_day(now)


def next_utc_midnight(now: datetime | None = None) -> str:
    return client_day.next_local_midnight(None, now)


def usage_day(now: datetime | None = None) -> str:
    """The caller's local day (the request's bound zone, else UTC)."""
    return client_day.usage_day(now)


def resets_at(now: datetime | None = None) -> str:
    """The caller's next local midnight (ISO-8601 with offset)."""
    return client_day.usage_resets_at(now)


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def card_key(card_id: str, variant: str | None) -> str:
    """Card + printing: the unit a grading check is counted (and remembered) by."""
    return f"{str(card_id).strip()}|{str(variant or '').strip().lower()}"


# --- limits --------------------------------------------------------------------------


def _env(environ: Mapping[str, str] | None) -> Mapping[str, str]:
    return environ if environ is not None else os.environ


def _env_int(environ: Mapping[str, str], name: str, default: int) -> int:
    raw = str(environ.get(name) or "").strip()
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


def _env_flag(environ: Mapping[str, str], name: str) -> bool:
    return str(environ.get(name) or "").strip().lower() in {"1", "true", "yes", "on"}


def unlimited(owner_user_id: str | None, environ: Mapping[str, str] | None = None) -> bool:
    env = _env(environ)
    ids = {item.strip() for item in str(env.get("ASSISTANT_UNLIMITED_USER_IDS") or "").split(",") if item.strip()}
    return bool(owner_user_id) and str(owner_user_id) in ids


def question_limit(
    connection: sqlite3.Connection,
    owner_user_id: str,
    *,
    is_guest: bool = False,
    environ: Mapping[str, str] | None = None,
) -> int | None:
    """Chat questions + card grading checks per day; None = unlimited. Same rules as
    AssistantService._limit_sync (config.limit_for / paywalled_limit_for)."""
    env = _env(environ)
    if unlimited(owner_user_id, env):
        return None
    free = max(0, _env_int(env, "ASSISTANT_GUEST_DAILY_LIMIT", DEFAULT_GUEST_QUESTION_LIMIT)) if is_guest else max(
        0, _env_int(env, "ASSISTANT_DAILY_LIMIT", DEFAULT_QUESTION_LIMIT)
    )
    if not is_guest:
        paywalled_free = max(0, _env_int(env, pro_entitlements.PAYWALLED_CHAT_PER_DAY_ENV, free))
    else:
        paywalled_free = free
    try:
        paywall = pro_entitlements.paywall_enabled_for(connection, None if is_guest else owner_user_id)
        pro = paywall and not is_guest and pro_entitlements.is_pro(connection, owner_user_id)
    except Exception:  # noqa: BLE001 - the flag must never block by accident
        logger.exception("daily caps paywall read failed")
        paywall, pro = False, False
    if not paywall:
        return None if _env_flag(env, "ASSISTANT_UNLIMITED_ALL") else free
    if pro:
        ceiling = _env_int(env, "ASSISTANT_PRO_DAILY_LIMIT", DEFAULT_PRO_QUESTION_LIMIT)
        return ceiling if ceiling > 0 else None
    return paywalled_free


def collection_limit(
    connection: sqlite3.Connection, owner_user_id: str, *, environ: Mapping[str, str] | None = None
) -> int | None:
    """New "Grade my collection" runs per day, all grading modes together; None = no cap."""
    env = _env(environ)
    if unlimited(owner_user_id, env):
        return None
    try:
        paywall = pro_entitlements.paywall_enabled_for(connection, owner_user_id)
        if paywall and pro_entitlements.is_pro(connection, owner_user_id):
            return None
    except Exception:  # noqa: BLE001
        logger.exception("daily caps paywall read failed")
        paywall = False
    if not paywall and _env_flag(env, "ASSISTANT_UNLIMITED_ALL"):
        return None
    if paywall:
        limit = _env_int(env, "PRO_FREE_COLLECTION_RUNS_PER_DAY", DEFAULT_PAYWALLED_COLLECTION_LIMIT)
    else:
        limit = _env_int(env, "GRADING_COLLECTION_DAILY_LIMIT", DEFAULT_COLLECTION_LIMIT)
    return limit if limit > 0 else None


# --- the shared question counter -----------------------------------------------------


def questions_used(connection: sqlite3.Connection, owner_user_id: str, day: str) -> int:
    try:
        row = connection.execute(
            "SELECT questions FROM assistant_usage WHERE owner_user_id = ? AND day = ?", (owner_user_id, day)
        ).fetchone()
    except sqlite3.Error:
        return 0
    return int(row[0] or 0) if row else 0


def usage_payload(connection: sqlite3.Connection, owner_user_id: str, limit: int | None, day: str) -> dict[str, Any]:
    """The chat's AssistantUsage shape, so the app reads one format."""
    used = questions_used(connection, owner_user_id, day)
    return {
        "limit": limit,
        "used_today": used,
        "remaining_today": None if limit is None else max(0, limit - used),
        "resets_at": resets_at(),
    }


# --- single-card grading checks ------------------------------------------------------


def card_checked(connection: sqlite3.Connection, owner_user_id: str, key: str, day: str) -> bool:
    try:
        row = connection.execute(
            "SELECT 1 FROM grading_card_checks WHERE owner_user_id = ? AND day = ? AND card_key = ?",
            (owner_user_id, day, key),
        ).fetchone()
    except sqlite3.Error:
        return False
    return row is not None


def card_check_allowed(
    connection: sqlite3.Connection, owner_user_id: str, key: str, *, limit: int | None, day: str
) -> bool:
    """Before computing: a card already checked today is free; else there must be room."""
    if limit is None or card_checked(connection, owner_user_id, key, day):
        return True
    return questions_used(connection, owner_user_id, day) < limit


def card_checks_unlimited(connection: sqlite3.Connection, owner_user_id: str) -> bool:
    """Pro behind the paywall: card checks are neither limited by nor counted as questions."""
    try:
        return pro_entitlements.tier(connection, owner_user_id) == "pro"
    except Exception:  # noqa: BLE001 - fall back to the shared counter
        logger.exception("pro grading checks read failed")
        return False


def charge_card_check(
    connection: sqlite3.Connection, owner_user_id: str, key: str, day: str, *, count_question: bool = True
) -> bool:
    """After a check was served: count it once per card + printing per day. True = counted.
    ``count_question`` False (Pro) records the card without using a chat question.
    INSERT OR IGNORE keeps two concurrent opens of the same card (the sheet's two reads)
    to one charge."""
    try:
        cursor = connection.execute(
            "INSERT OR IGNORE INTO grading_card_checks (owner_user_id, day, card_key, created_at) VALUES (?, ?, ?, ?)",
            (owner_user_id, day, key, _stamp()),
        )
        counted = cursor.rowcount == 1
        if counted:
            if count_question:
                connection.execute(
                    """
                    INSERT INTO assistant_usage (owner_user_id, day, questions, cost_usd) VALUES (?, ?, 1, 0)
                    ON CONFLICT(owner_user_id, day) DO UPDATE SET questions = questions + 1
                    """,
                    (owner_user_id, day),
                )
            # Old days' rows are dead weight; the owner's own index keeps this cheap.
            cutoff = (datetime.fromisoformat(day) - timedelta(days=KEEP_DAYS)).date().isoformat()
            connection.execute("DELETE FROM grading_card_checks WHERE owner_user_id = ? AND day < ?", (owner_user_id, cutoff))
            connection.execute("DELETE FROM grading_card_results WHERE owner_user_id = ? AND day < ?", (owner_user_id, cutoff))
        connection.commit()
        return counted
    except sqlite3.Error:
        logger.exception("grading card check charge failed")
        try:
            connection.rollback()
        except sqlite3.Error:
            pass
        return False


def month_limit(
    connection: sqlite3.Connection, owner_user_id: str, *, environ: Mapping[str, str] | None = None
) -> int | None:
    """Free card checks per month while the paywall applies to this owner; None = the
    monthly allowance doesn't apply (paywall off, Pro, or on the unlimited list)."""
    env = _env(environ)
    if unlimited(owner_user_id, env):
        return None
    try:
        if not pro_entitlements.gated(connection, owner_user_id):
            return None
    except Exception:  # noqa: BLE001 - the flag must never block by accident
        logger.exception("monthly grading limit paywall read failed")
        return None
    return max(0, pro_entitlements.free_limits(env)["gradingChecksPerMonth"])


def month_check_allowed(connection: sqlite3.Connection, owner_user_id: str, key: str, *, limit: int, month: str) -> bool:
    try:
        used, seen = connection.execute(
            "SELECT COUNT(*), SUM(card_key = ?) FROM grading_month_checks WHERE owner_user_id = ? AND month = ?",
            (key, owner_user_id, month),
        ).fetchone()
    except sqlite3.Error:
        return True
    return bool(seen) or int(used or 0) < limit


def charge_month_check(connection: sqlite3.Connection, owner_user_id: str, key: str, day: str) -> None:
    """Count a served check once per card + printing per month."""
    try:
        connection.execute(
            "INSERT OR IGNORE INTO grading_month_checks (owner_user_id, month, card_key, created_at) VALUES (?, ?, ?, ?)",
            (owner_user_id, day[:7], key, _stamp()),
        )
        cutoff = (datetime.fromisoformat(day) - timedelta(days=KEEP_DAYS)).date().isoformat()
        connection.execute("DELETE FROM grading_card_results WHERE owner_user_id = ? AND day < ?", (owner_user_id, cutoff))
        connection.execute("DELETE FROM grading_month_checks WHERE owner_user_id = ? AND month < ?", (owner_user_id, day[:7]))
        connection.commit()
    except sqlite3.Error:
        logger.exception("monthly grading check charge failed")
        try:
            connection.rollback()
        except sqlite3.Error:
            pass


def mark_cards_checked(connection: sqlite3.Connection, owner_user_id: str, card_ids: list[str], day: str) -> None:
    """Cards the chat's worth-grading tool checked (the question already counted): opening
    them in the app later the same day is free."""
    try:
        stamp = _stamp()
        connection.executemany(
            "INSERT OR IGNORE INTO grading_card_checks (owner_user_id, day, card_key, created_at) VALUES (?, ?, ?, ?)",
            [(owner_user_id, day, card_key(card_id, None), stamp) for card_id in card_ids if str(card_id or "").strip()],
        )
        connection.commit()
    except sqlite3.Error:
        logger.exception("grading card check mark failed")


def stored_card_result(
    connection: sqlite3.Connection, owner_user_id: str, key: str, kind: str, day: str
) -> dict[str, Any] | None:
    try:
        row = connection.execute(
            "SELECT payload_json FROM grading_card_results WHERE owner_user_id = ? AND day = ? AND card_key = ? AND kind = ?",
            (owner_user_id, day, key, kind),
        ).fetchone()
        payload = json.loads(row[0]) if row is not None else None
    except (sqlite3.Error, TypeError, ValueError):
        return None
    return payload if isinstance(payload, dict) else None


def store_card_result(
    connection: sqlite3.Connection, owner_user_id: str, key: str, kind: str, day: str, payload: dict[str, Any]
) -> None:
    try:
        connection.execute(
            """
            INSERT INTO grading_card_results (owner_user_id, day, card_key, kind, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_user_id, day, card_key, kind) DO UPDATE SET
                payload_json = excluded.payload_json, created_at = excluded.created_at
            """,
            (owner_user_id, day, key, kind, json.dumps(payload), _stamp()),
        )
        connection.commit()
    except (sqlite3.Error, TypeError, ValueError):
        logger.exception("grading card result store failed")


# --- "Grade my collection" -----------------------------------------------------------


def last_collection_plan(
    connection: sqlite3.Connection, owner_user_id: str, prefer: str, day: str
) -> dict[str, Any] | None:
    """The day's plan for ``prefer``, else the day's latest plan of any mode (the one
    run of the day may have been the other mode)."""
    try:
        row = connection.execute(
            """
            SELECT plan_json FROM grading_collection_runs
            WHERE owner_user_id = ? AND day = ? AND prefer != ? AND plan_json IS NOT NULL
            ORDER BY (prefer = ?) DESC, updated_at DESC
            LIMIT 1
            """,
            (owner_user_id, day, ALL_MODES, prefer),
        ).fetchone()
        plan = json.loads(row[0]) if row is not None and row[0] else None
    except (sqlite3.Error, TypeError, ValueError):
        return None
    return plan if isinstance(plan, dict) else None


def admit_collection_run(
    connection: sqlite3.Connection, owner_user_id: str, prefer: str, *, limit: int | None, day: str
) -> None:
    """Count a NEW collection plan computation (any mode) or raise CollectionPlanDailyLimit.
    The day's count lives on the ALL_MODES row; the conditional UPDATE keeps two racing
    starts from both getting in. A new counter row starts from any per-mode counts written
    before the counter existed (rows from the per-mode cap)."""
    try:
        connection.execute(
            """
            INSERT OR IGNORE INTO grading_collection_runs (owner_user_id, day, prefer, runs, updated_at)
            SELECT ?, ?, ?, COALESCE(SUM(runs), 0), ? FROM grading_collection_runs
            WHERE owner_user_id = ? AND day = ? AND prefer != ?
            """,
            (owner_user_id, day, ALL_MODES, _stamp(), owner_user_id, day, ALL_MODES),
        )
        if limit is None:
            cursor = connection.execute(
                "UPDATE grading_collection_runs SET runs = runs + 1, updated_at = ? WHERE owner_user_id = ? AND day = ? AND prefer = ?",
                (_stamp(), owner_user_id, day, ALL_MODES),
            )
        else:
            cursor = connection.execute(
                "UPDATE grading_collection_runs SET runs = runs + 1, updated_at = ? "
                "WHERE owner_user_id = ? AND day = ? AND prefer = ? AND runs < ?",
                (_stamp(), owner_user_id, day, ALL_MODES, limit),
            )
        admitted = cursor.rowcount == 1
        connection.commit()
    except sqlite3.Error:
        logger.exception("collection plan run admit failed")
        try:
            connection.rollback()
        except sqlite3.Error:
            pass
        return  # fail open
    if not admitted:
        raise CollectionPlanDailyLimit(last_collection_plan(connection, owner_user_id, prefer, day), int(limit or 0))


def collection_runs_used(connection: sqlite3.Connection, owner_user_id: str, day: str) -> int:
    try:
        row = connection.execute(
            "SELECT runs FROM grading_collection_runs WHERE owner_user_id = ? AND day = ? AND prefer = ?",
            (owner_user_id, day, ALL_MODES),
        ).fetchone()
    except sqlite3.Error:
        return 0
    return int(row[0] or 0) if row else 0


def refund_collection_run(connection: sqlite3.Connection, owner_user_id: str, prefer: str, day: str) -> None:
    """A run that failed (server error, queue timeout) doesn't use up the day. ``prefer``
    is kept for callers; the count is shared by every mode."""
    del prefer
    try:
        connection.execute(
            "UPDATE grading_collection_runs SET runs = MAX(0, runs - 1), updated_at = ? "
            "WHERE owner_user_id = ? AND day = ? AND prefer = ?",
            (_stamp(), owner_user_id, day, ALL_MODES),
        )
        connection.commit()
    except sqlite3.Error:
        logger.exception("collection plan run refund failed")


def store_collection_plan(
    connection: sqlite3.Connection, owner_user_id: str, prefer: str, day: str, plan: dict[str, Any]
) -> None:
    """The finished plan: what a capped start serves back later the same day."""
    try:
        connection.execute(
            """
            INSERT INTO grading_collection_runs (owner_user_id, day, prefer, runs, plan_json, updated_at)
            VALUES (?, ?, ?, 0, ?, ?)
            ON CONFLICT(owner_user_id, day, prefer) DO UPDATE SET
                plan_json = excluded.plan_json, updated_at = excluded.updated_at
            """,
            (owner_user_id, day, prefer, json.dumps(plan), _stamp()),
        )
        connection.execute(
            "DELETE FROM grading_collection_runs WHERE owner_user_id = ? AND day < ?",
            (owner_user_id, (datetime.fromisoformat(day) - timedelta(days=KEEP_DAYS)).date().isoformat()),
        )
        connection.commit()
    except (sqlite3.Error, TypeError, ValueError):
        logger.exception("collection plan store failed")


def collection_limit_job(error: CollectionPlanDailyLimit) -> dict[str, Any] | None:
    """A capped start with a plan from earlier today: that plan as a finished job, plus
    ``dailyLimit`` (the app shows the message above it; older apps just show the plan)."""
    if error.plan is None:
        return None
    checked = int(error.plan.get("checkedCount") or 0) if isinstance(error.plan, dict) else 0
    return {
        # Not a live job (a poll 404s); the app only polls queued/running ones.
        "jobId": f"daily-limit-{usage_day()}",
        "status": "done",
        "checked": checked,
        "total": checked,
        "plan": error.plan,
        "queuePosition": None,
        "dailyLimit": {"error": COLLECTION_LIMIT_ERROR, "message": COLLECTION_LIMIT_MESSAGE, "limit": error.limit,
                       "resetsAt": resets_at()},
    }


def collection_limit_error(error: CollectionPlanDailyLimit) -> dict[str, Any]:
    """The 429 body when there's no plan to show."""
    return {
        "error": COLLECTION_LIMIT_MESSAGE,
        "errorType": COLLECTION_LIMIT_ERROR,
        "code": COLLECTION_LIMIT_ERROR,
        "limit": error.limit,
        "resetsAt": resets_at(),
        "plan": None,
    }
