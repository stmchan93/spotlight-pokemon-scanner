"""Offline: score p2-describe tagger experiments on the labeled test50 set.

Each experiment lives in backend/data/art_tag_batches/experiments/<name>/ with an
experiment.json ({"name", "batch_id", "model", "prompt", "max_edge", "effort",
"tiles", "manifest"?}). Results are fetched once (needs ANTHROPIC_API_KEY) and
cached as results.jsonl + batch.json; scoring never writes to the DB (the DB is
opened read-only for the Pokémon name index only).

Per experiment: shiny_in_art TP/FP on the labels, multiple_forms recall/FP,
actual batch cost from usage, wall time, projected full-run cost, and example
descriptions for the shiny positives.

    backend/.venv/bin/python backend/tools/score_p2_experiments.py [--only A C]
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parents[1]
for path in (BACKEND_ROOT, BACKEND_ROOT / "tools"):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import tag_card_art  # noqa: E402
from art_search import build_pokemon_name_index  # noqa: E402

BATCHES = BACKEND_ROOT / "data" / "art_tag_batches"
DEFAULT_EXPERIMENTS = BATCHES / "experiments"
DEFAULT_LABELS = BATCHES / "p2-lists" / "test50.labels.json"
LIST_SIZES = {"scene_heavy": 4861, "all": 44113}
EXAMPLE_GROUPS = ("xyp_ja-155", "sma-SV82", "sv5-167")
# Cache pricing relative to base input (5-minute writes 1.25x, reads 0.1x).
CACHE_WRITE_FACTOR = 1.25
CACHE_READ_FACTOR = 0.1


def load_labels(path: Path) -> dict[str, Any]:
    """{"why": group -> why, "loose_multi": groups from ambiguous/pokemon_any labels}."""
    doc = json.loads(path.read_text())
    why = {e["group"]: e["why"] for e in doc if "group" in e}
    loose_multi = {
        g for e in doc if e.get("theme") == "multiple_forms_in_art"
        and (e.get("loose") or e.get("kind") == "pokemon_any") for g in e.get("picked") or []
    }
    return {"why": why, "loose_multi": loose_multi}


def usage_cost(usage: dict[str, Any], model: str) -> float:
    price_in, price_out = tag_card_art.MODEL_PRICES[model]
    list_usd = (
        usage.get("input_tokens", 0) * price_in
        + usage.get("cache_creation_input_tokens", 0) * price_in * CACHE_WRITE_FACTOR
        + usage.get("cache_read_input_tokens", 0) * price_in * CACHE_READ_FACTOR
        + usage.get("output_tokens", 0) * price_out
    ) / 1e6
    return list_usd * tag_card_art.BATCH_DISCOUNT


def _parse_time(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


def fetch_if_needed(exp_dir: Path, batch_id: str) -> bool:
    """True once results.jsonl is on disk."""
    results = exp_dir / "results.jsonl"
    if results.exists():
        return True
    batch = tag_card_art.retrieve_batch(batch_id)
    if batch.get("processing_status") != "ended":
        print(f"[score] {exp_dir.name}: {batch_id} is {batch.get('processing_status')} {batch.get('request_counts')}")
        return False
    lines = tag_card_art.fetch_results(batch)
    (exp_dir / "batch.json").write_text(json.dumps(batch, indent=2))
    results.write_text("".join(json.dumps(line) + "\n" for line in lines))
    return True


def score_experiment(exp_dir: Path, conn: sqlite3.Connection, labels: dict[str, Any]) -> dict[str, Any]:
    spec = json.loads((exp_dir / "experiment.json").read_text())
    manifest_path = Path(spec["manifest"]) if spec.get("manifest") else exp_dir / f"{spec['batch_id']}.manifest.json"
    manifest = json.loads(manifest_path.read_text())["groups"]
    lines = [json.loads(l) for l in (exp_dir / "results.jsonl").read_text().splitlines() if l.strip()]
    batch = json.loads((exp_dir / "batch.json").read_text())
    model = spec["model"]

    entries, errors = tag_card_art.collect_describe_entries(conn, lines, manifest)
    by_group = {e["art_group_id"]: e for e in entries}
    why = labels["why"]

    def flagged(key: str) -> set[str]:
        return {g for g, e in by_group.items() if e["record"][key]}

    shiny = flagged("shiny_in_art")
    multi = flagged("multiple_forms")
    shiny_pos = sorted(g for g, w in why.items() if w == "shiny_in_background:positive")
    shiny_neg = sorted(g for g, w in why.items() if w == "shiny_in_background:negative" or w.startswith("hard_negative"))
    borderline = sorted(g for g, w in why.items() if w == "shiny_in_background:borderline")
    multi_all = {g for g, w in why.items() if w.startswith("multiple_forms_in_art")}
    multi_loose = sorted(multi_all & labels["loose_multi"])
    multi_strict = sorted(multi_all - labels["loose_multi"])
    multi_neg = sorted(g for g in why if g not in multi_all)

    usages = [l["result"]["message"]["usage"] for l in lines if (l.get("result") or {}).get("type") == "succeeded"]
    totals = {k: sum(u.get(k, 0) for u in usages) for k in
              ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens")}
    cost = sum(usage_cost(u, model) for u in usages)
    n = max(1, len(usages))
    started, ended = _parse_time(batch.get("created_at")), _parse_time(batch.get("ended_at"))
    examples = {}
    for group in EXAMPLE_GROUPS:
        entry = by_group.get(group)
        if entry:
            examples[group] = {
                "description": entry["record"]["description"],
                "shiny_in_art": entry["record"]["shiny_in_art"],
                "subjects": [f"{s['name']} ({s['role']}, shiny={s['shiny']}{', ' + s['form'] if s['form'] else ''})"
                             for s in entry["subjects"]],
            }
    # Any subject (main included) called shiny: tells "missed" from "role=main".
    any_shiny = {g for g, e in by_group.items() if any(s["shiny"] == "true" for s in e["subjects"])}
    return {
        "name": spec["name"],
        "config": {k: spec.get(k) for k in ("model", "prompt", "max_edge", "effort", "tiles")},
        "batch_id": spec["batch_id"],
        "ok": len(entries),
        "errors": errors,
        "shiny": {
            "tp": [g for g in shiny_pos if g in shiny],
            "missed": [g for g in shiny_pos if g not in shiny],
            "missed_but_some_subject_shiny": [g for g in shiny_pos if g not in shiny and g in any_shiny],
            "fp": [g for g in shiny_neg if g in shiny],
            "borderline_flagged": [g for g in borderline if g in shiny],
            "total_flagged": len(shiny),
            "flagged": sorted(shiny),
            "shiny_vault_main_shiny_detected": [g for g in shiny_neg if why[g].endswith("shiny_vault_main_subject") and g in any_shiny],
        },
        "multi": {
            "strict_recall": f"{len(set(multi_strict) & multi)}/{len(multi_strict)}",
            "loose_recall": f"{len(set(multi_loose) & multi)}/{len(multi_loose)}",
            "strict_missed": [g for g in multi_strict if g not in multi],
            "loose_missed": [g for g in multi_loose if g not in multi],
            "fp": [g for g in multi_neg if g in multi],
            "total_flagged": len(multi),
        },
        "cost": {
            "usd": round(cost, 4),
            "per_card_usd": round(cost / n, 6),
            "tokens": totals,
            "avg_output_tokens": round(totals["output_tokens"] / n, 1),
            "avg_input_tokens": round((totals["input_tokens"] + totals["cache_creation_input_tokens"]
                                       + totals["cache_read_input_tokens"]) / n, 1),
            "projected_usd": {k: round(cost / n * size, 2) for k, size in LIST_SIZES.items()},
        },
        "wall_seconds": round((ended - started).total_seconds()) if started and ended else None,
        "examples": examples,
    }


def markdown(results: list[dict[str, Any]]) -> str:
    head = ("| Exp | Config | Shiny TP (of 3) | Shiny FP | Flagged shiny | Multi strict | Multi loose | Multi FP | "
            "$ actual | $ cum. new (excl. B) | out tok/card | in tok/card | wall s | proj scene_heavy | proj all |")
    rows = [head, "|" + "---|" * 15]
    cumulative = 0.0
    for r in results:
        cumulative += r["cost"]["usd"] if r["name"] != "B" else 0.0  # B was paid before this task
        c = r["config"]
        config = f"{c['model'].replace('claude-', '')} {c['max_edge']}px {c['effort']}{' tiles' if c['tiles'] else ''} {c['prompt']}"
        s, m, cost = r["shiny"], r["multi"], r["cost"]
        rows.append(
            f"| {r['name']} | {config} | {len(s['tp'])} {s['tp']} | {len(s['fp'])} {s['fp']} | {s['total_flagged']} | "
            f"{m['strict_recall']} | {m['loose_recall']} | {len(m['fp'])} | {cost['usd']:.3f} | {cumulative:.3f} | "
            f"{cost['avg_output_tokens']:.0f} | {cost['avg_input_tokens']:.0f} | {r['wall_seconds']} | "
            f"{cost['projected_usd']['scene_heavy']:.0f} | {cost['projected_usd']['all']:.0f} |"
        )
    return "\n".join(rows)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database", default=str(BACKEND_ROOT / "data" / "spotlight_scanner.sqlite"))
    parser.add_argument("--experiments", default=str(DEFAULT_EXPERIMENTS))
    parser.add_argument("--labels", default=str(DEFAULT_LABELS))
    parser.add_argument("--only", nargs="*")
    args = parser.parse_args(argv)

    root = Path(args.experiments)
    labels = load_labels(Path(args.labels))
    conn = sqlite3.connect(f"file:{args.database}?mode=ro", uri=True)
    build_pokemon_name_index(conn)  # fail early on a DB without cards
    results = []
    try:
        for exp_dir in sorted(p for p in root.iterdir() if (p / "experiment.json").exists()):
            if args.only and exp_dir.name not in args.only:
                continue
            spec = json.loads((exp_dir / "experiment.json").read_text())
            if not fetch_if_needed(exp_dir, spec["batch_id"]):
                continue
            results.append(score_experiment(exp_dir, conn, labels))
    finally:
        conn.close()
    (root / "summary.json").write_text(json.dumps(results, indent=2, ensure_ascii=False))
    table = markdown(results)
    (root / "summary.md").write_text(table + "\n")
    print(table)
    print(f"\nsummary: {root / 'summary.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
