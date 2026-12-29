#!/usr/bin/env python3
"""Do real pages answer quickly after a backend deploy?

    python3 tools/check_live_pages.py https://api.ekalight.com

Times a card search and a card's graded prices (public, read-only, no Scrydex credits) every few
seconds. Watches for at least a minute, because the slow stretch is the server's warm-up after a
restart, then passes on the first run of good rounds. Exit 1 when pages never settle.
"""

from __future__ import annotations

import argparse
import sys
import time
import urllib.request
from collections.abc import Callable

PAGES = (
    # Several texts: the server must do the work, not repeat a cached answer.
    ("search", tuple(f"/api/v1/cards/search?limit=30&offset=0&game=all&q={q}" for q in
                     ("charizard", "umbreon", "ogerpon", "gengar", "luffy", "mew"))),
    ("card prices", tuple(f"/api/v1/cards/{card}/price-trends?mode=graded" for card in
                          ("swsh7-215", "sv3pt5-199", "sv8pt5-161", "base4-4"))),
)
SLOW_SECONDS = 4.0
WATCH_SECONDS = 60.0
GIVE_UP_SECONDS = 300.0
GOOD_ROUNDS = 3
PAUSE_SECONDS = 4.0
REQUEST_TIMEOUT_SECONDS = 15.0


def fetch_seconds(url: str) -> float | None:
    """How long the page took; None when it failed or timed out."""
    started = time.monotonic()
    try:
        with urllib.request.urlopen(url, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            response.read()
    except Exception:  # noqa: BLE001 - any failure is a failed page
        return None
    return time.monotonic() - started


def watch(
    base_url: str,
    *,
    fetch: Callable[[str], float | None] = fetch_seconds,
    now: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
    say: Callable[[str], None] = print,
) -> bool:
    started, round_number, good = now(), 0, 0
    while True:
        times = [(name, fetch(base_url + paths[round_number % len(paths)])) for name, paths in PAGES]
        ok = all(seconds is not None and seconds < SLOW_SECONDS for _, seconds in times)
        good = good + 1 if ok else 0
        round_number += 1
        elapsed = now() - started
        if not ok or round_number == 1:
            shown = ", ".join(f"{name} {'FAILED' if s is None else f'{s:.1f}s'}" for name, s in times)
            say(f"  {elapsed:4.0f}s  {shown}")
        if elapsed >= WATCH_SECONDS and good >= GOOD_ROUNDS:
            say(f"  pages OK after {elapsed:.0f}s ({round_number} rounds)")
            return True
        if elapsed >= GIVE_UP_SECONDS:
            say(f"  pages still slow or failing after {elapsed:.0f}s")
            return False
        sleep(PAUSE_SECONDS)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("base_url")
    sys.exit(0 if watch(parser.parse_args().base_url.rstrip("/")) else 1)
