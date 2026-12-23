"""market_movers: catalog-wide Top Trends ranking. Guards the same-source
rule (never compare a Scrydex-JPY "then" with a TCGCSV "now"), the $5 floor on
the CURRENT price, the noise filters that keep Scrydex's flat JP anchors out,
top-5-per-game ordering, and the service cache's version-token invalidation.
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from catalog_tools import (  # noqa: E402
    SUPPORTED_GAMES,
    apply_schema,
    connect,
    upsert_card,
    upsert_expansion,
    upsert_fx_rate_snapshot,
    upsert_runtime_setting,
    utc_now,
)
from market_movers import (  # noqa: E402
    compute_top_movers,
    downsample_series,
    is_unsupported_jump,
    market_movers_version_token,
)
from server import SpotlightScanService, _apply_price_history_cells_schema_patch  # noqa: E402

TODAY = date(2026, 9, 8)
JPY_USD = 0.0067


def _d(days_ago: int) -> str:
    return (TODAY - timedelta(days=days_ago)).isoformat()


class MarketMoversTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.database_path = Path(self.tempdir.name) / "movers.sqlite"
        self.connection = connect(self.database_path)
        self.addCleanup(self.connection.close)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        _apply_price_history_cells_schema_patch(self.connection)
        upsert_fx_rate_snapshot(
            self.connection, base_currency="JPY", quote_currency="USD",
            rate=JPY_USD, source="test",
        )
        self.connection.commit()

    # --- seeding helpers --------------------------------------------------

    def _card(self, card_id: str, *, game: str = "pokemon", language: str = "English",
              name: str | None = None, set_id: str | None = None, ptcgo: str | None = None) -> None:
        upsert_card(
            self.connection, card_id=card_id, name=name or card_id.title(),
            set_name="Test Set", number="1/100", rarity="Rare", variant="Raw",
            language=language, game=game, source_provider="scrydex",
            source_record_id=card_id, set_id=set_id, set_ptcgo_code=ptcgo,
            image_small_url=f"https://img/{card_id}.png",
        )

    def _daily(self, card_id: str, days_ago: int, *, default: float | None = None,
               main: float | None = None, currency: str = "USD",
               main_variant: str | None = None) -> None:
        self.connection.execute(
            "INSERT INTO card_price_history_daily (card_id, provider, price_date, "
            "display_currency_code, default_raw_market_price, main_raw_market_price, "
            "main_raw_variant, updated_at) "
            "VALUES (?, 'scrydex', ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(card_id, price_date) DO UPDATE SET "
            "display_currency_code=excluded.display_currency_code, "
            "default_raw_market_price=excluded.default_raw_market_price, "
            "main_raw_market_price=excluded.main_raw_market_price, "
            "main_raw_variant=excluded.main_raw_variant",
            (card_id, _d(days_ago), currency, default, main, main_variant, utc_now()),
        )

    def _series(self, card_id: str, then: float, now: float, *, main: bool = False,
                currency: str = "USD", steps: int = 6) -> None:
        """A monotone ramp from `then` (30d ago) to `now` (today) with `steps`
        distinct values, so the series filter passes."""
        for i in range(steps):
            days_ago = 30 - round(i * 30 / (steps - 1))
            value = then + (now - then) * i / (steps - 1)
            if main:
                self._daily(card_id, days_ago, main=value, currency="USD")
            else:
                self._daily(card_id, days_ago, default=value, currency=currency)

    def _compute(self, **kwargs):
        self.connection.commit()
        return compute_top_movers(self.connection, today=TODAY, **kwargs)

    @staticmethod
    def _items(payload, game="pokemon"):
        return next(g["items"] for g in payload["games"] if g["game"] == game)

    # --- tests --------------------------------------------------------------

    def test_same_source_pair_required(self) -> None:
        # A: main lane "now" but no main "then" -> no Scrydex fallback.
        self._card("a")
        self._series("a", 10.0, 15.0)
        self._daily("a", 0, default=15.0, main=99.0)
        # D: Scrydex-only English USD card -> default_raw pair.
        self._card("d")
        self._series("d", 10.0, 15.0)
        # B: currency flips JPY -> USD between the ends -> excluded.
        self._card("b", language="Japanese")
        self._series("b", 1000.0, 1000.0, currency="JPY")
        self._daily("b", 0, default=50.0, currency="USD")
        # C: both ends main_raw -> main pair, default_raw ignored.
        self._card("c")
        self._series("c", 20.0, 30.0, main=True)
        self._daily("c", 30, default=1.0, main=20.0)
        self._daily("c", 0, default=500.0, main=30.0)
        items = self._items(self._compute())
        by_id = {item["cardId"]: item for item in items}
        self.assertEqual(set(by_id), {"c", "d"})
        self.assertEqual(by_id["d"]["source"], "default_raw")
        self.assertEqual(by_id["d"]["changePercent"], 50.0)
        self.assertEqual(by_id["c"]["source"], "main_raw")
        self.assertEqual((by_id["c"]["priceThen"], by_id["c"]["priceNow"]), (20.0, 30.0))

    def test_main_lane_printing_switch_is_not_a_gain(self) -> None:
        # Espeon ex shape: the main lane tracked a cheap reprint, then the
        # variant-default fix re-pointed it at the real holo mid-window.
        self._card("espeon")
        for days_ago, price in ((30, 39.75), (20, 39.70), (16, 39.69)):
            self._daily("espeon", days_ago, main=price, main_variant="Normal")
        for days_ago, price in ((9, 360.0), (4, 361.0), (0, 362.62)):
            self._daily("espeon", days_ago, main=price, main_variant="Holofoil")
        # Same printing end to end, and only that printing's rows feed the series.
        self._card("steady")
        for days_ago, price in ((30, 10.0), (20, 11.0), (10, 12.0), (0, 13.0)):
            self._daily("steady", days_ago, main=price, main_variant="Holofoil")
        self._daily("steady", 25, main=900.0, main_variant="Normal")
        items = self._items(self._compute())
        self.assertEqual([item["cardId"] for item in items], ["steady"])
        self.assertEqual(items[0]["sparkPoints"], [10.0, 11.0, 12.0, 13.0])

    def test_five_dollar_floor_applies_to_price_now(self) -> None:
        self._card("cheap")
        self._series("cheap", 3.0, 4.99)   # +66%, but ends under $5
        self._card("edge")
        self._series("edge", 4.0, 5.0)     # +25%, exactly $5
        items = self._items(self._compute())
        self.assertEqual([item["cardId"] for item in items], ["edge"])

    def test_scrydex_jpy_and_japanese_default_raw_never_rank(self) -> None:
        # JPY-labelled Scrydex series: excluded even with an FX rate.
        self._card("jp", language="Japanese")
        self._series("jp", 1000.0, 1500.0, currency="JPY")
        # Yen-sized values labelled USD (prod Umbreon adv4_ja-62 shape).
        self._card("adv4_ja-62", language="Japanese")
        self._series("adv4_ja-62", 15000.0, 21000.0, currency="USD")
        # Japanese card on the TCGCSV main lane is real USD -> ranks.
        self._card("bw1w_ja-27", language="Japanese")
        self._series("bw1w_ja-27", 6.0, 9.0, main=True)
        items = self._items(self._compute())
        self.assertEqual([item["cardId"] for item in items], ["bw1w_ja-27"])
        self.assertEqual(items[0]["source"], "main_raw")

    def test_newest_row_without_main_raw_keeps_the_main_lane(self) -> None:
        # Prod 2026-11-17: Scrydex wrote tomorrow's row before TCGCSV did.
        self._card("umbreon")
        for days_ago, price in ((30, 10.0), (20, 11.0), (10, 12.0), (1, 13.0)):
            self._daily("umbreon", days_ago, default=price * 100, main=price)
        self._daily("umbreon", 0, default=9000.0)
        item = self._items(self._compute())[0]
        self.assertEqual(item["source"], "main_raw")
        self.assertEqual((item["priceThen"], item["priceNow"]), (10.0, 13.0))
        self.assertEqual(item["nowDate"], _d(1))
        self.assertEqual(item["sparkPoints"], [10.0, 11.0, 12.0, 13.0])

    def test_single_step_outlier_jump_is_dropped(self) -> None:
        # Lucario ru1-12: flat ~$280, then one step to $2997.81.
        self._card("ru1-12")
        for days_ago in range(30, 7, -1):
            self._daily("ru1-12", days_ago, main=280.48 if days_ago > 27 else 279.99)
        for days_ago in range(7, -1, -1):
            self._daily("ru1-12", days_ago, main=2997.81 - days_ago)
        # A dip-and-recover spike mid-series also disqualifies.
        self._card("dip")
        for days_ago, price in ((30, 10.0), (20, 11.0), (15, 0.5), (10, 12.0), (0, 14.0)):
            self._daily("dip", days_ago, main=price)
        # A 4x move that climbs through intermediate prices is kept.
        self._card("climb")
        for days_ago, price in ((30, 10.0), (24, 15.0), (18, 22.0), (12, 30.0), (0, 40.0)):
            self._daily("climb", days_ago, main=price)
        items = self._items(self._compute())
        self.assertEqual([item["cardId"] for item in items], ["climb"])

    def _cell(self, card_id: str, days_ago: int, low: float | None, market: float, high: float | None,
              *, variant: str = "Holofoil") -> None:
        self.connection.execute(
            "INSERT INTO card_price_history_cell (card_id, provider, price_date, lane, cell_key, variant_key, "
            "condition, currency_code, low, market, high, updated_at) "
            "VALUES (?, 'tcgcsv', ?, 'raw_main', ?, ?, 'NM', 'USD', ?, ?, ?, ?)",
            (card_id, _d(days_ago), f"raw_main|{variant}|NM", variant, low, market, high, utc_now()),
        )

    def test_last_listing_is_not_a_gain(self) -> None:
        # Gengar ex ex6-108, prod 2026-12-22: 1539.99 -> 3519.99 -> 5499.99, the last copy's asking price.
        self._card("gengar")
        for days_ago in range(30, -1, -1):
            price = 1539.99 if days_ago > 15 else 3519.99 if days_ago > 5 else 5499.99
            self._daily("gengar", days_ago, main=price, main_variant="Holofoil")
        self.assertEqual(self._items(self._compute()), [])

    def test_one_listing_at_either_end_never_ranks(self) -> None:
        # Smooth +50% climbs: only the listings behind the end prices differ.
        for card_id in ("now-thin", "then-thin", "market", "no-high"):
            self._card(card_id)
            for i in range(6):
                self._daily(card_id, 30 - i * 6, main=20.0 + 2 * i, main_variant="Holofoil")
            self._cell(card_id, 30, 18.0, 20.0, 40.0)
        self._cell("now-thin", 0, 30.0, 30.0, 30.0)
        self.connection.execute(
            "UPDATE card_price_history_cell SET low = 20.0, high = 20.0 WHERE card_id = 'then-thin'")
        # A cheap card's low can equal its market while other copies are listed higher.
        self._cell("market", 0, 30.0, 30.0, 45.0)
        self._cell("no-high", 0, 30.0, 30.0, None)
        # Another printing's single listing says nothing about this one.
        self._cell("market", 0, 99.0, 99.0, 99.0, variant="Reverse Holofoil")
        self.assertEqual([item["cardId"] for item in self._items(self._compute())], ["market", "no-high"])

    def test_one_listing_on_the_daily_row(self) -> None:
        # No TCGplayer cell: the daily row's own low/market/high decide, for either price source.
        for card_id, main in (("scrydex", False), ("main", True), ("other-price", True)):
            self._card(card_id)
            self._series(card_id, 20.0, 30.0, main=main)
        self.connection.execute(
            "UPDATE card_price_history_daily SET default_raw_low_price = 30, default_raw_market_price = 30, "
            "default_raw_high_price = 30 WHERE price_date = ? AND card_id IN ('scrydex', 'main')", (_d(0),))
        self.connection.execute(
            "UPDATE card_price_history_daily SET default_raw_low_price = 9, default_raw_market_price = 9, "
            "default_raw_high_price = 9 WHERE price_date = ? AND card_id = 'other-price'", (_d(0),))
        self.assertEqual([item["cardId"] for item in self._items(self._compute())], ["other-price"])

    def test_thin_leaders_make_room_for_the_next_card(self) -> None:
        for i in range(7):
            self._card(f"p{i}")
            self._series(f"p{i}", 10.0, 12.0 + i, main=True)
        self._daily("p6", 0, default=18.0, main=18.0)
        self.connection.execute(
            "UPDATE card_price_history_daily SET default_raw_low_price = 18, default_raw_high_price = 18 "
            "WHERE card_id = 'p6' AND price_date = ?", (_d(0),))
        self.assertEqual([i["cardId"] for i in self._items(self._compute())], ["p5", "p4", "p3", "p2", "p1"])

    def test_unsupported_jump(self) -> None:
        self.assertTrue(is_unsupported_jump([5.0, 5.0, 14.0, 35.0]))  # +600% over three prices
        self.assertTrue(is_unsupported_jump([10.0, 10.1, 10.2, 10.3, 10.2, 28.0, 28.0]))  # one step, then still
        self.assertFalse(is_unsupported_jump([10.0, 10.1, 10.2, 25.0, 26.0, 24.5, 27.0]))  # re-priced since
        self.assertFalse(is_unsupported_jump([10.0, 15.0, 22.0, 30.0, 40.0]))  # a climb
        self.assertFalse(is_unsupported_jump([10.0, 15.0, 20.0]))  # exactly double: the older gates decide
        self.assertTrue(is_unsupported_jump([100.0, 60.0, 30.0]))
        # A month needs more: Dusclops ex8-7 repriced a handful of times on its way from $5 to $35.
        month = [5.0] * 11 + [13.0] * 3 + [33.5] * 7 + [34.0, 34.5] + [35.0] * 8
        self.assertTrue(is_unsupported_jump(month))
        self.assertFalse(is_unsupported_jump([10.0 + i for i in range(31)]))
        self.assertFalse(is_unsupported_jump([100.0, 85.0, 70.0, 55.0, 40.0, 25.0, 10.0]))
        self.assertFalse(is_unsupported_jump([]))

    def test_noise_filters(self) -> None:
        # Flat anchor that jumps once: only two distinct prices -> excluded.
        self._card("anchor")
        for days_ago in range(30, 0, -1):
            self._daily("anchor", days_ago, default=20.0)
        self._daily("anchor", 0, default=30.0)
        # Glitch: +2000% -> excluded even with a smooth series.
        self._card("glitch")
        self._series("glitch", 10.0, 210.0)
        # Genuine mover with several distinct values -> included.
        self._card("real")
        self._series("real", 10.0, 16.0)
        # Loser -> excluded (gainers only).
        self._card("loser")
        self._series("loser", 20.0, 10.0)
        items = self._items(self._compute())
        self.assertEqual([item["cardId"] for item in items], ["real"])
        self.assertEqual(items[0]["changePercent"], 60.0)

    def test_top_five_per_game_in_game_order(self) -> None:
        for i in range(7):
            self._card(f"p{i}", language="Japanese" if i % 2 else "English")
            self._series(f"p{i}", 10.0, 10.0 + i + 1, main=bool(i % 2))
        self._card("op1", game="onepiece")
        self._series("op1", 10.0, 12.0)
        self._card("op2", game="onepiece")
        self._series("op2", 10.0, 30.0)
        payload = self._compute()
        self.assertEqual([g["game"] for g in payload["games"]], list(SUPPORTED_GAMES))
        pokemon = self._items(payload, "pokemon")
        self.assertEqual([item["cardId"] for item in pokemon], ["p6", "p5", "p4", "p3", "p2"])
        self.assertEqual([item["cardId"] for item in self._items(payload, "onepiece")], ["op2", "op1"])
        self.assertEqual(self._items(payload, "lorcana"), [])
        self.assertTrue(all(item["changePercent"] > 0 for item in pokemon))

    def test_then_anchor_tolerance(self) -> None:
        # Only a row 38 days back -> outside the 30..37 window -> no pair.
        self._card("far")
        self._daily("far", 38, default=10.0)
        for days_ago in (2, 1, 0):
            self._daily("far", days_ago, default=15.0 + days_ago)
        # Rows at -36 and -33 -> the -33 one anchors "then".
        self._card("near")
        self._daily("near", 36, default=8.0)
        self._daily("near", 33, default=10.0)
        for days_ago in (2, 1, 0):
            self._daily("near", days_ago, default=13.0 + days_ago)
        items = self._items(self._compute())
        self.assertEqual([item["cardId"] for item in items], ["near"])
        self.assertEqual(items[0]["thenDate"], _d(33))
        self.assertEqual(items[0]["nowDate"], _d(0))
        self.assertEqual(items[0]["priceThen"], 10.0)

    def test_stale_sync_yields_empty_games(self) -> None:
        self._card("old")
        self._series("old", 10.0, 20.0)
        payload = compute_top_movers(self.connection, today=TODAY + timedelta(days=10))
        self.assertEqual(payload["asOfDate"], _d(0))
        self.assertTrue(all(g["items"] == [] for g in payload["games"]))

    def test_sparkline_shape(self) -> None:
        self._card("spark")
        for days_ago in range(30, -1, -1):
            self._daily("spark", days_ago, default=10.0 + (30 - days_ago) * 0.5)
        item = self._items(self._compute())[0]
        self.assertLessEqual(len(item["sparkPoints"]), 30)
        self.assertEqual(item["sparkPoints"][0], item["priceThen"])
        self.assertEqual(item["sparkPoints"][-1], item["priceNow"])
        self.assertEqual(len(downsample_series([float(i) for i in range(45)])), 30)

    def test_item_fields_and_set_code(self) -> None:
        upsert_expansion(
            self.connection, expansion_id="op01", name="Romance Dawn", code="OP-01",
            game="onepiece", language="English",
        )
        self._card("zoro", game="onepiece", name="Roronoa Zoro", set_id="op01")
        self._series("zoro", 12.95, 41.16)
        self._card("noexp", game="onepiece", set_id="missing", ptcgo="PTC")
        self._series("noexp", 10.0, 12.0)
        items = {item["cardId"]: item for item in self._items(self._compute(), "onepiece")}
        self.assertEqual(items["zoro"]["setCode"], "OP-01")
        self.assertEqual(items["zoro"]["setName"], "Test Set")
        self.assertEqual(items["zoro"]["imageUrl"], "https://img/zoro.png")
        self.assertEqual(items["zoro"]["name"], "Roronoa Zoro")
        self.assertEqual(items["noexp"]["setCode"], "PTC")

    def test_window_comes_from_env_with_a_30_day_default(self) -> None:
        from unittest import mock

        from server import _market_movers_window_days

        with mock.patch.dict("os.environ", {}, clear=False):
            import os
            os.environ.pop("MARKET_MOVERS_WINDOW_DAYS", None)
            self.assertEqual(_market_movers_window_days(), 30)
        with mock.patch.dict("os.environ", {"MARKET_MOVERS_WINDOW_DAYS": "10"}):
            self.assertEqual(_market_movers_window_days(), 10)
        with mock.patch.dict("os.environ", {"MARKET_MOVERS_WINDOW_DAYS": "junk"}):
            self.assertEqual(_market_movers_window_days(), 30)
        # The service honours it: a 10-day window pairs a card that only has
        # 10 days of history.
        self._card("short")
        for days_ago in range(10, -1, -1):
            self._daily("short", days_ago, default=10.0 + (10 - days_ago))
        self.connection.commit()
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        with mock.patch.dict("os.environ", {"MARKET_MOVERS_WINDOW_DAYS": "10"}):
            with mock.patch("market_movers.datetime") as fake_dt:
                fake_dt.now.return_value = datetime(TODAY.year, TODAY.month, TODAY.day, tzinfo=timezone.utc)
                payload = service.market_top_movers()
        self.assertEqual(payload["windowDays"], 10)
        self.assertEqual([i["cardId"] for i in self._items(payload)], ["short"])

    def test_service_cache_invalidates_on_new_price_date_or_generation(self) -> None:
        self._card("svc")
        self._series("svc", 10.0, 15.0)
        self.connection.commit()
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        first = service.market_top_movers()
        self.assertIs(service.market_top_movers(), first)
        upsert_runtime_setting(service.connection, key="pricing_sync_generation", value=7)
        service.connection.commit()
        second = service.market_top_movers()
        self.assertIsNot(second, first)
        token = market_movers_version_token(service.connection)
        self.assertIn("psg:7", token)
        result = service.prewarm_market_movers(source="test")
        self.assertTrue(result["warmed"])
        self.assertIn(30, service._market_movers_cache)


if __name__ == "__main__":
    unittest.main()
