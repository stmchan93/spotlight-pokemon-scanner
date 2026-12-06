"""market_trending: Trending risers/fallers. Guards param validation, the $20
floor on the current price, both-ends pairing, the new-set exclusion (falling
only), sort order, the 50 cap, USD-only, and the service cache."""

from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from catalog_tools import (  # noqa: E402
    apply_schema,
    connect,
    upsert_card,
    upsert_expansion,
    upsert_fx_rate_snapshot,
    upsert_runtime_setting,
    utc_now,
)
from market_trending import (  # noqa: E402
    MAX_LIMIT,
    MIN_PRICE_USD,
    compute_trending_cards,
    validate_params,
)
from server import SpotlightScanService, _apply_price_history_cells_schema_patch  # noqa: E402

TODAY = date(2026, 12, 3)


def _d(days_ago: int) -> str:
    return (TODAY - timedelta(days=days_ago)).isoformat()


class TrendingParamsTests(unittest.TestCase):
    def test_defaults(self) -> None:
        self.assertEqual(validate_params(direction=None, window=None, game=None, limit=None),
                         ("rising", "7d", "pokemon", 50))

    def test_accepts_all_windows_directions_and_all_game(self) -> None:
        for window in ("1d", "7d", "30d"):
            for direction in ("rising", "falling"):
                self.assertEqual(
                    validate_params(direction=direction, window=window, game="all", limit="5"),
                    (direction, window, "all", 5),
                )
        self.assertEqual(validate_params(direction=None, window=None, game="onepiece", limit=None)[2],
                         "onepiece")

    def test_rejects_bad_values(self) -> None:
        for kwargs in (
            {"direction": "up"}, {"window": "14d"}, {"window": "7"}, {"game": "yugioh-nope"},
            {"limit": "0"}, {"limit": "abc"},
        ):
            params = {"direction": None, "window": None, "game": None, "limit": None, **kwargs}
            with self.assertRaises(ValueError, msg=kwargs):
                validate_params(**params)

    def test_limit_capped_at_50(self) -> None:
        self.assertEqual(validate_params(direction=None, window=None, game=None, limit="500")[3], MAX_LIMIT)


class MarketTrendingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.database_path = Path(self.tempdir.name) / "trending.sqlite"
        self.connection = connect(self.database_path)
        self.addCleanup(self.connection.close)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        _apply_price_history_cells_schema_patch(self.connection)
        upsert_fx_rate_snapshot(
            self.connection, base_currency="JPY", quote_currency="USD", rate=0.0067, source="test",
        )
        upsert_expansion(self.connection, expansion_id="old", name="Old Set", release_date="2024/11/08",
                         game="pokemon")
        upsert_expansion(self.connection, expansion_id="new", name="New Set",
                         release_date=_d(10).replace("-", "/"), game="pokemon")
        self.connection.commit()

    # --- seeding helpers (mirror test_market_movers) ------------------------

    def _card(self, card_id: str, *, game: str = "pokemon", language: str = "English",
              set_id: str | None = "old") -> None:
        upsert_card(
            self.connection, card_id=card_id, name=card_id.title(), set_name="Test Set",
            number="1/100", rarity="Rare", variant="Raw", language=language, game=game,
            source_provider="scrydex", source_record_id=card_id, set_id=set_id,
            image_small_url=f"https://img/{card_id}.png",
        )

    def _daily(self, card_id: str, days_ago: int, *, default: float | None = None,
               main: float | None = None, currency: str = "USD") -> None:
        self.connection.execute(
            "INSERT INTO card_price_history_daily (card_id, provider, price_date, "
            "display_currency_code, default_raw_market_price, main_raw_market_price, "
            "main_raw_variant, updated_at) VALUES (?, 'scrydex', ?, ?, ?, ?, NULL, ?) "
            "ON CONFLICT(card_id, price_date) DO UPDATE SET "
            "display_currency_code=excluded.display_currency_code, "
            "default_raw_market_price=excluded.default_raw_market_price, "
            "main_raw_market_price=excluded.main_raw_market_price",
            (card_id, _d(days_ago), currency, default, main, utc_now()),
        )

    def _series(self, card_id: str, then: float, now: float, *, window: int = 7,
                currency: str = "USD", main: bool = True, from_day: int = 0) -> None:
        """A held move: flat `then` around the window start, a ramp, then flat
        `now` for the last 3 days (so both short medians are exact)."""
        for days_ago in range(35, from_day - 1, -1):
            if days_ago >= window - 1:
                value = then
            elif days_ago <= 2:
                value = now
            else:
                value = then + (now - then) * (window - 1 - days_ago) / (window - 3)
            self._put(card_id, days_ago, round(value, 2), currency=currency, main=main)

    def _put(self, card_id: str, days_ago: int, value: float, *, currency: str = "USD",
             main: bool = True) -> None:
        if main:
            self._daily(card_id, days_ago, main=value)
        else:
            self._daily(card_id, days_ago, default=value, currency=currency)

    def _flat_then_recent(self, card_id: str, then: float, recent: list[float]) -> None:
        """Flat-ish `then` history (3 distinct values) and explicit last 3
        prices, newest first."""
        for days_ago in range(35, 2, -1):
            self._put(card_id, days_ago, then + (0.01 * (days_ago % 3)))
        for days_ago, value in enumerate(recent):
            self._put(card_id, days_ago, value)

    def _compute(self, **kwargs):
        self.connection.commit()
        return compute_trending_cards(self.connection, today=TODAY, **kwargs)

    @staticmethod
    def _ids(payload) -> list[str]:
        return [item["cardId"] for item in payload["items"]]

    # --- tests ----------------------------------------------------------------

    def test_contract_shape(self) -> None:
        self._card("pika")
        self._series("pika", 40.0, 50.0)
        payload = self._compute()
        self.assertEqual(set(payload), {"computedAt", "window", "direction", "game", "items"})
        self.assertEqual((payload["window"], payload["direction"], payload["game"]), ("7d", "rising", "pokemon"))
        item = payload["items"][0]
        self.assertEqual(item, {
            "cardId": "pika", "game": "pokemon", "name": "Pika", "number": "1/100",
            "setName": "Test Set", "imageUrl": "https://img/pika.png", "priceNow": 50.0,
            "pricePrev": 40.0, "changePercent": 25.0, "currencyCode": "USD",
            "setReleaseDate": "2024-11-08",
        })

    def test_min_price_applies_to_price_now(self) -> None:
        self.assertEqual(MIN_PRICE_USD, 20.0)
        self._card("cheap")
        self._series("cheap", 10.0, 19.5)
        self._card("ok")
        self._series("ok", 10.0, 20.0)
        self._card("fall_below")
        self._series("fall_below", 30.0, 19.0)
        self.assertEqual(self._ids(self._compute()), ["ok"])
        self.assertEqual(self._ids(self._compute(direction="falling")), [])

    def test_requires_price_at_both_ends(self) -> None:
        self._card("newcomer")
        self._series("newcomer", 40.0, 80.0, window=3)  # history starts inside the window
        self.connection.execute(
            "DELETE FROM card_price_history_daily WHERE card_id = 'newcomer' AND price_date < ?", (_d(3),)
        )
        self._card("dead")
        self._series("dead", 40.0, 80.0, from_day=5)  # no "now" row
        self._card("good")
        self._series("good", 40.0, 60.0)
        self.assertEqual(self._ids(self._compute()), ["good"])

    def test_falling_excludes_new_sets_rising_keeps_them(self) -> None:
        self._card("new_up", set_id="new")
        self._series("new_up", 40.0, 60.0)
        self._card("new_down", set_id="new")
        self._series("new_down", 60.0, 40.0)
        self._card("old_down", set_id="old")
        self._series("old_down", 60.0, 45.0)
        self._card("unknown_down", set_id=None)
        self._series("unknown_down", 60.0, 50.0)
        rising = self._compute(direction="rising")
        self.assertEqual(self._ids(rising), ["new_up"])
        self.assertEqual(rising["items"][0]["setReleaseDate"], _d(10))
        falling = self._compute(direction="falling")
        self.assertEqual(self._ids(falling), ["old_down", "unknown_down"])
        self.assertIsNone(falling["items"][1]["setReleaseDate"])

    def test_sort_order_and_signs(self) -> None:
        for card_id, then, now in (("a", 40, 44), ("b", 40, 60), ("c", 40, 50),
                                   ("x", 50, 45), ("y", 50, 25), ("z", 50, 40)):
            self._card(card_id)
            self._series(card_id, float(then), float(now))
        rising = self._compute(direction="rising")
        self.assertEqual(self._ids(rising), ["b", "c", "a"])
        self.assertTrue(all(i["changePercent"] > 0 for i in rising["items"]))
        falling = self._compute(direction="falling")
        self.assertEqual(self._ids(falling), ["y", "z", "x"])
        self.assertEqual(falling["items"][0]["changePercent"], -50.0)

    def test_limit_and_cap(self) -> None:
        for i in range(55):
            self._card(f"c{i:02d}")
            self._series(f"c{i:02d}", 30.0, 31.0 + i)
        self.assertEqual(len(self._compute()["items"]), 50)
        self.assertEqual(self._ids(self._compute(limit=3)), ["c54", "c53", "c52"])

    def test_usd_only_never_yen(self) -> None:
        self._card("jp_anchor", language="Japanese")
        self._series("jp_anchor", 6000.0, 9000.0, main=False, currency="JPY")
        self._card("jpy_labelled", language="English")
        self._series("jpy_labelled", 6000.0, 9000.0, main=False, currency="JPY")
        self._card("usd_default")
        self._series("usd_default", 40.0, 50.0, main=False)
        payload = self._compute()
        self.assertEqual(self._ids(payload), ["usd_default"])
        self.assertTrue(all(i["currencyCode"] == "USD" for i in payload["items"]))

    def test_japanese_cards_excluded_even_on_main_lane(self) -> None:
        self._card("jp_main", language="Japanese")
        self._series("jp_main", 40.0, 60.0)
        self._card("en_main")
        self._series("en_main", 40.0, 55.0)
        self.assertEqual(self._ids(self._compute()), ["en_main"])

    def test_glitch_and_flat_anchor_filters_reused(self) -> None:
        self._card("teleport")
        self._series("teleport", 40.0, 40.0)
        self._daily("teleport", 0, main=400.0)  # one 10x step
        self._card("flat_jump")
        for days_ago in range(35, 0, -1):
            self._daily("flat_jump", days_ago, main=40.0)
        self._daily("flat_jump", 0, main=60.0)  # 2 distinct prices only
        self._card("real")
        self._series("real", 40.0, 60.0)
        self.assertEqual(self._ids(self._compute()), ["real"])

    def test_game_filter_and_all(self) -> None:
        self._card("pk")
        self._series("pk", 40.0, 50.0)
        self._card("op", game="onepiece", set_id=None)
        self._series("op", 40.0, 60.0)
        self.assertEqual(self._ids(self._compute(game="pokemon")), ["pk"])
        self.assertEqual(self._ids(self._compute(game="onepiece")), ["op"])
        merged = self._compute(game="all")
        self.assertEqual(self._ids(merged), ["op", "pk"])
        self.assertEqual(merged["game"], "all")

    def test_windows(self) -> None:
        self._card("w")
        self._series("w", 40.0, 60.0, window=30)
        thirty = self._compute(window="30d")["items"][0]
        self.assertEqual((thirty["pricePrev"], thirty["priceNow"]), (40.0, 60.0))
        self.assertEqual(thirty["changePercent"], 50.0)
        # 1d: last-2 median vs the 2 before (steady 1%/day climb).
        self._card("daily")
        for days_ago in range(35, -1, -1):
            self._put("daily", days_ago, round(40 * 1.01 ** (35 - days_ago), 2))
        one = {i["cardId"]: i for i in self._compute(window="1d")["items"]}
        self.assertLess(one["w"]["changePercent"], 1.0)  # ramp tail only
        self.assertAlmostEqual(one["daily"]["changePercent"], 2.0, delta=0.3)

    # --- short medians, persistence, cap, listing guard ----------------------

    def test_one_day_spike_rejected(self) -> None:
        self._card("spike")
        self._flat_then_recent("spike", 40.0, [120.0, 40.0, 40.0])
        self._card("spike_fall")
        self._flat_then_recent("spike_fall", 40.0, [21.0, 40.0, 40.0])
        # Medians land back on the flat price: at most a rounding-size move.
        for direction in ("rising", "falling"):
            for item in self._compute(direction=direction)["items"]:
                self.assertLess(abs(item["changePercent"]), 0.1, item)

    def test_move_must_hold(self) -> None:
        self._card("unheld")  # median 60, only one point within 15%
        self._flat_then_recent("unheld", 40.0, [80.0, 60.0, 45.0])
        self._card("held")
        self._flat_then_recent("held", 40.0, [61.37, 62.11, 60.53])
        payload = self._compute()
        self.assertEqual(self._ids(payload), ["held"])
        self.assertEqual(payload["items"][0]["priceNow"], 61.37)  # the now-median
        self.assertAlmostEqual(payload["items"][0]["pricePrev"], 40.01, places=2)

    def test_plausibility_cap(self) -> None:
        self._card("x4")  # +350% over 7d
        self._series("x4", 20.0, 90.37)
        self._card("x2")  # +250%: under the 7d/30d cap
        self._series("x2", 20.0, 70.37)
        self.assertEqual(self._ids(self._compute()), ["x2"])
        self._card("d1")  # 1d cap is 150%
        for days_ago in range(35, 1, -1):
            self._put("d1", days_ago, 30.0 + 0.01 * (days_ago % 3))
        self._put("d1", 1, 81.37)
        self._put("d1", 0, 81.37)
        self.assertNotIn("d1", self._ids(self._compute(window="1d")))

    def _step(self, card_id: str, before: float, after: float, *, mid: float | None = None) -> None:
        """Old varied history, flat `before` across the window start, one
        repricing to `after` 4 days ago (optional `mid` stop on day 4)."""
        for days_ago in range(35, 19, -1):
            self._put(card_id, days_ago, before * (0.9 + 0.01 * (days_ago % 5)))
        for days_ago in range(19, 4, -1):
            self._put(card_id, days_ago, before)
        for days_ago in range(4, -1, -1):
            self._put(card_id, days_ago, mid if (mid is not None and days_ago == 4) else after)

    def test_thin_market_single_step_dropped(self) -> None:
        from market_trending import THIN_MARKET_MIN_CHANGE_PCT, THIN_MARKET_MIN_DISTINCT

        self.assertEqual((THIN_MARKET_MIN_CHANGE_PCT, THIN_MARKET_MIN_DISTINCT), (50.0, 3))
        self._card("raichu")  # 140 -> 300 in one step (the ex9-97 shape)
        self._step("raichu", 140.0, 300.0)
        self._card("climb")  # same move through a third in-window price
        self._step("climb", 140.0, 300.0, mid=220.0)
        self._card("small")  # +20% single step: rule does not apply
        self._step("small", 40.0, 48.0)
        self._card("drop")  # -50% single step is dropped too
        self._step("drop", 80.0, 40.0)
        rising = {i["cardId"]: i for i in self._compute()["items"]}
        self.assertEqual(sorted(rising), ["climb", "small"])
        self.assertEqual(rising["climb"]["changePercent"], 114.3)
        self.assertEqual(self._ids(self._compute(direction="falling")), [])

    def test_listing_like_price_guard(self) -> None:
        self._card("listing")  # .99 now, +75%, recent spread 27%
        self._flat_then_recent("listing", 40.0, [69.99, 69.99, 55.0])
        self._card("whole")  # whole dollar, same shape
        self._flat_then_recent("whole", 40.0, [70.0, 70.0, 55.0])
        self._card("listing_flat")  # .99 but flat for 3 days
        self._flat_then_recent("listing_flat", 40.0, [69.99, 69.99, 66.5])
        self._card("organic")  # not listing-like: same shape is fine
        self._flat_then_recent("organic", 40.0, [69.37, 69.37, 55.0])
        self._card("small")  # listing-like but < 50%: guard off
        self._flat_then_recent("small", 40.0, [49.99, 49.99, 44.0])
        self.assertEqual(sorted(self._ids(self._compute())), ["listing_flat", "organic", "small"])

    def test_move_guard_unit(self) -> None:
        from market_trending import passes_move_guards

        ok = dict(window_days=7)
        self.assertTrue(passes_move_guards(recent=[60, 60, 30], now_median=60, change_pct=40, **ok))
        self.assertFalse(passes_move_guards(recent=[90, 60, 30], now_median=60, change_pct=40, **ok))
        self.assertFalse(passes_move_guards(recent=[60, 60, 60], now_median=60, change_pct=301, **ok))
        self.assertFalse(passes_move_guards(recent=[60.37, 60.37], now_median=60.37, change_pct=151, window_days=1))
        self.assertTrue(passes_move_guards(recent=[60.37, 60.37], now_median=60.37, change_pct=149, window_days=1))
        self.assertFalse(passes_move_guards(recent=[59.99, 59.99], now_median=59.99, change_pct=60, **ok))

    def test_service_cache_slices_and_invalidates(self) -> None:
        for i in range(4):
            self._card(f"s{i}")
            self._series(f"s{i}", 30.0, 35.0 + i)
        self.connection.commit()
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        with mock.patch("market_trending.datetime") as fake_dt:
            fake_dt.now.return_value = datetime(TODAY.year, TODAY.month, TODAY.day, tzinfo=timezone.utc)
            full = service.market_trending_cards(direction="rising", window="7d", game="pokemon")
            self.assertEqual(len(full["items"]), 4)
            two = service.market_trending_cards(direction="rising", window="7d", game="pokemon", limit=2)
            self.assertEqual([i["cardId"] for i in two["items"]], ["s3", "s2"])
            self.assertIs(service.market_trending_cards(direction="rising", window="7d", game="pokemon"), full)
            upsert_runtime_setting(service.connection, key="pricing_sync_generation", value=9)
            service.connection.commit()
            again = service.market_trending_cards(direction="rising", window="7d", game="pokemon")
        self.assertIsNot(again, full)
        self.assertEqual(again["items"], full["items"])


if __name__ == "__main__":
    unittest.main()
