"""Embeds a chat photo's crops while the AI reader is still listing cards.

The encoder is nearly all of a match (1.7 of 1.9 s on staging, 2026-12-26: nine cards took 19 s
after a 10 s read). Same crop, same encoder call as the match itself, so results don't change.

A match request already holds an inference slot. So a job is claimed only by someone who holds
one: a request never waits for a job that is itself waiting for a slot.
"""

from __future__ import annotations

import queue
import threading
from time import monotonic
from typing import Any, Callable, ContextManager

# A photo nobody asks about any more should not keep the encoder busy.
MAX_AGE_SECONDS = 45.0
# Longer than one crop takes on a busy box; then the request embeds the crop itself.
WAIT_SECONDS = 8.0


class CropJob:
    """One crop: waiting, claimed, or done (value None = failed)."""

    def __init__(self, crop: Callable[[], bytes]) -> None:
        self.crop = crop
        self.value: Any | None = None
        self._claimed = False
        self._lock = threading.Lock()
        self._done = threading.Event()

    def claim(self) -> bool:
        with self._lock:
            if self._claimed:
                return False
            self._claimed = True
            return True

    def finish(self, value: Any | None) -> None:
        self.value = value
        self.crop = None  # type: ignore[assignment] - it holds the whole photo
        self._done.set()

    def take(self, wait_seconds: float = WAIT_SECONDS) -> Any | None:
        """The embedding, or None when the caller (who holds a slot) has to make it."""
        if self.claim():
            self.finish(None)
            return None
        return self.value if self._done.wait(wait_seconds) else None


class CropEmbedder:
    """`slot` is entered around each `embed(jpeg)` and yields False when none came free."""

    def __init__(
        self, embed: Callable[[bytes], Any], slot: Callable[[], ContextManager[bool]], *, workers: int,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        self._embed = embed
        self._slot = slot
        self._clock = clock
        self._stop_at = clock() + MAX_AGE_SECONDS
        self._waiting: queue.SimpleQueue[CropJob | None] = queue.SimpleQueue()
        self._jobs: dict[Any, CropJob] = {}
        self._threads = [
            threading.Thread(target=self._run, name="photo-crop-embed", daemon=True) for _ in range(max(1, workers))
        ]
        self._started = False

    def add(self, key: Any, crop: Callable[[], bytes]) -> None:
        """From the reader's one thread; never waits."""
        if key in self._jobs:
            return
        job = self._jobs[key] = CropJob(crop)
        self._waiting.put(job)
        if not self._started:
            self._started = True
            for thread in self._threads:
                thread.start()

    def get(self, key: Any) -> CropJob | None:
        return self._jobs.get(key)

    def close(self) -> None:
        """No more crops will come; the ones added are still finished."""
        for _ in self._threads:
            self._waiting.put(None)

    def _run(self) -> None:
        while True:
            try:
                job = self._waiting.get(timeout=max(0.01, self._stop_at - self._clock()))
            except queue.Empty:
                return
            if job is None:
                return
            if self._clock() >= self._stop_at:
                continue  # unclaimed: a late request embeds it itself
            with self._slot() as free:
                if not free or not job.claim():
                    continue
                value = None
                try:
                    value = self._embed(job.crop())
                except Exception:  # noqa: BLE001 - the match embeds the crop itself
                    pass
                finally:
                    job.finish(value)
