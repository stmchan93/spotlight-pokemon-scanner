"""market_alerts: price-move thresholds, bundling, the per-card cooldown,
quiet-hours deferral, the monthly summary across timezones, owner scoping,
prefs, collection milestones, and deals routed through the same limiter.

Every push goes to a FAKE sender (or an injected fake Expo transport). Nothing
here reaches the network.
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import expo_push  # noqa: E402
import market_alerts as ma  # noqa: E402
import pro_entitlements as pro  # noqa: E402
from catalog_tools import apply_schema, connect, upsert_card, utc_now  # noqa: E402
from request_auth import RequestIdentity  # noqa: E402
from server import SpotlightScanService, _apply_watch_deal_radar_schema_patch  # noqa: E402

# Tuesday 2026-09-22 18:00 UTC = 11:00 in Los Angeles.
NOW = datetime(2026, 9, 22, 18, 0, tzinfo=timezone.utc)
TODAY = "2026-09-22"
YESTERDAY = "2026-09-21"

TOKEN_A = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]"
TOKEN_B = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]"


class FakeSender:
    def __init__(self) -> None:
        self.messages: list[expo_push.PushMessage] = []
        self._n = 0

    def __call__(self, messages):
        tickets = []
        for message in messages:
            self.messages.append(message)
            self._n += 1
            tickets.append(expo_push.PushTicket(
                token=message.to, status="ok", ticket_id=f"t-{self._n}", reference_id=message.reference_id,
            ))
        return expo_push.PushResult(sent=len(messages), tickets=tuple(tickets))


class MarketAlertsTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.connection = connect(Path(self.tempdir.name) / "alerts.sqlite")
        self.addCleanup(self.connection.close)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        _apply_watch_deal_radar_schema_patch(self.connection)
        ma.ensure_schema(self.connection)
        self.connection.commit()
        self.sender = FakeSender()
        self._entry = 0

    # --- fixtures -------------------------------------------------------------

    def card(self, card_id: str, name: str | None = None) -> None:
        upsert_card(
            self.connection, card_id=card_id, name=name or card_id.title(), set_name="Set",
            number="1/100", rarity="Rare", variant="Raw", language="English", game="pokemon",
            source_provider="scrydex", source_record_id=card_id, set_id="set1",
        )
        self.connection.execute(
            "UPDATE cards SET image_url = ? WHERE id = ?", (f"https://img.test/{card_id}.png", card_id)
        )
        self.connection.commit()

    def price(self, card_id: str, day: str, usd: float) -> None:
        self.connection.execute(
            """
            INSERT OR REPLACE INTO card_price_history_daily
                (card_id, provider, price_date, display_currency_code, main_raw_market_price,
                 main_raw_variant, updated_at)
            VALUES (?, 'tcgcsv', ?, 'USD', ?, 'Holofoil', ?)
            """,
            (card_id, day, usd, utc_now()),
        )
        self.connection.commit()

    def move(self, card_id: str, then: float, now: float, *, name: str | None = None,
             then_day: str = YESTERDAY, now_day: str = TODAY) -> None:
        self.card(card_id, name)
        self.price(card_id, then_day, then)
        self.price(card_id, now_day, now)

    def own(self, owner: str, card_id: str, qty: int = 1, grader: str | None = None) -> None:
        self._entry += 1
        self.connection.execute(
            """
            INSERT INTO deck_entries (id, owner_user_id, item_kind, card_id, grader, quantity,
                                      added_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (f"e{self._entry}", owner, "slab" if grader else "raw", card_id, grader, qty,
             utc_now(), utc_now()),
        )
        self.connection.commit()

    def watch(self, owner: str, card_id: str) -> None:
        self.connection.execute(
            "INSERT OR REPLACE INTO card_favorites (owner_user_id, card_id, created_at) VALUES (?, ?, ?)",
            (owner, card_id, utc_now()),
        )
        self.connection.commit()

    def token(self, owner: str, token: str = TOKEN_A, tz: str | None = "America/Los_Angeles") -> None:
        self.connection.execute(
            """
            INSERT INTO user_push_tokens (owner_user_id, expo_push_token, created_at, last_seen_at, timezone)
            VALUES (?, ?, ?, ?, ?)
            """,
            (owner, token, utc_now(), utc_now(), tz),
        )
        self.connection.commit()

    def deal(self, owner: str, card_id: str, *, alert_id: str = "deal-1", pct: float = 18.0,
             created_at: datetime = NOW - timedelta(hours=1)) -> None:
        self.connection.execute(
            """
            INSERT INTO deal_alerts (id, owner_user_id, card_id, listing_id, kind, total_cents,
                                     baseline_cents, discount_pct, created_at)
            VALUES (?, ?, ?, ?, 'under_added', 4100, 5000, ?, ?)
            """,
            (alert_id, owner, card_id, f"listing-{alert_id}", pct, created_at.isoformat()),
        )
        self.connection.commit()

    def run_job(self, now: datetime = NOW, **kwargs):
        kwargs.setdefault("sender", self.sender)
        kwargs.setdefault("check_receipts", False)
        return ma.run_market_alerts(self.connection, now=now, **kwargs)

    def ledger(self, owner: str | None = None) -> list:
        query = "SELECT * FROM market_alert_pushes"
        params: tuple = ()
        if owner:
            query += " WHERE owner_user_id = ?"
            params = (owner,)
        return self.connection.execute(query + " ORDER BY created_at", params).fetchall()


class ThresholdTests(unittest.TestCase):
    def test_move_needs_ten_percent_and_five_dollars(self) -> None:
        self.assertAlmostEqual(ma.move_pct(56.0, 50.0), 12.0)
        self.assertIsNone(ma.move_pct(28.0, 25.0))  # 12% but only $3
        self.assertIsNone(ma.move_pct(216.0, 200.0))  # $16 but only 8%
        self.assertAlmostEqual(ma.move_pct(85.0, 100.0), -15.0)  # drops count too
        self.assertIsNone(ma.move_pct(10.0, None))

    def test_cooldown_three_days_unless_another_ten_percent(self) -> None:
        state = ma.CardAlertState(NOW - timedelta(days=1), 115.0)
        self.assertFalse(ma.cooldown_allows(state, 120.0, NOW))
        self.assertTrue(ma.cooldown_allows(state, 127.0, NOW))  # +10.4% since the alert
        self.assertTrue(ma.cooldown_allows(state, 103.0, NOW))  # -10.4% since the alert
        old = ma.CardAlertState(NOW - timedelta(days=3), 115.0)
        self.assertTrue(ma.cooldown_allows(old, 116.0, NOW))
        self.assertTrue(ma.cooldown_allows(None, 1.0, NOW))

    def test_quiet_hours_and_weekly_window(self) -> None:
        la = "America/Los_Angeles"
        self.assertTrue(ma.in_quiet_hours(ma.local_now(datetime(2026, 9, 23, 4, 0, tzinfo=timezone.utc), la)))  # 21:00
        self.assertTrue(ma.in_quiet_hours(ma.local_now(datetime(2026, 9, 22, 15, 59, tzinfo=timezone.utc), la)))  # 08:59
        self.assertFalse(ma.in_quiet_hours(ma.local_now(datetime(2026, 9, 22, 16, 0, tzinfo=timezone.utc), la)))  # 09:00
        self.assertTrue(ma.weekly_due(ma.local_now(datetime(2026, 10, 2, 0, 0, tzinfo=timezone.utc), la)))  # Oct 1 17:00
        self.assertFalse(ma.weekly_due(ma.local_now(datetime(2026, 10, 1, 23, 59, tzinfo=timezone.utc), la)))  # 16:59
        self.assertFalse(ma.weekly_due(ma.local_now(datetime(2026, 10, 2, 4, 0, tzinfo=timezone.utc), la)))  # 21:00
        # Monthly, not weekly: a Sunday that isn't the 1st never sends.
        self.assertFalse(ma.weekly_due(ma.local_now(datetime(2026, 9, 28, 0, 0, tzinfo=timezone.utc), la)))  # Sun 17:00

    def test_monthly_window_is_the_previous_month(self) -> None:
        self.assertEqual(ma.summary_window_days(date(2026, 10, 1)), 30)  # back to Sep 1
        self.assertEqual(ma.summary_window_days(date(2026, 3, 1)), 28)  # back to Feb 1
        self.assertEqual(ma.summary_month_name(date(2026, 10, 1)), "September")
        self.assertEqual(ma.summary_month_name(date(2027, 1, 1)), "December")

    def test_invalid_timezone_falls_back_to_los_angeles(self) -> None:
        self.assertIsNone(ma.normalize_timezone("Mars/Olympus"))
        self.assertEqual(ma.resolve_timezone([("t", "Mars/Olympus")], {"timezone": None}), ma.DEFAULT_TIMEZONE)
        self.assertEqual(ma.resolve_timezone([("t", None)], {"timezone": "Asia/Tokyo"}), "Asia/Tokyo")
        self.assertEqual(ma.resolve_timezone([("t", "Europe/London")], {"timezone": "Asia/Tokyo"}), "Europe/London")


class PriceMoveTests(MarketAlertsTestCase):
    def test_single_move_opens_the_card(self) -> None:
        self.move("latios", 75.0, 84.0, name="Latios ☆")
        self.watch("u1", "latios")
        self.token("u1")
        summary = self.run_job()
        self.assertEqual(summary["sent"], 1)
        (message,) = self.sender.messages
        self.assertIn("Latios ☆", message.title)
        self.assertIn("now at $84", message.body)
        # The card's art rides along as the push image.
        self.assertEqual(message.image_url, "https://img.test/latios.png")
        self.assertEqual(message.data["url"], "/cards/latios")
        self.assertEqual(message.data["type"], ma.DATA_TYPE_PRICE_MOVE)
        self.assertNotIn("alertId", message.data)  # not a deal_alerts row
        self.assertEqual(message.channel_id, ma.MARKET_CHANNEL_ID)

    def test_small_or_cheap_moves_send_nothing(self) -> None:
        self.move("cheap", 25.0, 28.0)  # 12%, $3
        self.move("slow", 200.0, 216.0)  # 8%, $16
        for card in ("cheap", "slow"):
            self.watch("u1", card)
        self.token("u1")
        self.assertEqual(self.run_job()["sent"], 0)
        self.assertEqual(self.ledger(), [])

    def test_several_moves_bundle_into_one_push(self) -> None:
        self.move("latios", 75.0, 84.0, name="Latios ☆")
        self.move("mew", 100.0, 130.0, name="Mew")
        self.move("eevee", 60.0, 57.0, name="Eevee")  # -5%: below the bar
        self.own("u1", "mew")
        self.watch("u1", "latios")
        self.watch("u1", "eevee")
        self.token("u1")
        self.run_job()
        (message,) = self.sender.messages
        self.assertIn("2", message.title)
        # Named card = the biggest dollar move (Mew +$30 over Latios +$9).
        self.assertIn("Mew", message.body)
        self.assertIn("$30", message.body)
        self.assertEqual(message.data["url"], "/")  # something owned -> Collection
        self.assertEqual(set(message.data["cardIds"]), {"latios", "mew"})
        self.assertEqual(message.data["direction"], "up")

    def test_watch_only_bundle_opens_the_wishlist(self) -> None:
        self.move("a", 50.0, 60.0)
        self.move("b", 50.0, 70.0)
        self.watch("u1", "a")
        self.watch("u1", "b")
        self.token("u1")
        self.run_job()
        self.assertEqual(self.sender.messages[0].data["url"], "/wishlist")

    def test_graded_holdings_do_not_trigger_raw_moves(self) -> None:
        self.move("mew", 100.0, 130.0)
        self.own("u1", "mew", grader="PSA")
        self.token("u1")
        self.assertEqual(self.run_job()["sent"], 0)

    def test_card_moves_are_capped_at_one_push_a_week(self) -> None:
        self.move("mew", 100.0, 130.0)
        self.own("u1", "mew")
        self.token("u1")
        self.run_job()
        self.move("lugia", 100.0, 150.0)
        self.own("u1", "lugia")
        self.run_job(NOW + timedelta(hours=3))
        self.assertEqual(len(self.sender.messages), 1)
        # The next day would have been a new push under the daily cap; the
        # weekly card-move cap holds it (lugia is still the latest move).
        self.run_job(NOW + timedelta(days=1))
        self.assertEqual(len(self.sender.messages), 1)
        self.assertTrue(ma.price_move_pushed_recently(self.connection, "u1", (NOW + timedelta(days=6)).date()))
        self.assertFalse(ma.price_move_pushed_recently(self.connection, "u1", (NOW + timedelta(days=8)).date()))

    # Drops push under the same rules as rises (owner, 2026-11-29).

    def test_a_qualifying_drop_sends(self) -> None:
        self.move("eevee", 60.0, 40.0, name="Eevee")  # -33%, -$20
        self.own("u1", "eevee")
        self.token("u1")
        self.assertEqual(self.run_job()["sent"], 1)
        (message,) = self.sender.messages
        self.assertIn("Eevee", message.title)
        self.assertIn("now at $40", message.body)
        self.assertNotIn("Up ", message.body)
        self.assertNotIn("up ", message.title)
        self.assertTrue("down" in (message.title + message.body).lower())
        self.assertNotIn("\u00a5", message.title + message.body)
        self.assertEqual(message.data["type"], ma.DATA_TYPE_PRICE_MOVE)
        self.assertEqual(message.data["cardIds"], ["eevee"])
        self.assertEqual(message.data["direction"], "down")
        self.assertEqual(message.data["url"], "/cards/eevee")
        row = self.connection.execute(
            "SELECT last_price_usd FROM market_alert_card_state WHERE card_id = 'eevee'"
        ).fetchone()
        self.assertEqual(row[0], 40.0)

    def test_drop_copy_mirrors_every_rise_wording(self) -> None:
        for owned in (True, False):
            for day in range(8):  # the seed rotates through every wording
                move = ma.PriceMove("mew", "Mew", 82.0, 100.0, -18.0, owned)
                plan = ma.build_price_move_push([move], seed=f"2026-12-0{day + 1}")
                text = f"{plan.title} {plan.body}"
                self.assertNotRegex(text, r"(?<!Heads )\b[Uu]p\b")
                self.assertRegex(text, r"[Dd]own|cheaper|dip|slipped|cooled|dropping")
                self.assertTrue("$18" in text or "18%" in text)
                self.assertIn("now at $82", plan.body.lower())
                self.assertNotIn("-", text)

    def test_a_drop_below_threshold_sends_nothing(self) -> None:
        self.move("eevee", 60.0, 55.0, name="Eevee")  # -8%, -$5
        self.move("pichu", 30.0, 26.0, name="Pichu")  # -13%, but only -$4
        self.own("u1", "eevee")
        self.own("u1", "pichu")
        self.token("u1")
        self.assertEqual(self.run_job()["sent"], 0)
        self.assertEqual(self.ledger(), [])

    def test_drop_cooldown_and_rearm_work_downward(self) -> None:
        # Pushed at $100 yesterday; today 115 -> 95 is -17% day-over-day but only
        # -5% vs the last pushed price: the 3-day cooldown holds it.
        self.move("mew", 115.0, 95.0)
        self.own("u1", "mew")
        self.token("u1")
        self.connection.execute(
            "INSERT INTO market_alert_card_state (owner_user_id, card_id, last_alerted_at, last_price_usd) "
            "VALUES ('u1', 'mew', ?, 100.0)",
            ((NOW - timedelta(days=1)).isoformat(),),
        )
        self.connection.commit()
        self.assertEqual(self.run_job()["sent"], 0)
        # Down another >= 10% since that push re-arms it inside the cooldown.
        self.price("mew", TODAY, 88.0)  # -23% day-over-day, -12% vs $100
        self.assertEqual(self.run_job()["sent"], 1)
        self.assertEqual(self.sender.messages[0].data["direction"], "down")

    def test_weekly_cap_is_shared_by_rises_and_drops(self) -> None:
        self.move("mew", 100.0, 130.0)
        self.own("u1", "mew")
        self.token("u1")
        self.run_job()
        self.assertEqual(len(self.sender.messages), 1)
        # Two days later a different card drops hard: same one-a-week budget.
        later = NOW + timedelta(days=2)
        later_day = later.date().isoformat()
        self.move("eevee", 60.0, 30.0, then_day=(later - timedelta(days=1)).date().isoformat(), now_day=later_day)
        self.own("u1", "eevee")
        self.run_job(later)
        self.assertEqual(len(self.sender.messages), 1)

    def test_a_drop_first_blocks_a_later_rise_for_the_week(self) -> None:
        self.move("eevee", 60.0, 40.0)
        self.own("u1", "eevee")
        self.token("u1")
        self.run_job()
        self.assertEqual(self.sender.messages[0].data["direction"], "down")
        later = NOW + timedelta(days=3)
        self.move("mew", 100.0, 150.0, then_day=(later - timedelta(days=1)).date().isoformat(),
                  now_day=later.date().isoformat())
        self.own("u1", "mew")
        self.run_job(later)
        self.assertEqual(len(self.sender.messages), 1)

    def test_drops_respect_the_price_moves_pref(self) -> None:
        self.move("eevee", 60.0, 40.0)
        self.own("u1", "eevee")
        self.token("u1")
        ma.set_alert_prefs(self.connection, "u1", {"priceMovesEnabled": False})
        self.assertEqual(self.run_job()["sent"], 0)

    def test_mixed_directions_list_the_biggest_moves_with_arrows(self) -> None:
        self.move("charizard", 100.0, 118.0, name="Charizard ex")  # +18%
        self.move("gengar", 50.0, 44.0, name="Gengar")  # -12%
        self.move("mew", 200.0, 150.0, name="Mew")  # -25%
        self.move("pika", 40.0, 46.0, name="Pikachu")  # +15%
        for card in ("charizard", "gengar", "mew", "pika"):
            self.own("u1", card)
        self.token("u1")
        self.run_job()
        (message,) = self.sender.messages
        self.assertEqual(message.title, "4 of your cards moved today \U0001F4CA")
        # Ranked by |%|: Mew -25, Charizard +18, Pikachu +15 (Gengar -12 folds into "more").
        self.assertEqual(message.body, "Mew \u25BC 25% \u00B7 Charizard ex \u25B2 18% \u00B7 Pikachu \u25B2 15% + 1 more")
        self.assertEqual(message.data["direction"], "mixed")
        self.assertEqual(message.data["cardIds"], ["mew", "charizard", "pika", "gengar"])
        self.assertEqual(message.data["url"], "/")
        # Image = the biggest dollar mover either way (Mew, -$50).
        self.assertEqual(message.image_url, "https://img.test/mew.png")

    def test_two_card_mixed_copy(self) -> None:
        moves = [
            ma.PriceMove("gengar", "Gengar", 44.0, 50.0, -12.0, False),
            ma.PriceMove("charizard", "Charizard ex", 118.0, 100.0, 18.0, False),
        ]
        plan = ma.build_price_move_push(moves)
        self.assertEqual(plan.title, "2 cards you're watching moved today \U0001F440")
        self.assertEqual(plan.body, "Charizard ex \u25B2 18% \u00B7 Gengar \u25BC 12%")
        self.assertEqual(plan.data["url"], ma.WATCHLIST_DEEP_LINK)

    def test_all_drop_bundle_names_the_biggest_dollar_drop(self) -> None:
        moves = [
            ma.PriceMove("a", "Pichu", 20.0, 40.0, -50.0, True),  # -$20, biggest %
            ma.PriceMove("b", "Lugia", 340.0, 400.0, -15.0, True),  # -$60, biggest $
        ]
        plan = ma.build_price_move_push(moves)
        self.assertIn("2", plan.title)
        self.assertIn("Lugia", plan.body)
        self.assertIn("down $60", plan.body)
        self.assertEqual(plan.data["direction"], "down")
        self.assertEqual(plan.data["cardIds"], ["a", "b"])  # ranked by |%|

    def test_same_card_waits_three_days_unless_it_moves_another_ten_percent(self) -> None:
        self.move("mew", 104.0, 116.0)  # +11.5% today, but only +0.9% vs the last alert
        self.own("u1", "mew")
        self.token("u1")
        self.connection.execute(
            "INSERT INTO market_alert_card_state (owner_user_id, card_id, last_alerted_at, last_price_usd) "
            "VALUES ('u1', 'mew', ?, 115.0)",
            ((NOW - timedelta(days=1)).isoformat(),),
        )
        self.connection.commit()
        self.assertEqual(self.run_job()["sent"], 0)
        self.connection.execute(
            "UPDATE market_alert_card_state SET last_alerted_at = ?",
            ((NOW - timedelta(days=3)).isoformat(),),
        )
        self.connection.commit()
        self.assertEqual(self.run_job()["sent"], 1)
        row = self.connection.execute(
            "SELECT last_price_usd, last_alerted_at FROM market_alert_card_state WHERE card_id = 'mew'"
        ).fetchone()
        self.assertEqual(row[0], 116.0)
        self.assertEqual(row[1], NOW.isoformat())

    def test_quiet_hours_defer_to_nine_am_instead_of_dropping(self) -> None:
        self.move("mew", 100.0, 130.0)
        self.own("u1", "mew")
        self.token("u1")
        late = datetime(2026, 9, 23, 5, 0, tzinfo=timezone.utc)  # 22:00 LA
        summary = self.run_job(late)
        self.assertEqual(summary["sent"], 0)
        self.assertEqual(summary["skipped"].get("quiet_hours"), 1)
        self.assertEqual(self.ledger(), [])
        self.run_job(datetime(2026, 9, 23, 15, 3, tzinfo=timezone.utc))  # 08:03 LA
        self.assertEqual(self.sender.messages, [])
        self.run_job(datetime(2026, 9, 23, 16, 3, tzinfo=timezone.utc))  # 09:03 LA
        self.assertEqual(len(self.sender.messages), 1)

    def test_local_time_is_per_user(self) -> None:
        self.move("mew", 100.0, 130.0)
        self.own("la", "mew")
        self.own("tokyo", "mew")
        self.token("la", TOKEN_A, "America/Los_Angeles")
        self.token("tokyo", TOKEN_B, "Asia/Tokyo")
        self.run_job()  # 11:00 LA, 03:00 Tokyo
        self.assertEqual([m.to for m in self.sender.messages], [TOKEN_A])

    def test_prefs_off_sends_nothing(self) -> None:
        self.move("mew", 100.0, 130.0)
        self.own("u1", "mew")
        self.token("u1")
        ma.set_alert_prefs(self.connection, "u1", {"priceMovesEnabled": False})
        self.assertEqual(self.run_job()["sent"], 0)
        self.assertEqual(self.ledger(), [])

    def test_dry_run_sends_and_writes_nothing(self) -> None:
        self.move("mew", 100.0, 130.0)
        self.own("u1", "mew")
        self.token("u1")
        summary = self.run_job(dry_run=True)
        self.assertEqual(len(summary["planned"]), 1)
        self.assertEqual(self.sender.messages, [])
        self.assertEqual(self.ledger(), [])


class TrialEndingTests(MarketAlertsTestCase):
    """NOW is Tue Sep 22, 11:00 in Los Angeles."""

    def trial(self, owner: str, ends_at: datetime, *events: str, period: str = "TRIAL") -> None:
        for index, event_type in enumerate(("INITIAL_PURCHASE", *events)):
            at = NOW - timedelta(days=5) + timedelta(hours=index)
            pro.apply_webhook(self.connection, {"event": {
                "id": f"{owner}-{index}", "type": event_type, "app_user_id": owner,
                "entitlement_ids": ["pro"], "product_id": "ekalight_pro_annual", "period_type": period,
                "event_timestamp_ms": int(at.timestamp() * 1000),
                "expiration_at_ms": int(ends_at.timestamp() * 1000),
            }})

    def test_reminds_once_two_days_before_and_opens_the_pro_screen(self) -> None:
        self.token("u1")
        self.trial("u1", NOW + timedelta(hours=47))
        self.run_job()
        self.run_job(NOW + timedelta(hours=1))
        self.assertEqual(len(self.sender.messages), 1)
        message = self.sender.messages[0]
        self.assertEqual(message.title, "Your free trial ends in 2 days")
        self.assertEqual(
            message.body, "Your paid plan starts Sep 24. Don't want it? Cancel at least 24 hours before."
        )
        self.assertEqual(message.data, {"type": "trial_ending", "url": "/pro"})

    def test_too_early_too_late_or_already_paid_sends_nothing(self) -> None:
        for owner, hours, period in (("early", 49, "TRIAL"), ("late", 23, "TRIAL"), ("paid", 47, "NORMAL")):
            self.token(owner, f"ExponentPushToken[{owner}]")
            self.trial(owner, NOW + timedelta(hours=hours), period=period)
        self.run_job()
        self.assertEqual(self.sender.messages, [])

    def test_a_cancelled_trial_is_silent_even_after_a_recheck_and_resuming_brings_it_back(self) -> None:
        self.token("u1")
        self.trial("u1", NOW + timedelta(hours=47), "CANCELLATION")
        self.connection.execute("UPDATE pro_entitlements SET last_event_type = 'RECHECK'")
        self.connection.commit()
        self.run_job()
        self.assertEqual(self.sender.messages, [])
        self.token("u2", TOKEN_B)
        self.trial("u2", NOW + timedelta(hours=47), "CANCELLATION", "UNCANCELLATION")
        self.run_job()
        self.assertEqual([m.to for m in self.sender.messages], [TOKEN_B])

    def test_lifetime_owner_gets_no_reminder(self) -> None:
        self.token("u1")
        self.trial("u1", NOW + timedelta(hours=47), "NON_RENEWING_PURCHASE")
        self.run_job()
        self.assertEqual(self.sender.messages, [])

    def test_quiet_hours_wait_until_morning_and_say_tomorrow(self) -> None:
        self.token("u1")
        # Ends Thu 14:00 local. Wed 01:00 is quiet hours; Wed 09:00 sends.
        ends_at = datetime(2026, 9, 24, 21, 0, tzinfo=timezone.utc)
        self.trial("u1", ends_at)
        self.run_job(datetime(2026, 9, 23, 8, 0, tzinfo=timezone.utc))
        self.assertEqual(self.sender.messages, [])
        self.run_job(datetime(2026, 9, 23, 16, 0, tzinfo=timezone.utc))
        self.assertEqual([m.title for m in self.sender.messages], ["Your free trial ends tomorrow"])

    def test_it_ignores_the_daily_cap_but_uses_up_the_day(self) -> None:
        self.token("u1")
        self.move("c1", 100.0, 150.0)
        self.own("u1", "c1")
        self.run_job()
        self.trial("u1", NOW + timedelta(hours=47))
        self.run_job(NOW + timedelta(hours=1))
        self.assertEqual([m.data["type"] for m in self.sender.messages], ["price_move", "trial_ending"])
        self.token("u2", TOKEN_B)
        self.own("u2", "c1")
        self.trial("u2", NOW + timedelta(hours=47))
        self.run_job(NOW + timedelta(hours=1))
        self.run_job(NOW + timedelta(hours=2))
        self.assertEqual([m.data["type"] for m in self.sender.messages if m.to == TOKEN_B], ["trial_ending"])


class OwnerScopingTests(MarketAlertsTestCase):
    def test_pushes_are_built_only_from_the_owners_own_cards(self) -> None:
        self.move("mew", 100.0, 130.0, name="Mew")
        self.own("bob", "mew")
        self.token("alice", TOKEN_A)
        self.token("bob", TOKEN_B)
        self.run_job()
        (message,) = self.sender.messages
        self.assertEqual(message.to, TOKEN_B)
        self.assertEqual([r["owner_user_id"] for r in self.ledger()], ["bob"])

    def test_prefs_are_per_owner_and_absent_row_is_all_on(self) -> None:
        self.assertEqual(
            ma.get_alert_prefs(self.connection, "alice"),
            {
                "priceMovesEnabled": True, "weeklySummaryEnabled": True, "dealAlertsEnabled": True,
                "milestoneAlertsEnabled": True, "targetHitsEnabled": True, "timezone": None,
            },
        )
        ma.set_alert_prefs(self.connection, "alice", {"weeklySummaryEnabled": False, "timezone": "Asia/Tokyo"})
        self.assertFalse(ma.get_alert_prefs(self.connection, "alice")["weeklySummaryEnabled"])
        self.assertTrue(ma.get_alert_prefs(self.connection, "bob")["weeklySummaryEnabled"])
        # Partial: untouched flags keep their values; deals shares the existing column.
        prefs = ma.set_alert_prefs(self.connection, "alice", {"dealAlertsEnabled": False})
        self.assertFalse(prefs["weeklySummaryEnabled"])
        self.assertFalse(prefs["dealAlertsEnabled"])
        self.assertEqual(prefs["timezone"], "Asia/Tokyo")
        row = self.connection.execute(
            "SELECT deal_alerts_enabled, target_hits_enabled FROM user_notification_prefs WHERE owner_user_id = 'alice'"
        ).fetchone()
        self.assertEqual(tuple(row), (0, 1))

    def test_prefs_validation(self) -> None:
        with self.assertRaises(ValueError):
            ma.set_alert_prefs(self.connection, "alice", {"priceMovesEnabled": "yes"})
        with self.assertRaises(ValueError):
            ma.set_alert_prefs(self.connection, "alice", {"timezone": "Mars/Olympus"})
        with self.assertRaises(ValueError):
            ma.set_alert_prefs(self.connection, "alice", ["nope"])  # type: ignore[arg-type]


class MonthlySummaryTests(MarketAlertsTestCase):
    # Oct 1 2026, 17:05 in Los Angeles = 2026-10-02 00:05 UTC; summarizes September.
    FIRST_LA_1705 = datetime(2026, 10, 2, 0, 5, tzinfo=timezone.utc)

    def setUp(self) -> None:
        super().setUp()
        self.move("mew", 100.0, 130.0, name="Mew", then_day="2026-08-31", now_day="2026-09-30")
        self.move("pika", 50.0, 45.0, name="Pikachu", then_day="2026-08-31", now_day="2026-09-30")
        # A flat yesterday so the summary run has no daily move to send instead.
        self.price("mew", "2026-09-29", 130.0)
        self.price("pika", "2026-09-29", 45.0)

    def test_first_of_month_five_pm_local_summary(self) -> None:
        self.own("u1", "mew", qty=2)
        self.own("u1", "pika")
        self.token("u1")
        self.run_job(self.FIRST_LA_1705)
        (message,) = self.sender.messages
        # +$60 (Mew x2) - $5 (Pikachu) on a $250 start.
        self.assertIn("September", message.title)
        self.assertIn("Your collection grew $55 (+22%)", message.body)
        self.assertIn("Mew", message.body)
        self.assertIn("+$60", message.body)
        self.assertEqual(message.data, {"type": ma.DATA_TYPE_WEEKLY_SUMMARY, "url": "/"})
        # Once per month: the next hourly run in the window sends nothing.
        self.run_job(self.FIRST_LA_1705 + timedelta(hours=1))
        self.assertEqual(len(self.sender.messages), 1)

    def test_schedule_follows_each_users_timezone(self) -> None:
        for owner, token, zone in (("la", TOKEN_A, "America/Los_Angeles"), ("ldn", TOKEN_B, "Europe/London")):
            self.own(owner, "mew")
            self.token(owner, token, zone)
        self.run_job(datetime(2026, 10, 1, 16, 5, tzinfo=timezone.utc))  # 17:05 London, 09:05 LA
        self.assertEqual([m.to for m in self.sender.messages], [TOKEN_B])
        self.run_job(datetime(2026, 10, 1, 23, 5, tzinfo=timezone.utc))  # 16:05 LA: not yet
        self.assertEqual(len(self.sender.messages), 1)
        self.run_job(self.FIRST_LA_1705)
        self.assertEqual([m.to for m in self.sender.messages], [TOKEN_B, TOKEN_A])

    def test_weekly_still_sends_after_that_days_push_but_nothing_follows_it(self) -> None:
        self.own("u1", "mew")
        self.token("u1")
        self.deal("u1", "mew", created_at=datetime(2026, 10, 1, 18, 0, tzinfo=timezone.utc))
        self.run_job(datetime(2026, 10, 1, 18, 5, tzinfo=timezone.utc))  # Oct 1 11:05 LA: the deal
        self.run_job(self.FIRST_LA_1705)
        self.assertEqual(
            [m.data["type"] for m in self.sender.messages],
            [expo_push.DATA_TYPE_DEAL_ALERT, ma.DATA_TYPE_WEEKLY_SUMMARY],
        )
        self.deal("u1", "mew", alert_id="deal-2", created_at=self.FIRST_LA_1705)
        self.run_job(self.FIRST_LA_1705 + timedelta(hours=1))
        self.assertEqual(len(self.sender.messages), 2)

    def test_a_down_month_sends_no_recap(self) -> None:
        self.own("u1", "mew")
        self.own("u1", "pika", qty=10)  # -$50 vs Mew's +$30: down $20
        self.token("u1")
        self.assertEqual(self.run_job(self.FIRST_LA_1705)["sent"], 0)

    def test_weekly_copy_without_a_start_value_or_dollar_mover(self) -> None:
        push = ma.build_weekly_push(ma.WeeklySummary(42.0, "c", "Charizard", 12.0), "September")
        self.assertIn("Your collection grew $42", push.body)
        self.assertNotIn("(+", push.body.split("grew")[1].split(".")[0])  # no start value, no %
        self.assertIn("Charizard", push.body)
        self.assertIn("+12%", push.body)
        # A flat month (rounds to $0) sends nothing either.
        self.assertIsNone(ma.build_weekly_push(ma.WeeklySummary(0.2, "c", "Charizard", 12.0, 100.0, 3.0), "September"))

    def test_weekly_off_or_no_holdings_sends_nothing(self) -> None:
        self.token("u1")
        self.assertEqual(self.run_job(self.FIRST_LA_1705)["sent"], 0)  # owns nothing
        self.own("u1", "mew")
        ma.set_alert_prefs(self.connection, "u1", {"weeklySummaryEnabled": False})
        self.assertEqual(self.run_job(self.FIRST_LA_1705)["sent"], 0)


class MilestoneTests(MarketAlertsTestCase):
    """The value comes from an injected provider (the server's 1W headline in
    production); these tests drive it directly."""

    def setUp(self) -> None:
        super().setUp()
        self.values: dict[str, float] = {}
        self.value_calls: list[str] = []

    def value(self, owner: str, zone: str) -> float | None:
        self.value_calls.append(owner)
        return self.values.get(owner)

    def run_job(self, now: datetime = NOW, **kwargs):
        kwargs.setdefault("collection_value", self.value)
        return super().run_job(now, **kwargs)

    def stored(self, owner: str) -> int | None:
        row = self.connection.execute(
            "SELECT milestone_usd FROM market_alert_milestones WHERE owner_user_id = ?", (owner,)
        ).fetchone()
        return None if row is None else int(row[0])

    def seed(self, owner: str, value: float, now: datetime = NOW - timedelta(days=1)) -> None:
        self.values[owner] = value
        self.run_job(now)

    def test_first_sight_seeds_without_pushing(self) -> None:
        self.token("u1")
        self.values["u1"] = 3_400.0
        self.assertEqual(self.run_job()["sent"], 0)
        self.assertEqual(self.stored("u1"), 2_500)
        self.assertEqual(self.ledger(), [])

    def test_crossing_fires_once(self) -> None:
        self.token("u1")
        self.seed("u1", 900.0)
        self.values["u1"] = 1_040.0
        self.run_job()
        (message,) = self.sender.messages
        self.assertIn("$1,000", message.title)
        self.assertEqual(message.body, "Your collection is now worth $1,040.00.")
        self.assertEqual(message.data["url"], "/")
        self.assertEqual(message.data["type"], ma.DATA_TYPE_MILESTONE)
        self.assertEqual(self.stored("u1"), 1_000)
        self.assertEqual([r["kind"] for r in self.ledger("u1")], [ma.KIND_MILESTONE])
        self.run_job(NOW + timedelta(days=1))
        self.assertEqual(len(self.sender.messages), 1)

    def test_body_names_the_all_collections_total(self) -> None:
        # The app shows one collection at a time; the headline sums them all.
        self.connection.executemany(
            "INSERT INTO collections (id, owner_user_id, name, hidden, created_at) VALUES (?, ?, ?, ?, '2026-01-01')",
            [("c1", "u1", "Main", 0), ("c2", "u1", "Newe", 0), ("c3", "u1", "Old", 1), ("c4", "u2", "Other", 0)],
        )
        self.token("u1")
        self.seed("u1", 3_800.0)
        self.values["u1"] = 5_886.33
        self.run_job()
        (message,) = self.sender.messages
        self.assertIn("$5,000", message.title)
        self.assertEqual(message.body, "All 2 of your collections together are now worth $5,886.33.")
        self.assertEqual(self.stored("u1"), 5_000)

    def test_recrossing_after_a_dip_does_nothing(self) -> None:
        self.token("u1")
        self.seed("u1", 900.0, NOW - timedelta(days=2))
        self.values["u1"] = 1_100.0
        self.run_job(NOW - timedelta(days=1))
        self.values["u1"] = 950.0
        self.run_job(NOW)
        self.values["u1"] = 1_200.0
        self.run_job(NOW + timedelta(days=1))
        self.assertEqual(len(self.sender.messages), 1)
        self.assertEqual(self.stored("u1"), 1_000)

    def test_multi_milestone_jump_celebrates_only_the_highest(self) -> None:
        self.token("u1")
        self.seed("u1", 120.0)
        self.values["u1"] = 5_300.0
        self.run_job()
        (message,) = self.sender.messages
        self.assertIn("$5,000", message.title)
        self.assertEqual(self.stored("u1"), 5_000)
        self.run_job(NOW + timedelta(days=1))
        self.assertEqual(len(self.sender.messages), 1)

    def test_quiet_hours_defer_instead_of_dropping(self) -> None:
        self.token("u1")
        self.seed("u1", 450.0)
        self.values["u1"] = 520.0
        late = datetime(2026, 9, 23, 5, 0, tzinfo=timezone.utc)  # 22:00 LA
        self.run_job(late)
        self.assertEqual(self.sender.messages, [])
        self.assertEqual(self.stored("u1"), 250)
        self.run_job(datetime(2026, 9, 23, 16, 3, tzinfo=timezone.utc))  # 09:03 LA
        (message,) = self.sender.messages
        self.assertIn("$500", message.title)

    def test_milestone_beats_price_moves_and_loses_to_deals(self) -> None:
        self.token("u1")
        self.seed("u1", 90.0)  # before the move exists, so the seed run sends nothing
        self.move("mew", 100.0, 130.0, name="Mew")
        self.own("u1", "mew")
        self.values["u1"] = 130.0
        self.deal("u1", "mew")
        self.run_job()
        self.assertEqual([m.data["type"] for m in self.sender.messages], [expo_push.DATA_TYPE_DEAL_ALERT])
        self.assertEqual(self.stored("u1"), 0)  # not celebrated; still pending
        # Next day: no deal, so the milestone wins over Mew's move.
        self.run_job(NOW + timedelta(days=1))
        self.assertEqual(
            [m.data["type"] for m in self.sender.messages],
            [expo_push.DATA_TYPE_DEAL_ALERT, ma.DATA_TYPE_MILESTONE],
        )
        self.assertEqual(self.stored("u1"), 100)

    def test_milestone_wins_over_a_same_day_price_move(self) -> None:
        self.token("u1")
        self.seed("u1", 90.0)  # before the move exists, so the seed run sends nothing
        self.move("mew", 100.0, 130.0, name="Mew")
        self.own("u1", "mew")
        self.values["u1"] = 130.0
        self.run_job()
        (message,) = self.sender.messages
        self.assertEqual(message.data["type"], ma.DATA_TYPE_MILESTONE)
        self.run_job(NOW + timedelta(hours=2))  # the daily cap holds the move back
        self.assertEqual(len(self.sender.messages), 1)

    def test_pref_off_suppresses_and_is_serialized(self) -> None:
        self.token("u1")
        self.seed("u1", 900.0)
        prefs = ma.set_alert_prefs(self.connection, "u1", {"milestoneAlertsEnabled": False})
        self.assertFalse(ma.public_prefs(prefs)["milestoneAlertsEnabled"])
        self.values["u1"] = 1_500.0
        self.assertEqual(self.run_job()["sent"], 0)
        self.assertEqual(self.stored("u1"), 500)

    def test_value_is_read_once_per_local_day(self) -> None:
        self.token("u1")
        self.values["u1"] = 300.0
        self.run_job()
        self.run_job(NOW + timedelta(hours=1))
        self.assertEqual(self.value_calls, ["u1"])
        self.run_job(NOW + timedelta(days=1))
        self.assertEqual(self.value_calls, ["u1", "u1"])

    def test_no_provider_means_no_milestone_lane(self) -> None:
        self.token("u1")
        self.values["u1"] = 5_000.0
        self.assertEqual(self.run_job(collection_value=None)["sent"], 0)
        self.assertEqual(self.value_calls, [])


class DealRoutingTests(MarketAlertsTestCase):
    def test_pending_deal_wins_the_day_over_price_moves(self) -> None:
        self.move("umbreon", 50.0, 70.0, name="Umbreon ex")
        self.watch("u1", "umbreon")
        self.token("u1")
        self.deal("u1", "umbreon")
        self.run_job()
        (message,) = self.sender.messages
        self.assertIn("Umbreon ex", message.title + message.body)
        self.assertIn("18% under market", message.body)
        self.assertEqual(message.data["alertId"], "deal-1")
        self.assertEqual(message.data["url"], "/wishlist")
        stamped = self.connection.execute("SELECT push_sent_at FROM deal_alerts WHERE id = 'deal-1'").fetchone()[0]
        self.assertIsNotNone(stamped)

    def test_deal_copy_names_the_number_it_is_under(self) -> None:
        self.card("umbreon", "Umbreon ex")
        self.token("u1")
        self.deal("u1", "umbreon")
        self.connection.execute("UPDATE deal_alerts SET baseline_source = 'added'")
        self.connection.commit()
        self.run_job(kinds=(ma.KIND_DEAL,))
        (message,) = self.sender.messages
        self.assertIn("18% below what you added it at", message.body)
        self.assertNotIn("under market", message.body)

    def test_recent_sales_baseline_says_recent_sales(self) -> None:
        self.card("umbreon", "Umbreon ex")
        self.token("u1")
        self.deal("u1", "umbreon")
        self.connection.execute("UPDATE deal_alerts SET baseline_source = 'sales'")
        self.connection.commit()
        self.run_job(kinds=(ma.KIND_DEAL,))
        (message,) = self.sender.messages
        self.assertIn("18% under recent sales", message.body)

    def test_expired_or_ended_deals_are_never_pushed(self) -> None:
        self.card("umbreon", "Umbreon ex")
        self.card("espeon", "Espeon ex")
        self.token("u1")
        self.deal("u1", "umbreon", alert_id="d1")
        self.deal("u1", "espeon", alert_id="d2")
        self.connection.execute(
            "UPDATE deal_alerts SET expired_at = ?, expired_reason = 'sold_out' WHERE id = 'd1'",
            (NOW.isoformat(),),
        )
        self.connection.execute(
            "UPDATE deal_alerts SET listing_ends_at = ? WHERE id = 'd2'",
            ((NOW - timedelta(minutes=1)).isoformat(),),
        )
        self.connection.commit()
        self.run_job(kinds=(ma.KIND_DEAL,))
        self.assertEqual(self.sender.messages, [])

    def test_deals_bundle_and_respect_quiet_hours(self) -> None:
        self.card("umbreon", "Umbreon ex")
        self.card("espeon", "Espeon ex")
        self.token("u1")
        late = datetime(2026, 9, 23, 5, 0, tzinfo=timezone.utc)  # 22:00 LA
        self.deal("u1", "umbreon", alert_id="d1", pct=18.0, created_at=late)
        self.deal("u1", "espeon", alert_id="d2", pct=25.0, created_at=late)
        self.run_job(late, kinds=(ma.KIND_DEAL,))
        self.assertEqual(self.sender.messages, [])
        pending = self.connection.execute("SELECT COUNT(*) FROM deal_alerts WHERE push_sent_at IS NULL").fetchone()[0]
        self.assertEqual(pending, 2)
        self.run_job(datetime(2026, 9, 23, 16, 3, tzinfo=timezone.utc))
        (message,) = self.sender.messages
        self.assertIn("Espeon ex", message.title + message.body)
        self.assertIn("25% under market", message.body)
        self.assertIn("Plus 1 more deal on your watchlist.", message.body)

    def test_deal_pushes_are_capped_at_three_a_week(self) -> None:
        self.token("u1")
        for day in range(5):
            card = f"c{day}"
            self.card(card, f"Card {day}")
            at = NOW + timedelta(days=day)
            self.deal("u1", card, alert_id=f"d{day}", created_at=at)
            self.run_job(at + timedelta(minutes=5), kinds=(ma.KIND_DEAL,))
        self.assertEqual(len(self.sender.messages), 3)
        # A week after the first push the budget frees up again.
        self.card("c7", "Card 7")
        self.deal("u1", "c7", alert_id="d7", created_at=NOW + timedelta(days=7))
        self.run_job(NOW + timedelta(days=7, minutes=5), kinds=(ma.KIND_DEAL,))
        self.assertEqual(len(self.sender.messages), 4)

    def test_deals_off_sends_nothing(self) -> None:
        self.card("umbreon")
        self.token("u1")
        self.deal("u1", "umbreon")
        ma.set_alert_prefs(self.connection, "u1", {"dealAlertsEnabled": False})
        self.assertEqual(self.run_job()["sent"], 0)

    def test_other_owners_deals_are_never_sent(self) -> None:
        self.card("umbreon")
        self.token("alice", TOKEN_A)
        self.deal("bob", "umbreon")
        self.assertEqual(self.run_job()["sent"], 0)


class ProPaywallAlertTests(MarketAlertsTestCase):
    """Ekalight Pro: with the pro_paywall_enabled flag ON, a free owner's watch pushes
    cover only their first 3 alert-enabled (targeted) watches and no eBay listing
    deals; owned cards are never gated. OFF = unchanged."""

    def setUp(self) -> None:
        super().setUp()
        import pro_entitlements

        self.pe = pro_entitlements
        pro_entitlements.ensure_schema(self.connection)
        for i, card in enumerate(("a1", "a2", "a3", "a4", "nt")):
            self.move(card, 50.0, 70.0, name=card.upper())
            self.watch("u1", card)
            self.connection.execute(
                "UPDATE card_favorites SET created_at = ?, target_price_cents = ? WHERE card_id = ?",
                (f"2026-09-0{i + 1}T00:00:00+00:00", None if card == "nt" else 1000, card),
            )
        self.move("owned", 50.0, 70.0, name="OWNED")
        self.own("u1", "owned")
        self.token("u1")
        pro_entitlements.record_purchase_capable(self.connection, "u1")
        self.connection.commit()

    def pushed_card_ids(self) -> set[str]:
        self.run_job()
        (message,) = self.sender.messages
        return set(message.data["cardIds"])

    def test_flag_off_pushes_every_watch(self) -> None:
        self.assertEqual(self.pushed_card_ids(), {"a1", "a2", "a3", "a4", "nt", "owned"})

    def test_flag_on_free_owner_first_three_targeted_watches_plus_owned(self) -> None:
        self.pe.set_paywall(self.connection, enabled=True)
        self.assertEqual(self.pushed_card_ids(), {"a1", "a2", "a3", "owned"})

    def test_flag_on_owner_who_cannot_buy_is_unrestricted(self) -> None:
        self.connection.execute("DELETE FROM pro_purchase_capable_owners")
        self.pe.set_paywall(self.connection, enabled=True)
        self.assertEqual(self.pushed_card_ids(), {"a1", "a2", "a3", "a4", "nt", "owned"})

    def test_flag_on_pro_owner_is_unrestricted(self) -> None:
        self.pe.set_paywall(self.connection, enabled=True)
        self.pe.grant(self.connection, "u1", days=None)
        self.assertEqual(self.pushed_card_ids(), {"a1", "a2", "a3", "a4", "nt", "owned"})

    def test_flag_on_listing_deals_are_pro_only(self) -> None:
        self.deal("u1", "a1")
        self.pe.set_paywall(self.connection, enabled=True)
        self.run_job()
        (message,) = self.sender.messages
        self.assertEqual(message.data["type"], ma.DATA_TYPE_PRICE_MOVE)  # the deal was held back
        self.connection.execute("DELETE FROM market_alert_pushes")
        self.connection.execute("DELETE FROM market_alert_card_state")
        self.connection.commit()
        self.sender.messages.clear()
        self.pe.grant(self.connection, "u1", days=None)
        self.run_job()
        (message,) = self.sender.messages
        self.assertEqual(message.data.get("alertId"), "deal-1")


class ServiceWiringTests(unittest.TestCase):
    """The server seam: prefs endpoints' service methods, timezone on token
    registration, and the deal scan's user lane routed through the limiter."""

    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        path = Path(self.tempdir.name) / "svc.sqlite"
        connection = connect(path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        connection.close()
        self.service = SpotlightScanService(path, REPO_ROOT)
        self.addCleanup(self.service.connection.close)
        self.connection = self.service.connection

    def _as(self, user: str):
        return self.service.request_identity_context(RequestIdentity(user_id=user, auth_source="test"))

    def test_alert_prefs_round_trip_is_owner_scoped(self) -> None:
        with self._as("alice"):
            out = self.service.set_alert_prefs({"priceMovesEnabled": False, "timezone": "Europe/London"})
            self.assertEqual(out["priceMovesEnabled"], False)
            self.assertEqual(self.service.alert_prefs()["timezone"], "Europe/London")
            # The existing deal toggle and the Alerts screen share one column.
            self.assertTrue(self.service.notification_prefs()["dealAlertsEnabled"])
        with self._as("bob"):
            self.assertTrue(self.service.alert_prefs()["priceMovesEnabled"])

    def test_token_registration_stores_the_device_timezone(self) -> None:
        with self._as("alice"):
            self.service.register_push_token(expo_push_token=TOKEN_A, time_zone="Asia/Tokyo")
            self.service.register_push_token(expo_push_token=TOKEN_B, time_zone="Not/AZone")
        rows = dict(self.connection.execute(
            "SELECT expo_push_token, timezone FROM user_push_tokens WHERE owner_user_id = 'alice'"
        ).fetchall())
        self.assertEqual(rows, {TOKEN_A: "Asia/Tokyo", TOKEN_B: None})

    def test_deal_scan_user_lane_uses_the_limiter(self) -> None:
        upsert_card(
            self.connection, card_id="umbreon", name="Umbreon ex", set_name="S", number="1",
            rarity="R", variant="Raw", language="English", game="pokemon",
            source_provider="scrydex", source_record_id="umbreon",
        )
        with self._as("alice"):
            self.service.register_push_token(expo_push_token=TOKEN_A, time_zone="America/Los_Angeles")
        late = datetime(2026, 9, 23, 5, 0, tzinfo=timezone.utc)  # 22:00 LA
        self.connection.execute(
            """
            INSERT INTO deal_alerts (id, owner_user_id, card_id, listing_id, kind, total_cents,
                                     baseline_cents, discount_pct, created_at)
            VALUES ('d1', 'alice', 'umbreon', 'l1', 'under_added', 4100, 5000, 18.0, ?)
            """,
            (late.isoformat(),),
        )
        self.connection.commit()
        posts: list = []

        def transport(url, payload):
            posts.append((url, payload))
            return {"data": [{"status": "ok", "id": f"t{i}"} for i, _ in enumerate(payload)]}

        self.service._send_deal_alert_pushes(self.connection, created_at=late.isoformat(), transport=transport)
        self.assertEqual(posts, [])  # quiet hours: deferred, still pending
        pending = self.connection.execute("SELECT push_sent_at FROM deal_alerts WHERE id = 'd1'").fetchone()[0]
        self.assertIsNone(pending)
        # The hourly job's 09:00 run delivers it.
        ma.run_market_alerts(
            self.connection, now=datetime(2026, 9, 23, 16, 3, tzinfo=timezone.utc), transport=transport
        )
        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0][0], expo_push.EXPO_PUSH_URL)
        self.assertEqual(posts[0][1][0]["to"], TOKEN_A)

    def test_milestone_value_is_the_collection_headline_for_that_owner(self) -> None:
        with patch.object(
            SpotlightScanService, "deck_history",
            lambda svc, **kw: {"summary": {"currentValue": 1234.5 if svc._current_owner_user_id() == "alice" else 0.0},
                               "range": kw.get("range_label")},
        ):
            self.assertEqual(self.service.collection_headline_value_for_owner("alice", time_zone_name="UTC"), 1234.5)
            self.assertEqual(self.service.collection_headline_value_for_owner("bob"), 0.0)
        # Real path, nothing held: a zero headline, not an error.
        self.assertEqual(self.service.collection_headline_value_for_owner("carol"), 0.0)


if __name__ == "__main__":
    unittest.main()
