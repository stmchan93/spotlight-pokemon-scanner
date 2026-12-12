"""Show "doors open" push: one push per (show, viewer), ever, on the show's
first day once its doors open.

- Shows: ``spotlight_events.load_events()`` (the file + /admin/events overrides,
  the same list ``GET /api/v1/events`` serves).
- Recipients: anyone with an ``event_presence`` row for the show in Supabase
  (written by the app's ``touch_event_presence`` RPC on the show page), read
  with the service-role key. Its ``user_id`` is the Supabase auth uid, the same
  id the backend stores as ``owner_user_id`` (JWT ``sub``).
- Window: ``startDate`` in the show's timezone, ``openTime`` (default 10:00) up
  to ``closeTime`` (default 18:00), and outside the recipient's quiet hours.
- Prefs: ``user_notification_prefs.show_alerts_enabled`` (absent row = ON).
- Once ever: the ``show_doors_pushes`` row (UNIQUE event + owner) is committed
  before sending, so a crash or rerun loses a push rather than doubling it.
- The push also writes a ``market_alert_pushes`` row for the owner's local day
  (when that slot is free), so market_alerts' one-push-per-day limiter treats
  the day as used. It never waits on that limiter.

Runs from run_market_alerts_vm.sh (hourly at :03), before market alerts.
Dark unless ``SHOW_DOORS_PUSH_ENABLED`` is truthy.
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import uuid
from dataclasses import dataclass
from datetime import datetime, time, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping, Sequence
from urllib.parse import quote
from zoneinfo import ZoneInfo

BACKEND_ROOT = Path(__file__).resolve().parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import expo_push  # noqa: E402
import market_alerts  # noqa: E402

ENABLED_ENV = "SHOW_DOORS_PUSH_ENABLED"
DEFAULT_OPEN = time(10, 0)
DEFAULT_CLOSE = time(18, 0)
KIND = "show_doors_open"
DATA_TYPE = "show_doors_open"
PRESENCE_PAGE_SIZE = 1000

Sender = Callable[[Sequence[expo_push.PushMessage]], expo_push.PushResult]
# event id -> Supabase user ids that viewed the show page.
ViewersFn = Callable[[str], Iterable[str]]
EventsFn = Callable[[], Sequence[Mapping[str, Any]]]


def is_enabled(environ: Mapping[str, str] | None = None) -> bool:
    value = (environ if environ is not None else os.environ).get(ENABLED_ENV, "")
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


# --- schema --------------------------------------------------------------------


def ensure_schema(connection: sqlite3.Connection) -> None:
    market_alerts._add_column(
        connection, "user_notification_prefs", "show_alerts_enabled", "INTEGER NOT NULL DEFAULT 1"
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS show_doors_pushes (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL,
            owner_user_id TEXT NOT NULL,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            created_at TEXT NOT NULL,
            push_tickets_json TEXT
        )
        """
    )
    connection.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS idx_show_doors_pushes_event_owner
        ON show_doors_pushes (event_id, owner_user_id)
        """
    )
    connection.commit()


# --- pure rules ------------------------------------------------------------------


def _parse_time(value: Any, default: time) -> time:
    try:
        hour, minute = str(value).split(":")
        return time(int(hour), int(minute))
    except (TypeError, ValueError):
        return default


def doors_open_now(event: Mapping[str, Any], now_utc: datetime) -> bool:
    """First day, in the show's own timezone, between open and close."""
    moment = now_utc if now_utc.tzinfo else now_utc.replace(tzinfo=timezone.utc)
    local = moment.astimezone(ZoneInfo(str(event["timezone"])))
    if local.date().isoformat() != str(event.get("startDate")):
        return False
    opens = _parse_time(event.get("openTime"), DEFAULT_OPEN)
    closes = _parse_time(event.get("closeTime"), DEFAULT_CLOSE)
    return opens <= local.time().replace(tzinfo=None) < closes


def _clock(value: str) -> str:
    """'10:00' -> '10AM', '10:30' -> '10:30AM', '17:00' -> '5PM'."""
    moment = _parse_time(value, DEFAULT_OPEN)
    suffix = "AM" if moment.hour < 12 else "PM"
    hour = moment.hour % 12 or 12
    return f"{hour}{suffix}" if moment.minute == 0 else f"{hour}:{moment.minute:02d}{suffix}"


def event_name(event: Mapping[str, Any]) -> str:
    return str(event.get("shortTitle") or event.get("title") or event.get("id"))


@dataclass(frozen=True)
class DoorsPush:
    title: str
    body: str
    data: dict[str, Any]


def build_push(event: Mapping[str, Any]) -> DoorsPush:
    opens, closes = event.get("openTime"), event.get("closeTime")
    hours = f" · {_clock(opens)}–{_clock(closes)}" if opens and closes else ""
    event_id = str(event["id"])
    return DoorsPush(
        title=f"{event_name(event)} is live",
        body=f"Doors are open{hours}. Tap for the table map and show feed.",
        data={"type": DATA_TYPE, "url": f"/events/{quote(event_id, safe='')}", "eventId": event_id},
    )


# --- reads ---------------------------------------------------------------------------


def supabase_viewers(event_id: str) -> list[str]:
    """Every user with an event_presence row for this show (service role)."""
    import booth_admin  # local: only the live path needs Supabase

    ids: list[str] = []
    offset = 0
    while True:
        rows = booth_admin._rest(
            "GET",
            f"event_presence?select=user_id&event_id=eq.{quote(event_id, safe='')}"
            f"&order=user_id&limit={PRESENCE_PAGE_SIZE}&offset={offset}",
        ) or []
        ids.extend(str(row["user_id"]) for row in rows if row.get("user_id"))
        if len(rows) < PRESENCE_PAGE_SIZE:
            return ids
        offset += PRESENCE_PAGE_SIZE


def _show_alerts_enabled(connection: sqlite3.Connection, owner: str) -> bool:
    if "show_alerts_enabled" not in market_alerts._columns(connection, "user_notification_prefs"):
        return True
    row = connection.execute(
        "SELECT show_alerts_enabled FROM user_notification_prefs WHERE owner_user_id = ? LIMIT 1", (owner,)
    ).fetchone()
    return row is None or row[0] is None or bool(row[0])


def _already_sent(connection: sqlite3.Connection, event_id: str, owner: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM show_doors_pushes WHERE event_id = ? AND owner_user_id = ? LIMIT 1", (event_id, owner)
    ).fetchone() is not None


# --- claim + send ----------------------------------------------------------------------


def _claim(
    connection: sqlite3.Connection,
    event_id: str,
    owner: str,
    push: DoorsPush,
    *,
    local_date: str,
    zone: str,
    now_utc: datetime,
) -> str | None:
    """Commit the once-ever row FIRST; None when it already exists."""
    push_id = f"doors-{uuid.uuid4().hex}"
    stamp = now_utc.isoformat()
    cursor = connection.execute(
        """
        INSERT OR IGNORE INTO show_doors_pushes (id, event_id, owner_user_id, title, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (push_id, event_id, owner, push.title, push.body, stamp),
    )
    if int(cursor.rowcount or 0) != 1:
        connection.commit()
        return None
    # Use the owner's market-alert day slot if free; if a market push already
    # went out today this is a no-op and the doors push still sends.
    if market_alerts._table_exists(connection, "market_alert_pushes"):
        connection.execute(
            """
            INSERT OR IGNORE INTO market_alert_pushes
                (id, owner_user_id, kind, local_date, dedupe_key, timezone, title, body,
                 payload_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"mkt-{uuid.uuid4().hex}", owner, KIND, local_date, f"day:{local_date}", zone,
                push.title, push.body, json.dumps({"data": push.data}), stamp,
            ),
        )
    connection.commit()
    return push_id


def run_show_doors_push(
    connection: sqlite3.Connection,
    *,
    events_fn: EventsFn,
    viewers_fn: ViewersFn,
    now: datetime | None = None,
    sender: Sender | None = None,
    dry_run: bool = False,
    environ: Mapping[str, str] | None = None,
    force: bool = False,
    log: Callable[[str], None] = print,
) -> dict[str, Any]:
    now_utc = now or datetime.now(timezone.utc)
    if now_utc.tzinfo is None:
        now_utc = now_utc.replace(tzinfo=timezone.utc)
    summary: dict[str, Any] = {"events": [], "sent": 0, "planned": [], "skipped": {}}

    def _skip(reason: str, count: int = 1) -> None:
        summary["skipped"][reason] = summary["skipped"].get(reason, 0) + count

    if not force and not is_enabled(environ):
        _skip("disabled")
        return summary
    if not market_alerts._table_exists(connection, "user_push_tokens"):
        _skip("no_token_table")
        return summary
    if not dry_run:
        ensure_schema(connection)
    has_ledger = market_alerts._table_exists(connection, "show_doors_pushes")
    send = sender or (lambda messages: expo_push.send_messages(messages))

    revoke: list[str] = []
    for event in events_fn():
        if not doors_open_now(event, now_utc):
            continue
        event_id = str(event["id"])
        summary["events"].append(event_id)
        push = build_push(event)
        try:
            viewers = sorted({str(v) for v in viewers_fn(event_id) if str(v or "").strip()})
        except Exception as error:  # noqa: BLE001 - one show's read must not stop the rest
            summary.setdefault("errors", []).append(f"{event_id}: {type(error).__name__}: {error}")
            continue
        tokens_by_owner = market_alerts.live_tokens_by_owner(connection, viewers)
        for owner in viewers:
            if has_ledger and _already_sent(connection, event_id, owner):
                _skip("already_sent")
                continue
            device_rows = tokens_by_owner.get(owner) or []
            usable = [t for t, _ in device_rows if expo_push.is_expo_push_token(t)]
            if not usable:
                _skip("no_token")
                continue
            if not _show_alerts_enabled(connection, owner):
                _skip("pref_off")
                continue
            prefs = market_alerts.get_alert_prefs(connection, owner)
            zone = market_alerts.resolve_timezone(device_rows, prefs)
            local = market_alerts.local_now(now_utc, zone)
            if market_alerts.in_quiet_hours(local):
                _skip("quiet_hours")
                continue
            summary["planned"].append({"event": event_id, "owner": owner, "title": push.title, "body": push.body})
            if dry_run:
                log(f"[show-doors] dry run: {event_id} -> {owner} ({len(usable)} device(s)): {push.title} / {push.body}")
                continue
            push_id = _claim(
                connection, event_id, owner, push,
                local_date=local.date().isoformat(), zone=zone, now_utc=now_utc,
            )
            if push_id is None:
                _skip("already_sent")
                continue
            revoke.extend(t for t, _ in device_rows if not expo_push.is_expo_push_token(t))
            messages = [
                expo_push.PushMessage(
                    to=token, title=push.title, body=push.body, data=dict(push.data),
                    channel_id=market_alerts.MARKET_CHANNEL_ID, reference_id=push_id,
                )
                for token in usable
            ]
            try:
                result = send(messages)
            except Exception as error:  # noqa: BLE001 - never let one owner stop the run
                summary.setdefault("errors", []).append(f"{type(error).__name__}: {error}")
                continue
            tickets = {t.ticket_id: t.token for t in result.tickets if t.ok and t.ticket_id}
            if tickets:
                connection.execute(
                    "UPDATE show_doors_pushes SET push_tickets_json = ? WHERE id = ?", (json.dumps(tickets), push_id)
                )
                connection.commit()
            revoke.extend(result.tokens_to_revoke)
            summary["sent"] += 1
    if revoke and not dry_run:
        summary["tokensRevoked"] = market_alerts._revoke_tokens(connection, revoke, now_utc)
    return summary


# --- CLI (hourly, from run_market_alerts_vm.sh) -------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Show doors-open pushes (first day, at doors open)")
    parser.add_argument("--database-path", required=True)
    parser.add_argument("--dry-run", action="store_true", help="log who would get what; send and write nothing")
    parser.add_argument("--force", action="store_true", help=f"run even when {ENABLED_ENV} is off")
    parser.add_argument("--now", help="ISO timestamp override (testing)")
    args = parser.parse_args(argv)
    if not is_enabled() and not args.force:
        print(f"[show-doors] {ENABLED_ENV} is off; skipping")
        return 0
    import booth_admin
    import spotlight_events
    import spotlight_events_admin
    from catalog_tools import connect

    if not booth_admin.configured():
        print("[show-doors] disabled: missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY")
        return 0
    database_path = args.database_path
    spotlight_events.configure_admin(spotlight_events_admin.EventsAdmin(lambda: sqlite3.connect(database_path)))
    connection = connect(database_path, timeout_seconds=30.0)
    try:
        summary = run_show_doors_push(
            connection,
            events_fn=spotlight_events.load_events,
            viewers_fn=supabase_viewers,
            now=datetime.fromisoformat(args.now) if args.now else None,
            dry_run=args.dry_run,
            force=True,
        )
    finally:
        connection.close()
    print(
        f"[show-doors] events={summary['events']} sent={summary['sent']} skipped={summary['skipped']}"
        + (f" errors={summary['errors']}" if summary.get("errors") else "")
        + (" (dry run)" if args.dry_run else "")
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
