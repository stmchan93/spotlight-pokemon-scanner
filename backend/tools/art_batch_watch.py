"""Poll submitted art-tag batches, collect each one as it ends, and print the
ACTUAL spend from the saved results (offline job; never run in the server).

    python tools/art_batch_watch.py --out data/art_tag_batches/g1-onepiece [--out ...]
    python tools/art_batch_watch.py --ledger --out ...   # spend only, no network

A batch counts as collected once <batch_id>.results.jsonl exists next to its
manifest. Transient API errors (non-JSON, 5xx, timeouts) are retried next poll.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tools"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import tag_card_art  # noqa: E402


def manifests(dirs: list[Path]) -> list[Path]:
    return sorted(p for d in dirs for p in d.glob("msgbatch_*.manifest.json"))


def batch_id_of(manifest: Path) -> str:
    return manifest.name[: -len(".manifest.json")]


def ledger(dirs: list[Path]) -> dict:
    per_batch = {}
    for manifest in manifests(dirs):
        results = manifest.with_name(f"{batch_id_of(manifest)}.results.jsonl")
        if not results.exists():
            per_batch[batch_id_of(manifest)] = None
            continue
        model = json.loads(manifest.read_text())["model"]
        lines = [json.loads(line) for line in results.read_text().splitlines() if line.strip()]
        per_batch[batch_id_of(manifest)] = tag_card_art.actual_cost(lines, model)
    done = [c for c in per_batch.values() if c]
    return {
        "batches": len(per_batch),
        "pending": sum(1 for c in per_batch.values() if c is None),
        "requests": sum(c["requests"] for c in done),
        "usd": round(sum(c["usd"] for c in done), 4),
    }


def poll_once(dirs: list[Path], database: str) -> int:
    pending = 0
    for manifest in manifests(dirs):
        batch_id = batch_id_of(manifest)
        if manifest.with_name(f"{batch_id}.results.jsonl").exists():
            continue
        pending += 1
        try:
            status = tag_card_art.retrieve_batch(batch_id).get("processing_status")
            if status != "ended":
                continue
            tag_card_art.main(["--database", database, "--collect", batch_id, "--out", str(manifest.parent)])
            pending -= 1
        except Exception as error:  # noqa: BLE001 - transient; retried next poll
            print(f"[watch] {batch_id}: {error}", file=sys.stderr, flush=True)
    return pending


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", action="append", required=True)
    parser.add_argument("--database", default=str(BACKEND_ROOT / "data" / "spotlight_scanner.sqlite"))
    parser.add_argument("--interval", type=int, default=60)
    parser.add_argument("--ledger", action="store_true")
    args = parser.parse_args(argv)
    dirs = [Path(d) for d in args.out]
    if not args.ledger:
        while poll_once(dirs, args.database):
            print(f"[watch] {time.strftime('%H:%M:%S')} {json.dumps(ledger(dirs))}", flush=True)
            time.sleep(args.interval)
    print(json.dumps(ledger(dirs)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
