"""Offline eval: theme searches over the card-art knowledge graph.

For each theme in qa/art-search-eval/themes.json:
  (a) deterministic: every hand-written CardFilter variant (`filters`) runs
      through the same art_search SQL the app uses (no LLM);
  (b) --with-llm: the theme's `query` (and `alt_queries`) go through the real
      smart-search interpreter (Haiku, ANTHROPIC_API_KEY) and the parsed
      filter runs the same way.

Scoring (see qa/art-search-eval/README.md): labels are resolved to card_ids by
name + set + number (+ rarity hint) and widened to their art group (EN/JP
printings of one illustration). strict recall = specific positives;
loose = ambiguous positives + pokemon_any/pokemon_mostly ("any card of that
Pokémon"); borderline items are never scored; negatives are reported when they
appear. Unresolvable labels are listed, never guessed.

    backend/.venv/bin/python backend/tools/eval_art_search.py \
        --database backend/data/spotlight_scanner.sqlite [--with-llm] [--show 5]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import art_search  # noqa: E402
from catalog_tools import rarity_bucket  # noqa: E402
from mcp_server.filters import ToolInputError, normalize_card_filter, uses_art_filters  # noqa: E402

DEFAULT_THEMES = REPO_ROOT / "qa" / "art-search-eval" / "themes.json"
DEFAULT_OUT = REPO_ROOT / "qa" / "art-search-eval" / "reports"
MAX_FETCH = 2000  # ids fetched per run: recall@20/@50 plus "anywhere in the results"
SCOPE_KEYS = ("game", "product")
KS = (20, 50)
ERA_PREFIXES = {"xy", "sm", "sv", "swsh", "bw", "dp", "hgss", "hs"}
RAINBOW_RARITIES = {"Rare Rainbow"}


# --- label resolution ---------------------------------------------------------


def _num_key(number: str) -> tuple[str, ...]:
    return tuple((part.strip().lstrip("0") or "0") for part in str(number).upper().split("/"))


def _rarity_ok(hint: str, rarity: str | None, set_name: str | None) -> bool | None:
    """None = the hint says nothing checkable about rarity."""
    hint = hint.strip().lower()
    bucket = rarity_bucket(rarity, "pokemon")
    if hint == "ir":
        return bucket == "illustration"
    if hint == "sir":
        return bucket == "sir"
    if hint == "full art":
        return bucket == "ultra"
    if hint == "alt art":
        return bucket in ("sir", "illustration", "ultra")
    if hint == "trainer gallery":
        return "trainer gallery" in f"{rarity or ''} {set_name or ''}".lower()
    return None


def _names(raw: str) -> list[str]:
    text = re.sub(r"\s+card$", "", raw.strip(), flags=re.IGNORECASE)
    if "/" in text and "&" not in text:
        return [part.strip() for part in text.split("/") if part.strip()]
    return [text]


_COLS = "SELECT id, name, set_name, set_id, set_ptcgo_code, number, rarity, language FROM cards WHERE game = 'pokemon' AND "


def _name_tiers(conn: sqlite3.Connection, names: list[str]) -> list[list[tuple]]:
    """exact name, then "<name> ex" / "<name>-GX" forms, then any name containing it."""
    tiers: list[list[tuple]] = [[], [], []]
    for name in names:
        tiers[0] += conn.execute(_COLS + "name = ? COLLATE NOCASE", (name,)).fetchall()
        tiers[1] += conn.execute(
            _COLS + "(name LIKE ? OR name LIKE ?) AND name <> ? COLLATE NOCASE", (f"{name} %", f"{name}-%", name)
        ).fetchall()
        tiers[2] += conn.execute(
            _COLS + "name LIKE ? AND name NOT LIKE ? AND name <> ? COLLATE NOCASE", (f"%{name}%", f"{name}%", name)
        ).fetchall()
    return tiers


def _narrow(rows: list[tuple], entry: dict[str, Any]) -> tuple[list[tuple], str | None]:
    number = str(entry.get("number") or "").strip()
    if number:
        want = _num_key(number)
        rows = [r for r in rows if _num_key(r[5] or "") == want or (len(want) == 1 and _num_key(r[5] or "")[0] == want[0])]
        if not rows:
            return rows, f"no {entry['name']} numbered {number}"
    set_text = str(entry.get("set") or "").strip()
    if set_text:
        lowered = set_text.lower()
        japanese = "japanese" in lowered
        words = [w for w in re.findall(r"[\w&'-]+", lowered.replace("(japanese)", "")) if w != "japanese"]
        promo = any(w in ("promo", "promos") for w in words)
        words = [w for w in words if w not in ("promo", "promos")]
        if len(words) > 1 and words[0] in ERA_PREFIXES:
            words = words[1:]
        if words and words[0] in ERA_PREFIXES and promo:
            words = words[1:]
        phrase = " ".join(words)

        def set_ok(r: tuple) -> bool:
            name = str(r[2] or "").lower()
            if japanese and r[7] != "Japanese":
                return False
            if promo and "promo" not in name and str(r[6] or "") != "Promo":
                return False
            return not phrase or phrase in name or phrase in (str(r[3] or "").lower(), str(r[4] or "").lower())

        rows = [r for r in rows if set_ok(r)]
        if not rows:
            return rows, f"no {entry['name']} in set {set_text!r}"
    return rows, None


def resolve_label(conn: sqlite3.Connection, entry: dict[str, Any] | str, *, loose: bool = False) -> dict[str, Any]:
    """{"card_ids", "groups", "unresolved"?: reason, "warnings"}. Name-only
    (loose) labels mean any card of that Pokémon, so "Gengar ex" counts too;
    specific labels take the first name tier that survives number/set."""
    if isinstance(entry, str):
        entry = {"name": entry}
    warnings: list[str] = []
    tiers = _name_tiers(conn, _names(str(entry.get("name") or "")))
    if loose:
        tiers = [tiers[0] + tiers[1]]
    rows: list[tuple] = []
    reason: str | None = "name not in catalog"
    for tier_rows in tiers:
        if not tier_rows:
            continue
        rows, reason = _narrow(tier_rows, entry)
        if rows:
            if tier_rows is tiers[-1] and len(tiers) == 3:
                warnings.append("matched by name substring: " + ", ".join(sorted({str(r[1]) for r in rows})))
            break
    if not rows:
        return {"card_ids": [], "groups": set(), "unresolved": reason, "warnings": warnings}

    hint = str(entry.get("rarity") or "").strip()
    if hint:
        checks = [(r, _rarity_ok(hint, r[6], r[2])) for r in rows]
        if any(ok is not None for _, ok in checks):
            narrowed = [r for r, ok in checks if ok]
            if narrowed:
                rows = narrowed
            else:
                warnings.append(f"rarity hint {hint!r} matched no candidate; kept {len(rows)} unnarrowed")

    ids = [str(r[0]) for r in rows]
    groups = {
        str(g[0])
        for chunk in (ids[i : i + 500] for i in range(0, len(ids), 500))
        for g in conn.execute(
            f"SELECT art_group_id FROM card_art_group_members WHERE card_id IN ({','.join('?' for _ in chunk)})", chunk
        )
    }
    if not loose and len({str(r[2]) for r in rows}) > 3:
        warnings.append(f"broad: {len(rows)} printings across many sets")
    return {"card_ids": ids, "groups": groups, "warnings": warnings}


def _label_text(entry: dict[str, Any] | str) -> str:
    if isinstance(entry, str):
        return entry
    return " ".join(str(entry[k]) for k in ("name", "set", "number", "rarity") if entry.get(k))


def build_units(conn: sqlite3.Connection, theme: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    units: dict[str, list[dict[str, Any]]] = {"strict": [], "loose": [], "negative": []}
    positives = list(theme.get("positives") or []) + list(theme.get("named_in_post") or [])
    for entry in positives:
        loose = bool(entry.get("ambiguous"))
        units["loose" if loose else "strict"].append(
            {"label": _label_text(entry), **resolve_label(conn, entry, loose=loose)}
        )
    for name in [*(theme.get("pokemon_any") or []), *(theme.get("pokemon_mostly") or [])]:
        units["loose"].append({"label": f"any {name}", **resolve_label(conn, name, loose=True)})
    for entry in theme.get("negatives") or []:
        units["negative"].append({"label": _label_text(entry), **resolve_label(conn, entry)})
    for name in theme.get("exclude_not_kanto") or []:
        units["negative"].append({"label": name, **resolve_label(conn, name, loose=True)})
    return units


# --- running + scoring --------------------------------------------------------


def run_filter(conn: sqlite3.Connection, card_filter: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        clean = normalize_card_filter(card_filter)
        # Without art fields the app runs the catalog search instead; art_search
        # still answers it here (over tagged cards), flagged in the report.
        note = None if uses_art_filters(clean) else "no art fields: the app would run the plain catalog search"
        art_filter = {k: v for k, v in clean.items() if k not in SCOPE_KEYS}
        ids: list[str] = []
        cursor = None
        total = 0
        while len(ids) < MAX_FETCH:
            page = art_search.search_card_ids(conn, art_filter, limit=art_search.MAX_LIMIT, cursor=cursor)
            ids.extend(page["card_ids"])
            total = page["total_estimate"]
            cursor = page["next_cursor"]
            if not cursor:
                break
    except (ToolInputError, art_search.ArtFilterError) as error:
        return {"error": str(error), "filter": card_filter}
    return {
        "filter": clean,
        "total": total,
        "ids": ids,
        # Time of one app-sized page (20), not of the paging above.
        "latency_ms": _time_ms(lambda: art_search.search_card_ids(conn, art_filter, limit=20)),
        **({"note": note} if note else {}),
    }


def _time_ms(fn) -> float:
    started = time.perf_counter()
    fn()
    return round((time.perf_counter() - started) * 1000, 1)


def _groups_of(conn: sqlite3.Connection, ids: list[str]) -> list[str]:
    out: dict[str, str] = {}
    for start in range(0, len(ids), 500):
        chunk = ids[start : start + 500]
        for card_id, group in conn.execute(
            f"SELECT card_id, art_group_id FROM card_art_group_members WHERE card_id IN ({','.join('?' for _ in chunk)})",
            chunk,
        ):
            out[str(card_id)] = str(group)
    return [out.get(card_id, card_id) for card_id in ids]


def _hit_rank(unit: dict[str, Any], ids: list[str], groups: list[str]) -> int | None:
    unit_ids = set(unit["card_ids"])
    for rank, (card_id, group) in enumerate(zip(ids, groups), start=1):
        if card_id in unit_ids or group in unit["groups"]:
            return rank
    return None


def score(conn: sqlite3.Connection, theme: dict[str, Any], units: dict[str, list[dict[str, Any]]], result: dict[str, Any]) -> None:
    ids = result.get("ids")
    if ids is None:
        return
    groups = _groups_of(conn, ids)
    for kind in ("strict", "loose"):
        scored = [u for u in units[kind] if "unresolved" not in u]
        if not scored:
            continue
        ranks = {u["label"]: _hit_rank(u, ids, groups) for u in scored}
        block: dict[str, Any] = {"n": len(scored)}
        for k in KS:
            block[f"recall@{k}"] = round(sum(1 for r in ranks.values() if r and r <= k) / len(scored), 3)
        block["recall@all"] = round(sum(1 for r in ranks.values() if r) / len(scored), 3)
        block["ranks"] = ranks
        result[kind] = block
    negatives = [u for u in units["negative"] if "unresolved" not in u]
    if negatives:
        result["negatives_in_top50"] = [
            {"label": u["label"], "rank": r} for u in negatives if (r := _hit_rank(u, ids, groups)) and r <= 50
        ]
    if theme.get("hard_negatives_category") == "rainbow_rare":
        top = ids[:20]
        rows = {
            str(r[0]): r[1]
            for r in conn.execute(f"SELECT id, rarity FROM cards WHERE id IN ({','.join('?' for _ in top)})", top)
        } if top else {}
        rainbow = sum(1 for card_id in top if rows.get(card_id) in RAINBOW_RARITIES)
        result["rainbow_rare_in_top20"] = rainbow
    check = theme.get("metadata_check")
    if check and ids:
        top = ids[:50]
        ok = set(run_filter(conn, check).get("ids") or [])
        result["metadata_precision@50"] = round(sum(1 for card_id in top if card_id in ok) / len(top), 3)


def describe(conn: sqlite3.Connection, card_ids: list[str]) -> list[dict[str, Any]]:
    out = []
    for card_id in card_ids:
        row = conn.execute(
            "SELECT c.name, c.set_name, c.number, c.rarity, g.alt_text FROM cards c "
            "JOIN card_art_group_members m ON m.card_id = c.id "
            "JOIN card_art_groups g ON g.art_group_id = m.art_group_id WHERE c.id = ?",
            (card_id,),
        ).fetchone()
        if row:
            out.append({"card_id": card_id, "name": row[0], "set": row[1], "number": row[2], "rarity": row[3], "alt_text": row[4]})
    return out


async def interpret_with_llm(client: Any, query: str) -> dict[str, Any]:
    from mcp_server.assistant.config import AssistantConfig
    from mcp_server.assistant.smart_search import (
        INTERPRET_MAX_TOKENS,
        INTERPRET_TOOL,
        SYSTEM_PROMPT,
        TOOL_NAME,
        effective_intent,
        sanitize_interpretation,
    )

    # Same request SmartSearch._interpret sends.
    response = await client.messages.create(
        model=AssistantConfig.from_env().model,
        max_tokens=INTERPRET_MAX_TOKENS,
        system=[{"type": "text", "text": SYSTEM_PROMPT}],
        tools=[INTERPRET_TOOL],
        tool_choice={"type": "tool", "name": TOOL_NAME},
        output_config={"effort": "low"},
        messages=[{"role": "user", "content": f"Search box (pokemon): {query}"}],
    )
    raw = next((b.input for b in response.content or [] if getattr(b, "type", None) == "tool_use"), None)
    interpretation = sanitize_interpretation(raw)
    return {
        "query": query,
        "raw": raw,
        "intent": effective_intent((raw or {}).get("intent"), interpretation),
        "interpretation": interpretation,
    }


def _summary_line(name: str, run: dict[str, Any]) -> str:
    if "error" in run:
        return f"  {name:34} ERROR {run['error']}"
    if run.get("intent") and run.get("intent") != "search":
        return f"  {name:34} intent={run['intent']} (falls back to plain search)  raw={json.dumps(run.get('raw'), ensure_ascii=False)}"
    parts = [f"total={run.get('total', '-'):>6}", f"{run.get('latency_ms', '-')}ms"]
    for kind in ("strict", "loose"):
        block = run.get(kind)
        if block:
            parts.append(
                f"{kind}[{block['n']}] r@20={block['recall@20']:.2f} r@50={block['recall@50']:.2f} all={block['recall@all']:.2f}"
            )
    if "negatives_in_top50" in run:
        parts.append(f"neg@50={len(run['negatives_in_top50'])}")
    if "rainbow_rare_in_top20" in run:
        parts.append(f"rainbowRare@20={run['rainbow_rare_in_top20']}")
    if "metadata_precision@50" in run:
        parts.append(f"meta_p@50={run['metadata_precision@50']:.2f}")
    if run.get("note"):
        parts.append(f"({run['note']})")
    return f"  {name:34} " + "  ".join(parts) + f"\n  {'':34} filter={json.dumps(run.get('filter'), ensure_ascii=False)}"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database", default=str(BACKEND_ROOT / "data" / "spotlight_scanner.sqlite"))
    parser.add_argument("--themes", default=str(DEFAULT_THEMES))
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument("--with-llm", action="store_true", help="also run query + alt_queries through the Haiku interpreter")
    parser.add_argument("--show", type=int, default=0, help="print the top N cards' alt_text per run")
    parser.add_argument("--theme", action="append", help="only these theme ids")
    args = parser.parse_args(argv)

    client = None
    if args.with_llm:
        if not os.environ.get("ANTHROPIC_API_KEY"):
            print("--with-llm needs ANTHROPIC_API_KEY", file=sys.stderr)
            return 2
        import anthropic

        client = anthropic.AsyncAnthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    conn = sqlite3.connect(f"file:{args.database}?mode=ro", uri=True)
    if conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'card_art_groups'").fetchone() is None:
        print("no art tables; run backend/tools/pull_art_tables_from_staging.py first", file=sys.stderr)
        return 2
    themes = [t for t in json.loads(Path(args.themes).read_text())["themes"] if not args.theme or t["id"] in args.theme]
    report: dict[str, Any] = {
        "database": args.database,
        "text_index": art_search._has_table(conn, art_search.ART_TEXT_INDEX_TABLE),
        "themes": [],
    }
    for theme in themes:
        units = build_units(conn, theme)
        entry: dict[str, Any] = {
            "id": theme["id"],
            "query": theme["query"],
            "units": {
                kind: [{"label": u["label"], "printings": len(u["card_ids"]), **({"unresolved": u["unresolved"]} if "unresolved" in u else {}),
                        **({"warnings": u["warnings"]} if u.get("warnings") else {})} for u in items]
                for kind, items in units.items()
            },
            "runs": {},
        }
        runs: list[tuple[str, dict[str, Any]]] = [
            (f"det:{name}", run_filter(conn, card_filter)) for name, card_filter in (theme.get("filters") or {}).items()
        ]
        if client is not None:
            for i, query in enumerate([theme["query"], *(theme.get("alt_queries") or [])]):
                try:
                    parsed = asyncio.run(interpret_with_llm(client, query))
                except Exception as error:  # noqa: BLE001
                    parsed = {"query": query, "error": f"{type(error).__name__}: {error}"}
                result = dict(parsed)
                if parsed.get("intent") == "search":
                    result.update(run_filter(conn, parsed["interpretation"]["filter"]))
                runs.append((f"llm:{'query' if i == 0 else f'alt{i}'}", result))
        for name, result in runs:
            score(conn, theme, units, result)
            if args.show and result.get("ids"):
                result["top"] = describe(conn, result["ids"][: args.show])
            result["top_ids"] = (result.pop("ids", None) or [])[:50]
            entry["runs"][name] = result
        report["themes"].append(entry)

    for entry in report["themes"]:
        print(f"\n== {entry['id']}  q={entry['query']!r}")
        for kind, items in entry["units"].items():
            bad = [f"{u['label']} ({u['unresolved']})" for u in items if "unresolved" in u]
            if items:
                print(f"   {kind}: {len(items) - len(bad)}/{len(items)} resolved" + (f"; unresolved: {'; '.join(bad)}" if bad else ""))
        for name, run in entry["runs"].items():
            print(_summary_line(name, run))
            for card in run.get("top") or []:
                print(f"      - {card['name']} ({card['set']} {card['number']}, {card['rarity']}): {card['alt_text']}")

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"art-search-eval-{time.strftime('%Y%m%d-%H%M%S')}.json"
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False, default=sorted))
    print(f"\nreport: {path}")
    conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
