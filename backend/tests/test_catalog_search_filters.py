"""Catalog search filters: games, sort, price range, condition / conditions / grades.

Contract: docs/catalog-search-filters-2026-11-25.md. Every filter case runs in
both storage modes — the stored price index (what staging serves) and the
live per-candidate computation (before the first build) — and typed queries
are checked against the empty-query browse, which pages in SQL.
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from http import HTTPStatus
from pathlib import Path
from unittest.mock import patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import search_price_index as spi  # noqa: E402
from catalog_tools import (  # noqa: E402
    GAME_ONE_PIECE,
    GAME_POKEMON,
    SEALED_SUPERTYPE,
    apply_schema,
    connect,
    upsert_card,
    upsert_price_snapshot,
)
from server import SpotlightRequestHandler, SpotlightScanService  # noqa: E402


def _raw(conditions: dict[str, float], variant: str = "Holofoil", currency: str = "USD") -> dict:
    return {
        "variants": {
            variant: {
                "variant": variant,
                "conditions": {
                    code: {"condition": code, "variant": variant, "market": price, "currencyCode": currency}
                    for code, price in conditions.items()
                },
            }
        }
    }


def _graded(entries: dict[tuple[str, str], float], variant: str = "Holofoil") -> dict:
    graders: dict[str, dict[str, list[dict]]] = {}
    for (grader, grade), price in entries.items():
        graders.setdefault(grader, {})[grade] = [
            {"grader": grader, "grade": grade, "variant": variant, "market": price, "currencyCode": "USD"}
        ]
    return {"graders": graders}


def _filters(**params: str) -> spi.SearchFilters:
    return spi.parse_search_filters({key: [value] for key, value in params.items()})


class _FixtureCase(unittest.TestCase):
    """Five Pokémon "Dragon" cards with known ladders, one One Piece card and
    three sealed products."""

    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.database_path = Path(self.tempdir.name) / "search-filters.sqlite"
        self.connection = connect(self.database_path)
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")

        def card(card_id: str, name: str, release: str, *, game: str = GAME_POKEMON, supertype: str = "Pokémon",
                 number: str = "1/100") -> None:
            upsert_card(
                self.connection, card_id=card_id, game=game, name=name, set_name="Fixture Set", number=number,
                rarity="Rare", variant="Raw", language="English", source_provider="scrydex",
                source_record_id=card_id, set_id="fx1", set_ptcgo_code="FX1", set_release_date=release,
                supertype=supertype, image_url=f"https://images.example/{card_id}.png",
                image_small_url=f"https://images.example/{card_id}-s.png",
            )

        def price(card_id: str, raw: dict[str, float], graded: dict[tuple[str, str], float]) -> None:
            upsert_price_snapshot(
                self.connection, card_id=card_id, provider="scrydex", display_currency_code="USD",
                raw_contexts=_raw(raw) if raw else {"variants": {}}, graded_contexts=_graded(graded),
            )

        card("dr-alpha", "Dragon Alpha", "2020/01/01", number="1/100")
        price("dr-alpha", {"NM": 100.0, "LP": 40.0, "MP": 20.0},
              {("PSA", "10"): 500.0, ("PSA", "9"): 200.0, ("CGC", "10"): 450.0, ("TAG", "10"): 9999.0})
        card("dr-beta", "Dragon Beta", "2024/05/01", number="2/100")
        price("dr-beta", {"LP": 30.0}, {("CGC", "10"): 300.0, ("BGS", "9.5"): 250.0})
        card("dr-gamma", "Dragon Gamma", "2022/03/01", number="3/100")
        price("dr-gamma", {"NM": 5.0}, {("PSA", "7"): 60.0, ("PSA", "6"): 40.0})
        card("dr-delta", "Dragon Delta", "2023/01/01", number="4/100")  # never priced
        card("dr-epsilon", "Dragon Epsilon", "2021/01/01", number="5/100")
        price("dr-epsilon", {"NM": 70.0}, {("TAG", "10"): 800.0})
        card("onepiece~OP01-001", "Dragon Op", "2023/06/01", game=GAME_ONE_PIECE)
        price("onepiece~OP01-001", {"NM": 15.0}, {})

        now = datetime.now(timezone.utc).isoformat()
        for card_id, name, market in (
            ("sealed-dragon-box", "Dragon Booster Box", 120.0),
            ("sealed-dragon-etb", "Dragon Elite Trainer Box", 50.0),
            ("sealed-dragon-tin", "Dragon Tin", None),
        ):
            card(card_id, name, "2024/01/01", supertype=SEALED_SUPERTYPE)
            if market is not None:
                self.connection.execute(
                    "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, "
                    "main_raw_market_price, main_raw_variant, main_raw_updated_at, updated_at) "
                    "VALUES (?, 'tcgcsv', 'USD', ?, 'Normal', ?, ?)",
                    (card_id, market, now, now),
                )
        self.connection.commit()
        self.service = SpotlightScanService(self.database_path, REPO_ROOT)
        # Tests build the index explicitly; no background stale-run rebuilds.
        self.service._search_price_index_kicked_at = float("inf")

    def tearDown(self) -> None:
        self.service.connection.close()
        self.connection.close()
        self.tempdir.cleanup()

    def build_index(self) -> None:
        report = self.service.refresh_search_price_index(source="test", force=True)
        self.assertEqual(report["outcome"], "ok", report)

    def search(self, query: str = "dragon", *, game: str | None = GAME_POKEMON, limit: int = 30,
               offset: int = 0, kind: str = "cards", **params: str) -> dict:
        return self.service.search(query, game=game, limit=limit, offset=offset, kind=kind,
                                   filters=_filters(**params))

    def shown(self, payload: dict) -> list[tuple[str, str | None, float | None]]:
        out = []
        for card in payload["results"]:
            display = card.get("displayPrice")
            out.append((card["id"], display["label"] if display else None, display["amountUsd"] if display else None))
        return out


class ParseTests(unittest.TestCase):
    def test_no_params_is_inactive(self) -> None:
        self.assertFalse(spi.parse_search_filters({}).active)
        self.assertFalse(_filters(sort="relevance", condition="all").active)
        # Unknown values fall back to the defaults (like rarityBucket).
        self.assertFalse(_filters(sort="bogus", condition="bogus").active)

    def test_each_param_activates(self) -> None:
        for params in ({"games": "pokemon"}, {"sort": "newest"}, {"priceMin": "1"}, {"priceMax": "9"},
                       {"condition": "graded"}, {"condition": "ungraded"}):
            self.assertTrue(_filters(**params).active, params)

    def test_games_parsing(self) -> None:
        self.assertEqual(_filters(games="pokemon,onepiece").games, (GAME_POKEMON, GAME_ONE_PIECE))
        self.assertEqual(_filters(games="One-Piece, junk ,pokemon,pokemon").games, (GAME_ONE_PIECE, GAME_POKEMON))
        self.assertIsNone(_filters(games="junk").games)
        self.assertEqual(len(_filters(games="all").games or ()), len(spi.SUPPORTED_GAMES))

    def test_conditions_and_grades_parsing(self) -> None:
        parsed = _filters(conditions="nm,DMG,xx,LP", grades="PSA:10,psa:9.5,TAG:10,ACE:9,CGC:7-,BGS:x,PSA:10")
        self.assertEqual(parsed.conditions, ("NM", "DM", "LP"))
        self.assertEqual(
            parsed.grades,
            (spi.GradeSelector("PSA", 10.0), spi.GradeSelector("PSA", 9.5), spi.GradeSelector("CGC", 7.0, True)),
        )

    def test_tag_only_grades_select_nothing(self) -> None:
        parsed = _filters(condition="graded", grades="TAG:10")
        self.assertTrue(parsed.grades_given)
        self.assertEqual(parsed.grades, ())
        self.assertIsNone(parsed.pick([spi.Facet(spi.LANE_GRADED, 5.0, grader="PSA", grade="10", grade_value=10.0)]))

    def test_bad_prices_raise(self) -> None:
        for params in ({"priceMin": "abc"}, {"priceMax": "-1"}, {"priceMin": "10", "priceMax": "5"}):
            with self.assertRaises(spi.FilterError):
                _filters(**params)

    def test_pick_rank_order(self) -> None:
        psa10 = spi.Facet(spi.LANE_GRADED, 1.0, grader="PSA", grade="10", grade_value=10.0)
        cgc10 = spi.Facet(spi.LANE_GRADED, 1.0, grader="CGC", grade="10", grade_value=10.0)
        bgs95 = spi.Facet(spi.LANE_GRADED, 1.0, grader="BGS", grade="9.5", grade_value=9.5)
        psa9 = spi.Facet(spi.LANE_GRADED, 1.0, grader="PSA", grade="9", grade_value=9.0)
        self.assertEqual(sorted([psa9, bgs95, cgc10, psa10], key=lambda f: f.pick_rank), [psa10, cgc10, bgs95, psa9])
        ranks = [spi.Facet(spi.LANE_RAW, 1.0, condition=c).pick_rank for c in ("NM", "LP", "MP", "HP", "DM")]
        self.assertEqual(ranks, sorted(ranks))


class FilterBehaviorMixin:
    """Run against both storage modes (see subclasses)."""

    def test_backward_compatible_without_params(self) -> None:
        plain = self.service.search("dragon", game=GAME_POKEMON, limit=30)
        inactive = self.service.search("dragon", game=GAME_POKEMON, limit=30, filters=spi.parse_search_filters({}))
        self.assertEqual(plain, inactive)
        ids = [card["id"] for card in plain["results"]]
        self.assertEqual(sorted(ids), ["dr-alpha", "dr-beta", "dr-delta", "dr-epsilon", "dr-gamma"])
        by_id = {card["id"]: card for card in plain["results"]}
        # displayPrice is additive and mirrors the existing pricing summary.
        self.assertEqual(by_id["dr-alpha"]["displayPrice"]["amountUsd"], by_id["dr-alpha"]["pricing"]["market"])
        self.assertEqual(by_id["dr-alpha"]["displayPrice"]["label"], "NEAR MINT")
        self.assertIsNone(by_id["dr-delta"]["displayPrice"])
        self.assertNotIn("pricing", by_id["dr-delta"])

    def test_games_only_keeps_relevance_order_and_live_price(self) -> None:
        plain = self.service.search("dragon", game=GAME_POKEMON, limit=30)
        filtered = self.search(games="pokemon")
        self.assertEqual([c["id"] for c in plain["results"]], [c["id"] for c in filtered["results"]])
        self.assertEqual([c["displayPrice"] for c in plain["results"]],
                         [c["displayPrice"] for c in filtered["results"]])

    def test_games_multi_select_and_games_wins_over_game(self) -> None:
        ids = [c["id"] for c in self.search(games="pokemon,onepiece")["results"]]
        self.assertIn("onepiece~OP01-001", ids)
        self.assertIn("dr-alpha", ids)
        only_op = [c["id"] for c in self.search(game=GAME_POKEMON, games="onepiece")["results"]]
        self.assertEqual(only_op, ["onepiece~OP01-001"])

    def test_ungraded_best_pick_and_exclusion(self) -> None:
        shown = dict((cid, (label, amount)) for cid, label, amount in self.shown(self.search(condition="ungraded")))
        self.assertEqual(shown, {
            "dr-alpha": ("NEAR MINT", 100.0),
            "dr-beta": ("LIGHTLY PLAYED", 30.0),
            "dr-gamma": ("NEAR MINT", 5.0),
            "dr-epsilon": ("NEAR MINT", 70.0),
        })
        subset = self.shown(self.search(condition="ungraded", conditions="LP,MP", sort="price_desc"))
        self.assertEqual(subset, [("dr-alpha", "LIGHTLY PLAYED", 40.0), ("dr-beta", "LIGHTLY PLAYED", 30.0)])
        self.assertEqual(self.shown(self.search(condition="ungraded", conditions="MP")),
                         [("dr-alpha", "MODERATELY PLAYED", 20.0)])
        payload = self.search(condition="ungraded", conditions="LP")
        display = payload["results"][0]["displayPrice"]
        self.assertEqual(display, {"amountUsd": 40.0, "label": "LIGHTLY PLAYED", "kind": "raw",
                                   "condition": "LP", "grader": None, "grade": None})

    def test_graded_best_pick_grade_then_grader(self) -> None:
        shown = dict((cid, (label, amount)) for cid, label, amount in self.shown(self.search(condition="graded")))
        # PSA 10 beats CGC 10 (grader order); TAG-only Epsilon and unpriced Delta excluded.
        self.assertEqual(shown, {
            "dr-alpha": ("PSA 10", 500.0),
            "dr-beta": ("CGC 10", 300.0),
            "dr-gamma": ("PSA 7", 60.0),
        })
        picked = dict((cid, label) for cid, label, _ in self.shown(self.search(condition="graded", grades="PSA:9,CGC:10")))
        self.assertEqual(picked, {"dr-alpha": "CGC 10", "dr-beta": "CGC 10"})
        display = self.search(condition="graded", grades="BGS:9.5")["results"][0]["displayPrice"]
        self.assertEqual(display, {"amountUsd": 250.0, "label": "BGS 9.5", "kind": "graded",
                                   "condition": None, "grader": "BGS", "grade": "9.5"})

    def test_grade_or_lower_chip(self) -> None:
        self.assertEqual(self.shown(self.search(condition="graded", grades="PSA:7-")), [("dr-gamma", "PSA 7", 60.0)])
        self.assertEqual(self.shown(self.search(condition="graded", grades="PSA:6")), [("dr-gamma", "PSA 6", 40.0)])

    def test_tag_is_ignored(self) -> None:
        self.assertEqual(self.search(condition="graded", grades="TAG:10")["results"], [])
        self.assertEqual(self.shown(self.search(condition="graded", grades="TAG:10,PSA:9")),
                         [("dr-alpha", "PSA 9", 200.0)])

    def test_card_appears_once(self) -> None:
        for params in ({"condition": "graded"}, {"condition": "ungraded"}, {"condition": "graded", "grades": "PSA:10,PSA:9,CGC:10"}):
            ids = [c["id"] for c in self.search(**params)["results"]]
            self.assertEqual(len(ids), len(set(ids)), params)

    def test_price_range_applies_to_displayed_price(self) -> None:
        # Alpha's best ungraded price is NM $100: outside the range even though its LP is $40.
        in_range = {cid for cid, _, _ in self.shown(self.search(condition="ungraded", priceMax="50"))}
        self.assertEqual(in_range, {"dr-beta", "dr-gamma"})
        lp_only = {cid for cid, _, _ in self.shown(self.search(condition="ungraded", conditions="LP,MP", priceMax="50"))}
        self.assertEqual(lp_only, {"dr-alpha", "dr-beta"})
        # Inclusive bounds, condition=all on the main price; unpriced cards drop
        # out. Beta has no NM: today's main price already falls back to its LP
        # and the main lane is labeled NEAR MINT per the contract (see doc).
        main = {cid: (label, amount) for cid, label, amount in self.shown(self.search(priceMin="5", priceMax="70"))}
        self.assertEqual(main, {
            "dr-gamma": ("NEAR MINT", 5.0),
            "dr-epsilon": ("NEAR MINT", 70.0),
            "dr-beta": ("NEAR MINT", 30.0),
        })
        graded = self.shown(self.search(condition="graded", priceMin="300", priceMax="500", sort="price_asc"))
        self.assertEqual(graded, [("dr-beta", "CGC 10", 300.0), ("dr-alpha", "PSA 10", 500.0)])

    def test_price_sorts(self) -> None:
        asc = [cid for cid, _, _ in self.shown(self.search(condition="ungraded", sort="price_asc"))]
        self.assertEqual(asc, ["dr-gamma", "dr-beta", "dr-epsilon", "dr-alpha"])
        desc = [cid for cid, _, _ in self.shown(self.search(condition="ungraded", sort="price_desc"))]
        self.assertEqual(desc, list(reversed(asc)))
        # condition=all: unpriced cards are kept and sort last both ways.
        for sort in ("price_asc", "price_desc"):
            self.assertEqual([c["id"] for c in self.search(sort=sort)["results"]][-1], "dr-delta")

    def test_newest_sort(self) -> None:
        ids = [c["id"] for c in self.search(sort="newest")["results"]]
        self.assertEqual(ids, ["dr-beta", "dr-delta", "dr-gamma", "dr-epsilon", "dr-alpha"])

    def test_trending_sort(self) -> None:
        import market_analytics

        market_analytics.ensure_schema(self.connection)
        self.connection.executemany(
            "INSERT INTO market_card_trends (card_id, game, window_days, change_pct, price_usd, then_price_usd) "
            "VALUES (?, 'pokemon', 30, ?, 1, 1)",
            [("dr-gamma", 50.0), ("dr-alpha", 10.0), ("dr-beta", -5.0)],
        )
        # Other windows' rows never feed sort=trending (it reads the 30-day move).
        self.connection.executemany(
            "INSERT INTO market_card_trends (card_id, game, window_days, change_pct, price_usd, then_price_usd) "
            "VALUES (?, 'pokemon', ?, ?, 1, 1)",
            [("dr-beta", 90, 500.0), ("dr-epsilon", 7, 900.0), ("dr-delta", 365, 800.0)],
        )
        self.connection.commit()
        ids = [c["id"] for c in self.search(sort="trending")["results"]]
        self.assertEqual(ids[:3], ["dr-gamma", "dr-alpha", "dr-beta"])
        self.assertEqual(sorted(ids[3:]), ["dr-delta", "dr-epsilon"])

    def test_paging_under_filters(self) -> None:
        seen: list[str] = []
        offset = 0
        while True:
            page = self.search(condition="ungraded", sort="price_asc", limit=2, offset=offset)
            seen.extend(c["id"] for c in page["results"])
            offset += 2
            if not page["hasMore"]:
                break
        self.assertEqual(seen, ["dr-gamma", "dr-beta", "dr-epsilon", "dr-alpha"])

    def test_sealed_price_range_and_sort(self) -> None:
        with patch.dict(os.environ, {"RAW_MAIN_PRICE_SOURCE": "tcgcsv"}):
            asc = self.search(kind="sealed", sort="price_asc")
            self.assertEqual([c["id"] for c in asc["results"]],
                             ["sealed-dragon-etb", "sealed-dragon-box", "sealed-dragon-tin"])
            self.assertEqual(asc["results"][0]["displayPrice"]["amountUsd"], 50.0)
            self.assertIsNone(asc["results"][2]["displayPrice"])
            ranged = self.search(kind="sealed", priceMin="100", condition="graded", grades="PSA:10")
            self.assertEqual([c["id"] for c in ranged["results"]], ["sealed-dragon-box"])
            # The count is every match after the filters, not the page.
            self.assertEqual(asc["total"], 3)
            self.assertEqual(ranged["total"], 1)
            self.assertEqual(self.search(kind="sealed", sort="price_asc", limit=1)["total"], 3)
            # Sealed never leaks into card results.
            self.assertNotIn("sealed-dragon-box", [c["id"] for c in self.search(sort="price_desc")["results"]])

    def test_displayed_prices_are_usd(self) -> None:
        for params in ({"condition": "graded"}, {"condition": "ungraded"}, {"sort": "price_desc"}):
            for card in self.search(**params)["results"]:
                display = card["displayPrice"]
                if display is not None:
                    self.assertIsInstance(display["amountUsd"], float)


class StoredIndexFilterTests(FilterBehaviorMixin, _FixtureCase):
    """The stored price index (built by the background job)."""

    def setUp(self) -> None:
        super().setUp()
        self.build_index()

    def test_empty_query_browse_matches_typed_query(self) -> None:
        for params in (
            {"condition": "ungraded", "sort": "price_asc"},
            {"condition": "graded", "sort": "price_desc"},
            {"condition": "graded", "grades": "PSA:7-", "sort": "price_desc"},
            {"condition": "ungraded", "conditions": "LP,MP", "priceMax": "50", "sort": "price_asc"},
            {"sort": "newest"},
            {"sort": "price_asc", "priceMin": "5"},
        ):
            typed = self.shown(self.search("dragon", **params))
            browsed = self.shown(self.search("", **params))
            self.assertEqual(typed, browsed, params)

    def test_browse_paging_and_games(self) -> None:
        pages = [self.search("", condition="ungraded", sort="price_desc", limit=3, offset=o) for o in (0, 3)]
        self.assertTrue(pages[0]["hasMore"])
        self.assertFalse(pages[1]["hasMore"])
        ids = [c["id"] for p in pages for c in p["results"]]
        self.assertEqual(ids, ["dr-alpha", "dr-epsilon", "dr-beta", "dr-gamma"])
        both = [c["id"] for c in self.search("", game=None, sort="price_desc", priceMin="1")["results"]]
        self.assertIn("onepiece~OP01-001", both)
        self.assertEqual([c["id"] for c in self.search("", games="onepiece", sort="price_desc")["results"]],
                         ["onepiece~OP01-001"])

    def test_browse_rarity_bucket(self) -> None:
        payload = self.service.search("", game=GAME_POKEMON, limit=30, rarity_bucket_filter="secret",
                                      filters=_filters(sort="price_desc"))
        self.assertEqual(payload["results"], [])

    def test_trending_reads_market_analytics_card_trends(self) -> None:
        import market_analytics

        self.assertEqual(market_analytics.CARD_TRENDS_TABLE, spi.TRENDS_TABLE)
        self.assertEqual(market_analytics.TRENDS_WINDOW_DAYS, spi.TRENDS_WINDOW_DAYS)

    def test_trending_browse_reads_the_30_day_rows(self) -> None:
        import market_analytics

        market_analytics.ensure_schema(self.connection)
        self.connection.executemany(
            "INSERT INTO market_card_trends (card_id, game, window_days, change_pct, price_usd, then_price_usd) "
            "VALUES (?, 'pokemon', ?, ?, 1, 1)",
            [("dr-gamma", 30, 50.0), ("dr-alpha", 30, 10.0), ("dr-alpha", 90, -80.0), ("dr-beta", 90, 900.0)],
        )
        self.connection.commit()
        ids = [c["id"] for c in self.search("", condition="ungraded", sort="trending")["results"]]
        self.assertEqual(ids[:2], ["dr-gamma", "dr-alpha"])

    def test_refresh_is_a_noop_until_prices_move(self) -> None:
        report = self.service.refresh_search_price_index(source="test")
        self.assertTrue(report.get("skipped"), report)
        first = spi.stored_run(self.service.connection)["table"]
        self.build_index()
        self.assertNotEqual(spi.stored_run(self.service.connection)["table"], first)


class LiveFacetFilterTests(FilterBehaviorMixin, _FixtureCase):
    """No index built yet: typed queries compute facets live; browse waits."""

    def test_browse_before_first_build_is_pending(self) -> None:
        payload = self.search("", sort="price_desc")
        self.assertEqual(payload, {"results": [], "hasMore": False, "priceIndexPending": True})


class LanguageFilterTests(_FixtureCase):
    """`language=en|ja`: Beta and Gamma are Japanese printings, the rest English."""

    def setUp(self) -> None:
        super().setUp()
        self.connection.execute("UPDATE cards SET language = 'Japanese' WHERE id IN ('dr-beta', 'dr-gamma')")
        self.connection.commit()

    def ids(self, payload: dict) -> list[str]:
        return [card["id"] for card in payload["results"]]

    def test_parsing(self) -> None:
        self.assertEqual(_filters(language="ja").language, "ja")
        self.assertEqual(_filters(language="JP").language, "ja")
        self.assertEqual(_filters(language="English").language, "en")
        self.assertTrue(_filters(language="en").active)
        # Unknown or absent = every language, and alone keeps today's path.
        self.assertIsNone(_filters(language="fr").language)
        self.assertFalse(_filters(language="fr").active)
        self.assertIsNone(spi.parse_search_filters({}).language)

    def test_typed_query_live_and_stored(self) -> None:
        for stored in (False, True):
            if stored:
                self.build_index()
            self.assertEqual(sorted(self.ids(self.search(language="ja"))), ["dr-beta", "dr-gamma"], stored)
            self.assertEqual(sorted(self.ids(self.search(language="en"))), ["dr-alpha", "dr-delta", "dr-epsilon"], stored)
            # Combines with the other filters (Beta's only raw price is LP $30).
            self.assertEqual(self.shown(self.search(language="ja", condition="ungraded", sort="price_desc")),
                             [("dr-beta", "LIGHTLY PLAYED", 30.0), ("dr-gamma", "NEAR MINT", 5.0)])
            # Every game (`?game=all`): One Piece's English card stays out of ja.
            self.assertNotIn("onepiece~OP01-001", self.ids(self.search(game=None, language="ja")))
            self.assertIn("onepiece~OP01-001", self.ids(self.search(game=None, language="en")))

    def test_empty_query_browse(self) -> None:
        self.build_index()
        self.assertEqual(self.ids(self.search("", language="ja", sort="price_desc")), ["dr-beta", "dr-gamma"])
        typed = self.shown(self.search("dragon", language="en", condition="ungraded", sort="price_asc"))
        browsed = self.shown(self.search("", language="en", condition="ungraded", sort="price_asc"))
        self.assertEqual(typed, browsed)
        self.assertEqual([cid for cid, _, _ in browsed], ["dr-epsilon", "dr-alpha"])

    def test_browse_on_an_index_built_before_the_language_column(self) -> None:
        self.build_index()
        table = spi.stored_run(self.service.connection)["table"]
        self.connection.execute(f"DROP INDEX idx_{table}_browse")
        self.connection.execute(f"ALTER TABLE {table} DROP COLUMN language")
        self.connection.commit()
        self.assertEqual(self.ids(self.search("", language="ja", sort="price_desc")), ["dr-beta", "dr-gamma"])

    def test_sealed_ignores_language(self) -> None:
        with patch.dict(os.environ, {"RAW_MAIN_PRICE_SOURCE": "tcgcsv"}):
            self.assertEqual(len(self.ids(self.search(kind="sealed", language="ja"))), 3)

    def test_route_passes_language(self) -> None:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = "/api/v1/cards/search?q=dragon&language=ja"
        handler.service = self.service
        captured: dict = {}
        handler._write_json = lambda status, payload: captured.update(status=status, payload=payload)  # type: ignore[method-assign]
        handler.do_GET()
        self.assertEqual(captured["status"], HTTPStatus.OK)
        self.assertEqual(sorted(self.ids(captured["payload"])), ["dr-beta", "dr-gamma"])


class RouteTests(_FixtureCase):
    def _get(self, path: str) -> tuple[HTTPStatus, dict]:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.service = self.service
        captured: dict = {}

        def write_json(status: HTTPStatus, payload: dict) -> None:
            captured["status"], captured["payload"] = status, payload

        handler._write_json = write_json  # type: ignore[method-assign]
        handler.do_GET()
        return captured["status"], captured["payload"]

    def test_route_passes_filters(self) -> None:
        self.build_index()
        status, payload = self._get(
            "/api/v1/cards/search?q=dragon&condition=graded&grades=PSA:10,CGC:10&sort=price_desc&priceMax=1000"
        )
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual([c["id"] for c in payload["results"]], ["dr-alpha", "dr-beta"])

    def test_route_rejects_bad_price(self) -> None:
        status, payload = self._get("/api/v1/cards/search?q=dragon&priceMin=cheap")
        self.assertEqual(status, HTTPStatus.BAD_REQUEST)
        self.assertIn("priceMin", payload["error"])

    def test_route_without_params_is_unchanged(self) -> None:
        status, payload = self._get("/api/v1/cards/search?q=dragon")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(payload, self.service.search("dragon", game=GAME_POKEMON, limit=20))


if __name__ == "__main__":
    unittest.main()
