from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from http import HTTPStatus
from pathlib import Path
from typing import Any, Iterator
from unittest.mock import MagicMock, Mock, patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import anthropic_adapter  # noqa: E402
import grading_plan  # noqa: E402
import grading_plan_jobs  # noqa: E402
from catalog_tools import (  # noqa: E402
    PSA_GRADE_PRICING_MODE,
    apply_schema,
    card_price_trend_list,
    connect,
    replace_price_history_cells,
    upsert_card,
)
from grading_analysis import NoGradingData  # noqa: E402
from server import SpotlightRequestHandler, SpotlightScanService  # noqa: E402
from backend.tests.test_grading_plan import PlanFeeMixin, _graded, _raw  # noqa: E402

REPO_ROOT = BACKEND_ROOT.parent
_FRESH = datetime.now(timezone.utc).isoformat()
_GRADED = {"PSA": {"10": 800.0, "9": 300.0}, "CGC": {"10": 500.0, "9": 260.0}}


def _ai_lines(lines: dict[str, str]) -> Mock:
    return Mock(return_value={"content": [{"type": "text", "text": json.dumps({"lines": lines})}]})


class _Slots:
    """Stand-in for `_background_heavy_read_slot`: counts takes, can refuse the first few."""

    def __init__(self, refuse: int = 0, on_take: Any = None) -> None:
        self.refuse, self.taken, self.refused, self.on_take = refuse, 0, 0, on_take

    @contextmanager
    def __call__(self) -> Iterator[bool]:
        if self.refused < self.refuse:
            self.refused += 1
            yield False
            return
        self.taken += 1
        if self.on_take:
            self.on_take()
        yield True


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class JobServiceBase(PlanFeeMixin, unittest.TestCase):
    cards = [("c1", 100.0, _GRADED), ("c2", 100.0, {"PSA": {"10": 120.0}}), ("c3", 5.0, {}),
             ("c4", 90.0, {"PSA": {"10": 700.0, "9": 280.0}})]
    owners = [("alice", "c1"), ("alice", "c2"), ("alice", "c3"), ("alice", "c4"), ("bob", "c2")]

    def setUp(self) -> None:
        super().setUp()
        self.tempdir = tempfile.TemporaryDirectory()
        self.database_path = Path(self.tempdir.name) / "jobs.sqlite"
        connection = connect(self.database_path)
        apply_schema(connection, BACKEND_ROOT / "schema.sql")
        for card_id, raw, graded in self.cards:
            upsert_card(connection, card_id=card_id, name=f"Card {card_id}", set_name="Base", number="1",
                        rarity="Rare", variant="Raw", language="English", supertype="Pokémon")
            connection.execute(
                "INSERT INTO card_price_snapshots (card_id, provider, graded_contexts_json, raw_contexts_json, "
                "display_currency_code, main_raw_market_price, updated_at) VALUES (?,?,?,?,?,?,?)",
                (card_id, "scrydex", _graded(graded), _raw(raw), "USD", raw, _FRESH),
            )
        for owner, card_id in self.owners:
            connection.execute(
                "INSERT INTO deck_entries (id, owner_user_id, item_kind, card_id, quantity, added_at, updated_at) "
                "VALUES (?,?,?,?,?,?,?)",
                (f"{owner}-{card_id}", owner, "raw", card_id, 1, _FRESH, _FRESH),
            )
        connection.commit()
        connection.close()
        self.service = SpotlightScanService(self.database_path, REPO_ROOT)
        self.service._emit_structured_log = Mock()  # type: ignore[method-assign]
        # Job mechanics run several modes per owner; the daily cap has its own tests
        # (test_grading_daily_caps.py), so it's off here.
        self.env = patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-key", "GRADING_COLLECTION_DAILY_LIMIT": "0"})
        self.env.start()

    def tearDown(self) -> None:
        self.env.stop()
        self.service.connection.close()
        self.tempdir.cleanup()
        super().tearDown()

    def jobs(self, **kwargs: Any) -> grading_plan_jobs.GradingPlanJobs:
        kwargs.setdefault("slot", _Slots())
        kwargs.setdefault("spawn", lambda fn: fn())  # run inline
        jobs = grading_plan_jobs.GradingPlanJobs(self.service, **kwargs)
        self.service._grading_plan_jobs = jobs
        return jobs


class JobLifecycleTests(JobServiceBase):
    def test_runs_in_chunks_publishes_progress_and_calls_ai_once(self) -> None:
        seen: list[tuple[int, int | None]] = []
        jobs_ref: list[grading_plan_jobs.GradingPlanJobs] = []

        def on_take() -> None:
            # Before each chunk: what a poll would see right now.
            for job in jobs_ref[0]._jobs.values():
                seen.append((job.checked, (job.plan or {}).get("checkedCount")))

        slots = _Slots(on_take=on_take)
        jobs_ref.append(self.jobs(slot=slots, chunk_size=2))
        llm = _ai_lines({"1": "A 9 or better beats selling it raw."})
        with patch.object(anthropic_adapter, "anthropic_messages_request", llm):
            view = self.service.start_collection_grading_plan_job("alice", "psa")
        self.assertEqual(llm.call_count, 1)
        self.assertEqual(slots.taken, 2)  # 4 cards / chunks of 2, one slot each
        self.assertEqual(seen, [(0, None), (2, 2)])  # second chunk sees the first chunk's partial plan
        self.assertEqual((view["status"], view["checked"], view["total"]), ("running", 0, 4))
        done = self.service.collection_grading_plan_job("alice", view["jobId"])
        self.assertEqual((done["status"], done["checked"], done["total"]), ("done", 4, 4))
        self.assertEqual(done["plan"]["checkedCount"], 3)  # c3 has no graded prices
        self.assertEqual(done["plan"]["reasonSource"], "ai")
        self.assertEqual(done["plan"]["groups"]["grade"][0]["reason"], "A 9 or better beats selling it raw.")

    def test_real_thread_and_heavy_read_slot(self) -> None:
        import server
        import time as _time
        self.jobs(slot=server._background_heavy_read_slot, spawn=grading_plan_jobs._spawn_thread, chunk_size=1)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            view = self.service.start_collection_grading_plan_job("alice", "psa")
            deadline = _time.monotonic() + 10
            while (job := self.service.collection_grading_plan_job("alice", view["jobId"]))["status"] == "running":
                self.assertLess(_time.monotonic(), deadline)
                _time.sleep(0.01)
        self.assertEqual((job["status"], job["checked"]), ("done", 4))
        # Every slot went back to the pool.
        acquired = [server._heavy_read_semaphore.acquire(blocking=False) for _ in range(server.HEAVY_READ_MAX_CONCURRENCY)]
        for ok in acquired:
            if ok:
                server._heavy_read_semaphore.release()
        self.assertTrue(all(acquired))

    def test_job_plan_matches_the_synchronous_plan_and_fills_the_day_cache(self) -> None:
        self.jobs(chunk_size=1)
        llm = _ai_lines({"1": "Worth it."})
        with patch.object(anthropic_adapter, "anthropic_messages_request", llm):
            view = self.service.start_collection_grading_plan_job("alice", "best")
            job_plan = self.service.collection_grading_plan_job("alice", view["jobId"])["plan"]
            sync_plan = self.service.collection_grading_plan("alice", prefer="best")
            again = self.service.start_collection_grading_plan_job("alice", "best")
        self.assertEqual(llm.call_count, 1)  # the sync read and the second start hit the cache
        self.assertEqual(job_plan, sync_plan)
        self.assertEqual(again["status"], "done")
        self.assertEqual(again["plan"], job_plan)

    def test_cache_hit_returns_an_immediately_done_job(self) -> None:
        spawn = Mock()
        self.jobs(spawn=spawn)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({"1": "Yes."})):
            plan = self.service.collection_grading_plan("alice")
        view = self.service.start_collection_grading_plan_job("alice", "psa")
        spawn.assert_not_called()
        self.assertEqual((view["status"], view["checked"], view["total"]), ("done", 4, 4))
        self.assertEqual(view["plan"], plan)
        self.assertEqual(self.service.collection_grading_plan_job("alice", view["jobId"])["status"], "done")

    def test_rejoin_while_running(self) -> None:
        spawn = Mock()
        self.jobs(spawn=spawn)
        first = self.service.start_collection_grading_plan_job("alice", "psa")
        second = self.service.start_collection_grading_plan_job("alice", "psa")
        other = self.service.start_collection_grading_plan_job("alice", "best")
        self.assertEqual(first["jobId"], second["jobId"])
        self.assertNotEqual(first["jobId"], other["jobId"])
        self.assertEqual(spawn.call_count, 1)  # the other prefer waits its turn
        self.assertEqual((other["status"], other["queuePosition"]), ("queued", 1))
        self.assertEqual((first["status"], first["plan"], first["queuePosition"]), ("running", None, None))
        self.assertGreaterEqual(len(first["jobId"]), 20)

    def test_owner_isolation(self) -> None:
        spawn = Mock()
        self.jobs(spawn=spawn)
        alice = self.service.start_collection_grading_plan_job("alice", "psa")
        bob = self.service.start_collection_grading_plan_job("bob", "psa")
        self.assertNotEqual(alice["jobId"], bob["jobId"])
        self.assertEqual(bob["total"], 1)
        self.assertIsNone(self.service.collection_grading_plan_job("bob", alice["jobId"]))
        self.assertIsNone(self.service.collection_grading_plan_job("alice", "nope"))
        self.assertIsNotNone(self.service.collection_grading_plan_job("alice", alice["jobId"]))

    def test_waits_for_a_spare_slot(self) -> None:
        slots = _Slots(refuse=3)
        self.jobs(slot=slots, chunk_size=10)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            view = self.service.start_collection_grading_plan_job("alice", "psa")
        self.assertEqual((slots.refused, slots.taken), (3, 1))
        self.assertEqual(self.service.collection_grading_plan_job("alice", view["jobId"])["status"], "done")

    def test_crash_marks_failed_with_a_safe_error_and_a_retry_starts_fresh(self) -> None:
        self.jobs()
        with patch.object(self.service, "collection_grading_entries", Mock(side_effect=RuntimeError("db path /secret"))):
            view = self.service.start_collection_grading_plan_job("alice", "psa")
        failed = self.service.collection_grading_plan_job("alice", view["jobId"])
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["error"], grading_plan_jobs.FAILED_MESSAGE)
        self.assertNotIn("secret", json.dumps(failed))
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            retry = self.service.start_collection_grading_plan_job("alice", "psa")
        self.assertNotEqual(retry["jobId"], view["jobId"])
        self.assertEqual(self.service.collection_grading_plan_job("alice", retry["jobId"])["status"], "done")

    def test_finished_jobs_expire_and_memory_is_bounded(self) -> None:
        clock = _Clock()
        self.jobs(clock=clock, max_jobs=2)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            done = self.service.start_collection_grading_plan_job("alice", "psa")
            clock.now += grading_plan_jobs.JOB_TTL_SECONDS - 1
            self.assertIsNotNone(self.service.collection_grading_plan_job("alice", done["jobId"]))
            clock.now += 2
            self.assertIsNone(self.service.collection_grading_plan_job("alice", done["jobId"]))
        jobs = self.jobs(clock=clock, max_jobs=2, spawn=Mock())
        jobs.start("alice", "best")
        jobs.start("bob", "psa")
        with self.assertRaises(grading_plan_jobs.JobsBusy):  # two running, nothing finished to evict
            jobs.start("bob", "best")

    def test_unusable_fee_file_raises_no_content(self) -> None:
        self.jobs()
        self.fee_path.write_text("{}", encoding="utf-8")
        with self.assertRaises(NoGradingData):
            self.service.start_collection_grading_plan_job("alice", "psa")


class _Spawner:
    """Collects job threads so a test decides when each one runs."""

    def __init__(self) -> None:
        self.pending: list[Any] = []

    def __call__(self, fn: Any) -> None:
        self.pending.append(fn)

    def run_next(self) -> None:
        self.pending.pop(0)()


class QueueTests(JobServiceBase):
    def test_chunk_size_is_20(self) -> None:
        self.assertEqual(grading_plan_jobs.CHUNK_SIZE, 20)
        jobs = grading_plan_jobs.GradingPlanJobs(self.service, slot=_Slots())
        self.assertEqual(jobs._chunk_size, 20)

    def test_two_owners_run_one_at_a_time(self) -> None:
        spawner = _Spawner()
        slots = _Slots()
        self.jobs(spawn=spawner, slot=slots)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            alice = self.service.start_collection_grading_plan_job("alice", "psa")
            bob = self.service.start_collection_grading_plan_job("bob", "psa")
            self.assertEqual((alice["status"], alice["queuePosition"]), ("running", None))
            self.assertEqual((bob["status"], bob["queuePosition"], bob["checked"], bob["total"]), ("queued", 1, 0, 1))
            self.assertEqual(len(spawner.pending), 1)  # only alice's thread
            self.assertEqual(slots.taken, 0)  # queued jobs hold no slot
            spawner.run_next()  # alice runs to the end and hands the runner to bob
            self.assertEqual(self.service.collection_grading_plan_job("alice", alice["jobId"])["status"], "done")
            polled = self.service.collection_grading_plan_job("bob", bob["jobId"])
            self.assertEqual((polled["status"], polled["queuePosition"]), ("running", None))
            self.assertEqual(len(spawner.pending), 1)
            spawner.run_next()
        done = self.service.collection_grading_plan_job("bob", bob["jobId"])
        self.assertEqual((done["status"], done["checked"], done["total"]), ("done", 1, 1))

    def test_queue_positions_are_fifo(self) -> None:
        jobs = self.jobs(spawn=_Spawner())
        jobs.start("alice", "psa")
        second = jobs.start("alice", "best")
        third = jobs.start("bob", "psa")
        self.assertEqual((second["queuePosition"], third["queuePosition"]), (1, 2))
        self.assertEqual(jobs.get("bob", third["jobId"])["queuePosition"], 2)

    def test_rejoin_a_queued_job(self) -> None:
        spawner = _Spawner()
        self.jobs(spawn=spawner)
        self.service.start_collection_grading_plan_job("alice", "psa")
        queued = self.service.start_collection_grading_plan_job("bob", "psa")
        again = self.service.start_collection_grading_plan_job("bob", "psa")
        self.assertEqual(again["jobId"], queued["jobId"])
        self.assertEqual((again["status"], again["queuePosition"]), ("queued", 1))
        self.assertEqual(len(spawner.pending), 1)

    def test_a_failure_releases_the_runner(self) -> None:
        spawner = _Spawner()
        self.jobs(spawn=spawner)
        alice = self.service.start_collection_grading_plan_job("alice", "psa")
        bob = self.service.start_collection_grading_plan_job("bob", "psa")
        with patch.object(self.service, "collection_grading_entries", Mock(side_effect=RuntimeError("boom"))), \
                patch("traceback.print_exc"):
            spawner.run_next()
        self.assertEqual(self.service.collection_grading_plan_job("alice", alice["jobId"])["status"], "failed")
        self.assertEqual(self.service.collection_grading_plan_job("bob", bob["jobId"])["status"], "running")
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            spawner.run_next()
        self.assertEqual(self.service.collection_grading_plan_job("bob", bob["jobId"])["status"], "done")

    def test_a_thread_that_will_not_start_fails_the_job_and_moves_on(self) -> None:
        calls: list[Any] = []

        def spawn(fn: Any) -> None:
            calls.append(fn)
            if len(calls) == 1:
                raise RuntimeError("can't start new thread")

        jobs = self.jobs(spawn=spawn)
        with patch("traceback.print_exc"):
            alice = jobs.start("alice", "psa")
        self.assertEqual(jobs.get("alice", alice["jobId"])["status"], "failed")
        bob = jobs.start("bob", "psa")
        self.assertEqual(bob["status"], "running")
        self.assertEqual(len(calls), 2)

    def test_yields_to_scans_before_each_chunk(self) -> None:
        clock = _Clock()
        busy = iter([True, True, True, False, True, False])
        sleeps: list[float] = []

        def sleep(seconds: float) -> None:
            sleeps.append(seconds)
            clock.now += seconds

        slots = _Slots()
        self.jobs(slot=slots, scans_busy=lambda: next(busy), sleep=sleep, clock=clock, chunk_size=2)
        with patch.object(anthropic_adapter, "anthropic_messages_request", _ai_lines({})):
            view = self.service.start_collection_grading_plan_job("alice", "psa")
        self.assertEqual(sleeps, [grading_plan_jobs.SCAN_YIELD_SECONDS] * 4)  # 3 before chunk 1, 1 before chunk 2
        self.assertEqual(slots.taken, 2)
        self.assertEqual(self.service.collection_grading_plan_job("alice", view["jobId"])["status"], "done")

    def test_scans_never_free_gives_up_and_releases_the_runner(self) -> None:
        clock = _Clock()

        def sleep(seconds: float) -> None:
            clock.now += seconds

        slots = _Slots()
        spawner = _Spawner()
        jobs = self.jobs(slot=slots, scans_busy=lambda: True, sleep=sleep, clock=clock,
                         spawn=spawner, slot_wait_limit_seconds=5)
        alice = jobs.start("alice", "psa")
        bob = jobs.start("bob", "psa")
        with patch("traceback.print_exc"):
            spawner.run_next()
        self.assertEqual(slots.taken, 0)
        self.assertEqual(jobs.get("alice", alice["jobId"])["status"], "failed")
        self.assertEqual(jobs.get("bob", bob["jobId"])["status"], "running")

    def test_real_scan_counter_drives_the_server_wiring(self) -> None:
        import server
        busy = self.service._grading_plan_jobs._scans_busy  # as wired in SpotlightScanService
        server._mark_scan_inference_slot_held(1)
        try:
            self.assertTrue(busy())
        finally:
            server._mark_scan_inference_slot_held(-1)
        self.assertFalse(busy())

    def test_queued_jobs_count_toward_the_memory_bound_and_expire_from_the_line(self) -> None:
        clock = _Clock()
        spawner = _Spawner()
        jobs = self.jobs(clock=clock, max_jobs=3, spawn=spawner)
        running = jobs.start("alice", "psa")
        queued = [jobs.start("alice", "best"), jobs.start("bob", "psa")]
        with self.assertRaises(grading_plan_jobs.JobsBusy):  # one running + two queued fill memory
            jobs.start("bob", "best")
        clock.now += grading_plan_jobs.QUEUE_WAIT_LIMIT_SECONDS - 1
        self.assertEqual(jobs.get("bob", queued[1]["jobId"])["status"], "queued")
        clock.now += 2
        stale = jobs.get("bob", queued[1]["jobId"])
        self.assertEqual((stale["status"], stale["error"], stale["queuePosition"]),
                         ("failed", grading_plan_jobs.FAILED_MESSAGE, None))
        self.assertEqual(list(jobs._queue), [])
        # The running job is never failed for its age; the failed ones expire later.
        self.assertEqual(jobs.get("alice", running["jobId"])["status"], "running")
        clock.now += grading_plan_jobs.JOB_TTL_SECONDS + 1
        self.assertIsNone(jobs.get("bob", queued[1]["jobId"]))
        self.assertIsNotNone(jobs.get("alice", running["jobId"]))
        # A retry after the line expired queues fresh.
        retry = jobs.start("bob", "psa")
        self.assertNotEqual(retry["jobId"], queued[1]["jobId"])
        self.assertEqual((retry["status"], retry["queuePosition"]), ("queued", 1))


class CapTests(JobServiceBase):
    def test_cap_is_1000_and_the_job_honours_it(self) -> None:
        self.assertEqual(grading_plan.MAX_COLLECTION_CARDS, 1000)
        spawn = Mock()
        self.jobs(spawn=spawn)
        with patch.object(grading_plan, "MAX_COLLECTION_CARDS", 2):
            view = self.service.start_collection_grading_plan_job("alice", "psa")
        self.assertEqual(view["total"], 2)

    def test_chat_numbers_read_only_the_most_valuable_cards(self) -> None:
        with patch.object(grading_plan, "CHAT_MAX_COLLECTION_CARDS", 1), \
                patch.object(anthropic_adapter, "anthropic_messages_request", Mock(side_effect=AssertionError("no AI"))):
            plan = self.service.collection_grading_plan("alice", with_ai=False)
        self.assertEqual(plan["checkedCount"], 1)


class HistoryMemoEqualityTests(unittest.TestCase):
    """Raw + graded sharing one history read must give exactly the per-call numbers."""

    def setUp(self) -> None:
        self.tempdir = tempfile.TemporaryDirectory()
        self.connection = connect(Path(self.tempdir.name) / "memo.sqlite")
        apply_schema(self.connection, BACKEND_ROOT / "schema.sql")
        today = date.today()
        graded = json.loads(_graded(_GRADED))
        # c-fresh: raw + graded daily. c-frozen: graded only 100-300 days ago (graded lookback).
        # c-oldraw: raw only 120-200 days ago (raw lookback too).
        plans = {
            "c-fresh": lambda back: (back < 30, back < 30),
            "c-frozen": lambda back: (back < 90, 100 <= back < 300),
            "c-oldraw": lambda back: (120 <= back < 200, 100 <= back < 300),
        }
        for index, (card_id, plan) in enumerate(plans.items()):
            upsert_card(self.connection, card_id=card_id, name=card_id, set_name="Base", number=str(index),
                        rarity="Rare", variant="Raw", language="English", supertype="Pokémon")
            self.connection.execute(
                "INSERT INTO card_price_snapshots (card_id, provider, graded_contexts_json, raw_contexts_json, "
                "display_currency_code, updated_at) VALUES (?,?,?,?,?,?)",
                (card_id, "scrydex", json.dumps(graded), _raw(100.0), "USD", _FRESH),
            )
            for back in range(300):
                has_raw, has_graded = plan(back)
                if not (has_raw or has_graded):
                    continue
                day = (today - timedelta(days=back)).isoformat()
                raw_ctx = json.loads(_raw(100.0 + back % 7)) if has_raw else {}
                graded_ctx = json.loads(_graded({g: {k: v + back % 5 for k, v in grades.items()}
                                                 for g, grades in _GRADED.items()})) if has_graded else {}
                self.connection.execute(
                    "INSERT INTO card_price_history_daily (card_id, provider, price_date, display_currency_code, "
                    "raw_contexts_json, graded_contexts_json, updated_at) VALUES (?,?,?,?,?,?,?)",
                    (card_id, "scrydex", day, "USD", json.dumps(raw_ctx), json.dumps(graded_ctx), day + "T00:00:00Z"),
                )
                replace_price_history_cells(self.connection, card_id=card_id, provider="scrydex", price_date=day,
                                            currency_code="USD", raw_contexts=raw_ctx, graded_contexts=graded_ctx,
                                            updated_at=day + "T00:00:00Z")
        self.connection.commit()
        self.card_ids = list(plans)

    def tearDown(self) -> None:
        self.connection.close()
        self.tempdir.cleanup()

    def _lists(self, card_id: str, memo: dict | None) -> list[dict]:
        return [
            card_price_trend_list(self.connection, card_id, mode="raw", provider="scrydex", history_memo=memo),
            card_price_trend_list(self.connection, card_id, mode=PSA_GRADE_PRICING_MODE, provider="scrydex",
                                  history_memo=memo),
            card_price_trend_list(self.connection, card_id, mode="raw", provider="scrydex", history_memo=memo),
        ]

    def test_shared_reads_equal_separate_reads_json_and_cells(self) -> None:
        for source in ("json", "cells"):
            with self.subTest(source=source), patch.dict(os.environ, {"PRICE_HISTORY_SOURCE": source}):
                for card_id in self.card_ids:
                    separate = self._lists(card_id, None)
                    memo: dict = {}
                    shared = self._lists(card_id, memo)
                    self.assertEqual(shared, separate, card_id)
                    self.assertTrue(any(row["points"] for lst in separate for row in lst["rows"]), card_id)
                    self.assertTrue(memo)

    def test_service_inputs_unchanged_by_the_memo(self) -> None:
        service = SpotlightScanService(Path(self.tempdir.name) / "memo.sqlite", REPO_ROOT)
        service._emit_structured_log = Mock()  # type: ignore[method-assign]
        import server
        original = server.card_price_trend_list
        try:
            for source in ("json", "cells"):
                with patch.dict(os.environ, {"PRICE_HISTORY_SOURCE": source}):
                    batched = [service.grading_plan_inputs(card_id) for card_id in self.card_ids]
                    with patch.object(server, "card_price_trend_list",
                                      lambda *a, history_memo=None, **k: original(*a, **k)):
                        per_card = [service.grading_plan_inputs(card_id) for card_id in self.card_ids]
                    self.assertEqual(batched, per_card)
                    self.assertTrue(all(prices for _, prices, _ in batched))
        finally:
            service.connection.close()


class JobRouteTests(unittest.TestCase):
    def _handler(self, path: str) -> tuple[SpotlightRequestHandler, dict]:
        handler = SpotlightRequestHandler.__new__(SpotlightRequestHandler)
        handler.path = path
        handler.headers = {}
        handler.service = MagicMock()
        handler.service._current_owner_user_id.return_value = "alice"
        handler._require_request_identity = Mock(return_value=Mock())  # type: ignore[method-assign]
        captured: dict = {}

        def write_json(status: HTTPStatus, payload: dict) -> None:
            captured["status"], captured["payload"] = status, payload

        handler._write_json = write_json  # type: ignore[method-assign]
        handler._write_no_content = lambda: captured.__setitem__("status", HTTPStatus.NO_CONTENT)  # type: ignore[method-assign]
        return handler, captured

    def test_start_requires_identity(self) -> None:
        handler, _ = self._handler("/api/v1/collection/grading-plan/jobs")
        handler._require_request_identity = Mock(return_value=None)  # type: ignore[method-assign]
        handler.do_POST()
        handler.service.start_collection_grading_plan_job.assert_not_called()

    def test_start_dispatch_prefer_and_errors(self) -> None:
        handler, captured = self._handler("/api/v1/collection/grading-plan/jobs")
        handler._read_json_body = Mock(return_value={"prefer": "BEST"})  # type: ignore[method-assign]
        handler.service.start_collection_grading_plan_job.return_value = {"jobId": "j", "status": "running"}
        handler.do_POST()
        handler.service.start_collection_grading_plan_job.assert_called_once_with("alice", "best")
        self.assertEqual((captured["status"], captured["payload"]["jobId"]), (HTTPStatus.OK, "j"))

        handler, captured = self._handler("/api/v1/collection/grading-plan/jobs")
        handler._read_json_body = Mock(return_value={"prefer": "tag"})  # type: ignore[method-assign]
        handler.do_POST()
        self.assertEqual(captured["status"], HTTPStatus.BAD_REQUEST)
        handler.service.start_collection_grading_plan_job.assert_not_called()

        for error, status in ((NoGradingData("x"), HTTPStatus.NO_CONTENT),
                              (grading_plan_jobs.JobsBusy("x"), HTTPStatus.SERVICE_UNAVAILABLE),
                              (RuntimeError("secret"), HTTPStatus.INTERNAL_SERVER_ERROR)):
            handler, captured = self._handler("/api/v1/collection/grading-plan/jobs")
            handler._read_json_body = Mock(return_value={})  # type: ignore[method-assign]
            handler.service.start_collection_grading_plan_job.side_effect = error
            with patch("traceback.print_exc"):
                handler.do_POST()
            self.assertEqual(captured["status"], status)
            self.assertNotIn("secret", json.dumps(captured.get("payload") or {}))

    def test_poll_dispatch_and_404(self) -> None:
        handler, captured = self._handler("/api/v1/collection/grading-plan/jobs/abc")
        handler.service.collection_grading_plan_job.return_value = {"jobId": "abc", "status": "done"}
        handler.do_GET()
        handler.service.collection_grading_plan_job.assert_called_once_with("alice", "abc")
        self.assertEqual(captured["status"], HTTPStatus.OK)
        handler, captured = self._handler("/api/v1/collection/grading-plan/jobs/zzz")
        handler.service.collection_grading_plan_job.return_value = None
        handler.do_GET()
        self.assertEqual(captured["status"], HTTPStatus.NOT_FOUND)


if __name__ == "__main__":
    unittest.main()
