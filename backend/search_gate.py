"""How many card searches run at once, and which waiting ones are no longer wanted.

Search-as-you-type sends a request per pause and the app never cancels the old ones, so one
person typing a card name can stack dozens (46 stuck searches took production down for five
minutes, 2026-12-29). Searches past the limit wait in line; one is dropped from the line when
the same person's next request continues its text, or when its app has hung up.
"""

from __future__ import annotations

import os
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

# One core stays free for everything else, like scans.
MAX_CONCURRENT = max(
    1, int(os.environ.get("SPOTLIGHT_MAX_CONCURRENT_SEARCHES") or max(2, (os.cpu_count() or 2) - 1))
)
# Under the app's request timeout, so a wait this long still gets an answer.
WAIT_SECONDS = float(os.environ.get("SPOTLIGHT_SEARCH_WAIT_S") or "8.0")
_RECHECK_SECONDS = 0.25

RUN, SUPERSEDED, GONE, BUSY = "run", "superseded", "gone", "busy"


class _Ticket:
    __slots__ = ("dropped", "key", "query")

    def __init__(self, key: Any, query: str) -> None:
        self.key, self.query, self.dropped = key, query, False


def _continues(older: str, newer: str) -> bool:
    """Typed on ("pika" -> "pikachu") or deleted back ("pikachu" -> "pika"); not another search."""
    return bool(older and newer) and older != newer and (newer.startswith(older) or older.startswith(newer))


class SearchGate:
    def __init__(self, slots: int = MAX_CONCURRENT, wait_seconds: float = WAIT_SECONDS) -> None:
        self._slots = slots
        self._wait_seconds = wait_seconds
        self._running = 0
        self._line: list[_Ticket] = []
        self._changed = threading.Condition()

    @contextmanager
    def admit(self, key: Any, query: str, *, gone: Callable[[], bool] = lambda: False) -> Iterator[str]:
        """Yields RUN once it is this search's turn, else why it should not run. ``key``: the person
        and everything about the request but its text; None never drops another search."""
        outcome = self._enter(_Ticket(key, " ".join(query.casefold().split())), gone)
        try:
            yield outcome
        finally:
            if outcome == RUN:
                with self._changed:
                    self._running -= 1
                    self._changed.notify_all()

    def _enter(self, ticket: _Ticket, gone: Callable[[], bool]) -> str:
        deadline = time.monotonic() + self._wait_seconds
        with self._changed:
            if ticket.key is not None:
                for other in self._line:
                    if other.key == ticket.key and _continues(other.query, ticket.query):
                        other.dropped = True
            self._line.append(ticket)
            self._changed.notify_all()
            try:
                while True:
                    if ticket.dropped:
                        return SUPERSEDED
                    first = next(waiting for waiting in self._line if not waiting.dropped)
                    if first is ticket and self._running < self._slots:
                        self._running += 1
                        return RUN
                    if gone():
                        return GONE
                    left = deadline - time.monotonic()
                    if left <= 0:
                        return BUSY
                    self._changed.wait(min(left, _RECHECK_SECONDS))
            finally:
                self._line.remove(ticket)
                self._changed.notify_all()
