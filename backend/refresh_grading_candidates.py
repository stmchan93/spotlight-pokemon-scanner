#!/usr/bin/env python3
"""Nightly: work out the "Cards to check" row of every owned raw (card, printing).

Runs in its own low-priority process after the price sync (run_grading_candidates_vm.sh).
Database only: no AI call, no provider credit. Never-computed pairs go first, then the
oldest rows. Rows computed in the last few hours are skipped, so a stopped or timed-out
run picks up where it left off. Prices are read outside any write transaction and each
small batch commits through WriteTxnPacer, so the live server's writers never wait long.
Before each batch it asks the server's health page whether a scan is running and waits.
Safe to run by hand at any time: the wrapper's lock allows one run at once.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import traceback
import urllib.request
from datetime import timedelta
from pathlib import Path
from typing import Any, Callable

import grading_analysis
import grading_candidates
from sqlite_write_pacing import WriteTxnPacer

# Small, so a scan that starts mid-batch shares the machine for under a second.
BATCH_SIZE = 5
# Shorter than the 24 h between runs, or every other night would skip yesterday's rows
# and leave them older than grading_candidates.STALE_AFTER.
FRESH_HOURS = 12.0
MAX_MINUTES = 90.0
MAX_FAILED_BATCHES = 5
SCAN_WAIT_SECONDS = 1.0
HEALTH_URL = "http://127.0.0.1:8788/api/v1/health"


def scans_running(url: str = HEALTH_URL) -> bool:
    """The live server's own count of scans in progress. No answer (server restarting, or a
    local run) reads as no scans."""
    try:
        with urllib.request.urlopen(url, timeout=2) as response:  # noqa: S310 - fixed local address
            return int(json.load(response)["scanInferencePool"]["heldSlots"]) > 0
    except Exception:  # noqa: BLE001
        return False


def run(
    service: Any,
    *,
    fresh_hours: float = FRESH_HOURS,
    max_minutes: float = MAX_MINUTES,
    batch_size: int = BATCH_SIZE,
    pacer: WriteTxnPacer | None = None,
    clock: Callable[[], float] = time.monotonic,
    scans_busy: Callable[[], bool] = lambda: False,
    sleep: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    started = clock()
    connection = service.connection
    pacer = pacer or WriteTxnPacer(connection)
    fees = grading_analysis.load_all_fees()
    pairs = grading_candidates.all_owned_pairs(connection)
    rows = grading_candidates.stored_rows(connection, pairs)
    max_age = timedelta(hours=fresh_hours)
    todo = [pair for pair in pairs if not grading_candidates.is_fresh(rows.get(pair.id), max_age)]
    todo.sort(key=lambda pair: (rows[pair.id]["computed_at"] if pair.id in rows else "", pair.id))
    written = failed = 0
    timed_out = False
    deadline = started + max_minutes * 60
    for start in range(0, len(todo), max(1, batch_size)):
        while clock() < deadline and scans_busy():
            sleep(SCAN_WAIT_SECONDS)
        if clock() >= deadline:
            timed_out = True
            break
        try:
            values = [
                (pair, grading_candidates.evaluate_pair(service, pair.card_id, pair.variant, fees))
                for pair in todo[start : start + max(1, batch_size)]
            ]
            pacer.mark_write()
            grading_candidates.save_rows(connection, values)
            pacer.commit()
            written += len(values)
        except Exception:  # noqa: BLE001 - a locked database costs one batch, not the night
            traceback.print_exc()
            connection.rollback()
            failed += 1
            if failed >= MAX_FAILED_BATCHES:
                break
    return {
        "pairs": len(pairs),
        "alreadyFresh": len(pairs) - len(todo),
        "written": written,
        "left": len(todo) - written,
        "failedBatches": failed,
        "timedOut": timed_out,
        "elapsedSeconds": round(clock() - started, 1),
        **pacer.stats(),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Refresh the stored grading candidates of every owned raw card.")
    parser.add_argument("--database-path", required=True)
    parser.add_argument("--fresh-hours", type=float, default=FRESH_HOURS)
    parser.add_argument("--max-minutes", type=float, default=MAX_MINUTES)
    args = parser.parse_args(argv)

    if not grading_candidates.is_enabled():
        print("[grading-candidates] switched off")
        return 0

    from server import SpotlightScanService  # noqa: PLC0415 - heavy import

    service = SpotlightScanService(Path(args.database_path), Path(__file__).resolve().parent.parent)
    service.connection.execute("PRAGMA busy_timeout = 30000")
    try:
        summary = run(service, fresh_hours=args.fresh_hours, max_minutes=args.max_minutes, scans_busy=scans_running)
    finally:
        service.close_thread_connection()
    print(f"[grading-candidates] {json.dumps(summary)}")
    return 1 if summary["failedBatches"] else 0


if __name__ == "__main__":
    sys.exit(main())
