"""Trending searches: normalization, daily aggregation, ranking window, routes."""

from __future__ import annotations

import io
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from pathlib import Path
from typing import Any
from unittest import mock

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import search_trends  # noqa: E402

NOW = datetime(2026, 11, 25, 18, 0, tzinfo=timezone.utc)


class NormalizeTests(unittest.TestCase):
    def test_trims_collapses_and_caps(self) -> None:
        self.assertEqual(search_trends.normalize_query("  Charizard \t  ex\n"), "Charizard ex")
        capped = search_trends.normalize_query("a" * 59 + " bcdef")
        self.assertEqual(capped, "a" * 59)
        self.assertEqual(len(search_trends.normalize_query("x" * 200)), 60)

    def test_rejects(self) -> None:
        for bad in (
            None, 42, "", " ", "a", "  b  ",
            "me@example.com", "ash @ pallet",
            "https://evil.example", "www.cards.net", "buy at mysite.com",
            "555-123-4567", "(555) 123 4567", "+1 555 123 4567", "5551234567",
        ):
            self.assertIsNone(search_trends.normalize_query(bad), bad)

    def test_keeps_card_numbers(self) -> None:
        for good in ("Charizard 4/102", "025/198", "pikachu 1999", "SV-P 123", "Mew ex 151"):
            self.assertEqual(search_trends.normalize_query(good), good)

    def test_game(self) -> None:
        games = ("pokemon", "onepiece")
        self.assertEqual(search_trends.normalize_game(" Pokemon ", games), "pokemon")
        self.assertEqual(search_trends.normalize_game("chess", games), "")
        self.assertEqual(search_trends.normalize_game(None, games), "")

    def test_limit(self) -> None:
        self.assertEqual(search_trends.parse_limit(None), 8)
        self.assertEqual(search_trends.parse_limit("abc"), 8)
        self.assertEqual(search_trends.parse_limit("50"), 20)
        self.assertEqual(search_trends.parse_limit("0"), 1)
        self.assertEqual(search_trends.parse_limit("5"), 5)


class AggregationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = sqlite3.connect(":memory:")
        self.addCleanup(self.conn.close)
        search_trends.ensure_schema(self.conn)
        search_trends.ensure_schema(self.conn)  # idempotent
        search_trends._last_prune_day = None

    def _record(self, query: str, *, game: str = "", days_ago: float = 0) -> bool:
        return search_trends.record_search(self.conn, query, game=game, now=NOW - timedelta(days=days_ago))

    def _trending(self, **kwargs: Any) -> list[dict[str, Any]]:
        payload = search_trends.trending_searches(self.conn, now=NOW, **kwargs)
        self.assertEqual(payload["windowDays"], 7)
        return payload["searches"]

    def test_one_row_per_key_game_day(self) -> None:
        for _ in range(3):
            self._record("Umbreon VMAX")
        rows = self.conn.execute("SELECT query_key, game, day, count FROM search_trend_daily").fetchall()
        self.assertEqual(rows, [("umbreon vmax", "", "2026-11-25", 3)])

    def test_casing_aggregates_and_latest_spelling_wins(self) -> None:
        self._record("umbreon vmax", days_ago=2)
        self._record("UMBREON  VMAX", days_ago=1)
        self._record("Umbreon VMAX", days_ago=0.1)
        self.assertEqual(self._trending(), [{"query": "Umbreon VMAX", "count": 3}])

    def test_requires_two(self) -> None:
        self._record("Lugia")
        self.assertEqual(self._trending(), [])
        self._record("lugia")
        self.assertEqual(self._trending(), [{"query": "lugia", "count": 2}])

    def test_rejected_queries_are_not_stored(self) -> None:
        self.assertFalse(self._record("me@example.com"))
        self.assertFalse(self._record("x"))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM search_trend_daily").fetchone()[0], 0)

    def test_seven_day_window(self) -> None:
        self._record("Mew", days_ago=6)
        self._record("Mew", days_ago=6)
        self._record("Old", days_ago=7)
        self._record("Old", days_ago=7)
        self._record("Old", days_ago=8)
        for query in ("Lugia", "Eevee", "Snorlax"):
            self._record(query)
            self._record(query)
        self.assertNotIn("Old", [row["query"] for row in self._trending()])
        self.assertEqual(self._trending()[-1], {"query": "Mew", "count": 2})

    def test_a_quiet_week_is_topped_up_from_the_last_30_days(self) -> None:
        for days_ago, query, times in ((1, "Mew", 2), (20, "mew", 5), (12, "Stunfisk", 5), (17, "Trap", 3), (30, "Ancient", 9)):
            for _ in range(times):
                self._record(query, game="pokemon", days_ago=days_ago)
        # This week's first, each once.
        self.assertEqual(
            self._trending(game="pokemon"),
            [{"query": "Mew", "count": 2}, {"query": "Stunfisk", "count": 5}, {"query": "Trap", "count": 3}],
        )
        self.assertEqual(self._trending(game="onepiece"), [])

    def test_only_searches_naming_a_card_or_set_are_shown(self) -> None:
        self.conn.execute("CREATE TABLE cards (name TEXT, set_name TEXT)")
        self.conn.executemany("INSERT INTO cards VALUES (?, ?)", [
            ("Farfetch'd", "151"), ("Flabébé", "30th Celebration"), ("Mew ex", "The Cards of Pokémon"),
        ])
        shown = ["mew", "30th crelebration", "farfetchd", "flabebe promo"]
        for query in (*shown, "cdjoq", "isaiasvdm", "mewfan99", "pokemon cards", "ex"):
            self._record(query)
            self._record(query)
        self.assertEqual({row["query"] for row in self._trending()}, set(shown))

    def test_ranking_and_game_filter(self) -> None:
        for _ in range(3):
            self._record("Luffy", game="onepiece", days_ago=1)
        for _ in range(2):
            self._record("Luffy", game="pokemon", days_ago=1)
        for _ in range(4):
            self._record("Pikachu", game="pokemon")
        self._record("Pikachu")
        self._record("Squirtle")
        self._record("Squirtle")
        self.assertEqual(
            self._trending(),
            [
                {"query": "Pikachu", "count": 5},
                {"query": "Luffy", "count": 5},
                {"query": "Squirtle", "count": 2},
            ],
        )
        self.assertEqual(
            self._trending(game="onepiece"), [{"query": "Luffy", "count": 3}]
        )
        self.assertEqual(
            self._trending(game="pokemon"),
            [{"query": "Pikachu", "count": 4}, {"query": "Luffy", "count": 2}],
        )

    def test_ties_go_to_most_recent(self) -> None:
        self._record("Alpha", days_ago=3)
        self._record("Alpha", days_ago=3)
        self._record("Beta", days_ago=1)
        self._record("Beta", days_ago=1)
        self.assertEqual([row["query"] for row in self._trending()], ["Beta", "Alpha"])

    def test_limit_cap(self) -> None:
        for index in range(25):
            for _ in range(2 + index):
                self._record(f"card {index:02d}")
        self.assertEqual(len(self._trending()), 8)
        self.assertEqual(len(self._trending(limit=100)), 20)
        top = self._trending(limit=3)
        self.assertEqual([row["query"] for row in top], ["card 24", "card 23", "card 22"])

    def test_prunes_old_days(self) -> None:
        self._record("Ancient", days_ago=40)
        search_trends._last_prune_day = None
        self._record("Fresh")
        keys = {row[0] for row in self.conn.execute("SELECT query_key FROM search_trend_daily")}
        self.assertEqual(keys, {"fresh"})


class RouteTests(unittest.TestCase):
    def setUp(self) -> None:
        from catalog_tools import apply_schema, connect
        from server import SpotlightScanService

        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        database_path = Path(self.tempdir.name) / "search-trends.sqlite"
        connection = connect(database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        connection.close()
        env = mock.patch.dict(os.environ, {"SPOTLIGHT_PAYLOAD_CACHE_DIR": ""})
        env.start()
        self.addCleanup(env.stop)
        self.service = SpotlightScanService(database_path, REPO_ROOT)
        self.addCleanup(lambda: self.service.connection.close())

    def _handler(self, path: str, body: bytes = b"") -> tuple[Any, list[tuple[HTTPStatus, dict[str, Any]]]]:
        from server import SpotlightRequestHandler

        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {"Content-Length": str(len(body))}
        handler.rfile = io.BytesIO(body)
        handler.service = self.service
        handler._note_http_body_read = lambda *args, **kwargs: None  # type: ignore[method-assign]
        handler._note_http_scan_id = lambda *args, **kwargs: None  # type: ignore[method-assign]
        writes: list[tuple[HTTPStatus, dict[str, Any]]] = []
        handler._write_json = lambda status, payload: writes.append((status, payload))  # type: ignore[method-assign]
        return handler, writes

    def _post(self, payload: Any, *, raw: bytes | None = None) -> tuple[HTTPStatus, dict[str, Any]]:
        body = raw if raw is not None else json.dumps(payload).encode()
        handler, writes = self._handler("/api/v1/search/events", body)
        handler.do_POST()
        return writes[-1]

    def _get(self, path: str) -> tuple[HTTPStatus, dict[str, Any]]:
        handler, writes = self._handler(path)
        handler.do_GET()
        return writes[-1]

    def test_post_then_get(self) -> None:
        self.assertEqual(self._post({"query": "Mew ex", "game": "pokemon"}), (HTTPStatus.OK, {"ok": True, "recorded": True}))
        self.assertEqual(self._post({"query": "mew EX", "game": None}), (HTTPStatus.OK, {"ok": True, "recorded": True}))
        self.assertEqual(self._post({"query": "a@b.co"}), (HTTPStatus.OK, {"ok": True, "recorded": False}))
        status, payload = self._get("/api/v1/search/trending")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(payload, {"searches": [{"query": "mew EX", "count": 2}], "windowDays": 7})
        self.assertEqual(self._get("/api/v1/search/trending?game=pokemon")[1]["searches"], [])

    def test_get_validates_game(self) -> None:
        self.assertEqual(self._get("/api/v1/search/trending?game=chess")[0], HTTPStatus.BAD_REQUEST)

    def test_oversized_body_ignored(self) -> None:
        big = json.dumps({"query": "Mew", "pad": "x" * 3000}).encode()
        self.assertEqual(self._post(None, raw=big)[0], HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
        count = self.service.connection.execute("SELECT COUNT(*) FROM search_trend_daily").fetchone()[0]
        self.assertEqual(count, 0)

    def test_no_identity_columns(self) -> None:
        columns = {row[1] for row in self.service.connection.execute("PRAGMA table_info(search_trend_daily)")}
        self.assertEqual(columns, {"query_key", "game", "day", "display", "count", "last_seen_at"})


if __name__ == "__main__":
    unittest.main()
