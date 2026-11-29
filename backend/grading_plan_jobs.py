"""Background runs of the collection grading plan ("Grade my collection").

A big binder (up to ``grading_plan.MAX_COLLECTION_CARDS``) takes minutes on a small
box, longer than the app's request timeout. So the app starts a job, polls it, and
renders the partial plan as it grows; leaving the screen does not stop the run.

- One job per (owner, prefer, collection fingerprint, UTC day): starting again while
  it runs rejoins it; a plan already in the day cache comes back as a done job.
- Cards are checked most valuable first, ``CHUNK_SIZE`` at a time. Each chunk takes a
  SPARE heavy-read slot (``server._background_heavy_read_slot``) and gives it back
  after, so a job never starves the dashboard or scans.
- After the last chunk: the one AI call for the top rows, then the day cache.
- In memory only: owner-scoped, unguessable ids, finished jobs expire after
  ``JOB_TTL_SECONDS``, at most ``MAX_JOBS`` kept.
docs/grading-agent-plan-2026-11-29.md ("Job flow").
"""
from __future__ import annotations

import secrets
import threading
import time
import traceback
from dataclasses import dataclass
from typing import Any, Callable, ContextManager

import grading_plan

CHUNK_SIZE = 50
JOB_TTL_SECONDS = 30 * 60
MAX_JOBS = 200
# A job that cannot get a spare slot for this long gives up (the box is saturated).
SLOT_WAIT_LIMIT_SECONDS = 10 * 60
FAILED_MESSAGE = "Grading plan failed. Please try again."

RUNNING, DONE, FAILED = "running", "done", "failed"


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

    def view(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "jobId": self.id,
            "status": self.status,
            "checked": self.checked,
            "total": self.total,
            "plan": self.plan,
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
        spawn: Callable[[Callable[[], None]], None] = _spawn_thread,
        clock: Callable[[], float] = time.monotonic,
        chunk_size: int = CHUNK_SIZE,
        max_jobs: int = MAX_JOBS,
        slot_wait_limit_seconds: float = SLOT_WAIT_LIMIT_SECONDS,
    ) -> None:
        self._service = service
        self._slot = slot
        self._spawn = spawn
        self._clock = clock
        self._chunk_size = max(1, int(chunk_size))
        self._max_jobs = max(1, int(max_jobs))
        self._slot_wait_limit = slot_wait_limit_seconds
        self._lock = threading.Lock()
        self._jobs: dict[str, _Job] = {}
        self._by_key: dict[tuple[Any, ...], str] = {}

    # --- public -------------------------------------------------------------------

    def start(self, owner_user_id: str, prefer: str) -> dict[str, Any]:
        """Start or rejoin the owner's job. Raises ``NoGradingData`` (unusable fee file)
        and ``JobsBusy``."""
        prefer = grading_plan.normalize_prefer(prefer) or grading_plan.DEFAULT_PREFER
        context = self._service.collection_grading_plan_context(owner_user_id, prefer)
        key = (owner_user_id, prefer, context["fingerprint"], context["today"])
        total = len(context["singles"])
        with self._lock:
            running = self._job_for_key(key)
            if running is not None and running.status == RUNNING:
                return running.view()
        cached = self._service.cached_collection_grading_plan(context)
        with self._lock:
            existing = self._job_for_key(key)
            if existing is not None and (existing.status == RUNNING or (existing.status == DONE and cached is not None)):
                return existing.view()
            self._prune()
            if len(self._jobs) >= self._max_jobs:
                raise JobsBusy("too many grading plan jobs")
            job = _Job(
                id=secrets.token_urlsafe(18), owner=owner_user_id, key=key,
                status=RUNNING, total=total, started_at=self._clock(),
            )
            if cached is not None:
                job.status, job.checked, job.plan, job.finished_at = DONE, total, cached, self._clock()
            self._jobs[job.id] = job
            self._by_key[key] = job.id
            view = job.view()
        if job.status == RUNNING:
            self._spawn(lambda: self._run(job, context))
        return view

    def get(self, owner_user_id: str, job_id: str) -> dict[str, Any] | None:
        """The job's progress; None when unknown, expired or owned by someone else."""
        with self._lock:
            self._prune()
            job = self._jobs.get(str(job_id or ""))
            if job is None or job.owner != owner_user_id:
                return None
            return job.view()

    # --- internals ----------------------------------------------------------------

    def _job_for_key(self, key: tuple[Any, ...]) -> _Job | None:
        job_id = self._by_key.get(key)
        return self._jobs.get(job_id) if job_id else None

    def _forget(self, job: _Job) -> None:
        self._jobs.pop(job.id, None)
        if self._by_key.get(job.key) == job.id:
            del self._by_key[job.key]

    def _prune(self) -> None:
        now = self._clock()
        for job in [j for j in self._jobs.values() if j.finished_at is not None and now - j.finished_at > JOB_TTL_SECONDS]:
            self._forget(job)
        if len(self._jobs) >= self._max_jobs:
            finished = sorted((j for j in self._jobs.values() if j.finished_at is not None), key=lambda j: j.finished_at or 0.0)
            for job in finished[: len(self._jobs) - self._max_jobs + 1]:
                self._forget(job)

    def _with_slot(self, work: Callable[[], None]) -> None:
        deadline = self._clock() + self._slot_wait_limit
        while True:
            with self._slot() as held:
                if held:
                    work()
                    return
            if self._clock() >= deadline:
                raise TimeoutError("no spare heavy-read slot")

    def _run(self, job: _Job, context: dict[str, Any]) -> None:
        service = self._service
        started = time.perf_counter()
        fees, prefer, today = context["fees"], context["prefer"], context["today"]
        singles = context["singles"]
        entries: list[Any] = []
        outcome = "ok"
        try:
            for start in range(0, len(singles), self._chunk_size):
                chunk = singles[start : start + self._chunk_size]
                self._with_slot(lambda chunk=chunk: entries.extend(service.collection_grading_entries(chunk, fees, prefer)))
                partial, _ = grading_plan.build_collection_plan(list(entries), fees, as_of=today, prefer=prefer)
                with self._lock:
                    job.checked = start + len(chunk)
                    job.plan = partial
            final = service.finish_collection_grading_plan(context, entries)
            with self._lock:
                job.plan, job.checked, job.status = final, len(singles), DONE
                job.finished_at = self._clock()
        except Exception:  # noqa: BLE001 - the job reports a safe error; details go to the log
            outcome = "error"
            traceback.print_exc()
            with self._lock:
                job.status, job.error = FAILED, FAILED_MESSAGE
                job.finished_at = self._clock()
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
