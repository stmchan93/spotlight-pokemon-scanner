#!/usr/bin/env python3
"""Search quality checker for the app's AI card search (POST /api/v1/assistant/search).

Runs a few hundred real queries through the PRODUCTION code path (SmartSearch.handle:
rules parse -> game inference -> CollectionTools.search_cards -> zero-result relax;
plain names -> the service's catalog search, exactly what the app falls back to) over
the real catalog, then checks every answer with code (no AI) and, with --judge, asks
Claude Haiku to grade relevance. It is a report: exit 0 unless --fail-on-hard.

    python tools/search_eval.py --db data/spotlight_scanner.sqlite \
        --queries tools/search_eval_queries.yaml [--judge] [--out report.json] [--limit N]

Read-only use of the catalog (the same ReadOnlySpotlightService the MCP process uses;
its startup applies the same idempotent schema patches). Only catalog rows and the
query strings below are ever sent to the model, never user data.
"""

from __future__ import annotations

import argparse
import ast
import asyncio
import dataclasses
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from mcp_server.assistant.search_rules import normalize_words  # noqa: E402

GOLDEN_FILE = BACKEND_ROOT / "tests" / "test_search_golden_queries.py"
DEFAULT_QUERIES_FILE = Path(__file__).resolve().parent / "search_eval_queries.yaml"
EVAL_USER = "search-eval"  # synthetic caller: owns nothing, never a real account
PAGE = 30  # the app's page size (smart_search.MAX_LIMIT)
LATENCY_WARN_MS = 3000
PRICE_TOLERANCE = 0.005
JUDGE_MODEL = "claude-haiku-5-5"
JUDGE_TOP_N = 8
FLOOR_MAX_PAGES = 10
DEFAULT_FLOOR_PAIRS = ((100.0, 1000.0), (20.0, 100.0))
DEFAULT_FLOOR_NAMES = 12

SEALED_WORDS = frozenset(
    "box boxes booster boosters bundle bundles tin tins etb etbs collection collections case cases pack packs "
    "sealed elite".split()
)

PASS, FAIL, WARN, SKIP = "pass", "fail", "warn", "skip"

# --- query loading -------------------------------------------------------------


def golden_queries(path: Path = GOLDEN_FILE) -> list[str]:
    """Query strings of the parse-level golden set, read with ast (no pytest import)."""
    if not path.exists():
        return []
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in tree.body:
        target = getattr(node, "target", None) or (node.targets[0] if isinstance(node, ast.Assign) else None)
        if isinstance(target, ast.Name) and target.id == "GOLDEN" and isinstance(node.value, ast.List):
            out = []
            for item in node.value.elts:
                if isinstance(item, ast.Tuple) and item.elts and isinstance(item.elts[0], ast.Constant):
                    value = item.elts[0].value
                    if isinstance(value, str) and value.strip():
                        out.append(value)
            return out
    return []


def load_queries(path: Path | None, *, include_golden: bool = True) -> list[dict[str, Any]]:
    """[{query, expect:{...}}] — golden strings first, then the YAML extras; a YAML row
    repeating a golden query adds its expectations to it."""
    entries: dict[str, dict[str, Any]] = {}
    if include_golden:
        for query in golden_queries():
            entries.setdefault(query, {"query": query, "expect": {}, "origin": "golden"})
    if path is not None and path.exists():
        import yaml  # PyYAML ships in the backend venv

        doc = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        rows = doc.get("queries", []) if isinstance(doc, dict) else doc
        for row in rows or []:
            if isinstance(row, str):
                row = {"q": row}
            if not isinstance(row, dict):
                continue
            query = str(row.get("q") or row.get("query") or "").strip()
            if not query:
                continue
            expect = {key: row[key] for key in (
                "game", "name_contains", "min_results", "must_not_contain_names", "intent") if key in row}
            entry = entries.setdefault(query, {"query": query, "expect": {}, "origin": "yaml"})
            entry["expect"].update(expect)
    return list(entries.values())


# --- row helpers ---------------------------------------------------------------


def row_price_usd(row: dict[str, Any]) -> float | None:
    """The USD price the app shows on the tile (the `pricing` summary's main facet)."""
    display = row.get("displayPrice")
    if isinstance(display, dict) and display.get("amountUsd") is not None:
        try:
            return float(display["amountUsd"])
        except (TypeError, ValueError):
            return None
    try:
        from search_price_index import main_facet_from_pricing

        return main_facet_from_pricing(row.get("pricing")).amount_usd
    except Exception:  # noqa: BLE001
        pricing = row.get("pricing") or {}
        if str(pricing.get("currencyCode") or "").upper() == "USD" and pricing.get("market") is not None:
            return float(pricing["market"])
        return None


def is_sealed_row(row: dict[str, Any]) -> bool:
    return str(row.get("supertype") or "").strip().lower() == "sealed" or row.get("kind") == "sealed"


def compact_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("id"), "name": row.get("name"), "set": row.get("setName"), "number": row.get("number"),
        "game": row.get("game"), "language": row.get("language"), "price_usd": row_price_usd(row),
        **({"sealed": True} if is_sealed_row(row) else {}),
    }


def name_match(text: str, name: str) -> str:
    """'word_start' | 'substring' | 'missing' for the name words of `text` inside `name`.
    'substring' = some word is found only inside another word ("luffy" in "Fluffy")."""
    words = [word for word in normalize_words(text) if not word.isdigit()]
    if not words:
        return "word_start"
    name_words = normalize_words(name)
    joined = " ".join(name_words)
    worst = "word_start"
    for word in words:
        if any(candidate.startswith(word) for candidate in name_words):
            continue
        if word in joined:
            return "substring"
        worst = "missing"
    return worst


def query_mentions_sealed(query: str) -> bool:
    return bool(set(normalize_words(query)) & SEALED_WORDS)


# --- hard checks (pure: rows + applied filter in, verdict out) -------------------


def _check(name: str, status: str, reason: str = "", **extra: Any) -> dict[str, Any]:
    return {"check": name, "status": status, "reason": reason, **extra}


def check_price(rows: list[dict[str, Any]], card_filter: dict[str, Any]) -> dict[str, Any]:
    low, high = card_filter.get("price_min_usd"), card_filter.get("price_max_usd")
    if low is None and high is None:
        return _check("price", SKIP)
    bad = []
    for index, row in enumerate(rows):
        price = row_price_usd(row)
        if price is None:
            bad.append(f"#{index} {row.get('name')} has no USD price")
        elif low is not None and price < float(low) - PRICE_TOLERANCE:
            bad.append(f"#{index} {row.get('name')} ${price:,.2f} < ${float(low):,.2f}")
        elif high is not None and price > float(high) + PRICE_TOLERANCE:
            bad.append(f"#{index} {row.get('name')} ${price:,.2f} > ${float(high):,.2f}")
    if bad:
        return _check("price", FAIL, "; ".join(bad[:5]) + (f" (+{len(bad) - 5} more)" if len(bad) > 5 else ""))
    return _check("price", PASS)


def check_name(rows: list[dict[str, Any]], text: str | None, *, corrected: bool = False) -> dict[str, Any]:
    if not text or not rows:
        return _check("name", SKIP)
    if corrected:
        return _check("name", SKIP, "typo-corrected search")
    substring, missing = [], []
    for index, row in enumerate(rows):
        verdict = name_match(text, str(row.get("name") or ""))
        if verdict == "substring":
            substring.append(f"#{index} {row.get('name')!r}")
        elif verdict == "missing":
            missing.append(f"#{index} {row.get('name')!r}")
    if substring:
        return _check("name", FAIL, f"{text!r} only inside a word: " + ", ".join(substring[:5]))
    if missing:
        # Art searches also match the art description; plain search may match set/number.
        return _check("name", WARN, f"{text!r} not in name: " + ", ".join(missing[:5]))
    return _check("name", PASS)


def check_game(rows: list[dict[str, Any]], game: str | None) -> dict[str, Any]:
    if not game or not rows:
        return _check("game", SKIP)
    bad = [f"#{i} {row.get('name')!r} is {row.get('game')}" for i, row in enumerate(rows)
           if str(row.get("game") or "") != game]
    return _check("game", FAIL, f"expected {game}: " + ", ".join(bad[:5])) if bad else _check("game", PASS)


def check_sealed(rows: list[dict[str, Any]], query: str) -> dict[str, Any]:
    if query_mentions_sealed(query):
        return _check("sealed", SKIP, "query asks for sealed")
    bad = [f"#{i} {row.get('name')!r}" for i, row in enumerate(rows) if is_sealed_row(row)]
    return _check("sealed", FAIL, "sealed product in a singles search: " + ", ".join(bad[:5])) if bad else _check(
        "sealed", PASS)


def check_empty(rows: list[dict[str, Any]], relaxed: dict[str, Any] | None, *, owned: str = "any") -> dict[str, Any]:
    if rows:
        return _check("empty", PASS)
    if relaxed:
        return _check("empty", PASS, "relaxed")
    if owned != "any":
        return _check("empty", SKIP, "ownership filter on an account that owns nothing")
    return _check("empty", FAIL, "zero results and nothing relaxed")


def check_latency(latency_ms: float) -> dict[str, Any]:
    if latency_ms > LATENCY_WARN_MS:
        return _check("latency", WARN, f"{latency_ms:,.0f} ms > {LATENCY_WARN_MS} ms")
    return _check("latency", PASS)


def check_expectations(rows: list[dict[str, Any]], expect: dict[str, Any], intent: str | None) -> list[dict[str, Any]]:
    out = []
    if not expect:
        return out
    if "intent" in expect:
        ok = intent == expect["intent"]
        out.append(_check("expect_intent", PASS if ok else FAIL, "" if ok else f"intent {intent}, want {expect['intent']}"))
    if "game" in expect:
        bad = [f"#{i} {r.get('name')!r} is {r.get('game')}" for i, r in enumerate(rows) if r.get("game") != expect["game"]]
        if not rows:
            out.append(_check("expect_game", FAIL, f"no results, want {expect['game']}"))
        else:
            out.append(_check("expect_game", FAIL if bad else PASS, ", ".join(bad[:5])))
    if "name_contains" in expect:
        want = str(expect["name_contains"])
        top = rows[:5]
        # At a word start, like the name check: "Luffy" is not satisfied by "Fluffy".
        bad = [f"#{i} {r.get('name')!r}" for i, r in enumerate(top)
               if name_match(want, str(r.get("name") or "")) != "word_start"]
        if not top:
            out.append(_check("expect_name_contains", FAIL, f"no results, want {want!r}"))
        else:
            out.append(_check("expect_name_contains", FAIL if bad else PASS,
                              f"top-5 without {want!r}: " + ", ".join(bad) if bad else ""))
    if "min_results" in expect:
        need = int(expect["min_results"])
        out.append(_check("expect_min_results", PASS if len(rows) >= need else FAIL,
                          "" if len(rows) >= need else f"{len(rows)} results < {need}"))
    if "must_not_contain_names" in expect:
        banned = [str(name).lower() for name in expect["must_not_contain_names"] or []]
        bad = [f"#{i} {r.get('name')!r}" for i, r in enumerate(rows)
               if any(b in str(r.get("name") or "").lower() for b in banned)]
        out.append(_check("expect_must_not_contain", FAIL if bad else PASS, ", ".join(bad[:5])))
    return out


def run_checks(
    *, query: str, rows: list[dict[str, Any]], card_filter: dict[str, Any], text: str | None, game: str | None,
    relaxed: dict[str, Any] | None, owned: str, latency_ms: float, expect: dict[str, Any], intent: str | None,
    corrected: bool = False,
) -> list[dict[str, Any]]:
    return [
        check_price(rows, card_filter),
        check_name(rows, text, corrected=corrected),
        check_game(rows, game),
        check_sealed(rows, query),
        check_empty(rows, relaxed, owned=owned),
        check_latency(latency_ms),
        *check_expectations(rows, expect, intent),
    ]


def check_price_floor(
    name: str, low: float, high: float, *,
    low_rows: list[dict[str, Any]], low_relaxed: bool, low_complete: bool,
    high_rows: list[dict[str, Any]], high_relaxed: bool,
) -> dict[str, Any]:
    """"X over $low" must contain every "X over $high" result priced >= high, and a card
    shown for "over $low" priced >= high must show for "over $high" too."""
    label = f"{name}: over ${low:,.0f} vs over ${high:,.0f}"
    problems = []
    high_hits = [] if high_relaxed else [r for r in high_rows if (row_price_usd(r) or 0) >= high - PRICE_TOLERANCE]
    if low_relaxed and high_hits:
        problems.append(f"over ${low:,.0f} found nothing but over ${high:,.0f} found {len(high_hits)}")
    elif high_hits:
        low_ids = {r.get("id") for r in low_rows}
        missing = [r for r in high_hits if r.get("id") not in low_ids]
        if missing and low_complete:
            problems.append("missing from the lower floor: " + ", ".join(
                f"{r.get('name')!r} ${row_price_usd(r) or 0:,.2f}" for r in missing[:5]))
        elif missing:
            problems.append(f"{len(missing)} not found in the first {FLOOR_MAX_PAGES} pages of the lower floor: "
                            + ", ".join(f"{r.get('name')!r}" for r in missing[:3]))
    if not low_relaxed:
        high_ids = {r.get("id") for r in high_rows} if not high_relaxed else set()
        above = [r for r in low_rows if (row_price_usd(r) or 0) >= high - PRICE_TOLERANCE and r.get("id") not in high_ids]
        if above and (high_relaxed or len(high_rows) < PAGE):
            problems.append(f"priced over ${high:,.0f} under the lower floor but not the higher: " + ", ".join(
                f"{r.get('name')!r} ${row_price_usd(r) or 0:,.2f}" for r in above[:5]))
    if problems:
        return _check("price_floor", FAIL, f"{label}: " + "; ".join(problems), pair=label)
    return _check("price_floor", PASS, pair=label)


# --- judge -----------------------------------------------------------------------

JUDGE_SYSTEM = """You grade a trading-card search engine (Pokémon, One Piece, Lorcana and other TCGs). \
You get the text a collector typed into the search box and the top results (catalog rows, with the \
artwork's description when there is one). Judge whether each result is what they meant: the right \
card or character, the right game, art that shows what they described, singles vs sealed product, \
the ordering they asked for. Prices are USD; price bounds are already checked by code, so only \
judge the ordering words (cheapest / most expensive). If the results are marked as loosened closest \
matches, judge them as closest matches.
score: 5 = every result fits; 4 = mostly right, a stray result; 3 = mixed; 2 = mostly wrong; \
1 = wrong or useless. wrong_result_indexes = 0-based indexes of results that do not fit. reason = \
one short sentence."""

JUDGE_SCHEMA = {
    "type": "object",
    "properties": {
        "score": {"type": "integer", "enum": [1, 2, 3, 4, 5]},
        "wrong_result_indexes": {"type": "array", "items": {"type": "integer"}},
        "reason": {"type": "string"},
    },
    "required": ["score", "wrong_result_indexes", "reason"],
    "additionalProperties": False,
}


def judge_prompt(record: dict[str, Any], rows: list[dict[str, Any]], alt_texts: dict[str, str]) -> str:
    lines = [f"Search box: {record['query']}"]
    if record.get("relaxed"):
        lines.append(f"No exact match; loosened by dropping {', '.join(record['relaxed'].get('dropped') or [])}.")
    lines.append("Results:")
    for index, row in enumerate(rows[:JUDGE_TOP_N]):
        price = row_price_usd(row)
        parts = [f"{index}. {row.get('name')}", f"set {row.get('setName')} #{row.get('number')}",
                 f"game {row.get('game')}", f"{row.get('language') or ''}".strip(),
                 f"${price:,.2f}" if price is not None else "no price"]
        if is_sealed_row(row):
            parts.append("SEALED product")
        alt = alt_texts.get(str(row.get("id") or ""))
        if alt:
            parts.append(f"art: {alt}")
        lines.append(" | ".join(part for part in parts if part))
    return "\n".join(lines)


class Judge:
    """One Haiku call per query with results; JSON via structured outputs."""

    def __init__(self, client: Any, *, model: str = JUDGE_MODEL, cost_fn: Callable[[Any], float] | None = None) -> None:
        self.client = client
        self.model = model
        self.cost_fn = cost_fn
        self.spent_usd = 0.0
        self.calls = 0

    def grade(self, prompt: str) -> dict[str, Any]:
        import anthropic

        try:
            response = self.client.messages.create(
                model=self.model,
                max_tokens=2048,
                system=JUDGE_SYSTEM,
                messages=[{"role": "user", "content": prompt}],
                output_config={"effort": "low", "format": {"type": "json_schema", "schema": JUDGE_SCHEMA}},
            )
        except anthropic.RateLimitError:
            return {"error": "rate_limited"}
        except anthropic.APIStatusError as error:
            return {"error": f"api_status_{error.status_code}"}
        except anthropic.APIConnectionError:
            return {"error": "connection"}
        self.calls += 1
        if self.cost_fn is not None:
            self.spent_usd += self.cost_fn(getattr(response, "usage", None))
        if getattr(response, "stop_reason", None) in ("refusal", "max_tokens"):
            return {"error": f"stop_{response.stop_reason}"}
        text = next((b.text for b in response.content or [] if getattr(b, "type", None) == "text"), "")
        try:
            data = json.loads(text)
            score = int(data["score"])
            wrong = [int(i) for i in data.get("wrong_result_indexes") or []]
            return {"score": max(1, min(5, score)), "wrong_result_indexes": wrong, "reason": str(data.get("reason") or "")}
        except (ValueError, KeyError, TypeError):
            return {"error": "bad_json"}


# --- the evaluator ----------------------------------------------------------------


class _EvalStore:
    """SmartSearch's spend ledger, in memory: the eval never writes the DB."""

    def __init__(self) -> None:
        self.spent_usd = 0.0

    def spends_as_pro(self, _user_id: str) -> bool:
        return False

    def spend_today(self, _day: str, *, pro: bool = False) -> float:
        return self.spent_usd

    def record_spend(self, _user_id: str, _day: str, cost: float) -> None:
        self.spent_usd += float(cost or 0.0)


CALLER = SimpleNamespace(user_id=EVAL_USER, is_guest=False, timezone=None)


class SearchEvaluator:
    def __init__(self, smart: Any, service: Any, *, model_enabled: bool = False, request_game: str = "all") -> None:
        self.smart = smart
        self.service = service
        self.model_enabled = model_enabled
        self.request_game = request_game
        self._rows: dict[str, list[dict[str, Any]]] = {}

    def _identity(self):
        from request_auth import RequestIdentity

        return self.service.request_identity_context(RequestIdentity(user_id=EVAL_USER, auth_source="assistant"))

    def warm_up(self) -> None:
        """Build the name index and touch the search path before timing anything."""
        self.smart._names.grams(self.smart.tools.conn)

    def _plain_search(self, query: str) -> dict[str, Any]:
        game = None if self.request_game == "all" else self.request_game
        with self._identity():
            return self.service.search(query, game=game, limit=PAGE)

    async def run_query(self, query: str, expect: dict[str, Any] | None = None) -> dict[str, Any]:
        expect = expect or {}
        record: dict[str, Any] = {"query": query, "expect": expect}
        started = time.monotonic()
        ruled = self.smart._rules_parse(query)
        if ruled is None and not self.model_enabled:
            record.update(source="needs_model", intent=None, checks=[], results=[], latency_ms=0.0)
            return record
        record["source"] = "rules" if ruled is not None else "model"
        status, payload = await self.smart.handle(CALLER, {"query": query, "game": self.request_game, "limit": PAGE})
        if status != 200:
            record.update(intent=None, error=f"http {status}: {payload}", checks=[
                _check("status", FAIL, f"handle answered {status}")], results=[],
                latency_ms=(time.monotonic() - started) * 1000)
            return record
        intent = payload.get("intent")
        rows: list[dict[str, Any]] = []
        card_filter: dict[str, Any] = {}
        text = None
        game = None if self.request_game == "all" else self.request_game
        relaxed = None
        owned = "any"
        corrected = False
        if intent == "search":
            interpretation = payload.get("interpretation") or {}
            rows = payload.get("results") or []
            card_filter = interpretation.get("filter") or {}
            relaxed = payload.get("relaxed")
            owned = interpretation.get("owned") or "any"
            text = card_filter.get("text")
            game = card_filter.get("game") or game
            if not game and text:
                game = self.smart._only_game_for_name(str(text))  # the same inference _search_sync runs
            record["interpretation"] = interpretation
            record["next_cursor"] = payload.get("nextCursor")
            if relaxed:
                record["relaxed"] = relaxed
        elif intent == "plain":
            # The app runs its normal catalog search for a plain name.
            plain = self._plain_search(query)
            rows = plain.get("results") or []
            corrected = bool(plain.get("correctedQuery"))
            if ruled is not None:
                text = (ruled[1].get("filter") or {}).get("text")
            if corrected:
                record["corrected_query"] = plain.get("correctedQuery")
        latency_ms = (time.monotonic() - started) * 1000
        record.update(intent=intent, latency_ms=round(latency_ms, 1), result_count=len(rows),
                      results=[compact_row(row) for row in rows[:10]])
        if intent in ("search", "plain"):
            record["checks"] = run_checks(
                query=query, rows=rows, card_filter=card_filter, text=text, game=game, relaxed=relaxed,
                owned=owned, latency_ms=latency_ms, expect=expect, intent=intent, corrected=corrected,
            )
        else:
            record["checks"] = [_check("latency", PASS), *check_expectations(rows, expect, intent)]
        self._rows[query] = rows
        return record

    async def _all_pages(self, first: dict[str, Any]) -> tuple[list[dict[str, Any]], bool]:
        """Every row of a search (pages through the applied interpretation); (rows, complete)."""
        rows = list(first.get("results") or [])
        cursor, pages = first.get("nextCursor"), 1
        while cursor and pages < FLOOR_MAX_PAGES:
            status, payload = await self.smart.handle(CALLER, {
                "interpretation": first["interpretation"], "cursor": cursor, "game": self.request_game,
                "limit": PAGE})
            if status != 200 or payload.get("intent") != "search":
                break
            rows.extend(payload.get("results") or [])
            cursor, pages = payload.get("nextCursor"), pages + 1
        return rows, cursor is None

    async def run_floor_pair(self, name: str, low: float, high: float) -> dict[str, Any]:
        queries = [f"{name} over ${low:,.0f}".replace(",", ""), f"{name} over ${high:,.0f}".replace(",", "")]
        if any(self.smart._rules_parse(q) is None for q in queries):
            return _check("price_floor", SKIP, "rules do not parse the pair", pair=" vs ".join(queries))
        answers = []
        for q in queries:
            status, payload = await self.smart.handle(CALLER, {"query": q, "game": self.request_game, "limit": PAGE})
            if status != 200 or payload.get("intent") != "search":
                return _check("price_floor", SKIP, f"{q!r} is not a search", pair=" vs ".join(queries))
            answers.append(payload)
        low_payload, high_payload = answers
        low_rows, complete = await self._all_pages(low_payload) if not low_payload.get("relaxed") else (
            low_payload.get("results") or [], True)
        return check_price_floor(
            name, low, high, low_rows=low_rows, low_relaxed=bool(low_payload.get("relaxed")),
            low_complete=complete, high_rows=high_payload.get("results") or [],
            high_relaxed=bool(high_payload.get("relaxed")),
        )

    def rows_for(self, query: str) -> list[dict[str, Any]]:
        return self._rows.get(query, [])

    def alt_texts(self, card_ids: list[str]) -> dict[str, str]:
        if not card_ids:
            return {}
        placeholders = ",".join("?" for _ in card_ids)
        try:
            found = self.smart.tools.conn.execute(
                f"SELECT m.card_id, g.alt_text FROM card_art_group_members m JOIN card_art_groups g "
                f"ON g.art_group_id = m.art_group_id WHERE m.card_id IN ({placeholders})", card_ids,
            ).fetchall()
        except Exception:  # noqa: BLE001 - art tables absent on an old DB
            return {}
        return {str(row[0]): str(row[1]) for row in found if row[1]}


def floor_names(records: list[dict[str, Any]], limit: int) -> list[str]:
    """Single-word plain names from the run ("pikachu", "charizard"), for the floor pairs."""
    names: list[str] = []
    for record in records:
        if record.get("source") != "rules" or record.get("intent") != "plain":
            continue
        words = normalize_words(record["query"])
        if len(words) == 1 and words[0].isalpha() and words[0] not in names:
            names.append(words[0])
        if len(names) >= limit:
            break
    return names


# --- report ------------------------------------------------------------------------


def record_badness(record: dict[str, Any]) -> float:
    fails = sum(1 for c in record.get("checks") or [] if c["status"] == FAIL)
    warns = sum(1 for c in record.get("checks") or [] if c["status"] == WARN)
    score = (record.get("judge") or {}).get("score")
    return fails * 10 + warns * 2 + ((5 - score) * 3 if isinstance(score, int) else 0)


def summarize(records: list[dict[str, Any]], floors: list[dict[str, Any]], *, cost: dict[str, float]) -> dict[str, Any]:
    per_check: dict[str, dict[str, int]] = {}
    for check in [c for r in records for c in r.get("checks") or []] + floors:
        bucket = per_check.setdefault(check["check"], {PASS: 0, FAIL: 0, WARN: 0, SKIP: 0})
        bucket[check["status"]] = bucket.get(check["status"], 0) + 1
    sources: dict[str, int] = {}
    intents: dict[str, int] = {}
    for record in records:
        sources[record.get("source") or "?"] = sources.get(record.get("source") or "?", 0) + 1
        intents[str(record.get("intent"))] = intents.get(str(record.get("intent")), 0) + 1
    judged = [r["judge"]["score"] for r in records if isinstance((r.get("judge") or {}).get("score"), int)]
    worst = sorted((r for r in records if record_badness(r) > 0), key=record_badness, reverse=True)[:20]
    hard_fails = sum(b[FAIL] for b in per_check.values())
    return {
        "queries": len(records),
        "sources": sources,
        "intents": intents,
        "checks": per_check,
        "hard_failures": hard_fails,
        "judge": {
            "judged": len(judged),
            "mean_score": round(sum(judged) / len(judged), 2) if judged else None,
            "low_scores": sum(1 for s in judged if s <= 2),
        },
        "needs_model": [r["query"] for r in records if r.get("source") == "needs_model"],
        "worst": [
            {"query": r["query"], "badness": record_badness(r),
             "reasons": [f"{c['check']}: {c['reason']}" for c in r.get("checks") or [] if c["status"] in (FAIL, WARN)]
             + ([f"judge {r['judge']['score']}/5: {r['judge'].get('reason')}"] if (r.get("judge") or {}).get("score") else [])}
            for r in worst
        ],
        "floor_failures": [f for f in floors if f["status"] == FAIL],
        "cost_usd": {key: round(value, 4) for key, value in cost.items()},
    }


def print_report(summary: dict[str, Any], out=sys.stdout) -> None:
    w = out.write
    w(f"\nSearch eval: {summary['queries']} queries  sources={summary['sources']}  intents={summary['intents']}\n")
    w(f"{'check':26} {'pass':>5} {'fail':>5} {'warn':>5} {'skip':>5}\n")
    for name, counts in sorted(summary["checks"].items()):
        w(f"{name:26} {counts[PASS]:>5} {counts[FAIL]:>5} {counts[WARN]:>5} {counts[SKIP]:>5}\n")
    judge = summary["judge"]
    if judge["judged"]:
        w(f"judge: {judge['judged']} graded, mean {judge['mean_score']}/5, {judge['low_scores']} scored <= 2\n")
    if summary["needs_model"]:
        w(f"needs_model (rules pass, model not run): {len(summary['needs_model'])}\n")
    if summary["floor_failures"]:
        w("\nPrice-floor failures:\n")
        for f in summary["floor_failures"]:
            w(f"  - {f['reason']}\n")
    if summary["worst"]:
        w("\nWorst queries:\n")
        for item in summary["worst"]:
            w(f"  [{item['badness']:>3}] {item['query']!r}\n")
            for reason in item["reasons"][:3]:
                w(f"        {reason[:220]}\n")
    w(f"\nhard failures: {summary['hard_failures']}   est. model cost: ${sum(summary['cost_usd'].values()):.4f} "
      f"{summary['cost_usd']}\n")


# --- wiring ------------------------------------------------------------------------


def build_evaluator(db_path: Path, *, judge: bool, max_spend: float, request_game: str):
    """Production wiring (mcp_server.app.build_app + assistant.build_assistant_service),
    minus HTTP: ReadOnlySpotlightService -> CollectionTools -> SmartSearch."""
    from mcp_server.assistant.config import AssistantConfig
    from mcp_server.assistant.smart_search import SmartSearch
    from mcp_server.readonly_service import ReadOnlySpotlightService
    from mcp_server.tools import CollectionTools

    service = ReadOnlySpotlightService(db_path, BACKEND_ROOT.parent)
    tools = CollectionTools(service)
    config = dataclasses.replace(
        AssistantConfig.from_env(), search_enabled=True, unlimited_all=True, daily_spend_cap_usd=max_spend,
    )
    client = None
    if judge and config.api_key:
        import anthropic

        client = anthropic.AsyncAnthropic(api_key=config.api_key, timeout=config.request_timeout_seconds, max_retries=2)
    store = _EvalStore()
    smart = SmartSearch(config, store, tools, client)
    return SearchEvaluator(smart, service, model_enabled=client is not None, request_game=request_game), store, config


async def run_eval(
    evaluator: SearchEvaluator, entries: list[dict[str, Any]], *, judge: Judge | None = None,
    floor_pairs=DEFAULT_FLOOR_PAIRS, floor_name_limit: int = DEFAULT_FLOOR_NAMES, progress: bool = False,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    evaluator.warm_up()
    records = []
    for index, entry in enumerate(entries):
        try:
            record = await evaluator.run_query(entry["query"], entry.get("expect"))
        except Exception as error:  # noqa: BLE001 - one broken query must not stop the report
            record = {"query": entry["query"], "source": "error", "intent": None, "results": [],
                      "checks": [_check("crash", FAIL, f"{type(error).__name__}: {error}")]}
        record["origin"] = entry.get("origin")
        records.append(record)
        if progress and (index + 1) % 25 == 0:
            print(f"  {index + 1}/{len(entries)}", file=sys.stderr)
    floors = []
    for name in floor_names(records, floor_name_limit):
        for low, high in floor_pairs:
            try:
                floors.append(await evaluator.run_floor_pair(name, low, high))
            except Exception as error:  # noqa: BLE001
                floors.append(_check("price_floor", FAIL, f"{name}: crash {type(error).__name__}: {error}"))
    if judge is not None:
        todo = [r for r in records if evaluator.rows_for(r["query"])]
        # Prompts (and their art-description reads) on this thread; only the API calls run in the pool.
        prompts = {}
        for record in todo:
            rows = evaluator.rows_for(record["query"])[:JUDGE_TOP_N]
            prompts[record["query"]] = judge_prompt(
                record, rows, evaluator.alt_texts([str(r.get("id")) for r in rows if r.get("id")]))

        def grade_prompt(record: dict[str, Any]) -> None:
            record["judge"] = judge.grade(prompts[record["query"]])

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(grade_prompt, todo))
    return records, floors


def parse_pairs(raw: str) -> tuple[tuple[float, float], ...]:
    pairs = []
    for part in raw.split(","):
        if not part.strip():
            continue
        low, high = (float(x) for x in part.split(":"))
        pairs.append((min(low, high), max(low, high)))
    return tuple(pairs)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--db", required=True, help="catalog SQLite (e.g. data/spotlight_scanner.sqlite)")
    parser.add_argument("--queries", default=str(DEFAULT_QUERIES_FILE), help="YAML with extra queries + expectations")
    parser.add_argument("--no-golden", action="store_true", help="skip the golden parse-test query strings")
    parser.add_argument("--judge", action="store_true", help="grade relevance with Claude Haiku (needs ANTHROPIC_API_KEY)")
    parser.add_argument("--max-spend", type=float, default=1.0, help="USD cap for model interpretation calls")
    parser.add_argument("--out", help="write the full JSON report here")
    parser.add_argument("--limit", type=int, help="only the first N queries")
    parser.add_argument("--game", default="all", help="request game (the app sends all for typed queries)")
    parser.add_argument("--floor-pairs", default=",".join(f"{a:g}:{b:g}" for a, b in DEFAULT_FLOOR_PAIRS))
    parser.add_argument("--floor-names", type=int, default=DEFAULT_FLOOR_NAMES)
    parser.add_argument("--fail-on-hard", action="store_true", help="exit 1 when any hard check fails")
    parser.add_argument("--baseline", help="an earlier --out report: exit 3 when a check that passed there fails now")
    args = parser.parse_args(argv)

    db_path = Path(args.db)
    if not db_path.exists():
        print(f"no such database: {db_path}", file=sys.stderr)
        return 2
    entries = load_queries(Path(args.queries) if args.queries else None, include_golden=not args.no_golden)
    if args.limit:
        entries = entries[: args.limit]
    print(f"loading catalog {db_path} ...", file=sys.stderr)
    evaluator, store, config = build_evaluator(db_path, judge=args.judge, max_spend=args.max_spend,
                                               request_game=args.game)
    judge = None
    if args.judge:
        if not config.api_key:
            print("--judge needs ANTHROPIC_API_KEY; running the hard checks only.", file=sys.stderr)
        else:
            import anthropic

            from mcp_server.assistant.config import cost_usd

            judge = Judge(anthropic.Anthropic(api_key=config.api_key, max_retries=2), cost_fn=cost_usd)
    print(f"running {len(entries)} queries ...", file=sys.stderr)
    started = time.monotonic()
    records, floors = asyncio.run(run_eval(
        evaluator, entries, judge=judge, floor_pairs=parse_pairs(args.floor_pairs),
        floor_name_limit=args.floor_names, progress=True,
    ))
    cost = {"interpret": store.spent_usd, "judge": judge.spent_usd if judge else 0.0}
    summary = summarize(records, floors, cost=cost)
    summary["elapsed_s"] = round(time.monotonic() - started, 1)
    print_report(summary)
    if args.out:
        Path(args.out).write_text(json.dumps(
            {"summary": summary, "queries": records, "price_floors": floors}, indent=2, default=str),
            encoding="utf-8")
        print(f"report written to {args.out}", file=sys.stderr)
    if args.baseline and Path(args.baseline).exists():
        baseline = json.loads(Path(args.baseline).read_text(encoding="utf-8"))
        regressions = find_regressions(baseline.get("queries") or [], records)
        if regressions:
            print(f"\nSEARCH REGRESSIONS ({len(regressions)}): passed in the baseline, fail now", file=sys.stderr)
            for query, check, reason in regressions:
                print(f"  {query!r}  {check}: {reason}", file=sys.stderr)
            return 3
        print("no search regressions against the baseline", file=sys.stderr)
    return 1 if args.fail_on_hard and summary["hard_failures"] else 0


def find_regressions(baseline: list[dict[str, Any]], current: list[dict[str, Any]]) -> list[tuple[str, str, str]]:
    """(query, check, reason) for every check that passed in `baseline` and fails in `current`.
    Known failures and new queries never count: only something that got worse."""
    passed = {
        (str(row.get("query")), str(check.get("check")))
        for row in baseline
        for check in row.get("checks") or []
        if check.get("status") == PASS
    }
    return [
        (str(row.get("query")), str(check.get("check")), str(check.get("reason") or ""))
        for row in current
        for check in row.get("checks") or []
        if check.get("status") == FAIL and (str(row.get("query")), str(check.get("check"))) in passed
    ]


if __name__ == "__main__":
    sys.exit(main())
