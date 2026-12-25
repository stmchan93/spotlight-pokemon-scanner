"""One card listed twice (a TCGplayer-only copy and the Scrydex card added later)
shows once, as the Scrydex card (duplicate_cards.py)."""

from __future__ import annotations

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

import art_search  # noqa: E402
import duplicate_cards  # noqa: E402
import search_price_index as spi  # noqa: E402
from catalog_tools import (  # noqa: E402
    GAME_LORCANA,
    GAME_ONE_PIECE,
    GAME_POKEMON,
    _MANUAL_SEARCH_POOL_CEILING,
    apply_schema,
    card_by_id,
    connect,
    search_cards,
    upsert_card,
    upsert_expansion,
)
from duplicate_cards import canonical_ids, collector_number_key, with_twin_ids  # noqa: E402
from expansion_dedupe import build_expansion_pairing  # noqa: E402
from mcp_server import tools as tools_module  # noqa: E402
from mcp_server.readonly_service import ReadOnlySpotlightService  # noqa: E402
from mcp_server.tools import CollectionTools  # noqa: E402
from request_auth import RequestIdentity  # noqa: E402
from server import SpotlightScanService  # noqa: E402

OWNER = "user-a"
RAIKOU, RAIKOU_COPY = "me6-136", "tcgplayer-726574"


class DuplicateCardsCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.path = Path(self.tempdir.name) / "duplicates.sqlite"
        self.conn = connect(self.path)
        self.addCleanup(self.conn.close)
        apply_schema(self.conn, BACKEND_ROOT / "schema.sql")

    def card(self, card_id, name, number="1", *, pid=None, game=GAME_POKEMON, language="English", set_name=None,
             set_id=None, rarity="Rare", release="2026-01-01", price=None):
        copy = "tcgplayer-" in card_id
        upsert_card(
            self.conn, card_id=card_id, name=name, set_name=set_name or ("ME06: Delta Reign" if copy else "Delta Reign"),
            number=number, rarity=rarity, variant="Raw", language=language, game=game,
            source_provider="tcgplayer" if copy else "scrydex", source_record_id=card_id,
            set_id=set_id or ("tcgplayer-group-24831" if copy else "me6"), set_release_date=release,
            supertype="Pokémon", tcgplayer_id=pid, image_url=f"https://img.example/{card_id}.png",
        )
        if price is not None:
            now = datetime.now(timezone.utc).isoformat()
            self.conn.execute(
                "INSERT INTO card_price_snapshots (card_id, provider, display_currency_code, main_raw_market_price, "
                "main_raw_variant, main_raw_updated_at, updated_at) VALUES (?, 'tcgcsv', 'USD', ?, 'Normal', ?, ?)",
                (card_id, price, now, now),
            )
        self.conn.commit()

    def raikou(self, **kwargs) -> None:
        self.card(RAIKOU, "Raikou ex", "136/103", pid="726574", **kwargs)
        self.card(RAIKOU_COPY, "Raikou ex", "136/103", pid="726574", **kwargs)

    def found(self, query, *, game=GAME_POKEMON, **kwargs) -> list[str]:
        kwargs.setdefault("pool_ceiling", _MANUAL_SEARCH_POOL_CEILING)
        return [card["id"] for card in search_cards(self.conn, query, game=game, **kwargs)]


class CanonicalIdsTests(DuplicateCardsCase):
    def test_number_key(self) -> None:
        self.assertEqual(collector_number_key("OP01-001/120"), collector_number_key("op1 1"))
        self.assertEqual(collector_number_key("050/204"), collector_number_key("50"))
        self.assertEqual(collector_number_key(None), collector_number_key(""))
        self.assertNotEqual(collector_number_key("50a"), collector_number_key("50"))
        self.assertNotEqual(collector_number_key("1-12"), collector_number_key("11-2"))

    def test_pair_maps_to_the_scrydex_row_whatever_the_names(self) -> None:
        self.card("lorcana~x-1", "Lady Of Clockwork", "050/204", pid="9", game=GAME_LORCANA, language="english")
        self.card("lorcana~tcgplayer-9", "Orianna, Lady of Clockwork", "50", pid="9", game=GAME_LORCANA)
        self.card("svp-1", "No Number", "", pid="10")
        self.card("tcgplayer-10", "No Number (Promo)", "", pid="10")
        self.assertEqual(
            canonical_ids(self.conn, ["lorcana~tcgplayer-9", "tcgplayer-10", "svp-1", "tcgplayer-404"]),
            {"lorcana~tcgplayer-9": "lorcana~x-1", "tcgplayer-10": "svp-1"},
        )

    def test_no_query_without_a_copy_id(self) -> None:
        connection = mock.Mock()
        self.assertEqual(canonical_ids(connection, ["me6-136", "tcgp-sealed-5"]), {})
        connection.execute.assert_not_called()

    def test_mismatches_and_ambiguity_are_left_alone(self) -> None:
        self.card("a-1", "Number", "1", pid="1")
        self.card("tcgplayer-1", "Number", "2", pid="1")
        self.card("a-2", "Language", "1", pid="2", language="Japanese")
        self.card("tcgplayer-2", "Language", "1", pid="2")
        self.card("onepiece~a-3", "Game", "1", pid="3", game=GAME_ONE_PIECE)
        self.card("tcgplayer-3", "Game", "1", pid="3")
        self.card("a-4", "Two", "1", pid="4")
        self.card("b-4", "Two", "1", pid="4")
        self.card("tcgplayer-4", "Two", "1", pid="4")
        self.card("a-5", "No product", "1")
        self.card("tcgplayer-5", "No product", "1")
        self.conn.execute("UPDATE cards SET tcgplayer_id = '' WHERE id IN ('a-5', 'tcgplayer-5')")
        self.assertEqual(canonical_ids(self.conn, [f"tcgplayer-{n}" for n in range(1, 6)]), {})
        for word, count in (("number", 2), ("language", 2), ("two", 3)):
            self.assertEqual(len(self.found(word)), count, word)
        self.assertEqual(self.found("game"), ["tcgplayer-3"])

    def test_more_copies_than_one_sql_chunk(self) -> None:
        for n in range(7):
            self.card(f"a-{n}", "X", str(n), pid=str(n))
            self.card(f"tcgplayer-{n}", "X", str(n), pid=str(n))
        with mock.patch.object(duplicate_cards, "_SQL_CHUNK", 3):
            self.assertEqual(len(canonical_ids(self.conn, [f"tcgplayer-{n}" for n in range(7)])), 7)
            self.assertEqual(len(with_twin_ids(self.conn, [f"a-{n}" for n in range(7)])), 14)

    def test_query_plan_uses_the_product_id_index(self) -> None:
        self.conn.executemany(
            "INSERT INTO cards (id, name, set_name, number, rarity, variant, language, game, source_provider, "
            "tcgplayer_id, source_payload_json, created_at, updated_at) "
            "VALUES (?, 'X', 'S', '1', 'Rare', 'Raw', 'English', 'pokemon', ?, ?, '{}', '', '')",
            [(f"{prefix}{n}", provider, str(n)) for n in range(1500)
             for prefix, provider in (("c-", "scrydex"), ("tcgplayer-", "tcgplayer"))],
        )
        for analyzed in (False, True):
            if analyzed:
                self.conn.execute("ANALYZE")
            for sql, outer, inner in (
                (duplicate_cards.TWINS_SQL, "copy", "twin"), (duplicate_cards._COPIES_OF_SQL, "card", "copy"),
            ):
                plan = [row[3] for row in self.conn.execute(
                    "EXPLAIN QUERY PLAN " + sql.format(marks="?,?"), ("tcgplayer-1", "tcgplayer-2"))]
                self.assertEqual(len(plan), 2, plan)
                self.assertIn(f"SEARCH {outer} USING INDEX sqlite_autoindex_cards_1", plan[0])
                self.assertIn(f"SEARCH {inner} USING INDEX idx_cards_tcgplayer_id", plan[1])


class CatalogSearchTests(DuplicateCardsCase):
    def test_both_match_one_scrydex_result(self) -> None:
        self.raikou()
        for kwargs in ({}, {"full_pool": True}, {"pool_ceiling": None}):
            self.assertEqual(self.found("raikou", **kwargs), [RAIKOU], kwargs)
        self.assertEqual(self.found("raikou", collapse_duplicates=False), [RAIKOU, RAIKOU_COPY])
        # The old card page still opens.
        self.assertEqual(card_by_id(self.conn, RAIKOU_COPY)["id"], RAIKOU_COPY)

    def test_only_the_copy_matches_by_name(self) -> None:
        self.card("lorcana~x-1", "Lady Of Clockwork", "50", pid="9", game=GAME_LORCANA)
        self.card("lorcana~tcgplayer-9", "Orianna, Lady of Clockwork", "50", pid="9", game=GAME_LORCANA)
        results = search_cards(self.conn, "orianna", game=GAME_LORCANA)
        self.assertEqual([card["id"] for card in results], ["lorcana~x-1"])
        self.assertEqual(results[0]["name"], "Lady Of Clockwork")
        service = SpotlightScanService(self.path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        # A second game makes the all-games relevance gate judge names.
        self.card("p-1", "Orianna", "1")
        for filters in (None, spi.parse_search_filters({"sort": ["newest"], "games": ["all"]})):
            payload = service.search("orianna", game=None, filters=filters)
            self.assertEqual({card["id"] for card in payload["results"]}, {"lorcana~x-1", "p-1"})

    def _check_pages(self, query: str, total: int, limit: int = 3) -> None:
        paged: list[str] = []
        for offset in range(0, total + limit, limit):
            page = self.found(query, limit=limit, offset=offset)
            self.assertEqual(len(page), max(0, min(limit, total - offset)), (query, offset))
            paged += page
        self.assertEqual(paged, self.found(query, limit=50))
        self.assertEqual(len(set(paged)), total)
        self.assertFalse([card_id for card_id in paged if "tcgplayer-" in card_id and card_id != "tcgplayer-900"])

    def test_pages_have_no_gaps_or_repeats(self) -> None:
        for n in range(10):
            self.card(f"a-{n}", f"Pikachu {chr(65 + n)}", str(n), pid=str(n), rarity="Special Illustration Rare")
            if n % 2:
                # The other catalog may label the rarity differently.
                self.card(f"tcgplayer-{n}", f"Pikachu {chr(75 - n)}", str(n), pid=str(n),
                          rarity="Special Illustration Rare" if n % 3 else "Common")
        self.card("tcgplayer-900", "Pikachu Solo", "900", pid="900", rarity="Special Illustration Rare")
        self._check_pages("pikachu", 11)
        self._check_pages("rarity:sir", 11)

    def test_rarity_browse_shows_the_scrydex_card_when_only_the_copy_is_in_the_bucket(self) -> None:
        self.card("a-1", "Zed", "1", pid="1", rarity="Common")
        self.card("tcgplayer-1", "Zed", "1", pid="1", rarity="Special Illustration Rare")
        self.assertEqual(self.found("rarity:sir"), ["a-1"])


class PriceIndexTests(DuplicateCardsCase):
    def test_browse_lists_the_card_once(self) -> None:
        self.raikou(price=12.0)
        self.card("tcgplayer-2", "Only TCGplayer", "2", pid="2", price=5.0)
        service = SpotlightScanService(self.path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        service._search_price_index_kicked_at = float("inf")
        service.refresh_search_price_index(source="test", force=True)
        filters = spi.parse_search_filters({"sort": ["price_desc"]})
        for query in ("", "raikou"):
            payload = service.search(query, game=GAME_POKEMON, filters=filters)
            expected = [RAIKOU] if query else [RAIKOU, "tcgplayer-2"]
            self.assertEqual([card["id"] for card in payload["results"]], expected)
        self.assertEqual(spi.stored_run(service.connection)["cards"], 2)


class SetPageTests(DuplicateCardsCase):
    def test_product_id_twins_only_inside_the_paired_set(self) -> None:
        for set_id, name, provider in (
            ("me6", "Delta Reign", "scrydex"), ("tcgplayer-group-24831", "ME06: Delta Reign", "tcgplayer"),
            ("svp", "Promos", "scrydex"),
        ):
            upsert_expansion(self.conn, expansion_id=set_id, name=name, language="English", source_provider=provider,
                             release_date="2026/01/01", source_payload={}, game=GAME_POKEMON)
        self.card("me6-1", "Umbreon ☆", "1", pid="1")
        self.card("tcgplayer-1", "Umbreon Star", "001/103", pid="1")
        self.card("me6-2", "Eevee", "2")  # no product id: the number + name rule
        self.card("tcgplayer-2", "Eevee", "2", pid="2")
        self.card("svp-3", "Mew", "3", pid="3", set_id="svp")
        self.card("tcgplayer-3", "Mew", "3", pid="3")
        self.assertEqual(
            build_expansion_pairing(self.conn, game=GAME_POKEMON).duplicate_of,
            {"tcgplayer-1": "me6-1", "tcgplayer-2": "me6-2"},
        )
        service = SpotlightScanService(self.path, REPO_ROOT)
        self.addCleanup(service.connection.close)
        cards = service.search_expansion_cards("me6", game=GAME_POKEMON, limit=100)["results"]
        self.assertEqual([card["id"] for card in cards], ["me6-1", "me6-2", "tcgplayer-3"])


class ChatToolsTests(DuplicateCardsCase):
    def setUp(self) -> None:
        super().setUp()
        self.service = ReadOnlySpotlightService(self.path, REPO_ROOT)
        self.addCleanup(self.service.connection.close)
        self.tools = CollectionTools(self.service)
        self.raikou(price=12.0)
        self.card("me6-2", "Raikou", "2", pid="2", price=3.0)

    def own(self, card_id) -> None:
        self.conn.execute(
            "INSERT INTO deck_entries (id, owner_user_id, identity_key, item_kind, card_id, condition, quantity, "
            "added_at, updated_at) VALUES (?, ?, ?, 'raw', ?, 'near_mint', 1, '2026-01-01', '2026-01-01')",
            (f"d-{card_id}", OWNER, card_id, card_id),
        )
        self.conn.commit()

    def call(self, method, *args, **kwargs):
        with self.service.request_identity_context(RequestIdentity(user_id=OWNER, auth_source="test")):
            return getattr(self.tools, method)(OWNER, *args, **kwargs)

    @staticmethod
    def ids(items) -> list[str]:
        return [item["card_id"] for item in items]

    def test_search_shows_the_card_once_with_an_exact_total(self) -> None:
        for card_filter, sort in (
            ({"text": "raikou"}, "relevance"), ({"text": "raikou"}, "price_desc"),
            ({"set": "Delta Reign"}, "price_desc"), ({"set": "Delta Reign"}, "newest"),
        ):
            result = self.call("search_cards", card_filter, sort=sort)
            self.assertEqual(sorted(self.ids(result["results"])), [RAIKOU, "me6-2"], (card_filter, sort))
            self.assertEqual(result["total_estimate"], 2, (card_filter, sort))

    def test_filter_only_the_copy_matches_still_finds_the_card(self) -> None:
        for sort in ("relevance", "price_desc"):
            result = self.call("search_cards", {"text": "raikou", "set": "ME06: Delta"}, sort=sort)
            self.assertEqual(self.ids(result["results"]), [RAIKOU], sort)

    def test_owned_copy_stays_in_owned_searches(self) -> None:
        self.own(RAIKOU_COPY)
        for card_filter, sort in (
            ({"text": "raikou"}, "relevance"), ({"text": "raikou"}, "price_desc"), ({"set": "Delta Reign"}, "newest"),
            ({"text": "raikou", "set": "Delta Reign"}, "relevance"),
        ):
            result = self.call("search_cards", card_filter, sort=sort, owned="owned")
            self.assertEqual(self.ids(result["results"]), [RAIKOU_COPY], (card_filter, sort))
            result = self.call("search_cards", card_filter, sort=sort, owned="not_owned")
            self.assertEqual(self.ids(result["results"]), ["me6-2"], (card_filter, sort))
        self.assertIn(RAIKOU_COPY, str(self.call("get_my_collection")))

    def test_find_missing_counts_a_card_owned_through_either_row(self) -> None:
        for held in (RAIKOU_COPY, RAIKOU):
            self.conn.execute("DELETE FROM deck_entries")
            self.own(held)
            result = self.call("find_missing", {"set": "Delta Reign"})
            self.assertEqual(self.ids(result["missing"]), ["me6-2"], held)
            self.assertEqual((result["owned_count"], result["total_matching"]), (1, 2), held)

    def _trends(self) -> None:
        self.conn.execute(
            f"CREATE TABLE IF NOT EXISTS {tools_module.CARD_TRENDS_TABLE} (card_id TEXT, game TEXT, window_days INTEGER, "
            "change_pct REAL, price_usd REAL, then_price_usd REAL, source TEXT, variant TEXT)"
        )
        self.conn.execute(f"DELETE FROM {tools_module.CARD_TRENDS_TABLE}")
        columns = {row[1] for row in self.conn.execute(f"PRAGMA table_info({tools_module.CARD_TRENDS_TABLE})")}
        for card_id, pct in ((RAIKOU_COPY, 50.0), (RAIKOU, 40.0), ("me6-2", 45.0)):
            row = {"card_id": card_id, "game": "pokemon", "window_days": 30, "change_pct": pct, "price_usd": 12.0,
                   "then_price_usd": 8.0, "source": "tcgcsv", "variant": "Normal", "change_usd": 4.0,
                   "as_of_date": "2026-01-01", "computed_at": "2026-01-01"}
            row = {key: value for key, value in row.items() if key in columns}
            self.conn.execute(
                f"INSERT INTO {tools_module.CARD_TRENDS_TABLE} ({','.join(row)}) VALUES ({','.join('?' for _ in row)})",
                tuple(row.values()),
            )
        self.conn.commit()

    def test_change_ranking_keeps_the_better_position(self) -> None:
        self._trends()
        result = self.call("search_cards", {"game": "pokemon"}, sort="change_desc", window="30d")
        self.assertEqual(self.ids(result["results"]), [RAIKOU, "me6-2"])
        self.assertEqual(result["total_estimate"], 2)
        self.own(RAIKOU_COPY)
        result = self.call("search_cards", {"game": "pokemon"}, sort="change_desc", window="30d", owned="owned")
        self.assertEqual(self.ids(result["results"]), [RAIKOU_COPY])

    def test_movers_scope_and_top_trends(self) -> None:
        scope, _ = self.tools._mover_scope(OWNER, {"set": "Delta Reign", "game": "pokemon"}, owned="any")
        self.assertEqual(sorted(scope), [RAIKOU, "me6-2"])
        scope, _ = self.tools._mover_scope(OWNER, {"text": "raikou"}, owned="any")
        self.assertEqual(sorted(scope), [RAIKOU, "me6-2"])
        items = [
            {"cardId": card_id, "currencyCode": "USD", "changePercent": pct, "priceNow": 12.0, "priceThen": 8.0}
            for card_id, pct in ((RAIKOU_COPY, 50.0), (RAIKOU, 50.0), ("me6-2", 45.0))
        ]
        payload = {"games": [{"game": "pokemon", "items": items}], "windowDays": 30}
        with mock.patch.object(tools_module, "latest_movers_payload", return_value=payload):
            result = self.call("get_market_trends")
        self.assertEqual(self.ids(result["rising_cards"]), [RAIKOU, "me6-2"])

    def test_price_lows_and_new_highs(self) -> None:
        import price_lows

        today = datetime.now(timezone.utc).date()
        price_lows.ensure_schema(self.conn)
        for table in ("price_lows", "price_highs"):
            columns = [row[1] for row in self.conn.execute(f"PRAGMA table_info({table})")]
            for card_id in (RAIKOU_COPY, RAIKOU):
                row = {
                    "window_days": 365, "card_id": card_id, "game": "pokemon", "variant": "Normal", "price_usd": 12.0,
                    "low_usd": 12.0, "high_usd": 30.0, "pct_below_high": 60.0, "pct_above_low": 0.0,
                    "days_covered": 365, "at_window_low": 1, "sealed": 0,
                    "high_date": (today - timedelta(days=1)).isoformat(), "low_date": today.isoformat(),
                    "as_of_date": today.isoformat(), "computed_at": today.isoformat(), "updated_at": today.isoformat(),
                }
                self.conn.execute(
                    f"INSERT INTO {table} ({','.join(columns)}) VALUES ({','.join('?' for _ in columns)})",
                    tuple(row.get(column, 0) for column in columns),
                )
            columns = [row[1] for row in self.conn.execute(f"PRAGMA table_info({table}_runs)")]
            row = {"window_days": 365, "as_of_date": today.isoformat(), "computed_at": today.isoformat()}
            self.conn.execute(
                f"INSERT INTO {table}_runs ({','.join(columns)}) VALUES ({','.join('?' for _ in columns)})",
                tuple(row.get(column, 0) for column in columns),
            )
        self.conn.commit()
        for method in ("find_price_lows", "find_new_highs"):
            self.assertEqual(self.ids(self.call(method)["cards"]), [RAIKOU], method)
        self.own(RAIKOU_COPY)
        for method in ("find_price_lows", "find_new_highs"):
            self.assertEqual(self.ids(self.call(method, owned="owned")["cards"]), [RAIKOU_COPY], method)
            self.assertEqual(self.call(method, owned="not_owned")["cards"], [], method)

    def test_art_search_lists_the_card_once(self) -> None:
        sys.path.insert(0, str(BACKEND_ROOT / "tools"))
        import tag_card_art

        tag_card_art.write_tagged_groups(
            self.conn,
            [{"art_group_id": f"g-{card_id}", "representative_card_id": card_id, "members": {card_id: "self"},
              "tags": {}, "rows": [("scene", "beach", None, 0.9)], "alt_text": None}
             for card_id in (RAIKOU, RAIKOU_COPY)],
            model="test",
        )
        self.conn.commit()
        self.assertEqual(
            art_search.search_card_ids(self.conn, {"scene": ["beach"]}, owned_card_ids=None, owned_mode="any",
                                       sort="relevance", limit=10)["card_ids"],
            [RAIKOU],
        )
        self.assertEqual(self.ids(self.call("search_cards", {"scene": ["beach"]})["results"]), [RAIKOU])
        result = self.call("find_missing", {"scene": ["beach"]})
        self.assertEqual((self.ids(result["missing"]), result["missing_count"]), ([RAIKOU], 1))
        self.own(RAIKOU_COPY)
        result = self.call("find_missing", {"scene": ["beach"]})
        self.assertEqual((result["missing"], result["owned_count"], result["total_matching"]), ([], 1, 1))
        self.assertEqual(self.ids(self.call("search_cards", {"scene": ["beach"]}, owned="owned")["results"]), [RAIKOU_COPY])


if __name__ == "__main__":
    unittest.main()
