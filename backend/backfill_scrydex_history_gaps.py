"""Refill days the nightly Scrydex sync missed, one card at a time, on a budget.

The nightly sync pulls TODAY's prices in pages of 100 cards. When it fails for a
day (2026-11-06 Scrydex 521 outage, 2026-11-12..15 SQLite lock), that day's
condition and graded prices are simply absent. Scrydex keeps per-card history,
but only per card: `/cards/<id>/price_history` costs one credit per card and
returns every condition, graded grade, and day in the requested range.

So this job:
  1. finds GAP DATES in the lookback window: days where far fewer cards got a
     Scrydex price than on a normal day;
  2. finds the cards that were priced on normal days but are missing on a gap
     date, ordered owned/watched first, then cards with graded prices, then the
     rest;
  3. fetches each card's history once and writes ONLY its missing gap dates
     (never rewriting days the sync recorded), one short transaction per card;
  4. stops at a nightly request cap, a per-billing-cycle cap, and the PLAN's
     remaining credits (all Scrydex use, sync included, minus a reserve for the
     rest of the cycle's syncs), and records every attempt so a card Scrydex
     has nothing for is not re-billed nightly;
  5. stops at the first 401/402/403/429: the account is out of credits or
     blocked, so every further request would fail too.

2026-12-07: the plan ran dry. This job counted only its own requests against
its 30k cycle cap, while the sync spent ~20k, and on the cycle's first day it
reset its count at 00:00 UTC although Scrydex had not reset yet; then it fired
2,000 requests into 402s.

TCGCSV columns and `raw_main` cells are untouched: `upsert_price_history_daily`
writes the Scrydex lanes only.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import statistics
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterable

from catalog_tools import connect, is_tcgplayer_catalog_card_id
from scrydex_adapter import (
    SCRYDEX_PROVIDER,
    fetch_scrydex_price_history,
    persist_scrydex_price_history_payload,
)

# A day counts as a gap when fewer than this share of the window's median
# card count got a Scrydex price (normal days sit within ~1% of each other;
# the failed days were at 5-20%).
GAP_DAY_COVERAGE_THRESHOLD = 0.8
# Scrydex serves at most 100 history days per request (page_size cap, checked
# 2026-11-16), so 99 days back keeps every card at ONE credit.
DEFAULT_LOOKBACK_DAYS = 99
SCRYDEX_HISTORY_MAX_DAYS_PER_REQUEST = 100
# One row per Scrydex request (the credit ledger the cycle budget counts).
PROGRESS_TABLE = "scrydex_history_backfill_attempts"
# One row per (card, day) already tried. A card is fetched again only for days
# it has NOT been tried for: when a new gap day appears, keying "done" on the
# whole gap list re-queued every finished card and re-billed it (2026-11-17/18:
# 2,000 credits for ~3k days instead of ~10k).
DATES_TABLE = "scrydex_history_backfill_dates"

# Scrydex Growth plan: credits per billing cycle (all request types).
DEFAULT_PLAN_CREDITS = 50_000
# Kept back for the nightly sync over the rest of the cycle (~600/day, x2 for
# catch-up re-runs after an outage).
DEFAULT_SYNC_RESERVE_PER_DAY = 1_200
# Plus a flat cushion for app traffic and manual runs.
DEFAULT_PLAN_SAFETY_CREDITS = 2_000
# Scrydex's reset time on the cycle day is not known (still 402 at 09:20 PT on
# 2026-12-07), so the job spends nothing on the cycle's first day(s).
DEFAULT_CYCLE_GRACE_DAYS = 2
# Account-level refusals: out of credits, bad key, or rate-limited.
STOP_HTTP_STATUS_CODES = {401, 402, 403, 429}

TIER_OWNED_OR_WATCHED = 0
TIER_GRADED = 1
TIER_REST = 2


def ensure_progress_table(connection: sqlite3.Connection) -> None:
    connection.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {PROGRESS_TABLE} (
            card_id TEXT NOT NULL,
            gap_dates TEXT NOT NULL,
            attempted_at TEXT NOT NULL,
            status TEXT NOT NULL,
            dates_written INTEGER NOT NULL DEFAULT 0,
            error_text TEXT,
            PRIMARY KEY (card_id, gap_dates)
        )
        """
    )
    connection.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {DATES_TABLE} (
            card_id TEXT NOT NULL,
            price_date TEXT NOT NULL,
            status TEXT NOT NULL,
            attempted_at TEXT NOT NULL,
            PRIMARY KEY (card_id, price_date)
        )
        """
    )
    if connection.execute(f"SELECT 1 FROM {DATES_TABLE} LIMIT 1").fetchone() is None:
        # Seed from requests made before this table existed: every day a
        # settled request asked for has been tried.
        for card_id, gap_dates, attempted_at in connection.execute(
            f"SELECT card_id, gap_dates, attempted_at FROM {PROGRESS_TABLE} WHERE status <> 'error'"
        ).fetchall():
            for day in gap_dates.split("@", 1)[0].split(","):
                if day:
                    connection.execute(
                        f"INSERT OR IGNORE INTO {DATES_TABLE} (card_id, price_date, status, attempted_at) VALUES (?, ?, 'tried', ?)",
                        (card_id, day, attempted_at),
                    )
    connection.commit()


def find_gap_dates(
    connection: sqlite3.Connection, *, start_date: str, end_date: str
) -> tuple[list[str], dict[str, int]]:
    """Dates in [start_date, end_date] with Scrydex coverage well below normal."""
    rows = connection.execute(
        """
        SELECT price_date, COUNT(default_raw_market_price)
        FROM card_price_history_daily
        WHERE price_date BETWEEN ? AND ?
        GROUP BY price_date
        """,
        (start_date, end_date),
    ).fetchall()
    counts = {str(row[0]): int(row[1]) for row in rows}
    all_dates = _date_range(start_date, end_date)
    for day in all_dates:
        counts.setdefault(day, 0)
    observed = [count for count in counts.values() if count > 0]
    if not observed:
        return [], counts
    median = statistics.median(observed)
    gaps = [day for day in all_dates if counts[day] < median * GAP_DAY_COVERAGE_THRESHOLD]
    return gaps, counts


def _date_range(start_date: str, end_date: str) -> list[str]:
    start = date.fromisoformat(start_date)
    end = date.fromisoformat(end_date)
    return [(start + timedelta(days=offset)).isoformat() for offset in range((end - start).days + 1)]


def find_candidate_cards(
    connection: sqlite3.Connection,
    *,
    gap_dates: list[str],
    good_dates: list[str],
) -> list[dict[str, Any]]:
    """Cards with a Scrydex price on some normal day but none on >=1 gap date,
    with the gap dates each one is missing, in priority order."""
    if not gap_dates or not good_dates:
        return []

    def priced_on(dates: list[str]) -> dict[str, set[str]]:
        placeholders = ",".join("?" * len(dates))
        by_card: dict[str, set[str]] = {}
        for card_id, price_date in connection.execute(
            f"""
            SELECT card_id, price_date
            FROM card_price_history_daily
            WHERE price_date IN ({placeholders}) AND default_raw_market_price IS NOT NULL
            """,
            dates,
        ):
            by_card.setdefault(card_id, set()).add(price_date)
        return by_card

    priced_good = priced_on(good_dates)
    priced_gap = priced_on(gap_dates)
    gap_set = set(gap_dates)

    games = dict(connection.execute("SELECT id, game FROM cards").fetchall())
    owned_or_watched = {
        row[0]
        for row in connection.execute(
            "SELECT card_id FROM deck_entries UNION SELECT card_id FROM card_favorites"
        )
    }
    latest_good = max(good_dates)
    graded = {
        row[0]
        for row in connection.execute(
            """
            SELECT DISTINCT card_id
            FROM card_price_history_cell
            WHERE price_date = ? AND provider = ? AND lane = 'graded'
            """,
            (latest_good, SCRYDEX_PROVIDER),
        )
    }

    candidates: list[dict[str, Any]] = []
    for card_id in priced_good:
        if is_tcgplayer_catalog_card_id(card_id) or card_id not in games:
            continue
        missing = sorted(gap_set - priced_gap.get(card_id, set()))
        if not missing:
            continue
        if card_id in owned_or_watched:
            tier = TIER_OWNED_OR_WATCHED
        elif card_id in graded:
            tier = TIER_GRADED
        else:
            tier = TIER_REST
        candidates.append({"cardId": card_id, "game": games[card_id], "missingDates": missing, "tier": tier})
    candidates.sort(key=lambda item: (item["tier"], item["cardId"]))
    return candidates


def _progress_table_exists(connection: sqlite3.Connection) -> bool:
    return connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (PROGRESS_TABLE,)
    ).fetchone() is not None


def tried_dates(connection: sqlite3.Connection) -> dict[str, set[str]]:
    """(card -> days) already tried. Errored requests record no days, so they retry."""
    exists = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (DATES_TABLE,)
    ).fetchone()
    by_card: dict[str, set[str]] = {}
    if exists is not None:
        for card_id, price_date in connection.execute(f"SELECT card_id, price_date FROM {DATES_TABLE}"):
            by_card.setdefault(card_id, set()).add(price_date)
        return by_card
    if not _progress_table_exists(connection):
        return by_card
    # Dry run before the first real run: same seed ensure_progress_table writes.
    for card_id, gap_dates in connection.execute(
        f"SELECT card_id, gap_dates FROM {PROGRESS_TABLE} WHERE status <> 'error'"
    ):
        by_card.setdefault(card_id, set()).update(day for day in gap_dates.split("@", 1)[0].split(",") if day)
    return by_card


def billing_cycle_start(today: date, cycle_day: int) -> date:
    if today.day >= cycle_day:
        return today.replace(day=cycle_day)
    first_of_month = today.replace(day=1)
    previous_month_end = first_of_month - timedelta(days=1)
    return previous_month_end.replace(day=min(cycle_day, previous_month_end.day))


def next_cycle_start(cycle_start: date, cycle_day: int) -> date:
    # 32 days on always lands in the NEXT cycle, before the one after it.
    return billing_cycle_start(cycle_start + timedelta(days=32), cycle_day)


def plan_credits_used_this_cycle(audit_db_path: Path, cycle_start: date) -> int | None:
    """Every successful Scrydex request since ``cycle_start`` (sync, backfill,
    app), from the request audit. None when the audit can't be read."""
    try:
        audit = sqlite3.connect(f"file:{audit_db_path}?mode=ro", uri=True, timeout=10)
    except sqlite3.Error:
        return None
    try:
        row = audit.execute(
            "SELECT COUNT(*) FROM scrydex_request_audit WHERE outcome = 'ok' AND created_at >= ?",
            (cycle_start.isoformat(),),
        ).fetchone()
        return int(row[0])
    except sqlite3.Error:
        return None
    finally:
        audit.close()


def plan_headroom(
    *,
    used: int | None,
    today: date,
    cycle_start: date,
    cycle_end: date,
    plan_credits: int,
    reserve_per_day: int,
    safety_credits: int,
) -> int:
    """Credits the backfill may still spend this cycle without starving the
    sync. Unknown usage spends nothing."""
    if used is None:
        return 0
    days_left = max(0, (cycle_end - today).days)
    return max(0, plan_credits - used - reserve_per_day * days_left - safety_credits)


def _http_status(exc: BaseException) -> int | None:
    code = getattr(exc, "code", None) or getattr(exc, "status", None)
    return code if isinstance(code, int) else None


def requests_this_cycle(connection: sqlite3.Connection, cycle_start: date) -> int:
    if not _progress_table_exists(connection):
        return 0
    row = connection.execute(
        f"SELECT COUNT(*) FROM {PROGRESS_TABLE} WHERE attempted_at >= ?",
        (cycle_start.isoformat(),),
    ).fetchone()
    return int(row[0])


def _normalize_history_date(value: Any) -> str:
    # Scrydex returns `2026/11/14`; history rows are keyed `2026-11-14`.
    return str(value or "").strip().replace("/", "-")


def filter_payload_to_dates(payload: dict[str, Any], wanted: Iterable[str]) -> dict[str, Any]:
    wanted_set = set(wanted)
    entries = payload.get("data") if isinstance(payload.get("data"), list) else []
    kept = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        normalized = _normalize_history_date(entry.get("date"))
        if normalized in wanted_set:
            kept.append({**entry, "date": normalized})
    return {**payload, "data": kept}


def backfill_card(
    connection: sqlite3.Connection,
    candidate: dict[str, Any],
    *,
    today: date,
    fetch: Callable[..., dict[str, Any]] = fetch_scrydex_price_history,
) -> set[str]:
    """One request; writes only the card's missing gap dates. Returns the days written."""
    earliest = date.fromisoformat(candidate["missingDates"][0])
    days = min((today - earliest).days + 1, SCRYDEX_HISTORY_MAX_DAYS_PER_REQUEST)
    payload = fetch(candidate["cardId"], game=candidate["game"], days=days)
    filtered = filter_payload_to_dates(payload, candidate["missingDates"])
    if not filtered["data"]:
        return set()
    persist_scrydex_price_history_payload(
        connection, card_id=candidate["cardId"], payload=filtered, game=candidate["game"], commit=False
    )
    return {entry["date"] for entry in filtered["data"]}


def run_backfill(
    connection: sqlite3.Connection,
    *,
    today: date,
    lookback_days: int,
    max_requests: int,
    cycle_budget: int,
    cycle_day: int,
    max_tier: int = TIER_REST,
    dry_run: bool = False,
    headroom: int | None = None,
    cycle_grace_days: int = 0,
    fetch: Callable[..., dict[str, Any]] = fetch_scrydex_price_history,
    sleep_seconds: float = 0.2,
) -> dict[str, Any]:
    if not dry_run:
        ensure_progress_table(connection)
    # Yesterday back: today's own row may still be on its way from the sync.
    end_date = (today - timedelta(days=1)).isoformat()
    start_date = (today - timedelta(days=lookback_days)).isoformat()
    gap_dates, counts = find_gap_dates(connection, start_date=start_date, end_date=end_date)
    good_dates = [day for day in _date_range(start_date, end_date) if day not in gap_dates and counts.get(day, 0) > 0]
    summary: dict[str, Any] = {
        "gapDates": gap_dates,
        "dryRun": dry_run,
        "requests": 0,
        "datesWritten": 0,
        "errors": 0,
    }
    if not gap_dates:
        return summary

    candidates = [
        candidate
        # The five most recent normal days are enough to tell "priced" from
        # "never priced", and keep the scan of the daily table small.
        for candidate in find_candidate_cards(connection, gap_dates=gap_dates, good_dates=good_dates[-5:])
        if candidate["tier"] <= max_tier
    ]
    tried = tried_dates(connection)
    pending = []
    for candidate in candidates:
        remaining = [day for day in candidate["missingDates"] if day not in tried.get(candidate["cardId"], set())]
        if remaining:
            pending.append({**candidate, "missingDates": remaining})
    cycle_start = billing_cycle_start(today, cycle_day)
    cycle_used = requests_this_cycle(connection, cycle_start)
    allowance = max(0, min(max_requests, cycle_budget - cycle_used))
    if headroom is not None:
        allowance = min(allowance, max(0, headroom))
    in_grace = (today - cycle_start).days < max(0, cycle_grace_days)
    if in_grace:
        allowance = 0
    summary.update(
        {
            "candidates": len(candidates),
            "pending": len(pending),
            "pendingByTier": {
                str(tier): sum(1 for item in pending if item["tier"] == tier) for tier in (0, 1, 2)
            },
            "cycleStart": cycle_start.isoformat(),
            "cycleUsedBefore": cycle_used,
            "planHeadroom": headroom,
            "cycleGrace": in_grace,
            "allowance": allowance,
        }
    )
    if dry_run:
        return summary

    for candidate in pending[:allowance]:
        status = "ok"
        error_text = None
        written: set[str] = set()
        try:
            written = backfill_card(connection, candidate, today=today, fetch=fetch)
            if not written:
                status = "no_data"
        except sqlite3.OperationalError as exc:
            # A lock is ours, not the card's: leave it unrecorded so tomorrow retries.
            connection.rollback()
            summary["errors"] += 1
            summary["stoppedOn"] = str(exc)
            break
        except Exception as exc:  # noqa: BLE001 - one bad card must not stop the night
            connection.rollback()
            if _http_status(exc) in STOP_HTTP_STATUS_CODES:
                # The account, not the card: stop, and leave the card unrecorded.
                summary["errors"] += 1
                summary["stoppedOn"] = str(exc)[:200]
                break
            status = "error"
            error_text = str(exc)[:500]
            summary["errors"] += 1
        summary["requests"] += 1
        summary["datesWritten"] += len(written)
        attempted_at = datetime.now(timezone.utc).isoformat()
        requested = ",".join(candidate["missingDates"])
        connection.execute(
            f"""
            INSERT INTO {PROGRESS_TABLE}
                (card_id, gap_dates, attempted_at, status, dates_written, error_text)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            # `@attempted_at` keeps every request its own ledger row.
            (candidate["cardId"], f"{requested}@{attempted_at}", attempted_at, status, len(written), error_text),
        )
        if status != "error":
            for day in candidate["missingDates"]:
                connection.execute(
                    f"INSERT OR REPLACE INTO {DATES_TABLE} (card_id, price_date, status, attempted_at) VALUES (?, ?, ?, ?)",
                    (candidate["cardId"], day, "filled" if day in written else "no_data", attempted_at),
                )
        # History rows, ledger, and tried-days land together or not at all.
        connection.commit()
        if sleep_seconds:
            time.sleep(sleep_seconds)
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--database-path", required=True)
    parser.add_argument("--max-requests", type=int, required=True, help="Hard cap on Scrydex requests this run.")
    parser.add_argument("--cycle-budget", type=int, required=True, help="Cap on backfill requests per billing cycle.")
    parser.add_argument("--cycle-day", type=int, default=7, help="Day of month the Scrydex billing cycle starts.")
    parser.add_argument("--lookback-days", type=int, default=DEFAULT_LOOKBACK_DAYS)
    parser.add_argument("--max-tier", type=int, default=TIER_REST, help="0=owned/watched, 1=+graded, 2=all.")
    parser.add_argument("--dry-run", action="store_true", help="Report what would be fetched; no Scrydex calls.")
    parser.add_argument("--plan-credits", type=int, default=DEFAULT_PLAN_CREDITS, help="Scrydex credits per billing cycle (all use).")
    parser.add_argument("--sync-reserve-per-day", type=int, default=DEFAULT_SYNC_RESERVE_PER_DAY)
    parser.add_argument("--plan-safety-credits", type=int, default=DEFAULT_PLAN_SAFETY_CREDITS)
    parser.add_argument("--bonus-credits", type=int, default=0, help="One-off credits Scrydex granted for ONE cycle.")
    parser.add_argument(
        "--bonus-cycle-start",
        default="",
        help="The cycle (YYYY-MM-DD start) the bonus belongs to; any other cycle ignores it.",
    )
    parser.add_argument("--cycle-grace-days", type=int, default=DEFAULT_CYCLE_GRACE_DAYS)
    parser.add_argument("--audit-db-path", default=None, help="Scrydex request audit DB (default: the adapter's).")
    args = parser.parse_args(argv)

    today = datetime.now(timezone.utc).date()
    cycle_start = billing_cycle_start(today, args.cycle_day)
    if args.audit_db_path:
        audit_path = Path(args.audit_db_path)
    else:
        from scrydex_adapter import _default_scrydex_audit_db_path

        audit_path = _default_scrydex_audit_db_path()
    headroom = plan_headroom(
        used=plan_credits_used_this_cycle(audit_path, cycle_start),
        today=today,
        cycle_start=cycle_start,
        cycle_end=next_cycle_start(cycle_start, args.cycle_day),
        # A bonus counts only in the cycle it was granted for, so a stale
        # setting can never inflate a later month.
        plan_credits=args.plan_credits
        + (max(0, args.bonus_credits) if args.bonus_cycle_start == cycle_start.isoformat() else 0),
        reserve_per_day=args.sync_reserve_per_day,
        safety_credits=args.plan_safety_credits,
    )
    connection = connect(Path(args.database_path), timeout_seconds=30.0, busy_timeout_ms=30_000)
    try:
        summary = run_backfill(
            connection,
            today=today,
            headroom=headroom,
            cycle_grace_days=args.cycle_grace_days,
            lookback_days=args.lookback_days,
            max_requests=max(0, args.max_requests),
            cycle_budget=max(0, args.cycle_budget),
            cycle_day=args.cycle_day,
            max_tier=args.max_tier,
            dry_run=args.dry_run,
        )
    finally:
        connection.close()
    print(json.dumps({"event": "scrydex_history_backfill", **summary}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
