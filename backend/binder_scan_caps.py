"""Free binder scans per month behind the Ekalight Pro paywall (owner, 2026-12-26).

One scan = one binder page photo that had a card in it (POST /scan/binder-page/prepare).
Chat photos use the same route with ``detectCards`` and have their own cap. Only owners the
paywall applies to are counted. The month is the user's own calendar month. A broken read or
write never blocks a scan.
"""

from __future__ import annotations

import logging
import sqlite3
from datetime import datetime, timezone
from typing import Any, Mapping

import grading_daily_caps
import pro_entitlements

logger = logging.getLogger("ekalight.binder_scan_caps")

LIMIT_ERROR = "binder_monthly_limit"
LIMIT_MESSAGE = "You've used your {limit} free binder scans this month."

DDL = """CREATE TABLE IF NOT EXISTS binder_month_scans (
  owner_user_id TEXT NOT NULL,
  month TEXT NOT NULL,
  scans INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, month)
);"""

OWNER_SCOPED_TABLES = (("binder_month_scans", "owner_user_id = :owner"),)


def ensure_schema(connection: sqlite3.Connection) -> None:
    connection.execute(DDL)


def month_limit(
    connection: sqlite3.Connection, owner_user_id: str | None, *, environ: Mapping[str, str] | None = None
) -> int | None:
    """None = no limit for this caller (guest, paywall off for them, Pro, or exempt)."""
    if not owner_user_id or grading_daily_caps.unlimited(owner_user_id, environ):
        return None
    try:
        if not pro_entitlements.gated(connection, owner_user_id):
            return None
    except Exception:  # noqa: BLE001 - the flag must never block by accident
        logger.exception("binder scan limit paywall read failed")
        return None
    return pro_entitlements.free_limits(environ)["binderScansPerMonth"]


def admit(connection: sqlite3.Connection, owner_user_id: str, *, limit: int, month: str) -> bool:
    """Count one scan; False = the month's scans are used up. The conditional UPDATE keeps
    two pages sent together from both taking the last one."""
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        connection.execute(
            "INSERT OR IGNORE INTO binder_month_scans (owner_user_id, month, scans, updated_at) VALUES (?, ?, 0, ?)",
            (owner_user_id, month, stamp),
        )
        cursor = connection.execute(
            "UPDATE binder_month_scans SET scans = scans + 1, updated_at = ? "
            "WHERE owner_user_id = ? AND month = ? AND scans < ?",
            (stamp, owner_user_id, month, limit),
        )
        admitted = cursor.rowcount == 1
        connection.execute("DELETE FROM binder_month_scans WHERE owner_user_id = ? AND month < ?", (owner_user_id, month))
        connection.commit()
        return admitted
    except sqlite3.Error:
        logger.exception("binder scan count failed")
        try:
            connection.rollback()
        except sqlite3.Error:
            pass
        return True


def limit_error(limit: int) -> dict[str, Any]:
    return {"error": LIMIT_MESSAGE.format(limit=limit), "errorType": LIMIT_ERROR, "code": LIMIT_ERROR, "paywall": True}
