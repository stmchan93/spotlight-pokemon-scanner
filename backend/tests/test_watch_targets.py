"""Watchlist price targets (docs/watchlist-price-targets-plan-2026-11-28.md):
the favorites ``target`` object, suggestions, the market-price target alert
state machine (one alert per crossing, 3% re-arm), its push through the
market-alerts limiter, and the deal radar's listing ``target_hit``.

No network: pushes go to a fake sender, eBay is never called.
"""

from __future__ import annotations

import os
import sys
import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import market_alerts as ma  # noqa: E402
import watch_signals as ws  # noqa: E402
import watch_targets as wt  # noqa: E402
from catalog_tools import utc_now  # noqa: E402

from backend.tests.test_market_alerts import (  # noqa: E402
    NOW as ALERT_NOW,
    TOKEN_A,
    MarketAlertsTestCase,
)
from backend.tests.test_watch_wiring import CARD_ID, NOW, WatchWiringTestCase  # noqa: E402


# --- pure: suggestions + the contract object ---------------------------------


class SuggestionTests(unittest.TestCase):
    def test_rounding_steps_round_down(self) -> None:
        self.assertEqual(wt.round_suggestion(7.9), 7.75)
        self.assertEqual(wt.round_suggestion(41.37), 41.0)
        self.assertEqual(wt.round_suggestion(45.0), 45.0)
        self.assertEqual(wt.round_suggestion(123.9), 123.0)
        self.assertEqual(wt.round_suggestion(467.0), 465.0)
        self.assertEqual(wt.round_suggestion(1234.0), 1230.0)

    def test_low_then_under_market(self) -> None:
        self.assertEqual(
            wt.target_suggestions(50.0, 41.2),
            [
                {"kind": "low_30d", "priceUsd": 41.0},
                {"kind": "under_market_10", "priceUsd": 45.0},
            ],
        )

    def test_deduped_and_omitted_when_not_below_price(self) -> None:
        # The 30-day low IS today's price: not below it, so omitted.
        self.assertEqual(
            wt.target_suggestions(50.0, 50.0),
            [{"kind": "under_market_10", "priceUsd": 45.0}],
        )
        # Both round to $45: one survives.
        self.assertEqual(
            wt.target_suggestions(50.0, 45.3),
            [{"kind": "low_30d", "priceUsd": 45.0}],
        )
        self.assertEqual(wt.target_suggestions(None, 41.0), [])

    def test_series_stats(self) -> None:
        self.assertEqual(wt.series_stats([56.0, 41.0, 52.0]), (41.0, -4.0))
        self.assertEqual(wt.series_stats([52.0]), (None, None))
        self.assertEqual(wt.series_stats(None), (None, None))


class WindowChangeTests(unittest.TestCase):
    """The Watchlist pill's 7D / 1M % change, from the row's dated 30-day series."""

    def test_week_change_measures_from_the_last_day_a_week_back(self) -> None:
        series = [
            ("2026-11-01", 40.0),
            ("2026-11-15", 50.0),
            ("2026-11-20", 45.0),  # newest - 8 days
            ("2026-11-24", 99.0),  # inside the week: not the base
            ("2026-11-28", 54.0),
        ]
        self.assertEqual(wt.window_change_pcts(series), (20.0, 35.0))

    def test_week_change_is_none_when_history_is_younger_than_a_week(self) -> None:
        series = [("2026-11-25", 10.0), ("2026-11-28", 12.0)]
        self.assertEqual(wt.window_change_pcts(series), (None, 20.0))

    def test_drops_unpriced_days_and_needs_two_points(self) -> None:
        self.assertEqual(wt.window_change_pcts([("2026-11-28", 12.0)]), (None, None))
        self.assertEqual(wt.window_change_pcts(None), (None, None))
        series = [("2026-11-01", 0.0), ("2026-11-10", 20.0), ("2026-11-28", 10.0)]
        self.assertEqual(wt.window_change_pcts(series), (-50.0, -50.0))


class BuildTargetTests(unittest.TestCase):
    def listing(self, cents: int, created: str = "2026-11-28T14:50:00+00:00") -> wt.WatchListing:
        return wt.WatchListing(total_cents=cents, url=f"https://www.ebay.com/itm/{cents}", created_at=created)

    def test_no_target_carries_only_state_and_suggestions(self) -> None:
        target = wt.build_target(target_cents=None, market_usd=50.0, start_usd=52.0, series=[56.0, 41.0, 50.0])
        self.assertEqual(
            target,
            {
                "state": "none",
                "suggestions": [
                    {"kind": "low_30d", "priceUsd": 41.0},
                    {"kind": "under_market_10", "priceUsd": 45.0},
                ],
            },
        )

    def test_far_close_and_market_hit(self) -> None:
        far = wt.build_target(target_cents=4000, market_usd=46.0, start_usd=52.0, series=[50.0, 46.0])
        self.assertEqual(far["state"], "far")
        self.assertIsNone(far["hitBy"])
        self.assertEqual(far["distanceUsd"], 6.0)
        self.assertEqual(far["distancePct"], 13.0)
        self.assertEqual(far["startPriceUsd"], 52.0)
        self.assertEqual(far["momentum30dUsd"], -4.0)
        self.assertIsNone(far["cheapestListing"])

        close = wt.build_target(target_cents=4000, market_usd=44.0, start_usd=None, series=None)
        self.assertEqual(close["state"], "close")  # 44 <= 40 x 1.10
        self.assertIsNone(close["momentum30dUsd"])
        self.assertIsNone(close["startPriceUsd"])

        hit = wt.build_target(target_cents=4000, market_usd=40.0, start_usd=52.0, series=None)
        self.assertEqual((hit["state"], hit["hitBy"]), ("hit", "market"))
        self.assertEqual(hit["distanceUsd"], 0.0)

    def test_listing_at_target_is_a_hit_and_is_preferred(self) -> None:
        target = wt.build_target(
            target_cents=4000,
            market_usd=46.0,
            start_usd=52.0,
            series=None,
            # Newest first: the newest is above target, an older one is under.
            listings=[self.listing(4500), self.listing(3800, "2026-11-27T10:00:00+00:00")],
        )
        self.assertEqual((target["state"], target["hitBy"]), ("hit", "listing"))
        self.assertEqual(
            target["cheapestListing"],
            {
                "priceUsd": 38.0,
                "url": "https://www.ebay.com/itm/3800",
                "source": "ebay",
                "seenAt": "2026-11-27T10:00:00Z",
            },
        )

    def test_listing_above_target_is_shown_but_not_a_hit(self) -> None:
        target = wt.build_target(
            target_cents=4000, market_usd=60.0, start_usd=None, series=None,
            listings=[self.listing(4500)],
        )
        self.assertEqual(target["state"], "far")
        self.assertEqual(target["cheapestListing"]["priceUsd"], 45.0)

    def test_no_market_price(self) -> None:
        target = wt.build_target(target_cents=4000, market_usd=None, start_usd=None, series=None)
        self.assertEqual(target["state"], "far")
        self.assertIsNone(target["distanceUsd"])
        self.assertIsNone(target["distancePct"])
        self.assertEqual(target["suggestions"], [])


class DirectionTests(unittest.TestCase):
    """Owner rule (2026-11-29): where the target sat versus the market price
    WHEN IT WAS SET decides its direction. Above = up (hits rising to it);
    at/below = down (hits falling to it)."""

    SET = "2026-11-10T18:00:00+00:00"

    def listing(self, cents: int, created: str) -> wt.WatchListing:
        return wt.WatchListing(total_cents=cents, url=f"https://www.ebay.com/itm/{cents}", created_at=created)

    def build(self, *, target: int, market: float, series, set_at=SET, listings=None, set_price=None) -> dict:
        return wt.build_target(
            target_cents=target, market_usd=market, start_usd=None,
            series=[value for _, value in series], dated_series=series,
            target_set_at=set_at, listings=listings, target_set_price_cents=set_price,
        )

    def test_rebecca_target_above_the_price_is_an_up_target_not_below(self) -> None:
        # $128 target set while Rebecca was $122: "$6 to go up", not "below".
        target = self.build(target=12_800, market=122.0, series=[("2026-11-10", 122.0)])
        self.assertEqual(target["direction"], "up")
        self.assertEqual((target["state"], target["hitBy"]), ("close", None))
        self.assertEqual(target["distanceUsd"], 6.0)
        self.assertEqual(target["distancePct"], 4.9)

    def test_up_target_far_close_and_hit(self) -> None:
        series = [("2026-11-09", 30.0), ("2026-11-10", 30.0)]
        far = self.build(target=4000, market=30.0, series=series)
        self.assertEqual((far["direction"], far["state"], far["distanceUsd"]), ("up", "far", 10.0))
        close = self.build(target=4000, market=37.0, series=series + [("2026-11-12", 37.0)])
        self.assertEqual((close["state"], close["distanceUsd"]), ("close", 3.0))  # 37 x 1.10 >= 40
        hit = self.build(target=4000, market=41.0, series=series + [("2026-11-12", 41.0)])
        self.assertEqual((hit["direction"], hit["state"], hit["hitBy"]), ("up", "hit", "market"))
        self.assertEqual(hit["distanceUsd"], -1.0)
        # Exactly at the target counts.
        at = self.build(target=4000, market=40.0, series=series + [("2026-11-12", 40.0)])
        self.assertEqual(at["state"], "hit")

    def test_up_target_never_takes_a_listing_hit(self) -> None:
        series = [("2026-11-10", 30.0), ("2026-11-12", 31.0)]
        new = self.listing(2500, "2026-11-11T10:00:00+00:00")
        target = self.build(target=4000, market=31.0, series=series, listings=[new])
        self.assertEqual((target["state"], target["hitBy"]), ("far", None))

    def test_down_target_unchanged(self) -> None:
        series = [("2026-11-09", 50.0), ("2026-11-10", 48.0), ("2026-11-13", 39.0)]
        target = self.build(target=4000, market=39.0, series=series)
        self.assertEqual((target["direction"], target["state"], target["hitBy"]), ("down", "hit", "market"))
        series.append(("2026-11-15", 43.0))
        back = self.build(target=4000, market=43.0, series=series)
        self.assertEqual((back["state"], back["distanceUsd"]), ("close", 3.0))
        far = self.build(target=4000, market=48.0, series=series[:2])
        self.assertEqual((far["direction"], far["state"], far["distanceUsd"]), ("down", "far", 8.0))

    def test_stored_set_price_wins_over_history(self) -> None:
        # History says $37 on the set day, but the stored price the user saw was $45.
        series = [("2026-11-10", 37.0), ("2026-11-12", 39.0)]
        target = self.build(target=4000, market=39.0, series=series, set_price=4500)
        self.assertEqual((target["direction"], target["state"]), ("down", "hit"))
        target = self.build(target=4000, market=39.0, series=series)
        self.assertEqual((target["direction"], target["state"]), ("up", "close"))

    def test_set_price_derivation(self) -> None:
        derive = wt.derive_set_price_cents
        # No priced day after the set: today's market is what the user saw.
        self.assertEqual(derive(target_set_at=self.SET, dated_series=[("2026-11-09", 50.0)], market_usd=38.0), 3800)
        # Else the last priced day on/before the set day...
        series = [("2026-11-08", 50.0), ("2026-11-10", 48.0), ("2026-11-13", 39.0)]
        self.assertEqual(derive(target_set_at=self.SET, dated_series=series, market_usd=39.0), 4800)
        # ...else (set before the window) the oldest priced day.
        self.assertEqual(derive(target_set_at="2026-10-01T00:00:00Z", dated_series=series, market_usd=39.0), 5000)
        # Unknown set time or no history: None (caller uses today's price, unpinned).
        self.assertIsNone(derive(target_set_at=None, dated_series=series, market_usd=39.0))
        self.assertIsNone(derive(target_set_at=self.SET, dated_series=[], market_usd=39.0))

    def test_no_history_falls_back_to_todays_price(self) -> None:
        target = self.build(target=4000, market=39.0, series=[])
        self.assertEqual((target["direction"], target["state"]), ("up", "close"))
        # A legacy row with no set time keeps the buy-price reading.
        legacy = self.build(target=4000, market=39.0, series=[], set_at=None)
        self.assertEqual((legacy["direction"], legacy["state"]), ("down", "hit"))

    def test_listing_hits_need_a_listing_after_the_set(self) -> None:
        series = [("2026-11-09", 50.0), ("2026-11-10", 48.0), ("2026-11-12", 47.0)]
        old = self.listing(3800, "2026-11-09T10:00:00+00:00")
        new = self.listing(3900, "2026-11-11T10:00:00+00:00")
        target = self.build(target=4000, market=47.0, series=series, listings=[new, old])
        self.assertEqual((target["state"], target["hitBy"]), ("hit", "listing"))
        self.assertEqual(target["cheapestListing"]["priceUsd"], 39.0)
        target = self.build(target=4000, market=47.0, series=series, listings=[old])
        self.assertEqual(target["state"], "far")
        self.assertIsNone(target["cheapestListing"])

    def test_no_below_state_anywhere(self) -> None:
        self.assertFalse(hasattr(wt, "STATE_BELOW"))
        for market in (30.0, 37.0, 39.0, 40.0, 41.0, 46.0):
            for day_price in (30.0, 50.0):
                state = self.build(target=4000, market=market, series=[("2026-11-10", day_price), ("2026-11-12", market)])["state"]
                self.assertIn(state, {"hit", "close", "far"})


class CrossingRuleTests(unittest.TestCase):
    def test_first_observation_never_alerts(self) -> None:
        self.assertEqual(wt.next_side(prior_side=None, target_cents=4000, market_cents=3900), ("below", False))
        self.assertEqual(wt.next_side(prior_side=None, target_cents=4000, market_cents=4100), ("above", False))

    def test_crossing_alerts_once_then_hysteresis_re_arms(self) -> None:
        self.assertEqual(wt.next_side(prior_side="above", target_cents=4000, market_cents=4000), ("below", True))
        # Wobbling just over the line stays below (no re-arm, no repeat).
        self.assertEqual(wt.next_side(prior_side="below", target_cents=4000, market_cents=4120), ("below", False))
        self.assertEqual(wt.next_side(prior_side="below", target_cents=4000, market_cents=3900), ("below", False))
        # Back above target x 1.03 re-arms.
        self.assertEqual(wt.next_side(prior_side="below", target_cents=4000, market_cents=4121), ("above", False))

    def test_up_target_alerts_on_the_upward_crossing_then_re_arms_below(self) -> None:
        up = {"target_cents": 4000, "direction": wt.DIRECTION_UP}
        self.assertEqual(wt.next_side(prior_side=None, market_cents=3900, **up), ("below", False))
        self.assertEqual(wt.next_side(prior_side="below", market_cents=3990, **up), ("below", False))
        self.assertEqual(wt.next_side(prior_side="below", market_cents=4000, **up), ("above", True))
        # Wobbling just under the line stays above (3880 is the 3% floor).
        self.assertEqual(wt.next_side(prior_side="above", market_cents=3880, **up), ("above", False))
        self.assertEqual(wt.next_side(prior_side="above", market_cents=3879, **up), ("below", False))
        self.assertEqual(wt.next_side(prior_side="below", market_cents=4200, **up), ("above", True))


# --- the post-sync job + its push ---------------------------------------------


def _baseline(
    owner: str, card_id: str, *, target: int, prices: list[int], variant: str = "", day_offset: int = 0
) -> ws.WatchBaseline:
    end = ALERT_NOW.date() + timedelta(days=day_offset)
    days = [(end - timedelta(days=len(prices) - 1 - i)).isoformat() for i in range(len(prices))]
    points = tuple(ws.PricePoint(price_date=d, price_cents=p, source_key="USD|holofoil|nm||") for d, p in zip(days, prices))
    return ws.WatchBaseline(
        owner_user_id=owner,
        card_id=card_id,
        current_market_cents=prices[-1],
        current_market_date=days[-1],
        points=points,
        target_price_cents=target,
        variant_key=variant,
    )


class TargetAlertJobTests(MarketAlertsTestCase):
    def setUp(self) -> None:
        super().setUp()
        wt.ensure_schema(self.connection)
        self.card("mew", "Mew")

    def favorite(self, owner: str, card_id: str, target: int | None, *, set_at: str = "2026-09-01T00:00:00+00:00") -> None:
        self.connection.execute(
            """
            INSERT OR REPLACE INTO card_favorites
                (owner_user_id, card_id, created_at, target_price_cents, target_set_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (owner, card_id, utc_now(), target, set_at),
        )
        self.connection.commit()

    def run_alerts(self, baselines, *, now=ALERT_NOW):
        return wt.run_market_target_alerts(self.connection, now=now, baselines=baselines)

    def alerts(self):
        return self.connection.execute("SELECT * FROM watch_target_alerts ORDER BY created_at").fetchall()

    def test_one_alert_per_crossing_with_re_arm(self) -> None:
        self.favorite("alice", "mew", 4000)
        # Seeded above (previous day above target, today above): no alert.
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[4500, 4400])])["alerts"], 0)
        # Crosses: one alert.
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[4400, 3900])])["alerts"], 1)
        # Still under, and a wobble to 41.10 (< 41.20 re-arm line): nothing new.
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[3900, 3800])])["alerts"], 0)
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[3800, 4110])])["alerts"], 0)
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[4110, 3950])])["alerts"], 0)
        # Back above 41.20 re-arms; the next crossing alerts again.
        summary = self.run_alerts([_baseline("alice", "mew", target=4000, prices=[3950, 4300])])
        self.assertEqual((summary["alerts"], summary["rearmed"]), (0, 1))
        later = ALERT_NOW + timedelta(days=1)
        self.assertEqual(
            self.run_alerts(
                [_baseline("alice", "mew", target=4000, prices=[4300, 3990], day_offset=1)], now=later
            )["alerts"],
            1,
        )
        self.assertEqual(len(self.alerts()), 2)

    def test_first_sync_after_an_old_target_crosses_from_the_previous_day(self) -> None:
        self.favorite("alice", "mew", 4000)
        summary = self.run_alerts([_baseline("alice", "mew", target=4000, prices=[4200, 3900])])
        self.assertEqual(summary["alerts"], 1)

    def test_target_set_after_todays_price_is_seeded_not_alerted(self) -> None:
        self.favorite("alice", "mew", 4000, set_at=f"{ALERT_NOW.date().isoformat()}T17:00:00+00:00")
        summary = self.run_alerts([_baseline("alice", "mew", target=4000, prices=[4200, 3900])])
        self.assertEqual((summary["alerts"], summary["seeded"]), (0, 1))

    def test_changed_target_reseeds(self) -> None:
        self.favorite("alice", "mew", 4000)
        self.run_alerts([_baseline("alice", "mew", target=4000, prices=[4200, 3900])])
        self.favorite("alice", "mew", 3500, set_at=f"{ALERT_NOW.date().isoformat()}T19:00:00+00:00")
        summary = self.run_alerts([_baseline("alice", "mew", target=3500, prices=[4200, 3900])])
        self.assertEqual(summary["alerts"], 0)
        state = self.connection.execute("SELECT target_cents, side FROM watch_target_state").fetchone()
        self.assertEqual((state[0], state[1]), (3500, "above"))

    def test_dry_run_writes_nothing(self) -> None:
        self.favorite("alice", "mew", 4000)
        summary = wt.run_market_target_alerts(
            self.connection, now=ALERT_NOW, dry_run=True,
            baselines=[_baseline("alice", "mew", target=4000, prices=[4200, 3900])],
        )
        self.assertEqual(summary["alerts"], 1)
        self.assertEqual(self.alerts(), [])
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM watch_target_state").fetchone()[0], 0)

    def cross(self, owner: str = "alice") -> None:
        self.favorite(owner, "mew", 4000)
        self.run_alerts([_baseline(owner, "mew", target=4000, prices=[4200, 3900])])

    def test_push_goes_through_the_limiter_once(self) -> None:
        self.token("alice", TOKEN_A)
        self.cross()
        ma.run_market_alerts(self.connection, now=ALERT_NOW, sender=self.sender, check_receipts=False)
        (message,) = self.sender.messages
        self.assertIn("Mew", message.title)
        self.assertIn("$39", message.body)
        self.assertEqual(message.data["type"], "target_hit")
        self.assertEqual(message.data["url"], "/wishlist")
        self.assertNotIn("alertId", message.data)
        self.assertIsNotNone(self.alerts()[0]["push_sent_at"])
        # The next day: already sent, nothing new.
        ma.run_market_alerts(
            self.connection, now=ALERT_NOW + timedelta(days=1), sender=self.sender, check_receipts=False
        )
        self.assertEqual(len(self.sender.messages), 1)

    def test_prefs_off_hold_the_push(self) -> None:
        for column in ("target_hits_enabled", "deal_alerts_enabled"):
            with self.subTest(column=column):
                self.connection.execute("DELETE FROM user_notification_prefs")
                self.connection.execute("DELETE FROM watch_target_alerts")
                self.connection.execute("DELETE FROM watch_target_state")
                self.connection.execute("DELETE FROM user_push_tokens")
                self.connection.execute(
                    f"INSERT INTO user_notification_prefs (owner_user_id, {column}, updated_at) VALUES ('alice', 0, ?)",
                    (utc_now(),),
                )
                self.token("alice", TOKEN_A)
                self.cross()
                ma.run_market_alerts(self.connection, now=ALERT_NOW, sender=self.sender, check_receipts=False)
                self.assertEqual(self.sender.messages, [])

    def test_a_cleared_target_is_not_pushed(self) -> None:
        self.token("alice", TOKEN_A)
        self.cross()
        self.connection.execute("UPDATE card_favorites SET target_price_cents = NULL")
        self.connection.commit()
        ma.run_market_alerts(self.connection, now=ALERT_NOW, sender=self.sender, check_receipts=False)
        self.assertEqual(self.sender.messages, [])

    def test_up_target_alerts_and_pushes_on_the_rise(self) -> None:
        self.token("alice", TOKEN_A)
        self.favorite("alice", "mew", 4000)
        # Set while Mew was $30: an up target.
        self.connection.execute("UPDATE card_favorites SET target_set_price_cents = 3000")
        self.connection.commit()
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[3500, 3600])])["alerts"], 0)
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[3600, 4100])])["alerts"], 1)
        (hit,) = wt.pending_target_hits(self.connection, "alice", ALERT_NOW)
        self.assertEqual((hit.direction, hit.market_cents), ("up", 4100))
        ma.run_market_alerts(self.connection, now=ALERT_NOW, sender=self.sender, check_receipts=False)
        (message,) = self.sender.messages
        self.assertEqual(message.data["type"], "target_hit")
        self.assertIn("$41", message.body)
        self.assertNotIn("under", message.body)

    def test_a_falling_price_never_hits_an_up_target(self) -> None:
        self.favorite("alice", "mew", 4000)
        self.connection.execute("UPDATE card_favorites SET target_set_price_cents = 3000")
        self.connection.commit()
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[3500, 2000])])["alerts"], 0)
        state = self.connection.execute("SELECT side, direction FROM watch_target_state").fetchone()
        self.assertEqual((state[0], state[1]), ("below", "up"))

    def test_derived_direction_is_pinned_and_kept(self) -> None:
        # No stored price: derived from the oldest point ($42, set before the
        # window) = down, then pinned so a later window cannot flip it.
        self.favorite("alice", "mew", 4000)
        self.run_alerts([_baseline("alice", "mew", target=4000, prices=[4200, 4100])])
        pinned = self.connection.execute("SELECT target_set_price_cents FROM card_favorites").fetchone()[0]
        self.assertEqual(pinned, 4200)
        self.assertEqual(self.run_alerts([_baseline("alice", "mew", target=4000, prices=[3900, 3800])])["alerts"], 1)

    def test_owner_scoped(self) -> None:
        self.token("bob", TOKEN_A)
        self.cross("alice")
        self.assertEqual(wt.pending_target_hits(self.connection, "bob", ALERT_NOW), [])


# --- deal radar: a listing at the user's own target ---------------------------


class ProPaywallTargetAlertTests(MarketAlertsTestCase):
    """Ekalight Pro: market target alerts only for a free owner's first 3 targeted
    watches (oldest watch first) while pro_paywall_enabled is ON."""

    def setUp(self) -> None:
        super().setUp()
        import pro_entitlements

        self.pe = pro_entitlements
        wt.ensure_schema(self.connection)
        pro_entitlements.ensure_schema(self.connection)
        for i, card in enumerate(("c1", "c2", "c3", "c4")):
            self.card(card)
            self.connection.execute(
                "INSERT INTO card_favorites (owner_user_id, card_id, created_at, target_price_cents, target_set_at) "
                "VALUES ('alice', ?, ?, 4000, '2026-09-01T00:00:00+00:00')",
                (card, f"2026-09-0{i + 1}T00:00:00+00:00"),
            )
        pro_entitlements.record_purchase_capable(self.connection, "alice")
        self.connection.commit()

    def run_all(self):
        baselines = [_baseline("alice", c, target=4000, prices=[4200, 3900]) for c in ("c1", "c2", "c3", "c4")]
        return wt.run_market_target_alerts(self.connection, now=ALERT_NOW, baselines=baselines)

    def alerted(self) -> set[str]:
        return {r[0] for r in self.connection.execute("SELECT card_id FROM watch_target_alerts")}

    def test_flag_off_alerts_every_watch(self) -> None:
        self.assertEqual(self.run_all()["alerts"], 4)
        self.assertNotIn("proLocked", self.run_all())

    def test_flag_on_free_owner_first_three(self) -> None:
        self.pe.set_paywall(self.connection, enabled=True)
        summary = self.run_all()
        self.assertEqual((summary["alerts"], summary["proLocked"]), (3, 1))
        self.assertEqual(self.alerted(), {"c1", "c2", "c3"})

    def test_flag_on_owner_who_cannot_buy_alerts_every_watch(self) -> None:
        self.connection.execute("DELETE FROM pro_purchase_capable_owners")
        self.pe.set_paywall(self.connection, enabled=True)
        self.assertEqual(self.run_all()["alerts"], 4)

    def test_flag_on_pro_owner_alerts_every_watch(self) -> None:
        self.pe.set_paywall(self.connection, enabled=True)
        self.pe.grant(self.connection, "alice", days=None)
        self.assertEqual(self.run_all()["alerts"], 4)


class ListingTargetHitTests(unittest.TestCase):
    def baseline(self, *, target: int | None, market: int = 10_000) -> ws.WatchBaseline:
        points = tuple(
            ws.PricePoint(price_date=f"2026-09-{day:02d}", price_cents=market + day * 100, source_key="USD|normal|nm||")
            for day in range(1, 11)
        )
        return ws.WatchBaseline(
            owner_user_id="alice",
            card_id="c1",
            language="English",
            added_market_cents=market,
            current_market_cents=market,
            current_market_date="2026-09-10",
            market_source_key="USD|normal|nm||",
            points=points,
            target_price_cents=target,
            liquidity=ws.Liquidity(tier=ws.TIER_OFTEN, source="tcgplayer", market_changes_30d=12),
            lowest_listing_cents=9_000,
        )

    def candidate(self, total: int) -> ws.ListingCandidate:
        return ws.ListingCandidate(
            listing_id=f"l{total}", card_id="c1", price_cents=total, shipping_cents=0,
            url="https://www.ebay.com/itm/1",
        )

    def test_listing_under_a_generous_target_is_a_target_hit(self) -> None:
        # 5% under market: not a deal, but under the user's $97 target.
        result = ws.evaluate_watch_listing(self.candidate(9_500), self.baseline(target=9_700))
        self.assertTrue(result.passed)
        self.assertEqual(result.signal.kind, ws.KIND_TARGET_HIT)
        self.assertEqual(result.signal.baseline_cents, 9_700)
        self.assertIsNone(result.signal.discount_pct)

    def test_no_target_or_above_target_is_not(self) -> None:
        self.assertFalse(ws.evaluate_watch_listing(self.candidate(9_500), self.baseline(target=None)).passed)
        self.assertFalse(ws.evaluate_watch_listing(self.candidate(9_800), self.baseline(target=9_700)).passed)

    def test_skipped_while_the_market_itself_is_at_target(self) -> None:
        result = ws.evaluate_target_listing(self.candidate(9_500), self.baseline(target=10_000))
        self.assertEqual(result.rejected_by, "market_at_target")

    def test_up_target_never_takes_a_listing_hit(self) -> None:
        baseline = replace(
            self.baseline(target=11_000),
            target_set_at="2026-09-05T12:00:00+00:00",
            target_set_price_cents=10_000,
        )
        result = ws.evaluate_target_listing(self.candidate(9_500), baseline)
        self.assertEqual(result.rejected_by, "up_target")

    def test_history_target_hit_fires_on_an_upward_crossing(self) -> None:
        points = tuple(
            ws.PricePoint(price_date=f"2026-09-{day:02d}", price_cents=cents, source_key="USD|normal|nm||")
            for day, cents in zip(range(1, 11), (10_000, 10_100, 10_050, 10_200, 10_300, 10_250, 10_400, 10_500, 10_800, 11_200))
        )
        baseline = replace(
            self.baseline(target=11_000),
            points=points,
            current_market_cents=11_200,
            target_set_at="2026-09-01T12:00:00+00:00",
            target_set_price_cents=10_000,
        )
        signal = ws.target_hit_signal(baseline)
        self.assertIsNotNone(signal)
        self.assertEqual(signal.kind, ws.KIND_TARGET_HIT)
        # The same rise is no hit for a down target (set above it).
        down = replace(baseline, target_set_price_cents=12_000)
        self.assertIsNone(ws.target_hit_signal(down))

    def test_a_real_deal_keeps_its_deal_kind(self) -> None:
        result = ws.evaluate_watch_listing(self.candidate(8_500), self.baseline(target=9_700))
        self.assertEqual(result.signal.kind, ws.KIND_UNDER_ADDED)


# --- the favorites payload -----------------------------------------------------


class FavoritesTargetTests(WatchWiringTestCase):
    def deal(self, alert_id: str, total_cents: int, *, created_at: str, dismissed: bool = False) -> None:
        self.connection.execute(
            """
            INSERT INTO deal_alerts
                (id, owner_user_id, card_id, listing_id, kind, total_cents,
                 baseline_cents, market_cents, discount_pct, savings_cents,
                 url, verification_tier, created_at, dismissed_at, variant_key)
            VALUES (?, 'owner-a', ?, ?, 'under_added', ?, 9000, 9000, 22.0, 100,
                    ?, 'title', ?, ?, 'Normal')
            """,
            (
                alert_id, CARD_ID, f"listing-{alert_id}", total_cents,
                f"https://www.ebay.com/itm/{alert_id}", created_at,
                utc_now() if dismissed else None,
            ),
        )
        self.connection.commit()

    def entry(self) -> dict:
        with self.service.request_identity_context(self._identity("owner-a")):
            return self.service.card_favorites()["entries"][0]

    def watch_normal(self, target_cents: int | None) -> None:
        """A printing watch on the cells' "Normal" printing: its market is the
        newest cell ($90), its 30-day series the cells ($101 -> $90)."""
        self.connection.execute(
            """
            INSERT OR REPLACE INTO card_favorites
                (owner_user_id, card_id, variant_key, created_at, added_market_price,
                 added_market_date, target_price_cents)
            VALUES ('owner-a', ?, 'Normal', ?, 100.0, ?, ?)
            """,
            (CARD_ID, utc_now(), self._day(20), target_cents),
        )
        self.connection.commit()

    def test_entry_without_a_target(self) -> None:
        self._card()
        self._tcg_cells()
        self.watch_normal(None)
        entry = self.entry()
        self.assertEqual(entry["marketPrice"], 90.0)
        # The 30-day low IS today's price, so only "10% under market" is offered.
        self.assertEqual(
            entry["target"],
            {"state": "none", "suggestions": [{"kind": "under_market_10", "priceUsd": 81.0}]},
        )

    def test_entry_with_a_target_and_a_listing(self) -> None:
        self._card()
        self._tcg_cells()
        self.watch_normal(8_000)
        target = self.entry()["target"]
        self.assertEqual(
            target,
            {
                "state": "far",
                "hitBy": None,
                "direction": "down",
                "targetPriceCents": 8_000,
                "distanceUsd": 10.0,
                "distancePct": 11.1,
                "startPriceUsd": 100.0,
                "momentum30dUsd": -11.0,
                "suggestions": [{"kind": "under_market_10", "priceUsd": 81.0}],
                "cheapestListing": None,
            },
        )

        # A dismissed listing never shows; a live one at/under target is a hit
        # and must invalidate the cached Watchlist.
        self.deal("d0", 7_000, created_at="2026-11-27T09:00:00+00:00", dismissed=True)
        self.deal("d1", 7_900, created_at="2026-11-28T14:50:00+00:00")
        target = self.entry()["target"]
        self.assertEqual(
            target["cheapestListing"],
            {
                "priceUsd": 79.0,
                "url": "https://www.ebay.com/itm/d1",
                "source": "ebay",
                "seenAt": "2026-11-28T14:50:00Z",
            },
        )
        self.assertEqual((target["state"], target["hitBy"]), ("hit", "listing"))

    def test_target_set_above_the_price_reads_up_and_pins_the_set_price(self) -> None:
        self._card()
        self._tcg_cells()  # $101 eleven days ago -> $90 today
        self.watch_normal(9_800)
        set_at = f"{self._day(5)}T18:00:00+00:00"  # that day's cell: $95
        self.connection.execute("UPDATE card_favorites SET target_set_at = ?", (set_at,))
        self.connection.commit()
        target = self.entry()["target"]
        self.assertEqual(target["direction"], "up")
        self.assertEqual((target["state"], target["distanceUsd"]), ("close", 8.0))
        pinned = self.connection.execute(
            "SELECT target_set_price_cents FROM card_favorites"
        ).fetchone()[0]
        self.assertEqual(pinned, 9_500)
        # Re-saving the target clears the pin (re-derived from that day's price).
        with self.service.request_identity_context(self._identity("owner-a")):
            self.service.set_card_favorite_target(CARD_ID, target_price_cents=9_800, variant="Normal")
        self.assertIsNone(
            self.connection.execute("SELECT target_set_price_cents FROM card_favorites").fetchone()[0]
        )

    def test_public_watchlist_never_carries_the_target(self) -> None:
        self._card()
        self._watch("owner-a", target_cents=6_000)
        payload = self.service.public_watchlist_entries_for_owner("owner-a")
        self.assertNotIn("target", payload["entries"][0])


class BudgetEnvCapTests(WatchWiringTestCase):
    def test_env_cap_lowers_the_daily_budget(self) -> None:
        with patch.dict(os.environ, {"SPOTLIGHT_WATCH_EBAY_DAILY_BUDGET_CAP": "1000"}):
            self.assertEqual(self.service._watch_budget_settings()["dailyBudget"], 1000)
        with patch.dict(os.environ, {"SPOTLIGHT_WATCH_EBAY_DAILY_BUDGET_CAP": ""}):
            self.assertEqual(self.service._watch_budget_settings()["dailyBudget"], 5000)


class TargetJobTests(WatchWiringTestCase):
    def test_runs_on_stored_prices(self) -> None:
        self._card()
        self._history(prices=(100.0, 95.0, 90.0))
        self._watch("owner-a", target_cents=9_000)
        result = self.service.run_target_price_alerts(now=NOW)
        self.assertEqual(result["outcome"], "ok")
        self.assertEqual(result["watches"], 1)


if __name__ == "__main__":
    unittest.main()
