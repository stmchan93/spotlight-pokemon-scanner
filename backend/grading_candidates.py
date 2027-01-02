"""Cards to check: which raw cards an owner holds could be worth more graded.

One stored row per (card, printing), shared by every owner, holds the band and the PSA
nets (``grading_candidates``). The list reads stored rows only; missing or old rows are
worked out by one background runner here and by refresh_grading_candidates.py each night.
No AI call and no provider credit anywhere.

For a free person an unchecked card never says more than its raw price: band, nets and cost
leave the server only as collection totals, or as the card's own answer once its check was
served. People with no monthly limit also get ``collection.plan``, which names the cards.
Contract: docs/grading-gems-plan-2026-12-29.md section 10.
"""

from __future__ import annotations

import os
import sqlite3
import threading
import time
import traceback
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, ContextManager, Iterable, Iterator

import client_day
import grading_analysis
import grading_collection_totals
import grading_daily_caps
import grading_plan
import grading_trust
import pro_entitlements
from catalog_tools import RAW_CONDITION_PRIORITY, _normalized_condition_code, cards_by_ids

ENABLED_ENV = "GRADING_CANDIDATES_ENABLED"  # off unless "1" (owner, 2026-12-30: not shipping yet)
LIST_PATH = "/api/v1/collection/grading-candidates"
DISMISS_PATH = f"{LIST_PATH}/dismiss"
ANSWER_PREFIX, ANSWER_SUFFIX = "/api/v1/cards/", "/grading-answer"

MAX_PAIRS = grading_plan.MAX_COLLECTION_CARDS
STALE_AFTER = timedelta(hours=36)
DISMISSED_COUNTS_FOR = timedelta(hours=24)
DEFAULT_LIMIT = 10
MAX_LIMIT = 200
# A check opened just before midnight (or month end) can still be answered after it.
CHECK_GRACE = timedelta(hours=1)

CHUNK_SIZE = 20
MAX_QUEUED_OWNERS = 200
SCAN_YIELD_SECONDS = 1.0
SLOT_WAIT_LIMIT_SECONDS = 10 * 60
# After a failed run the owner's next reads don't start another one for this long.
FAILURE_COOLDOWN_SECONDS = 5 * 60

SELF_CONDITIONS = ("perfect", "flaws")
WORSE_THAN_NEAR_MINT = frozenset(RAW_CONDITION_PRIORITY[1:])

DDL = (
    """CREATE TABLE IF NOT EXISTS grading_candidates (
  card_id TEXT NOT NULL,
  variant_key TEXT NOT NULL,
  band TEXT,
  raw_usd REAL,
  net9_usd REAL,
  net10_usd REAL,
  cost_usd REAL,
  computed_at TEXT NOT NULL,
  PRIMARY KEY (card_id, variant_key)
);""",
    """CREATE TABLE IF NOT EXISTS grading_candidate_dismissals (
  owner_user_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  variant_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, card_id, variant_key)
);""",
    """CREATE TABLE IF NOT EXISTS grading_check_answers (
  owner_user_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  variant_key TEXT NOT NULL,
  self_condition TEXT,
  result TEXT NOT NULL,
  net_usd REAL,
  avoided_usd REAL,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, card_id, variant_key)
);""",
)

# For account deletion (server.py's owner-scoped table list).
OWNER_SCOPED_TABLES = (
    ("grading_candidate_dismissals", "owner_user_id = :owner"),
    ("grading_check_answers", "owner_user_id = :owner"),
)


class CheckRequired(Exception):
    """This person's check for the card and printing hasn't been served yet."""


def ensure_schema(connection: sqlite3.Connection) -> None:
    for statement in DDL:
        connection.execute(statement)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def stamp(moment: datetime | None = None) -> str:
    return (moment or _utcnow()).strftime("%Y-%m-%dT%H:%M:%SZ")


def variant_key(variant: str | None) -> str:
    """Matches the printing half of grading_daily_caps.card_key."""
    return str(variant or "").strip().lower()


def _chunks(values: list[Any], size: int = 400) -> Iterator[list[Any]]:
    for start in range(0, len(values), size):
        yield values[start : start + size]


# --- owned raw pairs --------------------------------------------------------------------


@dataclass
class Pair:
    card_id: str
    key: str
    variant: str | None
    quantity: int

    @property
    def id(self) -> tuple[str, str]:
        return (self.card_id, self.key)


def _merge_pairs(rows: Iterable[Any]) -> list[Pair]:
    pairs: dict[tuple[str, str], Pair] = {}
    for card_id, variant_name, condition, quantity in rows:
        # A played copy won't grade well. Blank and unknown conditions count as near mint.
        if _normalized_condition_code(condition) in WORSE_THAN_NEAR_MINT:
            continue
        variant = str(variant_name or "").strip() or None
        pair = Pair(str(card_id), variant_key(variant), variant, int(quantity or 0))
        known = pairs.setdefault(pair.id, pair)
        if known is not pair:
            known.quantity += pair.quantity
    return list(pairs.values())


# Same "owned raw single" rule as collection_grading.owned_raw_singles_by_value.
_OWNED_RAW_SQL = """
    SELECT d.card_id, d.variant_name, d.condition, SUM(d.quantity)
    FROM deck_entries d
    JOIN cards c ON c.id = d.card_id
    WHERE {owner} d.quantity > 0
      AND COALESCE(d.item_kind, '') != 'slab' AND d.grader IS NULL
      AND COALESCE(c.supertype, '') != 'Sealed'
    GROUP BY d.card_id, d.variant_name, d.condition
    ORDER BY d.card_id, d.variant_name
"""


def holds(connection: sqlite3.Connection, owner: str, card_id: str, variant: str | None) -> bool:
    """Whether the owner has a raw copy of this printing, in any condition."""
    sql = _OWNED_RAW_SQL.format(owner="d.owner_user_id = ? AND d.card_id = ? AND")
    return any(variant_key(row[1]) == variant_key(variant) for row in connection.execute(sql, (owner, card_id)))


def pair_values(connection: sqlite3.Connection, pairs: list[Pair]) -> dict[str, float]:
    """{card id: stored raw USD price}, only for ordering."""
    values: dict[str, float] = {}
    for chunk in _chunks(sorted({pair.card_id for pair in pairs})):
        marks = ",".join("?" for _ in chunk)
        for card_id, value in connection.execute(
            f"""
            SELECT card_id, COALESCE(main_raw_market_price,
                                     CASE WHEN display_currency_code = 'USD' THEN default_raw_market_price END, 0)
            FROM card_price_snapshots WHERE card_id IN ({marks})
            """,
            chunk,
        ):
            values[str(card_id)] = max(values.get(str(card_id), 0.0), float(value or 0.0))
    return values


def _drop_blank_twins(pairs: list[Pair]) -> list[Pair]:
    """One card saved once with no printing and once with its only named printing is the same
    card: keep the named row with both quantities, so its dollars count once."""
    named: dict[str, list[Pair]] = {}
    for pair in pairs:
        if pair.key:
            named.setdefault(pair.card_id, []).append(pair)
    kept = []
    for pair in pairs:
        twins = named.get(pair.card_id, [])
        if not pair.key and len(twins) == 1:
            twins[0].quantity += pair.quantity
        else:
            kept.append(pair)
    return kept


def owned_pairs(connection: sqlite3.Connection, owner: str, limit: int = MAX_PAIRS) -> list[Pair]:
    """The owner's raw (card, printing) pairs, copies added up across collections. Past
    ``limit`` only the most valuable are kept (prices are read only then)."""
    pairs = _drop_blank_twins(
        _merge_pairs(connection.execute(_OWNED_RAW_SQL.format(owner="d.owner_user_id = ? AND"), (owner,)))
    )
    if len(pairs) > limit:
        values = pair_values(connection, pairs)
        pairs = sorted(pairs, key=lambda p: (-values.get(p.card_id, 0.0), p.id))[:limit]
    return pairs


def all_owned_pairs(connection: sqlite3.Connection) -> list[Pair]:
    """Every distinct owned raw pair across owners (the nightly script)."""
    return _merge_pairs(connection.execute(_OWNED_RAW_SQL.format(owner="")))


# --- stored rows ------------------------------------------------------------------------


def stored_rows(connection: sqlite3.Connection, pairs: list[Pair]) -> dict[tuple[str, str], sqlite3.Row]:
    rows: dict[tuple[str, str], sqlite3.Row] = {}
    for chunk in _chunks(sorted({pair.card_id for pair in pairs})):
        marks = ",".join("?" for _ in chunk)
        for row in connection.execute(f"SELECT * FROM grading_candidates WHERE card_id IN ({marks})", chunk):
            rows[(row["card_id"], row["variant_key"])] = row
    return rows


def is_fresh(row: Any, max_age: timedelta = STALE_AFTER) -> bool:
    return row is not None and str(row["computed_at"]) >= stamp(_utcnow() - max_age)


def _empty_row(raw_usd: float | None = None) -> dict[str, Any]:
    return {"band": None, "raw_usd": raw_usd, "net9_usd": None, "net10_usd": None, "cost_usd": None}


def evaluate_pair(service: Any, card_id: str, variant: str | None, fees: dict[str, Any]) -> dict[str, Any]:
    """The stored values for one (card, printing): the card page's own prices and PSA-first
    math, one card per package so a total never overstates profit. A card that can't be
    priced gets band None, so it isn't tried again on every request."""
    raw = None
    try:
        raw, prices, trends, thin = service.grading_plan_inputs_with_thin(card_id, variant)
        card_eval = grading_plan.evaluate_card(
            raw_price_usd=raw, grader_prices=prices, grader_trends=trends, fees_by_grader=fees, prefer="psa", thin=thin,
        )
    except grading_analysis.NoGradingData:
        return _empty_row(raw)
    except sqlite3.Error:
        raise  # a busy database says nothing about the card: try again later
    except Exception:  # noqa: BLE001 - one broken card must not block the rest of the list
        traceback.print_exc()
        return _empty_row(raw)
    best = card_eval["best"]
    if best["grader"] != "PSA":
        return _empty_row(card_eval["rawPriceUsd"])
    return {
        "band": grading_trust.candidate_band(card_eval),
        "raw_usd": card_eval["rawPriceUsd"],
        "net9_usd": best["netAt9Usd"],
        # A doubtful 10 is stored as unknown: totals and tryFirst can't use it.
        "net10_usd": best["netAt10Usd"] if grading_trust.ten_counts_in_total(card_eval) else None,
        "cost_usd": round(best["feeUsd"] + best["shippingUsd"], 2),
    }


def save_rows(connection: sqlite3.Connection, rows: list[tuple[Pair, dict[str, Any]]]) -> None:
    """Upsert; the caller commits."""
    now = stamp()
    connection.executemany(
        """
        INSERT INTO grading_candidates (card_id, variant_key, band, raw_usd, net9_usd, net10_usd, cost_usd, computed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(card_id, variant_key) DO UPDATE SET
            band = excluded.band, raw_usd = excluded.raw_usd, net9_usd = excluded.net9_usd,
            net10_usd = excluded.net10_usd, cost_usd = excluded.cost_usd, computed_at = excluded.computed_at
        """,
        [
            (p.card_id, p.key, v["band"], v["raw_usd"], v["net9_usd"], v["net10_usd"], v["cost_usd"], now)
            for p, v in rows
        ],
    )


def _commit(connection: sqlite3.Connection, write: Callable[[], Any]) -> None:
    """A failed write never leaves this thread's connection holding the write lock."""
    try:
        write()
        connection.commit()
    except Exception:
        connection.rollback()
        raise


# --- background refresh -----------------------------------------------------------------


def _spawn_thread(target: Callable[[], None]) -> None:
    threading.Thread(target=target, name="grading-candidates", daemon=True).start()


@dataclass
class _Refresh:
    owner: str
    pairs: list[Pair]
    missing: set[tuple[str, str]]
    queued_at: float = field(default_factory=time.perf_counter)
    todo: list[Pair] | None = None  # None until its first turn
    fees: dict[str, Any] = field(default_factory=dict)
    written: int = 0


class CandidateRefresher:
    """Works out missing and old pairs: one runner server-wide, one place in line per owner.
    Owners take turns, a batch each, so a short list isn't stuck behind a huge one. Like
    grading_plan_jobs, each batch waits for scans and takes only a spare heavy-read slot."""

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
    ) -> None:
        self._service = service
        self._slot = slot
        self._scans_busy = scans_busy
        self._sleep = sleep
        self._spawn = spawn
        self._clock = clock
        self._chunk_size = max(1, int(chunk_size))
        self._lock = threading.Lock()
        self._queue: deque[_Refresh] = deque()
        self._owners: set[str] = set()  # waiting or running
        self._cooldown: dict[str, float] = {}
        self._running = False

    def request(self, owner: str, pairs: list[Pair], missing: set[tuple[str, str]]) -> bool:
        """Line up the owner's pairs; False when nothing new was started."""
        if not pairs:
            return False
        with self._lock:
            now = self._clock()
            self._cooldown = {who: until for who, until in self._cooldown.items() if until > now}
            if owner in self._owners or owner in self._cooldown or len(self._queue) >= MAX_QUEUED_OWNERS:
                return False
            self._owners.add(owner)
            self._queue.append(_Refresh(owner, pairs, missing))
            start = not self._running
            self._running = True
        if start:
            try:
                self._spawn(self._drain)
            except Exception:  # noqa: BLE001 - a thread that never started must not wedge the queue
                traceback.print_exc()
                with self._lock:
                    self._running = False
                    self._queue.clear()
                    self._owners.clear()
                return False
        return True

    def _drain(self) -> None:
        try:
            while True:
                with self._lock:
                    if not self._queue:
                        self._running = False
                        return
                    job = self._queue.popleft()
                ok = True
                try:
                    done = self._step(job)
                except Exception:  # noqa: BLE001 - the list still shows what is stored
                    traceback.print_exc()
                    done, ok = True, False
                if done:
                    self._log(job, ok)
                with self._lock:
                    if not done:
                        self._queue.append(job)
                        continue
                    self._owners.discard(job.owner)
                    if not ok:
                        self._cooldown[job.owner] = self._clock() + FAILURE_COOLDOWN_SECONDS
        finally:
            try:
                self._service.close_thread_connection()
            except Exception:  # noqa: BLE001
                pass

    def _with_slot(self, work: Callable[[], Any]) -> Any:
        deadline = self._clock() + SLOT_WAIT_LIMIT_SECONDS
        while True:
            if self._scans_busy():
                if self._clock() >= deadline:
                    raise TimeoutError("scans stayed busy")
                self._sleep(SCAN_YIELD_SECONDS)
                continue
            with self._slot() as held:
                if held:
                    return work()
            if self._clock() >= deadline:
                raise TimeoutError("no spare heavy-read slot")

    def _evaluate(self, pairs: list[Pair], fees: dict[str, Any]) -> list[tuple[Pair, dict[str, Any]]]:
        # Another owner's run, or the nightly script, may have done some meanwhile.
        rows = stored_rows(self._service.connection, pairs)
        return [
            (pair, evaluate_pair(self._service, pair.card_id, pair.variant, fees))
            for pair in pairs
            if not is_fresh(rows.get(pair.id))
        ]

    def _step(self, job: _Refresh) -> bool:
        """One batch of the job; True when nothing is left."""
        connection = self._service.connection
        if job.todo is None:
            job.fees = grading_analysis.load_all_fees()
            values = self._with_slot(lambda: pair_values(connection, job.pairs))
            job.todo = sorted(job.pairs, key=lambda p: (p.id not in job.missing, -values.get(p.card_id, 0.0), p.id))
        batch, job.todo = job.todo[: self._chunk_size], job.todo[self._chunk_size :]
        rows = self._with_slot(lambda: self._evaluate(batch, job.fees))
        if rows:
            _commit(connection, lambda: save_rows(connection, rows))
            job.written += len(rows)
        return not job.todo

    def _log(self, job: _Refresh, ok: bool) -> None:
        try:
            self._service._emit_structured_log({
                "severity": "INFO", "event": "grading_candidates_refresh", "outcome": "ok" if ok else "error",
                "requested": len(job.pairs), "written": job.written,
                "elapsedMs": round((time.perf_counter() - job.queued_at) * 1000.0, 1),
            })
        except Exception:  # noqa: BLE001
            pass


# --- the list ---------------------------------------------------------------------------


def checks_payload(connection: sqlite3.Connection, owner: str, time_zone: str | None) -> dict[str, Any]:
    return {
        "used": pro_entitlements.grading_checks_this_month(connection, owner, time_zone=time_zone),
        "limit": grading_daily_caps.month_limit(connection, owner),
    }


def _answer_payload(row: Any) -> dict[str, Any]:
    return {"result": row["result"], "netUsd": row["net_usd"], "avoidedUsd": row["avoided_usd"]}


def _headline(
    listed: list[tuple[Pair, Any]], answers: dict[tuple[str, str], Any], hidden: list[tuple[Pair, Any]]
) -> dict[str, Any]:
    """``hidden`` = cards dismissed in the last DISMISSED_COUNTS_FOR: off the list, but still in
    the dollar and best-bet figures, so dismissing a card doesn't show what it was worth.
    A figure is left out when it would give away the one card still unchecked."""
    counted = listed + hidden
    checked = [(row, answers[pair.id]) for pair, row in counted if pair.id in answers]
    left = sum(pair.id not in answers for pair, _ in listed)
    dollars = [(pair, row["net10_usd"]) for pair, row in counted if (row["net10_usd"] or 0) > 0]
    open_dollars = sum(pair.id not in answers for pair, _ in dollars)
    totals = len(listed) >= 2 and len(dollars) >= 2
    if not listed:
        kind = "scan_more"
    elif left == 0:
        kind = "caught_up"
    else:
        kind = "money" if totals else "single"
    found = round(sum(answer["net_usd"] or 0 for _, answer in checked if answer["result"] == "grade"))
    best_bets = sum(row["band"] == "gem" for _, row in counted)
    best_bets_found = sum(row["band"] == "gem" for row, _ in checked)
    # Never promise more best bets than there are cards left to find them in.
    show_best_bets = totals and left != 1 and best_bets <= left + best_bets_found
    return {
        "kind": kind,
        "count": len(listed),
        "totalUpToUsd": round(sum(usd for _, usd in dollars)) if totals and left and open_dollars >= 2 else None,
        "bestBetCount": best_bets if show_best_bets else None,
        "foundUsd": None if kind == "single" else found,
        "bestBetsFound": best_bets_found,
        # Money kept is kept: every card answered "keep it raw" counts, even one sold since.
        "avoidedUsd": round(sum(row["avoided_usd"] or 0 for row in answers.values() if row["result"] == "keep_raw")),
        "leftToCheck": left,
    }


def _try_first(listed: list[tuple[Pair, Any]], answers: dict[tuple[str, str], Any]) -> tuple[Pair, Any] | None:
    unchecked = [(pair, row) for pair, row in listed if pair.id not in answers]
    gems = [(pair, row) for pair, row in unchecked if row["band"] == "gem" and row["net9_usd"] is not None]
    tens = [(pair, row) for pair, row in unchecked if row["net10_usd"] is not None]
    if gems:
        return max(gems, key=lambda item: item[1]["net9_usd"])
    if tens:
        return max(tens, key=lambda item: item[1]["net10_usd"])
    return None


def _identity(pair: Pair, card: dict[str, Any], raw_usd: float | None) -> dict[str, Any]:
    return {
        "cardId": pair.card_id,
        "variant": pair.variant,
        "name": card.get("name"),
        "setName": card.get("setName"),
        "number": card.get("number"),
        "imageUrl": card.get("imageSmallURL") or card.get("imageURL"),
        "rawPriceUsd": raw_usd,
        "quantity": pair.quantity,
    }


def _candidate(pair: Pair, row: Any, card: dict[str, Any], answer: Any) -> dict[str, Any]:
    # Nothing else about an unchecked card may be added here (test: LeakTests).
    return {
        **_identity(pair, card, row["raw_usd"]),
        "answer": _answer_payload(answer) if answer is not None else None,
    }


def _compare_collection(
    pairs: list[Pair], rows: dict[tuple[str, str], Any], dismissed: Iterable[tuple[str, str]], *, no_limit: bool
) -> grading_collection_totals.Comparison | None:
    """Sell all, grade all or grade the best; None when there is nothing this person may see."""
    try:
        if no_limit:
            pairs = [pair for pair in pairs if pair.id not in dismissed]
        # For a free person dismissed cards stay in: a changed total would say what one was worth.
        compared = grading_collection_totals.compare(pairs, rows, grading_analysis.load_all_fees()["PSA"])
    except Exception:  # noqa: BLE001 - the list works without the comparison
        traceback.print_exc()
        return None
    return compared if compared and (no_limit or compared.free_may_see) else None


def _plan_groups(compared: grading_collection_totals.Comparison) -> dict[str, list[grading_collection_totals.Card]]:
    cap = grading_collection_totals.MAX_PLAN_ROWS
    return {"worth": compared.worth, "tenOnly": compared.ten_only[:cap], "notWorth": compared.not_worth[:cap]}


def list_view(
    service: Any, owner: str, *, limit: int = DEFAULT_LIMIT, offset: int = 0, time_zone: str | None = None
) -> dict[str, Any]:
    connection = service.connection
    pairs = owned_pairs(connection, owner)
    rows = stored_rows(connection, pairs)
    dismissed = {
        (row[0], row[1]): str(row[2])
        for row in connection.execute(
            "SELECT card_id, variant_key, created_at FROM grading_candidate_dismissals WHERE owner_user_id = ?", (owner,)
        )
    }
    answers = {
        (row["card_id"], row["variant_key"]): row
        for row in connection.execute("SELECT * FROM grading_check_answers WHERE owner_user_id = ?", (owner,))
    }
    missing = {pair.id for pair in pairs if pair.id not in rows}
    service._grading_candidates.request(owner, [pair for pair in pairs if not is_fresh(rows.get(pair.id))], missing)

    banded = [(pair, rows[pair.id]) for pair in pairs if pair.id in rows and rows[pair.id]["band"] is not None]
    listed = [item for item in banded if item[0].id not in dismissed]
    counts_since = stamp(_utcnow() - DISMISSED_COUNTS_FOR)
    hidden = [item for item in banded if dismissed.get(item[0].id, "") >= counts_since]
    listed.sort(key=lambda item: (-(item[1]["raw_usd"] or 0.0), item[0].id))
    page = listed[offset : offset + limit]
    first = _try_first(listed, answers)  # may be past this page, so it goes out as a full row
    shown = page + ([first] if first else [])

    checks = checks_payload(connection, owner, time_zone)
    no_limit = checks["limit"] is None
    compared = None
    if offset == 0 and not missing:
        compared = _compare_collection(pairs, rows, dismissed, no_limit=no_limit)
    groups = _plan_groups(compared) if compared and no_limit else None
    named = [pair.card_id for pair, _ in shown]
    named += [item.pair.card_id for group in (groups or {}).values() for item in group]
    cards = cards_by_ids(connection, named, include_source_payload=False)

    def candidate(item: tuple[Pair, Any]) -> dict[str, Any]:
        return _candidate(*item, cards.get(item[0].card_id) or {}, answers.get(item[0].id))

    def planned(item: grading_collection_totals.Card) -> dict[str, Any]:
        return {**_identity(item.pair, cards.get(item.pair.card_id) or {}, item.raw_usd), "nineUsd": item.nine_usd}

    plan = {**{key: [planned(item) for item in group] for key, group in groups.items()}, **compared.plan} if groups else None
    return {
        "headline": _headline(listed, answers, hidden),
        "tryFirst": candidate(first) if first else None,
        "candidates": [candidate(item) for item in page],
        "total": len(listed),
        "checks": checks,
        "pending": bool(missing),
        "collection": {**compared.totals, "plan": plan} if compared else None,
    }


# --- answering and dismissing -----------------------------------------------------------


def has_answer(connection: sqlite3.Connection, owner: str, card_id: str, variant: str | None) -> bool:
    """An answered card reopens free for good (server.py's grading cap asks this too)."""
    try:
        return connection.execute(
            "SELECT 1 FROM grading_check_answers WHERE owner_user_id = ? AND card_id = ? AND variant_key = ?",
            (owner, str(card_id).strip(), variant_key(variant)),
        ).fetchone() is not None
    except sqlite3.Error:
        return False


def check_served(
    connection: sqlite3.Connection, owner: str, card_id: str, variant: str | None, time_zone: str | None
) -> bool:
    """Whether GET /cards/{id}/grading-plan already served this person this card.

    Free people behind the paywall have a row for the month; everyone else (Pro, paywall
    off, unlimited) a row for the day. Either way a month row or today's stored plan is
    proof, so changing tier mid-month never locks an answer. A day row alone is not proof
    for a free person: the chat writes those too, without using a monthly check. A card
    answered before was served then, and can be answered again any time."""
    if has_answer(connection, owner, card_id, variant):
        return True
    key = grading_daily_caps.card_key(card_id, variant)
    day = client_day.local_day(time_zone)
    since = stamp(_utcnow() - CHECK_GRACE)

    def found(sql: str, *params: Any) -> bool:
        return connection.execute(f"SELECT 1 FROM {sql} LIMIT 1", params).fetchone() is not None

    return (
        found("grading_month_checks WHERE owner_user_id = ? AND card_key = ? AND (month = ? OR created_at >= ?)",
              owner, key, day[:7], since)
        or found("grading_card_results WHERE owner_user_id = ? AND day = ? AND card_key = ? AND kind LIKE 'plan:%'",
                 owner, day, key)
        or (
            grading_daily_caps.month_limit(connection, owner) is None
            and found("grading_card_checks WHERE owner_user_id = ? AND card_key = ? AND (day = ? OR created_at >= ?)",
                      owner, key, day, since)
        )
    )


def _require_held(connection: sqlite3.Connection, owner: str, card_id: str, variant: str | None) -> None:
    if not holds(connection, owner, card_id, variant):
        raise FileNotFoundError("Card not found in your collection")


def _result(row: Any, self_condition: str | None) -> dict[str, Any]:
    band = row["band"]
    if band == "gem":
        return {"result": "grade", "netUsd": row["net9_usd"], "avoidedUsd": None}
    if band == "thin":
        return {"result": "could_be", "netUsd": None, "avoidedUsd": None}
    if band is None:
        return {"result": "keep_raw", "netUsd": None, "avoidedUsd": None}
    if self_condition is None:
        raise ValueError("selfCondition must be perfect or flaws")
    if self_condition == "perfect":
        return {"result": "only_at_top", "netUsd": row["net10_usd"], "avoidedUsd": None}
    return {"result": "keep_raw", "netUsd": None, "avoidedUsd": row["cost_usd"]}


def answer_check(
    service: Any, owner: str, card_id: str, variant: str | None, self_condition: str | None, *, time_zone: str | None = None
) -> dict[str, Any]:
    """Store the answer for a served check, from this moment's prices like the plan on
    screen. Never charges. The refusal comes before any band-dependent reply, so it says
    nothing about an unchecked card."""
    connection = service.connection
    _require_held(connection, owner, card_id, variant)
    if not check_served(connection, owner, card_id, variant, time_zone):
        raise CheckRequired
    pair = Pair(card_id, variant_key(variant), variant, 0)
    row = evaluate_pair(service, card_id, variant, grading_analysis.load_all_fees())
    _commit(connection, lambda: save_rows(connection, [(pair, row)]))
    answer = _result(row, self_condition)
    _commit(connection, lambda: connection.execute(
        """
        INSERT INTO grading_check_answers
            (owner_user_id, card_id, variant_key, self_condition, result, net_usd, avoided_usd, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_user_id, card_id, variant_key) DO UPDATE SET
            self_condition = excluded.self_condition, result = excluded.result, net_usd = excluded.net_usd,
            avoided_usd = excluded.avoided_usd, checked_at = excluded.checked_at
        """,
        (owner, card_id, pair.key, self_condition, answer["result"], answer["netUsd"], answer["avoidedUsd"], stamp()),
    ))
    return {"answer": answer, "checks": checks_payload(connection, owner, time_zone)}


def dismiss(connection: sqlite3.Connection, owner: str, card_id: str, variant: str | None) -> None:
    _require_held(connection, owner, card_id, variant)
    _commit(connection, lambda: connection.execute(
        "INSERT OR IGNORE INTO grading_candidate_dismissals (owner_user_id, card_id, variant_key, created_at) "
        "VALUES (?, ?, ?, ?)",
        (owner, card_id, variant_key(variant), stamp()),
    ))


# --- HTTP -------------------------------------------------------------------------------


def _int_param(query: dict[str, list[str]], name: str, default: int, low: int, high: int | None = None) -> int:
    try:
        value = int(query.get(name, [""])[0])
    except ValueError:
        return default
    return max(low, value if high is None else min(value, high))


def _text(value: Any, field: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a string")
    return value.strip()[:200] or None


def is_enabled() -> bool:
    return os.environ.get(ENABLED_ENV, "").strip() == "1"


def handle_http(handler: Any, method: str, parsed: Any) -> bool:
    """The three routes of section 10. True = handled."""
    from http import HTTPStatus  # noqa: PLC0415
    from urllib.parse import parse_qs, unquote  # noqa: PLC0415

    path = parsed.path.rstrip("/")
    is_list = method == "GET" and path == LIST_PATH
    is_dismiss = method == "POST" and path == DISMISS_PATH
    is_answer = method == "POST" and path.startswith(ANSWER_PREFIX) and path.endswith(ANSWER_SUFFIX)
    if not (is_list or is_dismiss or is_answer):
        return False
    if not is_enabled():  # the same 404 as a server without the feature: the app keeps today's button
        handler._write_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
        return True
    identity = handler._require_request_identity()
    if identity is None:
        return True
    if identity.is_anonymous:  # a guest session: same 401 as no sign-in at all
        handler._write_json(HTTPStatus.UNAUTHORIZED, {"error": "Authentication required."})
        return True
    body: Any = None
    if method == "POST":
        body = handler._read_json_body()
        if not isinstance(body, dict):
            handler._write_json(
                getattr(handler, "_json_body_error_status", None) or HTTPStatus.BAD_REQUEST,
                {"error": getattr(handler, "_json_body_error_message", None) or "Invalid JSON body"},
            )
            return True
    service = handler.service
    time_zone = handler._client_timezone()
    result: dict[str, Any] | None = None
    try:
        with service.request_identity_context(identity):
            owner = service._current_owner_user_id()
            if is_list:
                query = parse_qs(parsed.query)
                result = list_view(
                    service, owner, time_zone=time_zone,
                    limit=_int_param(query, "limit", DEFAULT_LIMIT, 1, MAX_LIMIT),
                    offset=_int_param(query, "offset", 0, 0),
                )
            else:
                variant = _text(body.get("variant"), "variant")
                card_id = (
                    unquote(path[len(ANSWER_PREFIX) : -len(ANSWER_SUFFIX)]).strip()
                    if is_answer
                    else _text(body.get("cardId"), "cardId")
                )
                if not card_id:
                    raise ValueError("cardId is required")
                if is_dismiss:
                    dismiss(service.connection, owner, card_id, variant)
                else:
                    condition = body.get("selfCondition")
                    if condition is not None and condition not in SELF_CONDITIONS:
                        raise ValueError("selfCondition must be perfect or flaws")
                    result = answer_check(service, owner, card_id, variant, condition, time_zone=time_zone)
    except CheckRequired:
        handler._write_json(HTTPStatus.CONFLICT, {"error": "Check this card first.", "code": "check_required"})
        return True
    except FileNotFoundError as error:
        handler._write_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
        return True
    except ValueError as error:
        handler._write_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        return True
    except grading_analysis.NoGradingData:
        handler._write_json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "Grading fees are unavailable."})
        return True
    except sqlite3.OperationalError:
        traceback.print_exc()
        handler._write_json(
            HTTPStatus.SERVICE_UNAVAILABLE,
            {"error": "The server is busy right now. Please try again.", "errorType": "ServerBusy", "retryable": True},
        )
        return True
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        handler._write_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Grading candidates failed. Please try again."})
        return True
    if result is None:
        handler._write_no_content()
    else:
        handler._write_json(HTTPStatus.OK, result)
    return True
