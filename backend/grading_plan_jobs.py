"""Background runs of the collection grading plan ("Grade my collection").

A big binder (up to ``grading_plan.MAX_COLLECTION_CARDS``) takes minutes on a small
box, longer than the app's request timeout. So the app starts a job, polls it, and
renders the partial plan as it grows; leaving the screen does not stop the run.

- One job per (owner, prefer, collection fingerprint, UTC day): starting again while
  it runs rejoins it; a plan already in the day cache comes back as a done job.
- ONE job computes at a time, server-wide; the rest wait in a FIFO queue (status
  "queued", ``queuePosition``) holding no slot. The runner is released in ``finally``
  so a crash advances the queue; a job queued past ``QUEUE_WAIT_LIMIT_SECONDS`` fails.
- Cards are checked most valuable first, ``CHUNK_SIZE`` at a time. Before each chunk
  the job waits while any scan is running (``scans_busy``), then takes a SPARE
  heavy-read slot (``server._background_heavy_read_slot``) and gives it back after,
  so a job never starves the dashboard or scans.
- After the last chunk: the one AI call for the top rows, then the day cache.
- In memory only: owner-scoped, unguessable ids, finished jobs expire after
  ``JOB_TTL_SECONDS``, at most ``MAX_JOBS`` kept (queued ones included).
docs/grading-agent-plan-2026-11-29.md ("Job flow").
"""
from __future__ import annotations

import secrets
from collections import deque
import threading
import time
import traceback
from dataclasses import dataclass
from typing import Any, Callable, ContextManager

import grading_plan

# ~100-150 ms a card: a chunk holds a heavy-read slot for ~2-3 s.
CHUNK_SIZE = 20
JOB_TTL_SECONDS = 30 * 60
MAX_JOBS = 200
# A chunk that cannot start for this long (scans busy or no spare slot) gives up.
SLOT_WAIT_LIMIT_SECONDS = 10 * 60
# A job still waiting in the queue after this long fails (retry re-queues it).
QUEUE_WAIT_LIMIT_SECONDS = 60 * 60
# How long to back off while a scan is running before checking again.
SCAN_YIELD_SECONDS = 1.0
FAILED_MESSAGE = "Grading plan failed. Please try again."

QUEUED, RUNNING, DONE, FAILED = "queued", "running", "done", "failed"


class JobsBusy(Exception):
    """Too many jobs in memory; the caller answers 503."""


@dataclass
class _Job:
    id: str
    owner: str
    key: tuple[Any, ...]
    status: str
    total: int
    checked: int = 0
    plan: dict[str, Any] | None = None
    error: str | None = None
    started_at: float = 0.0
    finished_at: float | None = None
    context: dict[str, Any] | None = None
    # Gives the owner's daily collection-plan run back when this job fails.
    refund: Callable[[], None] | None = None

    def view(self, queue_position: int | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "jobId": self.id,
            "status": self.status,
            "checked": self.checked,
            "total": self.total,
            "plan": self.plan,
            "queuePosition": queue_position if self.status == QUEUED else None,
        }
        if self.status == FAILED:
            payload["error"] = self.error or FAILED_MESSAGE
        return payload


def _spawn_thread(target: Callable[[], None]) -> None:
    threading.Thread(target=target, name="grading-plan-job", daemon=True).start()


class GradingPlanJobs:
    def __init__(
        self,
        service: Any,
        *,
        slot: Callable[[], ContextManager[bool]],
        scans_busy: Callable[[], bool] = lambda: False,
        sleep: Callable[[float], None] = time.sleep,
        spawn: Callable[[Callable[[], None]], None] = _spawn_thread,
        clock: Callable[[], float] = time.monotonic,
        chunk_size: int = CHUNK_SIZE,
        max_jobs: int = MAX_JOBS,
        slot_wait_limit_seconds: float = SLOT_WAIT_LIMIT_SECONDS,
        queue_wait_limit_seconds: float = QUEUE_WAIT_LIMIT_SECONDS,
    ) -> None:
        self._service = service
        self._slot = slot
        self._scans_busy = scans_busy
        self._sleep = sleep
        self._spawn = spawn
        self._clock = clock
        self._chunk_size = max(1, int(chunk_size))
        self._max_jobs = max(1, int(max_jobs))
        self._slot_wait_limit = slot_wait_limit_seconds
        self._queue_wait_limit = queue_wait_limit_seconds
        self._lock = threading.Lock()
        self._jobs: dict[str, _Job] = {}
        self._by_key: dict[tuple[Any, ...], str] = {}
        self._queue: deque[_Job] = deque()
        self._active: _Job | None = None

    # --- public -------------------------------------------------------------------

    def start(self, owner_user_id: str, prefer: str) -> dict[str, Any]:
        """Start or rejoin the owner's job. Raises ``NoGradingData`` (unusable fee file)
        and ``JobsBusy``."""
        prefer = grading_plan.normalize_prefer(prefer) or grading_plan.DEFAULT_PREFER
        context = self._service.collection_grading_plan_context(owner_user_id, prefer)
        key = (owner_user_id, prefer, context["fingerprint"], context["today"])
        total = len(context["singles"])
        with self._lock:
            pending = self._job_for_key(key)
            if pending is not None and pending.status in (QUEUED, RUNNING):
                return self._view(pending)
        cached = self._service.cached_collection_grading_plan(context)
        with self._lock:
            existing = self._job_for_key(key)
            if existing is not None and (
                existing.status in (QUEUED, RUNNING) or (existing.status == DONE and cached is not None)
            ):
                return self._view(existing)
            self._prune()
            if len(self._jobs) >= self._max_jobs:
                raise JobsBusy("too many grading plan jobs")
            # A NEW computation: the daily cap counts it here (or raises
            # grading_daily_caps.CollectionPlanDailyLimit). Rejoins and cached plans never get here.
            admit = getattr(self._service, "admit_collection_grading_run", None) if cached is None else None
            refund = admit(owner_user_id, prefer) if callable(admit) else None
            job = _Job(
                id=secrets.token_urlsafe(18), owner=owner_user_id, key=key,
                status=QUEUED, total=total, started_at=self._clock(),
                refund=refund if callable(refund) else None,
            )
            if cached is not None:
                job.status, job.checked, job.plan, job.finished_at = DONE, total, cached, self._clock()
            else:
                job.context = context
                self._queue.append(job)
            self._jobs[job.id] = job
            self._by_key[key] = job.id
            to_run = self._promote()
            view = self._view(job)
        self._launch(to_run)
        return view

    def get(self, owner_user_id: str, job_id: str) -> dict[str, Any] | None:
        """The job's progress; None when unknown, expired or owned by someone else."""
        with self._lock:
            self._prune()
            job = self._jobs.get(str(job_id or ""))
            if job is None or job.owner != owner_user_id:
                return None
            return self._view(job)

    # --- internals ----------------------------------------------------------------

    def _view(self, job: _Job) -> dict[str, Any]:
        position = None
        if job.status == QUEUED:
            position = next((i + 1 for i, queued in enumerate(self._queue) if queued is job), None)
        return job.view(position)

    def _promote(self) -> _Job | None:
        """Under the lock: hand the free runner to the oldest queued job."""
        if self._active is not None or not self._queue:
            return None
        job = self._queue.popleft()
        job.status = RUNNING
        self._active = job
        return job

    def _launch(self, job: _Job | None) -> None:
        """Outside the lock: start the promoted job's thread."""
        while job is not None:
            try:
                self._spawn(lambda job=job: self._run(job, job.context or {}))
                return
            except Exception:  # noqa: BLE001 - a thread that never started must not wedge the queue
                traceback.print_exc()
                with self._lock:
                    self._fail(job)
                    if self._active is job:
                        self._active = None
                    job = self._promote()

    def _release(self, job: _Job) -> None:
        with self._lock:
            if self._active is job:
                self._active = None
            to_run = self._promote()
        self._launch(to_run)

    def _fail(self, job: _Job) -> None:
        job.status, job.error, job.context = FAILED, FAILED_MESSAGE, None
        job.finished_at = self._clock()
        refund, job.refund = job.refund, None
        if refund is not None:
            try:
                refund()
            except Exception:  # noqa: BLE001 - a refund must never wedge the queue
                traceback.print_exc()

    def _job_for_key(self, key: tuple[Any, ...]) -> _Job | None:
        job_id = self._by_key.get(key)
        return self._jobs.get(job_id) if job_id else None

    def _forget(self, job: _Job) -> None:
        self._jobs.pop(job.id, None)
        if self._by_key.get(job.key) == job.id:
            del self._by_key[job.key]

    def _prune(self) -> None:
        now = self._clock()
        # Waited too long in line: fail it (it then expires like any finished job).
        for job in [j for j in self._queue if now - j.started_at > self._queue_wait_limit]:
            self._queue.remove(job)
            self._fail(job)
        for job in [j for j in self._jobs.values() if j.finished_at is not None and now - j.finished_at > JOB_TTL_SECONDS]:
            self._forget(job)
        if len(self._jobs) >= self._max_jobs:
            finished = sorted((j for j in self._jobs.values() if j.finished_at is not None), key=lambda j: j.finished_at or 0.0)
            for job in finished[: len(self._jobs) - self._max_jobs + 1]:
                self._forget(job)

    def _with_slot(self, work: Callable[[], None]) -> None:
        deadline = self._clock() + self._slot_wait_limit
        while True:
            # Scans first: back off while any scan holds an inference slot.
            if self._scans_busy():
                if self._clock() >= deadline:
                    raise TimeoutError("scans stayed busy")
                self._sleep(SCAN_YIELD_SECONDS)
                continue
            with self._slot() as held:
                if held:
                    work()
                    return
            if self._clock() >= deadline:
                raise TimeoutError("no spare heavy-read slot")

    def _run(self, job: _Job, context: dict[str, Any]) -> None:
        service = self._service
        started = time.perf_counter()
        prefer = context.get("prefer")
        singles = context.get("singles") or []
        entries: list[Any] = []
        outcome = "ok"
        try:
            fees, today = context["fees"], context["today"]
            for start in range(0, len(singles), self._chunk_size):
                chunk = singles[start : start + self._chunk_size]
                self._with_slot(lambda chunk=chunk: entries.extend(service.collection_grading_entries(chunk, fees, prefer)))
                partial, _ = grading_plan.build_collection_plan(
                    list(entries), fees, as_of=today, prefer=prefer,
                    no_data_count=start + len(chunk) - len(entries),
                )
                with self._lock:
                    job.checked = start + len(chunk)
                    job.plan = partial
            final = service.finish_collection_grading_plan(context, entries)
            with self._lock:
                job.plan, job.checked, job.status, job.context = final, len(singles), DONE, None
                job.finished_at = self._clock()
        except Exception:  # noqa: BLE001 - the job reports a safe error; details go to the log
            outcome = "error"
            traceback.print_exc()
            with self._lock:
                self._fail(job)
        finally:
            try:
                service.close_thread_connection()
            except Exception:  # noqa: BLE001
                pass
            try:
                service._emit_structured_log({
                    "severity": "INFO",
                    "event": "collection_grading_plan_job",
                    "outcome": outcome,
                    "prefer": prefer,
                    "total": len(singles),
                    "checkedCount": len(entries),
                    "chunkSize": self._chunk_size,
                    "elapsedMs": round((time.perf_counter() - started) * 1000.0, 1),
                })
            except Exception:  # noqa: BLE001
                pass
            self._release(job)
