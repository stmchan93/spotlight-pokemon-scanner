"""The Collection dashboard answers every chart range in one response (2026-11-29).

Range switches (1W/1M/3M/1Y/ALL) were slow: the dashboard computed only the
open range, every other tap cost a /portfolio/history + /portfolio/ledger round
trip, collection-scoped history was never built as a cached series (cold
`deck_history` 28s on staging), the prewarm warmed a range and scope the app
never asks for, and a duplicate request sat on a heavy-read slot while waiting
for the first one's compute, starving everyone else into 503s.

Pinned here:
- the dashboard carries all six ranges (history + ledger) in the shape
  packages/api-client's `loadPortfolioDashboardViaConsolidatedEndpoint` reads,
  each slice equal to the old per-range computation, scoped per collection;
- the collection-scoped series is cached and invalidates on inventory changes;
- the prewarm warms the account AND each collection, the way the app asks;
- a waiter on someone else's compute does not hold a heavy-read slot;
- a genuine-overload 503 carries Retry-After.
"""

from __future__ import annotations

import io
import json
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import server  # noqa: E402
from catalog_tools import (  # noqa: E402
    RAW_PRICING_MODE,
    apply_schema,
    connect,
    upsert_card,
    upsert_price_history_daily,
)
from request_auth import RequestIdentity  # noqa: E402
from server import (  # noqa: E402
    SpotlightRequestHandler,
    SpotlightScanService,
    _apply_price_history_cells_schema_patch,
)

USER = "user-all-ranges"
TZ = "UTC"
HISTORY_DAYS = 120
ALL_SIX = ("1W", "1M", "3M", "YTD", "1Y", "ALL")
BACKEND_LABEL = {"1W": "1W", "1M": "30D", "3M": "90D", "YTD": "YTD", "1Y": "1Y", "ALL": "ALL"}


def _without_timestamps(payload):
    if isinstance(payload, dict):
        return {k: _without_timestamps(v) for k, v in payload.items() if k != "refreshedAt"}
    if isinstance(payload, list):
        return [_without_timestamps(v) for v in payload]
    return payload


class _Fixture(unittest.TestCase):
    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tempdir.cleanup)
        self.database_path = Path(self.tempdir.name) / "all-ranges.sqlite"
        connection = connect(self.database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        _apply_price_history_cells_schema_patch(connection)
        floor = datetime.now(timezone.utc).date() - timedelta(days=HISTORY_DAYS - 1)
        for card_id, base, slope in (("ar-a", 10.0, 0.25), ("ar-b", 40.0, -0.1)):
            upsert_card(
                connection,
                card_id=card_id,
                name=f"Card {card_id}",
                set_name="Base Set",
                number="1/102",
                rarity="Common",
                variant="Raw",
                language="English",
                source_provider="scrydex",
                source_record_id=card_id,
            )
            for offset in range(HISTORY_DAYS):
                market = round(base + slope * offset, 2)
                upsert_price_history_daily(
                    connection,
                    card_id=card_id,
                    pricing_mode=RAW_PRICING_MODE,
                    provider="scrydex",
                    price_date=(floor + timedelta(days=offset)).isoformat(),
                    currency_code="USD",
                    variant="Normal",
                    condition="NM",
                    low_price=market - 1,
                    market_price=market,
                    mid_price=market,
                    high_price=market + 1,
                    direct_low_price=market - 2,
                    trend_price=market,
                    payload={"provider": "scrydex", "variantKey": "normal"},
                )
        connection.commit()
        connection.close()
        self.service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.addCleanup(self.service.connection.close)

        with self._as_user():
            self.main_id = self.service.list_collections()["defaultCollectionID"]
            self.grails_id = self.service.create_collection({"name": "Grails"})["collection"]["id"]
            self._add("ar-a", self.main_id, quantity=2)
            self._add("ar-b", self.grails_id, quantity=1)

    def _as_user(self):
        return self.service.request_identity_context(RequestIdentity(user_id=USER, auth_source="test"))

    def _add(self, card_id: str, collection_id: str, *, quantity: int = 1) -> None:
        self.service.create_deck_entry(
            {
                "cardID": card_id,
                "quantity": quantity,
                "condition": "near_mint",
                "variantName": "Normal",
                "collectionID": collection_id,
                "unitPrice": 5.0,
                "currencyCode": "USD",
            }
        )

    def _count_deck_history(self) -> list:
        calls: list = []
        original = self.service.deck_history

        def counting(*args, **kwargs):
            calls.append((kwargs.get("range_label"), kwargs.get("collection_id")))
            return original(*args, **kwargs)

        self.service.deck_history = counting  # type: ignore[method-assign]
        self.addCleanup(lambda: setattr(self.service, "deck_history", original))
        return calls


class AllRangesDashboardTests(_Fixture):
    def test_every_range_arrives_with_history_and_ledger_in_the_client_shape(self) -> None:
        with self._as_user():
            payload = self.service.portfolio_dashboard(time_zone_name=TZ, range_key="1M")
        self.assertEqual(set(payload["ranges"].keys()), set(ALL_SIX))
        for key in ALL_SIX:
            with self.subTest(range=key):
                # The api-client treats anything but "ok" as an error slice.
                self.assertEqual(payload["sections"][f"history.{key}"], "ok")
                self.assertEqual(payload["sections"][f"ledger.{key}"], "ok")
                bucket = payload["ranges"][key]
                self.assertTrue(bucket["history"]["points"])
                self.assertIn("currentValue", bucket["history"]["summary"])
                self.assertIn("deltaValue", bucket["history"]["summary"])
                self.assertIn("dailySeries", bucket["ledger"])
                self.assertIn("transactions", bucket["ledger"])

    def test_slices_match_the_old_per_range_endpoints(self) -> None:
        for collection_id in (None, self.grails_id):
            with self._as_user():
                payload = self.service.portfolio_dashboard(
                    time_zone_name=TZ, range_key="1M", collection_id=collection_id
                )
                for key in ALL_SIX:
                    with self.subTest(range=key, collection=collection_id):
                        direct = self.service.deck_history(
                            days=365,
                            range_label=BACKEND_LABEL[key],
                            time_zone_name=TZ,
                            collection_id=collection_id,
                        )
                        sliced = payload["ranges"][key]["history"]
                        self.assertEqual(sliced["summary"], direct["summary"])
                        self.assertEqual(
                            [(p["date"], p["totalValue"]) for p in sliced["points"]],
                            [(p["date"], p["totalValue"]) for p in direct["points"]],
                        )
                        ledger = self.service.portfolio_ledger(
                            days=365,
                            range_label=BACKEND_LABEL[key],
                            time_zone_name=TZ,
                            limit=50,
                            offset=0,
                        )
                        self.assertEqual(
                            _without_timestamps(payload["ranges"][key]["ledger"]),
                            _without_timestamps(ledger),
                        )

    def test_each_collection_gets_its_own_balance(self) -> None:
        with self._as_user():
            account = self.service.portfolio_dashboard(time_zone_name=TZ)
            main = self.service.portfolio_dashboard(time_zone_name=TZ, collection_id=self.main_id)
            grails = self.service.portfolio_dashboard(time_zone_name=TZ, collection_id=self.grails_id)
        value = lambda p: p["ranges"]["1M"]["history"]["summary"]["currentValue"]  # noqa: E731
        self.assertGreater(value(main), 0)
        self.assertGreater(value(grails), 0)
        self.assertNotEqual(value(main), value(grails))
        self.assertAlmostEqual(value(account), value(main) + value(grails), places=2)

    def test_a_cold_request_replays_history_once_and_the_range_does_not_matter(self) -> None:
        calls = self._count_deck_history()
        with self._as_user():
            first = self.service.portfolio_dashboard(
                time_zone_name=TZ, range_key="1M", collection_id=self.grails_id
            )
            again = self.service.portfolio_dashboard(
                time_zone_name=TZ, range_key="ALL", collection_id=self.grails_id
            )
        self.assertEqual(calls, [("ALL", self.grails_id)])
        self.assertIs(first, again)


class CollectionSeriesCacheTests(_Fixture):
    def _series_key(self, collection_id):
        return (USER, TZ, "history-series", collection_id or "")

    def test_collection_series_is_cached_and_reused_by_the_history_endpoint(self) -> None:
        with self._as_user():
            self.service.portfolio_dashboard(time_zone_name=TZ, collection_id=self.grails_id)
        self.assertIn(self._series_key(self.grails_id), self.service._dashboard_cache)
        calls = self._count_deck_history()
        with self._as_user():
            # A range tap on an old client: sliced from the cached series.
            self.service.portfolio_history_cached(
                days=365, range_label="90D", time_zone_name=TZ, collection_id=self.grails_id
            )
        self.assertEqual(calls, [])

    def test_an_inventory_change_invalidates_the_collection_series(self) -> None:
        with self._as_user():
            before = self.service.portfolio_dashboard(time_zone_name=TZ, collection_id=self.grails_id)
        calls = self._count_deck_history()
        with self._as_user():
            self._add("ar-a", self.grails_id, quantity=1)
            after = self.service.portfolio_dashboard(time_zone_name=TZ, collection_id=self.grails_id)
        self.assertEqual(calls, [("ALL", self.grails_id)])
        self.assertGreater(
            after["ranges"]["1M"]["history"]["summary"]["currentValue"],
            before["ranges"]["1M"]["history"]["summary"]["currentValue"],
        )

    def test_a_price_sync_invalidates_the_collection_series(self) -> None:
        with self._as_user():
            self.service.portfolio_dashboard(time_zone_name=TZ, collection_id=self.grails_id)
        calls = self._count_deck_history()
        # The TCGCSV sync bumps this generation; the version token folds it in.
        server.upsert_runtime_setting(
            self.service.connection, key="pricing_sync_generation", value={"generation": 7}
        )
        self.service.connection.commit()
        with self._as_user():
            self.service.portfolio_dashboard(time_zone_name=TZ, collection_id=self.grails_id)
        self.assertEqual(calls, [("ALL", self.grails_id)])


class PrewarmTargetsTests(_Fixture):
    def test_prewarm_warms_the_account_and_each_collection_as_the_app_asks(self) -> None:
        dashboard_calls: list = []
        entries_calls: list = []
        original_dashboard = self.service.portfolio_dashboard
        original_entries = self.service.deck_entries

        def record_dashboard(**kwargs):
            dashboard_calls.append((kwargs.get("range_key"), kwargs.get("collection_id")))
            return original_dashboard(**kwargs)

        def record_entries(**kwargs):
            entries_calls.append((kwargs.get("limit"), kwargs.get("collection_id")))
            return original_entries(**kwargs)

        self.service.portfolio_dashboard = record_dashboard  # type: ignore[method-assign]
        self.service.deck_entries = record_entries  # type: ignore[method-assign]
        result = self.service.prewarm_portfolio_dashboards(source="test")

        self.assertEqual(result["warmedDashboards"], 1)
        self.assertEqual(result["warmedCollectionDashboards"], 2)
        self.assertEqual(
            sorted(dashboard_calls, key=str),
            sorted([("1M", None), ("1M", self.main_id), ("1M", self.grails_id)], key=str),
        )
        for scope in (None, self.main_id, self.grails_id):
            self.assertIn((server.CLIENT_INVENTORY_PAGE_SIZE, scope), entries_calls)
            # Exactly the keys a request will look up.
            self.assertIn(
                (USER, "America/Los_Angeles", "all", scope or ""), self.service._dashboard_cache
            )
            self.assertIn(
                (USER, "America/Los_Angeles", "history-series", scope or ""),
                self.service._dashboard_cache,
            )
            self.assertIn(
                (USER, server.CLIENT_INVENTORY_PAGE_SIZE, 0, False, False, True, scope or "", True),
                self.service._deck_entries_cache,
            )

    def test_the_first_collection_request_after_a_prewarm_is_a_hit(self) -> None:
        self.service.prewarm_portfolio_dashboards(source="test")
        outcomes: list[str] = []
        self.service._log_dashboard_timing = (  # type: ignore[method-assign]
            lambda started_at, *, outcome: outcomes.append(outcome)
        )
        with self._as_user():
            self.service.portfolio_dashboard(range_key="1M", collection_id=self.grails_id)
        self.assertEqual(outcomes, ["hit"])

    def test_collection_warms_are_capped_per_owner(self) -> None:
        import os

        os.environ[server.PORTFOLIO_DASHBOARD_PREWARM_MAX_COLLECTIONS_ENV] = "1"
        self.addCleanup(os.environ.pop, server.PORTFOLIO_DASHBOARD_PREWARM_MAX_COLLECTIONS_ENV, None)
        result = self.service.prewarm_portfolio_dashboards(source="test")
        self.assertEqual(result["warmedCollectionDashboards"], 1)

    def test_overlapping_triggers_run_one_and_queue_one(self) -> None:
        # Hold both admission permits as if a run were in flight with one queued.
        self.assertTrue(server._portfolio_prewarm_admission.acquire(blocking=False))
        self.assertTrue(server._portfolio_prewarm_admission.acquire(blocking=False))
        try:
            result = self.service.prewarm_portfolio_dashboards(source="test")
        finally:
            server._portfolio_prewarm_admission.release()
            server._portfolio_prewarm_admission.release()
        self.assertEqual(result, {"skipped": "already_running_and_queued"})


class DuplicateWaiterSlotTests(_Fixture):
    def setUp(self) -> None:
        super().setUp()
        self._original_semaphore = server._heavy_read_semaphore
        server._heavy_read_semaphore = threading.BoundedSemaphore(2)
        self.addCleanup(lambda: setattr(server, "_heavy_read_semaphore", self._original_semaphore))

    def _take_slot(self) -> None:
        semaphore = server._heavy_read_semaphore
        self.assertTrue(semaphore.acquire(timeout=2))
        server._mark_heavy_read_slot_held(semaphore)

    def test_a_duplicate_request_hands_its_slot_back_while_it_waits(self) -> None:
        release_compute = threading.Event()
        computing = threading.Event()
        original_compute = self.service._compute_portfolio_dashboard

        def slow_compute(**kwargs):
            computing.set()
            release_compute.wait(5)
            return original_compute(**kwargs)

        self.service._compute_portfolio_dashboard = slow_compute  # type: ignore[method-assign]
        results: dict = {}

        def request(name: str) -> None:
            self._take_slot()
            try:
                with self._as_user():
                    results[name] = self.service.portfolio_dashboard(
                        time_zone_name=TZ, collection_id=self.grails_id
                    )
            finally:
                server._release_heavy_read_slot()

        first = threading.Thread(target=request, args=("first",))
        first.start()
        self.assertTrue(computing.wait(5))
        duplicate = threading.Thread(target=request, args=("duplicate",))
        duplicate.start()

        # first holds one slot computing; the duplicate took the other, then
        # must hand it back while it waits — so a third request gets in.
        got_slot = server._heavy_read_semaphore.acquire(timeout=3)
        self.assertTrue(got_slot, "the waiting duplicate is still holding a heavy-read slot")
        server._heavy_read_semaphore.release()

        release_compute.set()
        first.join(10)
        duplicate.join(10)
        self.assertIs(results["duplicate"], results["first"])
        # Every slot is back, and none was released twice (BoundedSemaphore).
        self.assertTrue(server._heavy_read_semaphore.acquire(blocking=False))
        self.assertTrue(server._heavy_read_semaphore.acquire(blocking=False))

    def test_a_nested_wait_gets_its_slot_back_for_the_outer_compute(self) -> None:
        inner = threading.Lock()
        outer = threading.Lock()
        inner.acquire()  # someone else is computing the inner key
        threading.Timer(0.1, inner.release).start()
        self._take_slot()
        try:
            with server._dogpile_lock(outer):
                with server._dogpile_lock(inner):
                    pass  # e.g. a cached deck_entries hit inside a dashboard compute
                # The outer compute continues: it must hold a slot again.
                self.assertIs(
                    getattr(server._heavy_read_slot_state, "semaphore", None),
                    server._heavy_read_semaphore,
                )
        finally:
            server._release_heavy_read_slot()
        self.assertTrue(server._heavy_read_semaphore.acquire(blocking=False))
        self.assertTrue(server._heavy_read_semaphore.acquire(blocking=False))


class DashboardHandlerSlotTests(_Fixture):
    def setUp(self) -> None:
        super().setUp()
        self._original_semaphore = server._heavy_read_semaphore
        self._original_timeout = server.HEAVY_READ_ACQUIRE_TIMEOUT_S
        server._heavy_read_semaphore = threading.BoundedSemaphore(1)
        server.HEAVY_READ_ACQUIRE_TIMEOUT_S = 0.05
        self.addCleanup(lambda: setattr(server, "_heavy_read_semaphore", self._original_semaphore))
        self.addCleanup(lambda: setattr(server, "HEAVY_READ_ACQUIRE_TIMEOUT_S", self._original_timeout))

    def _get(self, path: str) -> tuple[dict, dict]:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.command = "GET"
        handler.service = self.service
        handler.request_version = "HTTP/1.1"
        handler.wfile = io.BytesIO()
        sent: dict = {"headers": {}}
        handler.send_response = lambda code, message=None: sent.__setitem__("status", code)  # type: ignore[method-assign]
        handler.send_header = lambda key, value: sent["headers"].__setitem__(key, value)  # type: ignore[method-assign]
        handler.end_headers = lambda: None  # type: ignore[method-assign]
        handler._require_request_identity = lambda: RequestIdentity(user_id=USER, auth_source="test")  # type: ignore[method-assign]
        handler._require_access = lambda identity: True  # type: ignore[method-assign]
        handler.do_GET()
        return sent, json.loads(handler.wfile.getvalue() or b"{}")

    def test_overload_503_carries_retry_after(self) -> None:
        self.assertTrue(server._heavy_read_semaphore.acquire(blocking=False))
        try:
            sent, body = self._get(f"/api/v1/portfolio/dashboard?range=1M&timeZone={TZ}")
        finally:
            server._heavy_read_semaphore.release()
        self.assertEqual(sent["status"], HTTPStatus.SERVICE_UNAVAILABLE.value)
        self.assertTrue(body["retryable"])
        self.assertTrue(sent["headers"].get("Retry-After", "").isdigit())

    def test_a_warm_dashboard_is_served_without_a_slot(self) -> None:
        sent, _ = self._get(f"/api/v1/portfolio/dashboard?range=1M&timeZone={TZ}&collectionId={self.grails_id}")
        self.assertEqual(sent["status"], HTTPStatus.OK.value)
        # Every slot busy, yet the repeat open is answered from cache.
        self.assertTrue(server._heavy_read_semaphore.acquire(blocking=False))
        try:
            sent, body = self._get(
                f"/api/v1/portfolio/dashboard?range=3M&timeZone={TZ}&collectionId={self.grails_id}"
            )
        finally:
            server._heavy_read_semaphore.release()
        self.assertEqual(sent["status"], HTTPStatus.OK.value)
        self.assertEqual(set(body["ranges"].keys()), set(ALL_SIX))
        # The handler released exactly what it took.
        self.assertTrue(server._heavy_read_semaphore.acquire(blocking=False))
        server._heavy_read_semaphore.release()


if __name__ == "__main__":
    unittest.main()
