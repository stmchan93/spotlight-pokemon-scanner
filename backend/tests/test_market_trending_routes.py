"""GET /api/v1/market/trending: param validation (400), defaults, limit, and
the contract shape. Real SpotlightScanService over a temp DB; no network."""

from __future__ import annotations

import os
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

from catalog_tools import apply_schema, connect, upsert_card, utc_now  # noqa: E402
from server import (  # noqa: E402
    SpotlightRequestHandler,
    SpotlightScanService,
    _apply_price_history_cells_schema_patch,
)

TODAY = datetime.now(timezone.utc).date()
ITEM_KEYS = {
    "cardId", "game", "name", "number", "setName", "imageUrl", "priceNow", "pricePrev",
    "changePercent", "currencyCode", "setReleaseDate",
}


class MarketTrendingRoutesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        database_path = Path(self.tempdir.name) / "trending-routes.sqlite"
        connection = connect(database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        _apply_price_history_cells_schema_patch(connection)
        connection.close()
        env = mock.patch.dict(os.environ, {"SPOTLIGHT_PAYLOAD_CACHE_DIR": ""})
        env.start()
        self.addCleanup(env.stop)
        self.service = SpotlightScanService(database_path, REPO_ROOT)
        self.addCleanup(lambda: self.service.connection.close())
        self.conn = self.service.connection

    def _get(self, path: str) -> tuple[HTTPStatus, dict[str, Any]]:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {}
        handler.service = self.service
        writes: list[tuple[HTTPStatus, dict[str, Any]]] = []
        handler._write_json = lambda status, payload: writes.append((status, payload))  # type: ignore[method-assign]
        handler.do_GET()
        self.assertEqual(len(writes), 1, writes)
        return writes[0]

    def _seed(self, card_id: str, then: float, now: float) -> None:
        upsert_card(
            self.conn, card_id=card_id, name=f"Card {card_id}", set_name="Surging Sparks",
            number="1/191", rarity="Rare", variant="Raw", language="English", game="pokemon",
            source_provider="scrydex", source_record_id=card_id,
            image_small_url=f"https://img/{card_id}.png",
        )
        for days_ago in range(35, -1, -1):
            value = then if days_ago >= 7 else then + (now - then) * (7 - days_ago) / 7
            self.conn.execute(
                "INSERT INTO card_price_history_daily (card_id, provider, price_date, "
                "display_currency_code, main_raw_market_price, updated_at) "
                "VALUES (?, 'scrydex', ?, 'USD', ?, ?)",
                (card_id, (TODAY - timedelta(days=days_ago)).isoformat(),
                 round(value * (1 + 0.001 * days_ago), 2), utc_now()),
            )
        self.conn.commit()

    def test_bad_params_are_400(self) -> None:
        for query in ("direction=up", "window=14d", "game=nope", "limit=0", "limit=x"):
            status, payload = self._get(f"/api/v1/market/trending?{query}")
            self.assertEqual(status, HTTPStatus.BAD_REQUEST, query)
            self.assertIn("error", payload)

    def test_defaults_and_shape(self) -> None:
        self._seed("up", 40.0, 60.0)
        self._seed("down", 60.0, 40.0)
        status, payload = self._get("/api/v1/market/trending")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(set(payload), {"computedAt", "window", "direction", "game", "items"})
        self.assertEqual((payload["window"], payload["direction"], payload["game"]), ("7d", "rising", "pokemon"))
        self.assertEqual([i["cardId"] for i in payload["items"]], ["up"])
        self.assertEqual(set(payload["items"][0]), ITEM_KEYS)
        status, falling = self._get("/api/v1/market/trending?direction=falling&window=7d&game=all")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(falling["game"], "all")
        self.assertEqual([i["cardId"] for i in falling["items"]], ["down"])
        self.assertLess(falling["items"][0]["changePercent"], 0)

    def test_limit(self) -> None:
        for i in range(3):
            self._seed(f"c{i}", 30.0, 40.0 + i)
        status, payload = self._get("/api/v1/market/trending?limit=2")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual([i["cardId"] for i in payload["items"]], ["c2", "c1"])
        status, payload = self._get("/api/v1/market/trending?limit=500")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(len(payload["items"]), 3)

    def test_empty_history_is_200_with_no_items(self) -> None:
        status, payload = self._get("/api/v1/market/trending?window=30d")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(payload["items"], [])


if __name__ == "__main__":
    unittest.main()
