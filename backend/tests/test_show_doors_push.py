"""show_doors_push: the doors-open window, viewer-only recipients, prefs,
once-ever ledger, the kill switch, and the deep link. Fakes for Supabase
(viewers_fn) and Expo (sender); nothing reaches the network."""

from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import expo_push  # noqa: E402
import market_alerts as ma  # noqa: E402
import show_doors_push as sdp  # noqa: E402
from catalog_tools import apply_schema, connect  # noqa: E402
from server import _apply_watch_deal_radar_schema_patch  # noqa: E402

EVENT = {
    "id": "seattle-2026-12",
    "title": "Spotlight at Seattle",
    "shortTitle": "Seattle Card Show",
    "startDate": "2026-12-12",
    "endDate": "2026-12-13",
    "timezone": "America/Los_Angeles",
    "openTime": "10:00",
    "closeTime": "17:00",
}
# 2026-12-12 10:30 PST.
DOORS = datetime(2026, 12, 12, 18, 30, tzinfo=timezone.utc)
ON = {sdp.ENABLED_ENV: "1"}

TOKEN_A = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]"
TOKEN_B = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]"
TOKEN_C = "ExponentPushToken[cccccccccccccccccccccc]"


class FakeSender:
    def __init__(self) -> None:
        self.messages: list[expo_push.PushMessage] = []

    def __call__(self, messages):
        tickets = []
        for message in messages:
            self.messages.append(message)
            tickets.append(expo_push.PushTicket(
                token=message.to, status="ok", ticket_id=f"t-{len(self.messages)}",
                reference_id=message.reference_id,
            ))
        return expo_push.PushResult(sent=len(messages), tickets=tuple(tickets))


class WindowTests(unittest.TestCase):
    def at(self, iso: str, event=EVENT) -> bool:
        return sdp.doors_open_now(event, datetime.fromisoformat(iso))

    def test_before_open(self) -> None:
        self.assertFalse(self.at("2026-12-12T17:59:00+00:00"))  # 09:59 PST

    def test_after_open(self) -> None:
        self.assertTrue(self.at("2026-12-12T18:00:00+00:00"))  # 10:00 PST

    def test_after_close(self) -> None:
        self.assertFalse(self.at("2026-12-13T01:00:00+00:00"))  # 17:00 PST

    def test_wrong_day(self) -> None:
        self.assertFalse(self.at("2026-12-13T18:30:00+00:00"))  # day two
        self.assertFalse(self.at("2026-12-11T18:30:00+00:00"))

    def test_timezone(self) -> None:
        # 10:30 UTC on the 12th is 02:30 in LA but 12:30 in Paris.
        paris = {**EVENT, "timezone": "Europe/Paris"}
        self.assertTrue(self.at("2026-12-12T10:30:00+00:00", paris))
        self.assertFalse(self.at("2026-12-12T10:30:00+00:00"))
        # 23:30 UTC on the 11th is the 12th in Sydney, but before 10:00 there.
        sydney = {**EVENT, "timezone": "Australia/Sydney"}
        self.assertTrue(self.at("2026-12-11T23:30:00+00:00", sydney))  # 10:30 AEDT

    def test_default_hours(self) -> None:
        event = {**EVENT, "openTime": None, "closeTime": None}
        self.assertFalse(self.at("2026-12-12T17:30:00+00:00", event))  # 09:30
        self.assertTrue(self.at("2026-12-12T18:00:00+00:00", event))  # 10:00
        self.assertTrue(self.at("2026-12-13T01:30:00+00:00", event))  # 17:30
        self.assertFalse(self.at("2026-12-13T02:00:00+00:00", event))  # 18:00


class CopyTests(unittest.TestCase):
    def test_copy_and_deep_link(self) -> None:
        push = sdp.build_push(EVENT)
        self.assertEqual(push.title, "Seattle Card Show is live")
        self.assertEqual(push.body, "Doors are open · 10AM–5PM. Tap for the table map and show feed.")
        self.assertEqual(push.data["url"], "/events/seattle-2026-12")
        self.assertEqual(push.data["eventId"], "seattle-2026-12")
        self.assertEqual(push.data["type"], "show_doors_open")

    def test_hours_omitted_when_unknown(self) -> None:
        push = sdp.build_push({**EVENT, "openTime": None})
        self.assertEqual(push.body, "Doors are open. Tap for the table map and show feed.")

    def test_half_hours(self) -> None:
        push = sdp.build_push({**EVENT, "openTime": "10:30", "closeTime": "18:30"})
        self.assertIn("10:30AM–6:30PM", push.body)


class RunTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.connection = connect(Path(self.tempdir.name) / "doors.sqlite")
        self.addCleanup(self.connection.close)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        _apply_watch_deal_radar_schema_patch(self.connection)
        ma.ensure_schema(self.connection)
        self.connection.commit()
        self.sender = FakeSender()
        self.viewers = {EVENT["id"]: ["user-a", "user-b", "user-none"]}
        self.token("user-a", TOKEN_A)
        self.token("user-b", TOKEN_B)
        self.token("user-c", TOKEN_C)  # has a token, never viewed the show

    def token(self, owner: str, token: str, zone: str = "America/Los_Angeles") -> None:
        self.connection.execute(
            """
            INSERT INTO user_push_tokens
                (owner_user_id, expo_push_token, platform, created_at, last_seen_at, timezone)
            VALUES (?, ?, 'ios', '2026-12-01T00:00:00+00:00', '2026-12-01T00:00:00+00:00', ?)
            """,
            (owner, token, zone),
        )
        self.connection.commit()

    def run_job(self, now=DOORS, environ=ON, **kwargs):
        return sdp.run_show_doors_push(
            self.connection,
            events_fn=lambda: [EVENT],
            viewers_fn=lambda event_id: self.viewers.get(event_id, []),
            now=now, sender=self.sender, environ=environ, log=lambda _: None, **kwargs,
        )

    def recipients(self) -> set[str]:
        return {m.to for m in self.sender.messages}

    def test_viewers_only_and_no_token_skipped(self) -> None:
        summary = self.run_job()
        self.assertEqual(self.recipients(), {TOKEN_A, TOKEN_B})
        self.assertEqual(summary["sent"], 2)
        self.assertEqual(summary["skipped"].get("no_token"), 1)

    def test_pref_off_excluded(self) -> None:
        sdp.ensure_schema(self.connection)
        self.connection.execute(
            "INSERT INTO user_notification_prefs (owner_user_id, updated_at, show_alerts_enabled) VALUES ('user-b', 'x', 0)"
        )
        self.connection.commit()
        self.run_job()
        self.assertEqual(self.recipients(), {TOKEN_A})

    def test_other_prefs_off_do_not_block(self) -> None:
        sdp.ensure_schema(self.connection)
        self.connection.execute(
            "INSERT INTO user_notification_prefs (owner_user_id, updated_at, price_moves_enabled) VALUES ('user-b', 'x', 0)"
        )
        self.connection.commit()
        self.run_job()
        self.assertEqual(self.recipients(), {TOKEN_A, TOKEN_B})

    def test_rerun_sends_nothing(self) -> None:
        self.run_job()
        self.assertEqual(len(self.sender.messages), 2)
        summary = self.run_job(now=DOORS.replace(hour=20))
        self.assertEqual(len(self.sender.messages), 2)
        self.assertEqual(summary["sent"], 0)
        self.assertEqual(summary["skipped"].get("already_sent"), 2)

    def test_crash_mid_send_does_not_double_send(self) -> None:
        def boom(_messages):
            raise RuntimeError("network down")

        first = sdp.run_show_doors_push(
            self.connection, events_fn=lambda: [EVENT], viewers_fn=lambda _: ["user-a"],
            now=DOORS, sender=boom, environ=ON, log=lambda _: None,
        )
        self.assertEqual(first["sent"], 0)
        self.run_job()
        self.assertEqual(self.recipients(), {TOKEN_B})

    def test_flag_off_sends_nothing(self) -> None:
        summary = self.run_job(environ={})
        self.assertEqual(self.sender.messages, [])
        self.assertEqual(summary["skipped"], {"disabled": 1})

    def test_outside_window_sends_nothing(self) -> None:
        self.run_job(now=datetime(2026, 12, 13, 18, 30, tzinfo=timezone.utc))
        self.assertEqual(self.sender.messages, [])

    def test_quiet_hours_in_recipient_zone(self) -> None:
        # 10:30 in LA is 07:30 in Honolulu.
        self.connection.execute(
            "UPDATE user_push_tokens SET timezone = 'Pacific/Honolulu' WHERE owner_user_id = 'user-b'"
        )
        self.connection.commit()
        summary = self.run_job()
        self.assertEqual(self.recipients(), {TOKEN_A})
        self.assertEqual(summary["skipped"].get("quiet_hours"), 1)

    def test_payload_carries_deep_link(self) -> None:
        self.run_job()
        message = self.sender.messages[0]
        self.assertEqual(message.title, "Seattle Card Show is live")
        self.assertEqual(message.data["url"], "/events/seattle-2026-12")
        self.assertEqual(message.as_payload()["data"]["url"], "/events/seattle-2026-12")
        self.assertEqual(message.channel_id, ma.MARKET_CHANNEL_ID)

    def test_dry_run_writes_and_sends_nothing(self) -> None:
        lines: list[str] = []
        summary = sdp.run_show_doors_push(
            self.connection, events_fn=lambda: [EVENT],
            viewers_fn=lambda event_id: self.viewers.get(event_id, []),
            now=DOORS, sender=self.sender, environ=ON, dry_run=True, log=lines.append,
        )
        self.assertEqual(self.sender.messages, [])
        self.assertEqual(len(summary["planned"]), 2)
        self.assertEqual(len(lines), 2)
        self.assertIn("Seattle Card Show is live", lines[0])
        self.run_job()
        self.assertEqual(len(self.sender.messages), 2)

    def test_counts_as_the_days_market_push(self) -> None:
        self.run_job()
        kinds = ma._pushes_on(self.connection, "user-a", "2026-12-12")
        self.assertEqual(kinds, {sdp.KIND})

    def test_sends_even_when_market_push_already_went_out(self) -> None:
        self.connection.execute(
            """
            INSERT INTO market_alert_pushes
                (id, owner_user_id, kind, local_date, dedupe_key, timezone, title, body, created_at)
            VALUES ('m1', 'user-a', 'price_move', '2026-12-12', 'day:2026-12-12', 'America/Los_Angeles', 't', 'b', 'x')
            """
        )
        self.connection.commit()
        self.run_job()
        self.assertEqual(self.recipients(), {TOKEN_A, TOKEN_B})

    def test_viewer_read_failure_is_contained(self) -> None:
        def broken(_event_id):
            raise RuntimeError("supabase 500")

        summary = sdp.run_show_doors_push(
            self.connection, events_fn=lambda: [EVENT], viewers_fn=broken,
            now=DOORS, sender=self.sender, environ=ON, log=lambda _: None,
        )
        self.assertEqual(self.sender.messages, [])
        self.assertTrue(summary["errors"])


if __name__ == "__main__":
    unittest.main()
