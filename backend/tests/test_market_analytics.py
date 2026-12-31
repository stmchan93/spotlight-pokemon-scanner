"""market_analytics: the Market Analytics tab payloads (pulse/index, breadth,
heatmap, bargains, breaking out, set baskets, grading) and the card-page price
position. Guards the USD/same-printing rules, price_quality exclusion, the
collectibility filter, windowLabel honesty, the version-token skip, and the
HTTP routes' guest/owner split.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from catalog_tools import apply_schema, connect, upsert_card, upsert_runtime_setting, utc_now  # noqa: E402
import market_analytics  # noqa: E402
import meta_pulse  # noqa: E402
import price_lows  # noqa: E402
from server import SpotlightScanService, _apply_price_history_cells_schema_patch  # noqa: E402

# Graded-cell freshness reads the wall clock (find_top_graded's rule), so the
# fixture lives on the real calendar.
TODAY = datetime.now(timezone.utc).date()


def _d(days_ago: int) -> str:
    return (TODAY - timedelta(days=days_ago)).isoformat()


class MarketAnalyticsFixture(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.database_path = Path(self.tempdir.name) / "analytics.sqlite"
        self.connection = connect(self.database_path)
        self.addCleanup(self.connection.close)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        _apply_price_history_cells_schema_patch(self.connection)
        self.connection.commit()

    def _card(
        self, card_id: str, *, set_id: str = "sv1", name: str | None = None, language: str = "English",
        game: str = "pokemon", supertype: str = "Pokémon", rarity: str = "Special Illustration Rare",
        image: bool = True, number: str = "1/100",
    ) -> None:
        upsert_card(
            self.connection, card_id=card_id, name=name or card_id.title(), set_name=f"Set {set_id}",
            number=number, rarity=rarity, variant="Raw", language=language, game=game,
            source_provider="scrydex", source_record_id=card_id, set_id=set_id, supertype=supertype,
            image_url=f"https://img/{card_id}.png" if image else None,
            image_small_url=f"https://img/{card_id}_s.png" if image else None,
        )

    def _daily(self, card_id: str, days_ago: int, *, main: float | None = None, default: float | None = None,
               currency: str = "USD", variant: str | None = "Holofoil") -> None:
        self.connection.execute(
            "INSERT INTO card_price_history_daily (card_id, provider, price_date, display_currency_code, "
            "default_raw_market_price, main_raw_market_price, main_raw_variant, updated_at) "
            "VALUES (?, 'scrydex', ?, ?, ?, ?, ?, ?) ON CONFLICT(card_id, price_date) DO UPDATE SET "
            "display_currency_code=excluded.display_currency_code, "
            "default_raw_market_price=excluded.default_raw_market_price, "
            "main_raw_market_price=excluded.main_raw_market_price, main_raw_variant=excluded.main_raw_variant",
            (card_id, _d(days_ago), currency, default, main, variant if main is not None else None, utc_now()),
        )

    def _path(self, card_id: str, knots: list[tuple[int, float]], *, lane: str = "main",
              variant: str | None = "Holofoil", currency: str = "USD", step: int = 1) -> None:
        """Linear between (days_ago, price) knots, one row every `step` days + today."""
        knots = sorted(knots, key=lambda p: -p[0])
        days = sorted({*range(knots[0][0], -1, -step), *(k[0] for k in knots), 0}, reverse=True)
        for day in days:
            for (d0, v0), (d1, v1) in zip(knots, knots[1:]):
                if d0 >= day >= d1:
                    value = v0 if d0 == d1 else v0 + (v1 - v0) * (d0 - day) / (d0 - d1)
                    break
            else:
                value = knots[-1][1]
            if lane == "main":
                self._daily(card_id, day, main=round(value, 2), variant=variant)
            else:
                self._daily(card_id, day, default=round(value, 2), currency=currency)

    def _graded(self, card_id: str, grade: str, market: float, *, variant: str = "Holofoil", days_ago: int = 0) -> None:
        self.connection.execute(
            "INSERT INTO card_price_history_cell (card_id, provider, price_date, lane, cell_key, variant_key, "
            "grader, grade, currency_code, market, updated_at) VALUES (?, 'scrydex', ?, 'graded', ?, ?, 'PSA', ?, "
            "'USD', ?, ?)",
            (card_id, _d(days_ago), f"g|PSA|{grade}|{variant}", variant, grade, market, utc_now()),
        )

    def _set_index(self, set_id: str, change: float, *, window_days: int = 30, game: str = "pokemon") -> None:
        meta_pulse.ensure_schema(self.connection)
        for key, segment in (
            (meta_pulse.set_index_group_key(set_id), meta_pulse.SET_INDEX_SEGMENT_KEY),
            (meta_pulse.set_group_key(set_id), meta_pulse.SET_SEGMENT_KEY),
        ):
            self.connection.execute(
                "INSERT OR REPLACE INTO meta_pulse_groups (game, as_of_date, window_days, lane, group_key, segment_key, "
                "label, description, median_change_percent, value_now, value_then, value_change_usd, card_count, "
                "moved_card_count, spark_points_json, computed_at, sort_score) "
                "VALUES (?, ?, ?, 'raw', ?, ?, ?, '10 cards', ?, 100, 100, 0, 10, 8, '[]', ?, ?)",
                (game, _d(0), window_days, key, segment, f"Set {set_id}", change, utc_now(), change),
            )
        self.connection.execute(
            "INSERT OR REPLACE INTO meta_pulse_runs (game, as_of_date, window_days, lane, paired_card_count, "
            "moved_card_count, value_now, value_then, group_count, computed_at) "
            "VALUES (?, ?, ?, 'raw', 10, 8, 100, 100, 1, ?)",
            (game, _d(0), window_days, utc_now()),
        )

    def _compute(self) -> dict:
        self.connection.commit()
        _, payloads, sets = market_analytics.compute_market_analytics(self.connection, today=TODAY)
        self.sets = sets
        return payloads

    def _payload(self, game: str = "pokemon", window_days: int = 30) -> dict:
        return self._compute()[(game, window_days)]


class PulseAndHeatmapTests(MarketAnalyticsFixture):
    def test_index_breadth_sparkline_and_window_label(self) -> None:
        self._card("up")
        self._path("up", [(120, 100.0), (30, 100.0), (0, 120.0)])  # +20%
        self._card("down")
        self._path("down", [(120, 50.0), (30, 50.0), (0, 40.0)])  # -20%
        self._card("flat")
        self._path("flat", [(120, 20.0), (30, 20.0), (0, 20.1)])  # +0.5% = flat
        self._card("penny")  # under the $10 liquid floor: not in breadth/index
        self._path("penny", [(120, 2.0), (30, 2.0), (0, 4.0)])
        payload = self._payload()
        pulse = payload["pulse"]
        self.assertEqual(pulse["breadth"], {"up": 1, "down": 1, "flat": 1, "upPct": 33.3})
        self.assertEqual(pulse["indexValueUsd"], 180.1)
        self.assertAlmostEqual(pulse["changePct"], (180.1 - 170.0) / 170.0 * 100, places=1)
        self.assertEqual(pulse["sparkline"][0]["value"], 170.0)
        self.assertEqual(pulse["sparkline"][-1], {"date": _d(0), "value": 180.1})
        self.assertLessEqual(len(pulse["sparkline"]), market_analytics.SPARK_POINTS)
        self.assertEqual(payload["windowLabel"], "past 30 days")
        self.assertEqual(payload["asOf"], _d(0))
        # Never discloses coverage.
        self.assertNotIn("daysCovered", json.dumps(payload))

    def test_window_label_recently_when_history_is_short(self) -> None:
        self._card("young")
        self._path("young", [(20, 100.0), (0, 120.0)])
        payloads = self._compute()
        self.assertEqual(payloads[("pokemon", 90)]["windowLabel"], "recently")
        self.assertEqual(payloads[("pokemon", 7)]["windowLabel"], "past week")

    def test_usd_only_same_printing_and_quality_exclusions(self) -> None:
        self._card("jp-anchor", language="Japanese")  # Scrydex JP default-raw: never used
        self._path("jp-anchor", [(60, 5000.0), (0, 9000.0)], lane="default")
        self._card("jp-tcg", language="Japanese")  # JP on TCGplayer USD: fine
        self._path("jp-tcg", [(60, 30.0), (0, 33.0)])
        self._card("repoint")  # printing re-pointed: no pair, still priced now
        for days_ago in range(60, 25, -1):
            self._daily("repoint", days_ago, main=40.0, variant="Reverse Holofoil")
        self._path("repoint", [(24, 400.0), (0, 400.0)], variant="Holofoil")
        self._card("untrusted")  # raw above its own PSA 10: withheld everywhere
        self._path("untrusted", [(60, 300.0), (0, 300.0)])
        self._graded("untrusted", "10", 100.0)
        self._card("sealed", supertype="Sealed")
        self._path("sealed", [(60, 100.0), (0, 150.0)])
        payload = self._payload()
        heat = {tile["setId"]: tile for tile in payload["heatmap"]}
        self.assertEqual(heat["sv1"]["cardCount"], 2)  # jp-tcg + repoint; untrusted/sealed/jp-anchor out
        self.assertEqual(heat["sv1"]["totalValueUsd"], 433.0)
        set_cards = [c["cardId"] for c in self.sets[("pokemon", 30)]["sv1"]["cards"]]
        self.assertEqual(set_cards, ["repoint", "jp-tcg"])
        by_id = {c["cardId"]: c for c in self.sets[("pokemon", 30)]["sv1"]["cards"]}
        self.assertIsNone(by_id["repoint"]["changePct"])
        self.assertEqual(by_id["repoint"]["variant"], "Holofoil")
        self.assertAlmostEqual(by_id["jp-tcg"]["changePct"], 5.0, delta=0.6)
        self.assertNotIn("untrusted", json.dumps(payload))

    def test_glitch_pairs_and_series_stay_out_of_the_index(self) -> None:
        self._card("glitch")
        self._path("glitch", [(60, 100.0), (1, 100.0)])
        self._daily("glitch", 0, main=1000.0)  # one teleporting print
        self._card("real")
        self._path("real", [(60, 50.0), (0, 55.0)])
        pulse = self._payload()["pulse"]
        self.assertEqual(pulse["indexValueUsd"], 55.0)

    def test_heatmap_ranks_sets_by_total_value_and_thin_games_are_empty(self) -> None:
        for i, set_id in enumerate(("a", "b", "c")):
            self._card(f"{set_id}-1", set_id=set_id)
            self._path(f"{set_id}-1", [(40, 10.0 * (i + 1)), (0, 10.0 * (i + 1))])
        payloads = self._compute()
        self.assertEqual([t["setId"] for t in payloads[("pokemon", 30)]["heatmap"]], ["c", "b", "a"])
        empty = payloads[("onepiece", 30)]
        self.assertEqual(empty["heatmap"], [])
        self.assertEqual(empty["bargains"], [])
        self.assertIsNone(empty["pulse"]["changePct"])
        self.assertIsNone(empty["you"])

    def test_stale_sync_returns_empty_lists(self) -> None:
        self._card("old")
        for days_ago in range(80, 9, -1):
            self._daily("old", days_ago, main=10.0 + (80 - days_ago) / 7)
        payload = self._payload()
        self.assertEqual(payload["heatmap"], [])
        self.assertIsNone(payload["pulse"]["changePct"])


class ListsTests(MarketAnalyticsFixture):
    def test_bargains_bottom_of_range_with_flat_or_rising_set(self) -> None:
        self._card("cheap-now", set_id="rising")
        self._path("cheap-now", [(85, 100.0), (40, 140.0), (0, 80.0)])  # at the 90d low
        self._card("mid-range", set_id="rising")
        self._path("mid-range", [(85, 100.0), (40, 140.0), (0, 120.0)])  # 50th percentile
        self._card("falling-set", set_id="falling")
        self._path("falling-set", [(85, 100.0), (40, 140.0), (0, 80.0)])
        self._card("bulk-trainer", set_id="rising", supertype="Trainer", rarity="Uncommon")
        self._path("bulk-trainer", [(85, 100.0), (40, 140.0), (0, 80.0)])
        self._card("no-image", set_id="rising", image=False)
        self._path("no-image", [(85, 100.0), (40, 140.0), (0, 80.0)])
        self._set_index("rising", 4.0)
        self._set_index("falling", -8.0)
        payload = self._payload()
        self.assertEqual([b["cardId"] for b in payload["bargains"]], ["cheap-now"])
        bargain = payload["bargains"][0]
        self.assertEqual(bargain["position"], {"lowUsd": 80.0, "highUsd": 140.0, "percentile": 0})
        self.assertEqual(bargain["priceUsd"], 80.0)
        self.assertLess(bargain["changePct"], 0)
        # Set baskets come from Market Watch.
        self.assertEqual([s["setId"] for s in payload["setsRising"]], ["rising"])
        self.assertEqual([s["setId"] for s in payload["setsFalling"]], ["falling"])
        self.assertEqual(payload["setsFalling"][0]["changePct"], -8.0)

    def test_breaking_out_reads_price_highs(self) -> None:
        self._card("rocket")
        self._path("rocket", [(200, 50.0), (60, 50.0), (10, 60.0), (2, 80.0), (0, 81.0)])
        self._card("calm")
        self._path("calm", [(200, 50.0), (60, 60.0), (0, 50.0)])
        self.connection.commit()
        price_lows.refresh_price_lows(self.connection, today=TODAY)
        payload = self._payload()
        self.assertEqual([b["cardId"] for b in payload["breakingOut"]], ["rocket"])
        item = payload["breakingOut"][0]
        self.assertEqual(item["priceUsd"], 81.0)
        self.assertLess(item["previousHighUsd"], 80.0)
        self.assertEqual(item["sparkline"][-1], {"date": _d(0), "value": 81.0})
        self.assertGreater(item["changePct"], 0)

    def test_grading_net_of_fee_same_printing_positive_only(self) -> None:
        self._card("gem")
        self._path("gem", [(40, 20.0), (0, 20.0)])
        self._graded("gem", "10", 150.0)
        self._graded("gem", "9", 60.0)
        self._card("thin")  # 45 - 20 - 30 < 0
        self._path("thin", [(40, 20.0), (0, 20.0)])
        self._graded("thin", "10", 45.0)
        self._card("other-print")  # PSA 10 exists only for a different printing
        self._path("other-print", [(40, 20.0), (0, 20.0)])
        self._graded("other-print", "10", 500.0, variant="1st Edition Holofoil")
        self._card("placeholder")  # a $99,999 listing is not a price
        self._path("placeholder", [(40, 20.0), (0, 20.0)])
        self._graded("placeholder", "10", 99999.0)
        payload = self._payload()
        self.assertEqual(
            payload["grading"],
            [{
                "cardId": "gem", "name": "Gem", "setName": "Set sv1", "number": "1/100",
                "imageUrl": "https://img/gem_s.png", "game": "pokemon", "variant": "Holofoil",
                "rawUsd": 20.0, "psa10Usd": 150.0, "feeUsd": 30.0, "netGainUsd": 100.0, "owned": False,
            }],
        )
        with mock.patch.dict(os.environ, {"MARKET_GRADING_FEE_USD": "135"}):
            self.assertEqual(self._payload()["grading"], [])
        self.assertEqual(market_analytics.version_token(self.connection).split("|fee:")[1][:2], "30")


class CardMoversTests(MarketAnalyticsFixture):
    def test_rising_falling_thresholds_order_jp_rule_and_dedupe(self) -> None:
        self._card("up-big")
        self._path("up-big", [(40, 10.0), (30, 10.0), (0, 20.0)])  # +100%
        self._card("up-small")
        self._path("up-small", [(40, 50.0), (0, 55.0)])  # +10%
        self._card("dup", name="Up-Big", set_id="sv1")  # same name+set as up-big: deduped
        self._path("dup", [(40, 10.0), (0, 19.0)])
        self._card("down")
        self._path("down", [(40, 40.0), (30, 40.0), (0, 30.0)])  # -25%
        self._card("cheap-now")  # ends under $5
        self._path("cheap-now", [(40, 8.0), (0, 4.0)])
        self._card("cheap-then")  # starts under $5
        self._path("cheap-then", [(40, 3.0), (0, 6.0)])  # ~$3.75 at the window start
        self._card("fresh")  # no window-start price
        self._path("fresh", [(10, 10.0), (0, 30.0)])
        self._card("bulk", rarity="Common", supertype="Trainer")  # not collectible
        self._path("bulk", [(40, 10.0), (0, 15.0)])
        self._card("sealed-box", supertype="Sealed")
        self._path("sealed-box", [(40, 100.0), (0, 150.0)])
        self._card("jp-tcg", language="Japanese")  # JP on TCGplayer: kept
        self._path("jp-tcg", [(40, 20.0), (0, 30.0)])
        self._card("jp-anchor", language="Japanese")  # Scrydex JP default lane: never
        self._path("jp-anchor", [(40, 20.0), (0, 30.0)], lane="default")
        self._card("flat")
        self._path("flat", [(40, 20.0), (0, 20.0)])
        payload = self._payload()
        rising, falling = payload["cardsRising"], payload["cardsFalling"]
        self.assertEqual([c["cardId"] for c in rising], ["up-big", "jp-tcg", "up-small"])
        self.assertEqual([c["cardId"] for c in falling], ["down"])
        top = rising[0]
        self.assertEqual(
            {k: top[k] for k in ("priceUsd", "thenPriceUsd", "changePct", "changeUsd", "variant", "setName")},
            {"priceUsd": 20.0, "thenPriceUsd": 10.0, "changePct": 100.0, "changeUsd": 10.0, "variant": "Holofoil",
             "setName": "Set sv1"},
        )
        self.assertEqual(falling[0]["changeUsd"], -10.0)

    def test_empty_payload_has_card_mover_keys(self) -> None:
        payload = market_analytics.empty_payload("pokemon", "30d")
        self.assertEqual((payload["cardsRising"], payload["cardsFalling"]), ([], []))
        self.assertEqual(self._payload("onepiece")["cardsRising"], [])

    def test_your_movers_game_filter_sealed_and_null(self) -> None:
        self._card("pk-up")
        self._card("pk-down")
        self._card("op-up", game="onepiece")
        self._card("pk-box", supertype="Sealed")
        self.connection.commit()
        mover = lambda card_id, change: {  # noqa: E731
            "card_id": card_id, "quantity": 2, "to_usd": 50.0, "change_usd": change, "change_pct": 12.345,
            "variant": "Holofoil",
        }
        summary = {
            "top_gainers": [mover("op-up", 40.0), mover("pk-box", 30.0), mover("pk-up", 22.0)],
            "top_losers": [mover("pk-down", -8.0)],
        }
        out = market_analytics.your_movers(self.connection, summary, "pokemon")
        self.assertEqual([m["cardId"] for m in out["gainers"]], ["pk-up"])
        self.assertEqual(out["gainers"][0]["quantity"], 2)
        self.assertEqual(out["gainers"][0]["changeUsd"], 22.0)
        self.assertEqual(out["gainers"][0]["changePct"], 12.35)
        self.assertEqual(out["gainers"][0]["imageUrl"], "https://img/pk-up_s.png")
        self.assertEqual([m["cardId"] for m in out["losers"]], ["pk-down"])
        self.assertEqual([m["cardId"] for m in market_analytics.your_movers(self.connection, summary, "onepiece")["gainers"]], ["op-up"])
        self.assertIsNone(market_analytics.your_movers(self.connection, summary, "lorcana"))
        self.assertIsNone(market_analytics.your_movers(self.connection, None, "pokemon"))


class CardTrendsAndSetsTests(MarketAnalyticsFixture):
    def test_card_trends_store_every_window_with_mover_guardrails(self) -> None:
        self._card("long")
        self._path("long", [(400, 30.0), (365, 30.0), (90, 20.0), (30, 40.0), (7, 50.0), (0, 60.0)])
        self._card("cheap-then")  # under $5 a year ago: only the shorter windows count
        self._path("cheap-then", [(400, 2.0), (365, 2.0), (90, 10.0), (0, 12.0)])
        self._card("bulk", rarity="Common", supertype="Trainer")
        self._path("bulk", [(400, 10.0), (0, 20.0)])
        self.connection.commit()
        market_analytics.refresh_market_analytics(self.connection, today=TODAY)
        rows = {
            (r[0], r[1]): (r[2], r[3], r[4])
            for r in self.connection.execute(
                "SELECT card_id, window_days, change_pct, price_usd, then_price_usd FROM market_card_trends"
            )
        }
        self.assertEqual(sorted(k for k in rows if k[0] == "long"), [("long", 7), ("long", 30), ("long", 90), ("long", 365)])
        self.assertEqual(rows[("long", 30)], (50.0, 60.0, 40.0))
        self.assertEqual(rows[("long", 90)], (200.0, 60.0, 20.0))
        self.assertNotIn(("cheap-then", 365), rows)
        self.assertIn(("cheap-then", 90), rows)
        self.assertFalse(any(k[0] == "bulk" for k in rows))

    def test_old_card_keyed_trends_table_is_rebuilt(self) -> None:
        self.connection.execute(
            "CREATE TABLE market_card_trends (card_id TEXT PRIMARY KEY, game TEXT NOT NULL, window_days INTEGER NOT NULL, "
            "change_pct REAL NOT NULL, price_usd REAL NOT NULL, then_price_usd REAL NOT NULL)"
        )
        self.connection.execute("INSERT INTO market_card_trends VALUES ('x', 'pokemon', 30, 1, 10, 9)")
        market_analytics.ensure_schema(self.connection)
        pk = [r[1] for r in sorted(self.connection.execute("PRAGMA table_info(market_card_trends)"), key=lambda r: r[5]) if r[5]]
        self.assertEqual(pk, ["card_id", "window_days"])
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM market_card_trends").fetchone()[0], 0)
        market_analytics.ensure_schema(self.connection)  # idempotent on the new shape
        self.connection.execute("INSERT INTO market_card_trends VALUES ('x', 7, 'pokemon', 1, 10, 9, 'main_raw', 'Holofoil')")
        market_analytics.ensure_schema(self.connection)
        self.assertEqual(self.connection.execute("SELECT COUNT(*) FROM market_card_trends").fetchone()[0], 1)

    def test_sets_rising_and_falling_rank_every_gated_set_up_to_20(self) -> None:
        for i in range(25):
            self._set_index(f"up{i:02d}", 3.0 + i)
            self._set_index(f"dn{i:02d}", -3.0 - i)
        self.connection.commit()
        rising, falling = market_analytics._sets_rising_falling(self.connection, "pokemon", 30, {})
        self.assertEqual(len(rising), market_analytics.SETS_EACH)
        self.assertEqual(len(falling), market_analytics.SETS_EACH)
        self.assertEqual(rising[0]["setId"], "up24")
        self.assertEqual(rising[-1]["setId"], "up05")
        self.assertEqual([t["changePct"] for t in falling[:2]], [-27.0, -26.0])
        self.assertEqual(set(rising[0]), {"setId", "name", "logoUrl", "game", "changePct"})


class SetPerformanceTests(MarketAnalyticsFixture):
    def _set(self) -> None:
        self.connection.execute(
            "INSERT INTO expansions (id, game, name, logo_url, created_at, updated_at) "
            "VALUES ('sv8', 'pokemon', 'Surging Sparks', 'https://logo/sv8.png', ?, ?)",
            (utc_now(), utc_now()),
        )
        self._card("a", set_id="sv8")
        self._path("a", [(100, 100.0), (90, 100.0), (0, 150.0)])  # +50%
        self._card("b", set_id="sv8")
        self._path("b", [(100, 50.0), (90, 50.0), (0, 40.0)])  # -20%
        self._card("c", set_id="sv8")
        self._path("c", [(100, 20.0), (90, 20.0), (0, 22.0)])  # +10%
        self._card("d", set_id="sv8")
        self._path("d", [(100, 30.0), (90, 30.0), (0, 30.0)])  # flat
        self._card("e", set_id="sv8")
        self._path("e", [(100, 10.0), (90, 10.0), (0, 11.0)])  # +10%
        self._card("new", set_id="sv8")  # listed mid-window: valued now, not in the basket
        self._path("new", [(20, 500.0), (0, 500.0)])
        self._card("penny", set_id="sv8")  # under $5: in the basket, not in % ranks
        self._path("penny", [(100, 1.0), (90, 1.0), (0, 3.0)])
        self._card("box", set_id="sv8", supertype="Sealed")  # sealed: not a single
        self._path("box", [(100, 100.0), (0, 200.0)])
        self._card("other", set_id="sv1")
        self._path("other", [(100, 100.0), (0, 1.0)])
        self.connection.commit()

    def test_full_set_series_basket_typical_and_movers(self) -> None:
        self._set()
        payload = market_analytics.set_performance(self.connection, "sv8", "90d", today=TODAY)
        self.assertEqual(
            {k: payload[k] for k in ("setId", "game", "window", "windowLabel", "asOf", "cardCount", "pricedCardCount")},
            {"setId": "sv8", "game": "pokemon", "window": "90d", "windowLabel": "past 90 days", "asOf": _d(0),
             "cardCount": 7, "pricedCardCount": 7},
        )
        self.assertEqual((payload["name"], payload["logoUrl"]), ("Surging Sparks", "https://logo/sv8.png"))
        self.assertEqual(payload["fullSetValueUsd"], 756.0)  # every priced single, the new card included
        basket_then, basket_now = 211.0, 256.0  # a+b+c+d+e+penny
        self.assertAlmostEqual(payload["fullSetChangePct"], round((basket_now - basket_then) / basket_then * 100, 2))
        series = payload["series"]
        self.assertLessEqual(len(series), market_analytics.SET_PERF_SERIES_POINTS)
        self.assertEqual(series[0], {"date": _d(90), "valueUsd": basket_then})
        self.assertEqual(series[-1], {"date": _d(0), "valueUsd": basket_now})
        self.assertEqual([p["date"] for p in series], sorted(p["date"] for p in series))
        # Median of a +50, b -20, c +10, d 0, e +10 (penny under $5 is out).
        self.assertEqual(payload["typicalChangePct"], 10.0)
        self.assertEqual([m["cardId"] for m in payload["risers"]], ["a", "c", "e"])
        self.assertEqual([m["cardId"] for m in payload["fallers"]], ["b"])
        self.assertEqual(
            set(payload["risers"][0]),
            {"cardId", "name", "setName", "number", "imageUrl", "game", "variant", "priceUsd", "thenPriceUsd",
             "changePct", "changeUsd"},
        )

    def test_short_window_unknown_set_and_too_few_moves(self) -> None:
        self._set()
        week = market_analytics.set_performance(self.connection, "sv8", "7d", today=TODAY)
        self.assertEqual(week["series"][-1]["valueUsd"], 756.0)  # the new card was priced a week ago too
        self.assertIsNone(market_analytics.set_performance(self.connection, "nope", "30d", today=TODAY))
        lone = market_analytics.set_performance(self.connection, "sv1", "90d", today=TODAY)
        self.assertIsNone(lone["typicalChangePct"])
        self.assertEqual(lone["cardCount"], 1)

    def test_route_and_service_cache(self) -> None:
        from http import HTTPStatus
        from server import SpotlightRequestHandler

        self._set()
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)

        def get(path: str):
            handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
            handler.path = path
            handler.service = service
            captured: dict = {}

            def write_json(status, payload) -> None:
                captured["status"], captured["payload"] = status, payload

            handler._write_json = write_json
            handler.do_GET()
            return captured["status"], captured["payload"]

        status, payload = get("/api/v1/market/sets/sv8/performance?window=90d")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(payload["window"], "90d")
        self.assertEqual(get("/api/v1/market/sets/sv8/performance")[1]["window"], "30d")
        self.assertEqual(get("/api/v1/market/sets/nope/performance"), (HTTPStatus.NOT_FOUND, {"error": "not_found"}))
        self.assertEqual(get("/api/v1/market/sets/sv8/performance?window=2y")[0], HTTPStatus.BAD_REQUEST)
        with mock.patch.object(market_analytics, "set_performance") as build:
            service.market_set_performance(set_id="sv8", window="90d")
            build.assert_not_called()  # same price version: served from the cache


class SetStatsV2Tests(MarketAnalyticsFixture):
    """v2: setsRising/setsFalling carry the /performance full-set stats + spark,
    and GET /api/v1/market/sets/summary serves the same numbers per set."""

    _set = SetPerformanceTests._set

    def test_rising_and_falling_tiles_carry_full_set_stats(self) -> None:
        self._set()
        self._set_index("sv8", 10.0, window_days=90)
        self._set_index("sv1", -40.0, window_days=90)
        self._set_index("gone", 5.0, window_days=90)  # no cards, no expansion row: stats stay null
        payload = self._payload(window_days=90)
        perf = market_analytics.set_performance(self.connection, "sv8", "90d", today=TODAY)
        tile = next(t for t in payload["setsRising"] if t["setId"] == "sv8")
        self.assertEqual(tile["changePct"], 10.0)  # ranking unchanged: the typical card
        self.assertEqual(
            {k: tile[k] for k in ("fullSetValueUsd", "fullSetChangeUsd", "fullSetChangePct", "spark")},
            {k: perf[k] for k in ("fullSetValueUsd", "fullSetChangeUsd", "fullSetChangePct", "spark")},
        )
        self.assertEqual(tile["fullSetValueUsd"], 756.0)
        self.assertEqual(tile["fullSetChangeUsd"], 45.0)  # basket 211 -> 256
        self.assertLessEqual(len(tile["spark"]), market_analytics.SPARK_POINTS)
        self.assertEqual((tile["spark"][0], tile["spark"][-1]), (211.0, 256.0))
        fallen = next(t for t in payload["setsFalling"] if t["setId"] == "sv1")
        self.assertEqual(fallen["fullSetValueUsd"], 1.0)
        gone = next(t for t in payload["setsRising"] if t["setId"] == "gone")
        self.assertEqual(
            {k: gone[k] for k in ("fullSetValueUsd", "fullSetChangeUsd", "fullSetChangePct", "spark")},
            {"fullSetValueUsd": None, "fullSetChangeUsd": None, "fullSetChangePct": None, "spark": []},
        )

    def test_batched_performances_match_one_at_a_time(self) -> None:
        self._set()
        both = market_analytics.set_performances(self.connection, ["sv8", "nope", "sv1"], "90d", today=TODAY)
        self.assertEqual(sorted(both), ["sv1", "sv8"])
        for set_id in ("sv8", "sv1"):
            self.assertEqual(both[set_id], market_analytics.set_performance(self.connection, set_id, "90d", today=TODAY))

    def test_summary_route_order_unknown_game_limits_and_cache(self) -> None:
        from http import HTTPStatus
        from server import SpotlightRequestHandler

        self._set()
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)

        def get(path: str):
            handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
            handler.path = path
            handler.service = service
            captured: dict = {}

            def write_json(status, payload) -> None:
                captured["status"], captured["payload"] = status, payload

            handler._write_json = write_json
            handler.do_GET()
            return captured["status"], captured["payload"]

        status, body = get("/api/v1/market/sets/summary?game=pokemon&window=90d&ids=sv1,nope,sv8,sv1")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual([s["setId"] for s in body["sets"]], ["sv1", "sv8"])
        entry = body["sets"][1]
        self.assertEqual(set(entry), set(market_analytics.SET_SUMMARY_FIELDS))
        perf = get("/api/v1/market/sets/sv8/performance?window=90d")[1]
        self.assertEqual(entry, {k: perf[k] for k in market_analytics.SET_SUMMARY_FIELDS})
        self.assertEqual(entry["typicalChangePct"], 10.0)
        self.assertEqual(get("/api/v1/market/sets/summary?game=onepiece&window=90d&ids=sv8")[1]["sets"], [])
        self.assertEqual(get("/api/v1/market/sets/summary?ids=")[1], {"window": "30d", "sets": []})
        too_many = ",".join(f"s{i}" for i in range(market_analytics.SET_SUMMARY_MAX_IDS + 1))
        self.assertEqual(get(f"/api/v1/market/sets/summary?ids={too_many}")[0], HTTPStatus.BAD_REQUEST)
        self.assertEqual(get("/api/v1/market/sets/summary?ids=sv8&window=2y")[0], HTTPStatus.BAD_REQUEST)
        self.assertEqual(get("/api/v1/market/sets/summary?ids=sv8&game=mtg")[0], HTTPStatus.BAD_REQUEST)
        with mock.patch.object(market_analytics, "set_performances") as build:
            get("/api/v1/market/sets/summary?window=90d&ids=sv8,nope")
            build.assert_not_called()  # every id (the unknown one too) served from the cache


class SetCardsTests(MarketAnalyticsFixture):
    """GET /api/v1/market/sets/{setId}/cards: every single in the set, number order."""

    def _set(self) -> None:
        self.connection.execute(
            "INSERT INTO expansions (id, game, name, logo_url, created_at, updated_at) "
            "VALUES ('sv8', 'pokemon', 'Surging Sparks', 'https://logo/sv8.png', ?, ?)",
            (utc_now(), utc_now()),
        )
        self._card("a", set_id="sv8", number="2/191")
        self._path("a", [(40, 100.0), (30, 100.0), (0, 150.0)])  # +50% on the main lane
        self._card("nohist", set_id="sv8", number="10/191")  # never priced: listed, all null
        self._card("untrusted", set_id="sv8", number="100/191")  # raw above its own PSA 10
        self._path("untrusted", [(40, 300.0), (0, 300.0)])
        self._graded("untrusted", "10", 100.0)
        self._card("stale", set_id="sv8", number="TG01/TG30")  # last row 20 days ago: counted at that value
        for days_ago in range(40, 19, -1):  # 40 -> 50 ramp, no rows after 20 days ago
            self._daily("stale", days_ago, main=40.0 + (40 - days_ago) * 0.5)
        self._card("dflt", set_id="sv8", number="1/191")  # Scrydex default lane, USD
        self._path("dflt", [(40, 20.0), (30, 20.0), (0, 18.0)], lane="default")
        self._card("new", set_id="sv8", number="10a")  # listed mid-window: price, no change
        self._path("new", [(10, 70.0), (0, 70.0)])
        self._card("box", set_id="sv8", supertype="Sealed", number="5")  # sealed: not listed
        self._path("box", [(40, 100.0), (0, 200.0)])
        self._card("other", set_id="sv1", number="3")
        self._path("other", [(40, 10.0), (0, 10.0)])
        self.connection.commit()

    def test_every_single_listed_in_number_order_with_quality_rules(self) -> None:
        self._set()
        payload = market_analytics.set_cards(self.connection, "sv8", "30d", today=TODAY)
        self.assertEqual(
            {k: payload[k] for k in ("setId", "game", "window", "asOf")},
            {"setId": "sv8", "game": "pokemon", "window": "30d", "asOf": _d(0)},
        )
        rows = {row["cardId"]: row for row in payload["cards"]}
        self.assertEqual([row["cardId"] for row in payload["cards"]], ["dflt", "a", "nohist", "new", "untrusted", "stale"])
        self.assertEqual(
            set(rows["a"]),
            {"cardId", "name", "number", "imageUrl", "variant", "rarity", "priceUsd", "thenPriceUsd",
             "changePct", "changeUsd"},
        )
        self.assertEqual(
            {k: rows["a"][k] for k in ("variant", "priceUsd", "thenPriceUsd", "changePct", "changeUsd")},
            {"variant": "Holofoil", "priceUsd": 150.0, "thenPriceUsd": 100.0, "changePct": 50.0, "changeUsd": 50.0},
        )
        self.assertEqual(
            {k: rows["dflt"][k] for k in ("variant", "priceUsd", "thenPriceUsd", "changePct", "changeUsd")},
            {"variant": None, "priceUsd": 18.0, "thenPriceUsd": 20.0, "changePct": -10.0, "changeUsd": -2.0},
        )
        nulls = {"priceUsd": None, "thenPriceUsd": None, "changePct": None, "changeUsd": None}
        self.assertEqual({k: rows["nohist"][k] for k in nulls}, nulls)
        self.assertEqual(rows["untrusted"]["priceUsd"], 300.0)  # shown, never hidden for its PSA 10
        self.assertEqual((rows["new"]["priceUsd"], rows["new"]["changePct"]), (70.0, None))
        # Stale: the last value (20 days ago) vs 30 days ago (45.0 on the 40 -> 50 ramp).
        self.assertEqual(
            {k: rows["stale"][k] for k in ("priceUsd", "thenPriceUsd", "changePct")},
            {"priceUsd": 50.0, "thenPriceUsd": 45.0, "changePct": 11.11},
        )
        perf = market_analytics.set_performance(self.connection, "sv8", "30d", today=TODAY)
        self.assertEqual(perf["pricedCardCount"], 3)  # a, dflt, new: performance withholds stale
        self.assertIsNone(market_analytics.set_cards(self.connection, "nope", "30d", today=TODAY))

    def test_number_sort_key(self) -> None:
        numbers = ["TG01", "100", "SV10", "2", "", "10", "1/191", "TG10", "TG2", None, "010a"]
        ordered = sorted(numbers, key=market_analytics._number_sort_key)
        self.assertEqual(ordered[:5], ["1/191", "2", "10", "010a", "100"])
        self.assertEqual(ordered[5:9], ["SV10", "TG01", "TG2", "TG10"])
        self.assertEqual(set(ordered[9:]), {"", None})

    def test_route_errors_and_cache(self) -> None:
        from http import HTTPStatus
        from server import SpotlightRequestHandler

        self._set()
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)

        def get(path: str):
            handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
            handler.path = path
            handler.service = service
            captured: dict = {}

            def write_json(status, payload) -> None:
                captured["status"], captured["payload"] = status, payload

            handler._write_json = write_json
            handler.do_GET()
            return captured["status"], captured["payload"]

        status, body = get("/api/v1/market/sets/sv8/cards?window=90d&game=pokemon")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual((body["window"], len(body["cards"])), ("90d", 6))
        self.assertEqual(get("/api/v1/market/sets/sv8/cards")[1]["window"], "30d")
        self.assertEqual(get("/api/v1/market/sets/nope/cards"), (HTTPStatus.NOT_FOUND, {"error": "not_found"}))
        self.assertEqual(
            get("/api/v1/market/sets/sv8/cards?game=onepiece"), (HTTPStatus.NOT_FOUND, {"error": "not_found"})
        )
        self.assertEqual(get("/api/v1/market/sets/sv8/cards?window=2y")[0], HTTPStatus.BAD_REQUEST)
        self.assertEqual(get("/api/v1/market/sets/sv8/cards?game=mtg")[0], HTTPStatus.BAD_REQUEST)
        with mock.patch.object(market_analytics, "set_cards") as build:
            self.assertEqual(get("/api/v1/market/sets/sv8/cards?window=90d")[1], body)
            get("/api/v1/market/sets/nope/cards")
            build.assert_not_called()  # same price version: served from the cache (unknown set too)


class PricePositionTests(MarketAnalyticsFixture):
    def test_raw_position_over_the_covered_window(self) -> None:
        self._card("pdp")
        self._path("pdp", [(120, 150.0), (85, 100.0), (60, 200.0), (0, 125.0)])
        position = market_analytics.price_position(self.connection, "pdp", today=TODAY)
        self.assertEqual(position, {
            "currentUsd": 125.0, "lowUsd": 100.0, "highUsd": 200.0, "percentile": 25, "windowLabel": "past 90 days",
        })

    def test_spike_dropped_and_short_or_flat_history_is_none(self) -> None:
        self._card("spiky")
        self._path("spiky", [(40, 100.0), (0, 110.0)])
        self._daily("spiky", 20, main=900.0)
        position = market_analytics.price_position(self.connection, "spiky", today=TODAY)
        self.assertLess(position["highUsd"], 200.0)
        self.assertEqual(position["windowLabel"], "past 30 days")
        self._card("new")
        self._path("new", [(5, 100.0), (0, 110.0)])
        self.assertIsNone(market_analytics.price_position(self.connection, "new", today=TODAY))
        self._card("flat")
        self._path("flat", [(60, 100.0), (0, 100.0)])
        self.assertIsNone(market_analytics.price_position(self.connection, "flat", today=TODAY))
        with self.assertRaises(KeyError):
            market_analytics.price_position(self.connection, "nope", today=TODAY)

    def test_untrusted_stale_and_japanese_anchor(self) -> None:
        self._card("over-slab")
        self._path("over-slab", [(60, 300.0), (0, 320.0)])
        self._graded("over-slab", "10", 100.0)
        self.assertIsNotNone(market_analytics.price_position(self.connection, "over-slab", variant="Holofoil", today=TODAY))
        self._card("stale")
        for days_ago in range(90, 29, -1):
            self._daily("stale", days_ago, main=100.0 + (90 - days_ago))
        self.assertIsNone(market_analytics.price_position(self.connection, "stale", today=TODAY))
        self._card("jp", language="Japanese")
        self._path("jp", [(60, 5000.0), (0, 9000.0)], lane="default")
        self.assertIsNone(market_analytics.price_position(self.connection, "jp", today=TODAY))

    def test_graded_position(self) -> None:
        self._card("slab")
        for days_ago, value in ((40, 200.0), (25, 200.0), (20, 400.0), (10, 300.0), (0, 250.0)):
            self._graded("slab", "10", value, days_ago=days_ago)
        position = market_analytics.price_position(self.connection, "slab", grader="PSA", grade="10", today=TODAY)
        self.assertEqual((position["lowUsd"], position["highUsd"], position["percentile"]), (200.0, 400.0, 25))
        self.assertEqual(position["windowLabel"], "past 30 days")


class RefreshAndServiceTests(MarketAnalyticsFixture):
    def test_refresh_skips_when_version_unchanged_and_reads_back(self) -> None:
        self._card("x")
        self._path("x", [(40, 20.0), (0, 25.0)])
        self.connection.commit()
        first = market_analytics.refresh_market_analytics(self.connection, today=TODAY)
        self.assertEqual(first["payloads"], len(market_analytics.SUPPORTED_GAMES) * len(market_analytics.WINDOWS))
        self.assertTrue(market_analytics.refresh_market_analytics(self.connection, today=TODAY)["skipped"])
        upsert_runtime_setting(self.connection, key="pricing_sync_generation", value=9)
        self.connection.commit()
        self.assertNotIn("skipped", market_analytics.refresh_market_analytics(self.connection, today=TODAY))
        stored = market_analytics.read_payload(self.connection, "pokemon", 30)
        self.assertEqual(stored["heatmap"][0]["setId"], "sv1")
        self.assertEqual(market_analytics.read_set_payload(self.connection, "pokemon", 30, "sv1")["cards"][0]["cardId"], "x")

    def test_service_guest_owner_and_set_reads(self) -> None:
        self._card("gem")
        self._path("gem", [(40, 20.0), (0, 20.0)])
        self._graded("gem", "10", 150.0)
        self.connection.commit()
        market_analytics.refresh_market_analytics(self.connection, today=TODAY)
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        with mock.patch.object(service, "_kick_market_analytics_refresh") as kick:
            guest = service.market_analytics(game="pokemon", window="30d", owner_user_id=None)
            kick.assert_not_called()
        self.assertIsNone(guest["you"])
        self.assertIsNone(guest["yourMovers"])
        self.assertFalse(guest["grading"][0]["owned"])
        summary = {
            "holdings_count": 2, "value_usd": 500.0, "change_pct": 4.2,
            "top_gainers": [{"card_id": "gem", "quantity": 1, "to_usd": 20.0, "change_usd": 3.0, "change_pct": 17.65}],
            "top_losers": [],
        }
        with mock.patch("mcp_server.tools.CollectionTools.get_portfolio_summary", return_value=summary):
            with mock.patch.object(service, "_market_analytics_owned_ids", return_value={"gem"}):
                mine = service.market_analytics(game="pokemon", window="30d", owner_user_id="user-1")
        self.assertTrue(mine["grading"][0]["owned"])
        self.assertEqual(mine["you"], {
            "changePct": 4.2, "valueUsd": 500.0, "marketChangePct": mine["pulse"]["changePct"],
            "beatsMarket": 4.2 > (mine["pulse"]["changePct"] or 0),
        })
        self.assertEqual([m["cardId"] for m in mine["yourMovers"]["gainers"]], ["gem"])
        self.assertEqual(mine["yourMovers"]["losers"], [])
        # Other games' movers are filtered out (null when nothing is left).
        with mock.patch("mcp_server.tools.CollectionTools.get_portfolio_summary", return_value=summary):
            other = service.market_analytics(game="onepiece", window="30d", owner_user_id="user-1")
        self.assertIsNone(other["yourMovers"])
        # The shared cached payload is never mutated by a caller's fields.
        self.assertIsNone(service.market_analytics(game="pokemon", window="30d", owner_user_id=None)["you"])
        zoom = service.market_heatmap_set(game="pokemon", set_id="sv1", window="30d")
        self.assertEqual((zoom["setId"], zoom["window"], zoom["windowLabel"]), ("sv1", "30d", "past 30 days"))
        self.assertIsNone(service.market_heatmap_set(game="pokemon", set_id="nope", window="30d"))

    def test_stale_store_kicks_a_background_refresh_and_empty_shape_when_never_computed(self) -> None:
        self._card("x")
        self._path("x", [(40, 20.0), (0, 25.0)])
        self.connection.commit()
        service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        with mock.patch.object(service, "_kick_market_analytics_refresh") as kick:
            payload = service.market_analytics(game="pokemon", window="7d", owner_user_id=None)
        kick.assert_called_once()
        self.assertEqual(payload["heatmap"], [])
        self.assertEqual(payload["window"], "7d")

    def test_mirrored_constants_match_their_sources(self) -> None:
        from mcp_server.assistant import compact
        from mcp_server import tools

        self.assertEqual(market_analytics.WINDOW_PHRASES, compact.WINDOW_PHRASES)
        self.assertEqual(market_analytics.NEUTRAL_WINDOW, compact.NEUTRAL_WINDOW)
        self.assertEqual(market_analytics.COLLECTIBLE_MIN_PRICE_USD, tools.COLLECTIBLE_MIN_PRICE_USD)


if __name__ == "__main__":
    unittest.main()
