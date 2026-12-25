"""Catalog search filters: per-card USD price facets and the filter/sort contract.

Contract: docs/catalog-search-filters-2026-11-25.md.

A card's facets are the current prices its card page shows, all in USD:

- ``main``   — the headline raw price the search tile already shows (the
  service's display pricing summary: TCGCSV main lane, else Scrydex default
  raw, phantom-guarded, FX-converted). One row per non-sealed card, NULL when
  the card has no price, so a condition=all browse still lists unpriced cards.
- ``raw``    — one row per condition (NM/LP/MP/HP/DM) of the card's default
  printing, as the Price Trend raw rows build them (served main printing, the
  phantom guard, the TCGCSV NM overlay and its out-of-scale sibling drop).
- ``graded`` — one row per PSA/CGC/BGS numeric grade, as the Price Trend graded
  rows build their current price (snapshot entry for the base printing).

Non-USD amounts are converted with the cached FX snapshot; an amount that
cannot be converted is dropped (never shown in yen).

STORAGE. Browsing the whole catalog by a per-condition or per-grade price
cannot parse every snapshot blob per request (measured ~5s cold on the local
40k-card DB), so the facets are materialized into a narrow table by a
background job (``refresh_search_price_index``: the ops prewarm hook after the
price sync, plus a rate-limited kick when a filtered search sees a stale
version). Never at startup. Two physical tables alternate (``_a`` / ``_b``):
the job rebuilds the idle one, indexes it, then flips the pointer row, so a
reader never sees a half-built table and no index is ever built on the live one.

Typed queries (bounded candidate pool, <= 900 cards) read the same table by
card id; until the first build lands they compute the facets live.
"""

from __future__ import annotations

import json
import sqlite3
import time
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Callable, Iterable

from catalog_tools import (
    _GAME_ALIASES,
    _graded_contexts_payload,
    _is_raw_phantom_price,
    _normalized_game_key,
    _price_trend_float,
    _raw_context_conditions,
    _raw_context_entry,
    _raw_contexts_payload,
    _resolve_default_raw_context,
    _resolve_graded_context_entry,
    _table_exists,
    _variant_match_key,
    SEALED_SUPERTYPE,
    SUPPORTED_GAMES,
    fx_rate_snapshot_for_pair,
    raw_main_price_source,
    resolve_main_raw_summary_from_row,
    utc_now,
    with_served_main_printing,
    _cell_field,
)
from duplicate_cards import canonical_ids
from fx_rates import convert_price
from price_quality import graded_price_guard
from tcgcsv_adapter import scrydex_variant_label_for_subtype

# 2: junk graded prices dropped (price_quality.graded_price_guard).
# 3: `language` column (the `language=en|ja` filter browses on it).
# 4: a card listed twice is stored once (duplicate_cards.py).
SCHEMA_VERSION = 4

# Card language filter: API code -> the codes a card's `language` maps to.
LANGUAGE_ENGLISH = "en"
LANGUAGE_JAPANESE = "ja"
_LANGUAGE_CODES = {
    "en": LANGUAGE_ENGLISH, "english": LANGUAGE_ENGLISH,
    "ja": LANGUAGE_JAPANESE, "jp": LANGUAGE_JAPANESE, "japanese": LANGUAGE_JAPANESE,
}


def card_language_code(value: Any) -> str:
    """`cards.language` ('English' / 'Japanese') -> 'en' / 'ja'; other
    languages keep their lowercased name, so they never match either filter."""
    text = str(value or "").strip().lower()
    return _LANGUAGE_CODES.get(text, text)


# The same mapping in SQL, for an index table built before the column existed.
_CARD_LANGUAGE_SQL = (
    "CASE LOWER(TRIM(language)) WHEN 'english' THEN 'en' WHEN 'en' THEN 'en' "
    "WHEN 'japanese' THEN 'ja' WHEN 'ja' THEN 'ja' WHEN 'jp' THEN 'ja' ELSE LOWER(TRIM(language)) END"
)

LANE_MAIN = "main"
LANE_RAW = "raw"
LANE_GRADED = "graded"

# Internal condition codes are the snapshot's (DM, not DMG); the API speaks DMG.
RAW_CONDITIONS = ("NM", "LP", "MP", "HP", "DM")
_CONDITION_FROM_API = {"NM": "NM", "LP": "LP", "MP": "MP", "HP": "HP", "DMG": "DM", "DM": "DM"}
_CONDITION_TO_API = {"NM": "NM", "LP": "LP", "MP": "MP", "HP": "HP", "DM": "DMG"}
CONDITION_LABELS = {
    "NM": "NEAR MINT",
    "LP": "LIGHTLY PLAYED",
    "MP": "MODERATELY PLAYED",
    "HP": "HEAVILY PLAYED",
    "DM": "DAMAGED",
}
# Best-pick tie order among equal grades. TAG (and every other grader) is not
# a filter option: entries naming one are ignored at parse time.
GRADERS = ("PSA", "CGC", "BGS")

SORT_RELEVANCE = "relevance"
SORT_PRICE_ASC = "price_asc"
SORT_PRICE_DESC = "price_desc"
SORT_TRENDING = "trending"
SORT_NEWEST = "newest"
SORTS = (SORT_RELEVANCE, SORT_PRICE_ASC, SORT_PRICE_DESC, SORT_TRENDING, SORT_NEWEST)

CONDITION_ALL = "all"
CONDITION_UNGRADED = "ungraded"
CONDITION_GRADED = "graded"

# Mirrors SpotlightScanService._MAIN_CONDITION_SCALE_MARGIN (Rule 2).
MAIN_CONDITION_SCALE_MARGIN = 2.0

TRENDS_TABLE = "market_card_trends"
# sort=trending reads this window of market_analytics' per-card moves.
TRENDS_WINDOW_DAYS = 30
RUNS_TABLE = "card_search_price_runs"
_PHYSICAL_TABLES = ("card_search_prices_a", "card_search_prices_b")
_BUILD_CHUNK = 500


# --- facets ---------------------------------------------------------------------


@dataclass(frozen=True)
class Facet:
    lane: str
    amount_usd: float | None
    condition: str = ""  # internal code (NM..DM) for raw/main
    grader: str = ""
    grade: str = ""
    grade_value: float | None = None

    @property
    def pick_rank(self) -> int:
        """Lower is better: raw NM > LP > MP > HP > DM; graded grade desc, then
        PSA > CGC > BGS."""
        if self.lane == LANE_GRADED:
            grader_index = GRADERS.index(self.grader) if self.grader in GRADERS else len(GRADERS)
            return int(round((10.0 - float(self.grade_value or 0.0)) * 20)) * 10 + grader_index
        if self.condition in RAW_CONDITIONS:
            return RAW_CONDITIONS.index(self.condition)
        return len(RAW_CONDITIONS)

    def display(self) -> dict[str, Any] | None:
        if self.amount_usd is None:
            return None
        if self.lane == LANE_GRADED:
            return {
                "amountUsd": round(float(self.amount_usd), 2),
                "label": f"{self.grader} {self.grade}",
                "kind": "graded",
                "condition": None,
                "grader": self.grader,
                "grade": self.grade,
            }
        condition = self.condition or "NM"
        return {
            "amountUsd": round(float(self.amount_usd), 2),
            "label": CONDITION_LABELS.get(condition, condition),
            "kind": "raw",
            "condition": _CONDITION_TO_API.get(condition, condition),
            "grader": None,
            "grade": None,
        }


def _grade_value(grade: str) -> float | None:
    try:
        value = float(str(grade).strip())
    except (TypeError, ValueError):
        return None
    return value if 0 < value <= 10 else None


class _FxCache:
    """Per-build / per-request cached FX rates (read path: never fetches)."""

    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection
        self._rates: dict[str, Decimal | None] = {}

    def to_usd(self, amount: Any, currency: Any) -> float | None:
        value = _price_trend_float(amount)
        if value is None or value <= 0:
            return None
        code = str(currency or "USD").strip().upper() or "USD"
        if code == "USD":
            return value
        if code not in self._rates:
            snapshot = fx_rate_snapshot_for_pair(self._connection, code, "USD")
            rate = snapshot.get("rate") if isinstance(snapshot, dict) else None
            self._rates[code] = (
                Decimal(str(rate)) if isinstance(rate, (int, float)) and not isinstance(rate, bool) else None
            )
        rate = self._rates[code]
        if rate is None:
            return None
        return convert_price(value, rate=rate)


def _main_condition_overlay(row: Any) -> dict[str, dict[str, Any]] | None:
    """Same map as SpotlightScanService._raw_main_condition_overlay, from a row."""
    summary = resolve_main_raw_summary_from_row(row)
    if summary is None:
        return None
    printings: dict[str, dict[str, Any]] = {}
    try:
        parsed = json.loads(_cell_field(row, "main_raw_printings_json") or "{}")
    except (TypeError, ValueError):
        parsed = {}
    if isinstance(parsed, dict):
        for label, entry in parsed.items():
            key = _variant_match_key(label)
            if key and isinstance(entry, dict) and entry.get("market") is not None:
                printings[key] = entry
    label = scrydex_variant_label_for_subtype(_cell_field(row, "main_raw_variant"))
    if label:
        printings.setdefault(_variant_match_key(label), summary)
    return printings or None


def raw_and_graded_facets(connection: sqlite3.Connection, row: Any, fx: _FxCache) -> list[Facet]:
    """The Price Trend's current raw-condition and graded prices for one
    snapshot row, in USD. History points are not read (current prices only)."""
    facets: list[Facet] = []
    raw = with_served_main_printing(row, _raw_contexts_payload(row["raw_contexts_json"]))
    graded = _graded_contexts_payload(row["graded_contexts_json"])

    if not _is_raw_phantom_price(connection, raw, graded):
        variant, _, _ = _resolve_default_raw_context(raw)
        if variant:
            overlay = _main_condition_overlay(row)
            printing = overlay.get(_variant_match_key(variant)) if overlay else None
            main_market = _price_trend_float(printing.get("market")) if printing else None
            for code in _raw_context_conditions(raw, variant):
                if code not in RAW_CONDITIONS:
                    continue
                entry = _raw_context_entry(raw, variant=variant, condition=code)
                if not isinstance(entry, dict):
                    continue
                usd = fx.to_usd(entry.get("market"), entry.get("currencyCode"))
                if printing is not None:
                    if code == "NM":
                        usd = main_market if main_market and main_market > 0 else None  # Rule 1
                    elif usd is not None and main_market and main_market > 0 and usd > MAIN_CONDITION_SCALE_MARGIN * main_market:
                        continue  # Rule 2
                if usd is not None and usd > 0:
                    facets.append(Facet(LANE_RAW, usd, condition=code))

    graders = graded.get("graders") if isinstance(graded.get("graders"), dict) else {}
    guard = graded_price_guard(graded, variant=None, to_usd=fx.to_usd)
    for grader in GRADERS:
        grade_map = graders.get(grader)
        if not isinstance(grade_map, dict):
            continue
        for grade_key in grade_map:
            value = _grade_value(grade_key)
            if value is None:
                continue
            if guard.is_rejected(grader, grade_key):
                continue
            entry = _resolve_graded_context_entry(graded, grader=grader, grade=grade_key, variant=None)
            if not isinstance(entry, dict):
                continue
            usd = fx.to_usd(entry.get("market"), entry.get("currencyCode"))
            if usd is not None:
                facets.append(Facet(LANE_GRADED, usd, grader=grader, grade=str(grade_key).strip(), grade_value=value))
    return facets


def main_facet_from_pricing(pricing: dict[str, Any] | None) -> Facet:
    """The tile's existing ``pricing`` summary as a facet (USD only)."""
    if not isinstance(pricing, dict):
        return Facet(LANE_MAIN, None, condition="NM")
    condition = _CONDITION_FROM_API.get(str(pricing.get("condition") or "NM").strip().upper(), "NM")
    amount = None
    if str(pricing.get("currencyCode") or "").upper() == "USD":
        amount = _price_trend_float(pricing.get("market"))
        if amount is not None and amount <= 0:
            amount = None
    return Facet(LANE_MAIN, amount, condition=condition)


_SNAPSHOT_COLUMNS = (
    "card_id, raw_contexts_json, graded_contexts_json, main_raw_market_price, main_raw_low_price, "
    "main_raw_mid_price, main_raw_high_price, main_raw_direct_low_price, main_raw_variant, "
    "main_raw_updated_at, main_raw_printings_json"
)


def compute_facets(
    connection: sqlite3.Connection,
    card_ids: list[str],
    *,
    main_pricing: Callable[[str], dict[str, Any] | None],
    fx: _FxCache | None = None,
) -> dict[str, list[Facet]]:
    """Live facets for ``card_ids`` (bounded callers only: typed-query pools and
    the index build's chunks)."""
    fx = fx or _FxCache(connection)
    out: dict[str, list[Facet]] = {card_id: [] for card_id in card_ids}
    if not card_ids:
        return out
    rows: dict[str, Any] = {}
    if _table_exists(connection, "card_price_snapshots"):
        placeholders = ",".join("?" for _ in card_ids)
        for row in connection.execute(
            f"SELECT {_SNAPSHOT_COLUMNS} FROM card_price_snapshots WHERE card_id IN ({placeholders})",
            card_ids,
        ):
            rows[str(row["card_id"])] = row
    for card_id in card_ids:
        facets = [main_facet_from_pricing(main_pricing(card_id) if card_id in rows else None)]
        row = rows.get(card_id)
        if row is not None:
            facets.extend(raw_and_graded_facets(connection, row, fx))
        out[card_id] = facets
    return out


# --- filters ----------------------------------------------------------------------


@dataclass(frozen=True)
class GradeSelector:
    grader: str
    grade_value: float
    or_lower: bool = False

    def matches(self, facet: Facet) -> bool:
        if facet.lane != LANE_GRADED or facet.grader != self.grader or facet.grade_value is None:
            return False
        if self.or_lower:
            return facet.grade_value <= self.grade_value + 1e-9
        return abs(facet.grade_value - self.grade_value) < 1e-9


class FilterError(ValueError):
    """A malformed filter value (HTTP 400)."""


@dataclass(frozen=True)
class SearchFilters:
    games: tuple[str, ...] | None = None
    sort: str = SORT_RELEVANCE
    price_min: float | None = None
    price_max: float | None = None
    condition: str = CONDITION_ALL
    conditions: tuple[str, ...] = ()
    conditions_given: bool = False
    grades: tuple[GradeSelector, ...] = ()
    grades_given: bool = False
    # 'en' / 'ja'; None = every language.
    language: str | None = None

    @property
    def active(self) -> bool:
        """False = the request is exactly a pre-filter request (today's path)."""
        return bool(
            self.games is not None
            or self.sort != SORT_RELEVANCE
            or self.price_min is not None
            or self.price_max is not None
            or self.condition != CONDITION_ALL
            or self.language is not None
        )

    def language_matches(self, card: dict[str, Any]) -> bool:
        return self.language is None or card_language_code(card.get("language")) == self.language

    @property
    def lane(self) -> str:
        return {CONDITION_UNGRADED: LANE_RAW, CONDITION_GRADED: LANE_GRADED}.get(self.condition, LANE_MAIN)

    def selected_conditions(self) -> tuple[str, ...]:
        return self.conditions if self.conditions_given else RAW_CONDITIONS

    def facet_selected(self, facet: Facet) -> bool:
        if facet.lane != self.lane:
            return False
        if self.lane == LANE_RAW:
            return facet.condition in self.selected_conditions()
        if self.lane == LANE_GRADED:
            if not self.grades_given:
                return facet.grader in GRADERS
            return any(selector.matches(facet) for selector in self.grades)
        return True

    def pick(self, facets: Iterable[Facet]) -> Facet | None:
        """The card's displayed facet, or None when the card is excluded."""
        candidates = [facet for facet in facets if self.facet_selected(facet)]
        if self.lane == LANE_MAIN:
            main = candidates[0] if candidates else Facet(LANE_MAIN, None, condition="NM")
            return main if self.in_range(main.amount_usd) else None
        priced = [facet for facet in candidates if facet.amount_usd is not None]
        if not priced:
            return None
        best = min(priced, key=lambda facet: facet.pick_rank)
        return best if self.in_range(best.amount_usd) else None

    def in_range(self, amount: float | None) -> bool:
        if self.price_min is None and self.price_max is None:
            return True
        if amount is None:
            return False
        if self.price_min is not None and amount < self.price_min - 1e-9:
            return False
        if self.price_max is not None and amount > self.price_max + 1e-9:
            return False
        return True


def _first(params: dict[str, list[str]], name: str) -> str:
    values = params.get(name)
    return str(values[0]).strip() if values else ""


def _price_param(params: dict[str, list[str]], name: str) -> float | None:
    raw = _first(params, name)
    if not raw:
        return None
    try:
        value = float(raw)
    except ValueError as error:
        raise FilterError(f"{name} must be a number") from error
    if value != value or value < 0:  # NaN / negative
        raise FilterError(f"{name} must be a non-negative number")
    return value


def _split(raw: str) -> list[str]:
    return [part.strip() for part in raw.split(",") if part.strip()]


def parse_games(raw: str) -> tuple[str, ...] | None:
    """Comma list -> ordered unique supported game ids; ``all`` = every game.
    Unknown names are dropped; None when nothing usable was given."""
    if not raw:
        return None
    games: list[str] = []
    for part in _split(raw):
        if part.lower() == "all":
            return tuple(SUPPORTED_GAMES)
        game = _GAME_ALIASES.get(_normalized_game_key(part))
        if game and game not in games:
            games.append(game)
    return tuple(games) or None


def parse_search_filters(params: dict[str, list[str]]) -> SearchFilters:
    """Query params -> filters. Unknown sort/condition values fall back to the
    defaults (like ``rarityBucket``); malformed prices raise FilterError.
    Unknown condition codes and grade pairs (TAG:10, ACE:9, PSA:abc) are
    IGNORED; when every entry of a given list is unusable the selection is
    empty, so nothing matches (asking for TAG 10 never widens to every grade)."""
    sort = _first(params, "sort").lower() or SORT_RELEVANCE
    if sort not in SORTS:
        sort = SORT_RELEVANCE
    condition = _first(params, "condition").lower() or CONDITION_ALL
    if condition not in (CONDITION_ALL, CONDITION_UNGRADED, CONDITION_GRADED):
        condition = CONDITION_ALL

    conditions_raw = _first(params, "conditions")
    conditions: list[str] = []
    for part in _split(conditions_raw):
        code = _CONDITION_FROM_API.get(part.upper())
        if code and code not in conditions:
            conditions.append(code)

    grades_raw = _first(params, "grades")
    grades: list[GradeSelector] = []
    for part in _split(grades_raw):
        grader, _, grade = part.partition(":")
        grader = grader.strip().upper()
        grade = grade.strip()
        if grader not in GRADERS or not grade:
            continue
        or_lower = grade.endswith("-")
        value = _grade_value(grade[:-1] if or_lower else grade)
        if value is None:
            continue
        selector = GradeSelector(grader, value, or_lower)
        if selector not in grades:
            grades.append(selector)

    # Unknown languages fall back to every language (like an unknown sort).
    language = _LANGUAGE_CODES.get(_first(params, "language").lower())

    price_min = _price_param(params, "priceMin")
    price_max = _price_param(params, "priceMax")
    if price_min is not None and price_max is not None and price_min > price_max:
        raise FilterError("priceMin must not exceed priceMax")

    return SearchFilters(
        games=parse_games(_first(params, "games")),
        sort=sort,
        price_min=price_min,
        price_max=price_max,
        condition=condition,
        conditions=tuple(conditions),
        conditions_given=bool(conditions_raw),
        grades=tuple(grades),
        grades_given=bool(grades_raw),
        language=language,
    )


# --- stored index -------------------------------------------------------------------


def _ensure_runs(connection: sqlite3.Connection) -> None:
    connection.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {RUNS_TABLE} (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            live_table TEXT NOT NULL,
            version TEXT NOT NULL,
            computed_at TEXT NOT NULL,
            elapsed_ms REAL NOT NULL,
            cards INTEGER NOT NULL,
            rows INTEGER NOT NULL
        )
        """
    )


def stored_run(connection: sqlite3.Connection) -> dict[str, Any] | None:
    if not _table_exists(connection, RUNS_TABLE):
        return None
    row = connection.execute(
        f"SELECT live_table, version, computed_at, elapsed_ms, cards, rows FROM {RUNS_TABLE} WHERE id = 1"
    ).fetchone()
    if row is None or row[0] not in _PHYSICAL_TABLES or not _table_exists(connection, row[0]):
        return None
    return {
        "table": row[0], "version": row[1], "computedAt": row[2], "elapsedMs": row[3],
        "cards": row[4], "rows": row[5],
    }


def version_token(connection: sqlite3.Connection) -> str:
    """Newest price date + pricing sync generation (the Top Trends token), the
    FX snapshot, the main-lane source flag and this schema."""
    from market_movers import market_movers_version_token

    prices = market_movers_version_token(connection, window_days=0) or "none"
    fx = "none"
    if _table_exists(connection, "fx_rate_snapshots"):
        row = connection.execute("SELECT MAX(updated_at) FROM fx_rate_snapshots").fetchone()
        fx = str(row[0]) if row is not None and row[0] else "none"
    return f"{prices}|fx:{fx}|main:{raw_main_price_source()}|schema:{SCHEMA_VERSION}"


def _create_physical(connection: sqlite3.Connection, table: str) -> None:
    connection.execute(f"DROP TABLE IF EXISTS {table}")
    connection.execute(
        f"""
        CREATE TABLE {table} (
            card_id TEXT NOT NULL,
            lane TEXT NOT NULL,
            condition TEXT NOT NULL DEFAULT '',
            grader TEXT NOT NULL DEFAULT '',
            grade TEXT NOT NULL DEFAULT '',
            grade_value REAL,
            pick_rank INTEGER NOT NULL,
            amount_usd REAL,
            game TEXT NOT NULL,
            release_date TEXT,
            rarity TEXT,
            language TEXT,
            PRIMARY KEY (card_id, lane, condition, grader, grade)
        ) WITHOUT ROWID
        """
    )


def _index_physical(connection: sqlite3.Connection, table: str) -> None:
    # Browse: one lane of one game, grouped by card (best pick per card).
    connection.execute(
        f"CREATE INDEX IF NOT EXISTS idx_{table}_browse ON {table}"
        "(lane, game, card_id, pick_rank, amount_usd, condition, grader, grade_value, grade, release_date, rarity, language)"
    )


def _normalized_release_date(value: Any) -> str | None:
    text = str(value or "").strip().replace("/", "-")
    return text or None


def build_search_price_index(
    connection: sqlite3.Connection,
    *,
    main_pricing: Callable[[str], dict[str, Any] | None],
    version: str | None = None,
) -> dict[str, Any]:
    """Rebuild the idle physical table from scratch, index it, flip the pointer.
    Background/ops job only (never startup, never a request thread)."""
    started = time.perf_counter()
    _ensure_runs(connection)
    connection.commit()
    run = stored_run(connection)
    live = run["table"] if run else None
    target = _PHYSICAL_TABLES[1] if live == _PHYSICAL_TABLES[0] else _PHYSICAL_TABLES[0]
    version = version or version_token(connection)
    _create_physical(connection, target)
    connection.commit()

    cards = connection.execute(
        "SELECT id, game, rarity, set_release_date, language FROM cards WHERE supertype IS NOT ?",
        (SEALED_SUPERTYPE,),
    ).fetchall()
    # Browses page this table in SQL, so TCGplayer-only copies of a Scrydex card are left out here.
    duplicates = canonical_ids(connection, (row[0] for row in cards))
    cards = [row for row in cards if str(row[0]) not in duplicates]
    fx = _FxCache(connection)
    total_rows = 0
    insert_sql = (
        f"INSERT OR REPLACE INTO {target} (card_id, lane, condition, grader, grade, grade_value, pick_rank, "
        "amount_usd, game, release_date, rarity, language) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    for start in range(0, len(cards), _BUILD_CHUNK):
        chunk = cards[start : start + _BUILD_CHUNK]
        ids = [str(row[0]) for row in chunk]
        facets_by_id = compute_facets(connection, ids, main_pricing=main_pricing, fx=fx)
        batch: list[tuple[Any, ...]] = []
        for row in chunk:
            card_id = str(row[0])
            meta = (str(row[1] or "pokemon"), _normalized_release_date(row[3]), row[2], card_language_code(row[4]))
            for facet in facets_by_id.get(card_id, []):
                batch.append(
                    (
                        card_id, facet.lane, facet.condition if facet.lane != LANE_GRADED else "",
                        facet.grader, facet.grade, facet.grade_value, facet.pick_rank,
                        facet.amount_usd, *meta,
                    )
                )
        connection.executemany(insert_sql, batch)
        connection.commit()  # short write transactions: never hold the lock for the whole build
        total_rows += len(batch)

    _index_physical(connection, target)
    connection.execute("ANALYZE " + target)
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    connection.execute(
        f"INSERT INTO {RUNS_TABLE} (id, live_table, version, computed_at, elapsed_ms, cards, rows) "
        "VALUES (1, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET live_table = excluded.live_table, "
        "version = excluded.version, computed_at = excluded.computed_at, elapsed_ms = excluded.elapsed_ms, "
        "cards = excluded.cards, rows = excluded.rows",
        (target, version, utc_now(), round(elapsed_ms, 1), len(cards), total_rows),
    )
    connection.commit()
    return {"table": target, "version": version, "cards": len(cards), "rows": total_rows, "elapsedMs": round(elapsed_ms, 1)}


def refresh_search_price_index(
    connection: sqlite3.Connection,
    *,
    main_pricing: Callable[[str], dict[str, Any] | None],
    force: bool = False,
) -> dict[str, Any]:
    """Rebuild when the inputs' version changed; cheap no-op otherwise."""
    version = version_token(connection)
    run = stored_run(connection)
    if not force and run is not None and run["version"] == version:
        return {"version": version, "skipped": True}
    return build_search_price_index(connection, main_pricing=main_pricing, version=version)


def _row_facet(row: Any) -> Facet:
    return Facet(
        str(row["lane"]),
        float(row["amount_usd"]) if row["amount_usd"] is not None else None,
        condition=str(row["condition"] or ""),
        grader=str(row["grader"] or ""),
        grade=str(row["grade"] or ""),
        grade_value=float(row["grade_value"]) if row["grade_value"] is not None else None,
    )


def stored_facets(connection: sqlite3.Connection, table: str, card_ids: list[str], lane: str) -> dict[str, list[Facet]]:
    """Stored facets of one lane for a bounded id list (primary-key lookups)."""
    out: dict[str, list[Facet]] = {}
    for start in range(0, len(card_ids), 500):
        chunk = card_ids[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for row in connection.execute(
            f"SELECT card_id, lane, condition, grader, grade, grade_value, amount_usd FROM {table} "
            f"WHERE card_id IN ({placeholders}) AND lane = ?",
            (*chunk, lane),
        ):
            out.setdefault(str(row["card_id"]), []).append(_row_facet(row))
    return out


def trend_changes(connection: sqlite3.Connection, card_ids: list[str]) -> dict[str, float]:
    """30-day % change per card from the Market Analytics job (cardsRising data)."""
    out: dict[str, float] = {}
    if not card_ids or not _table_exists(connection, TRENDS_TABLE):
        return out
    for start in range(0, len(card_ids), 500):
        chunk = card_ids[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for row in connection.execute(
            f"SELECT card_id, change_pct FROM {TRENDS_TABLE} WHERE window_days = ? AND card_id IN ({placeholders})",
            (TRENDS_WINDOW_DAYS, *chunk),
        ):
            out[str(row[0])] = float(row[1])
    return out


@dataclass
class BrowseHit:
    card_id: str
    facet: Facet


def _grade_clause(filters: SearchFilters) -> tuple[str, list[Any]]:
    if not filters.grades_given:
        return f"grader IN ({','.join('?' for _ in GRADERS)})", list(GRADERS)
    if not filters.grades:
        return "0", []
    parts: list[str] = []
    params: list[Any] = []
    for selector in filters.grades:
        operator = "<=" if selector.or_lower else "="
        parts.append(f"(grader = ? AND grade_value {operator} ?)")
        params.extend([selector.grader, selector.grade_value])
    return "(" + " OR ".join(parts) + ")", params


def _has_column(connection: sqlite3.Connection, table: str, column: str) -> bool:
    return any(row[1] == column for row in connection.execute(f"PRAGMA table_info({table})"))


def browse(
    connection: sqlite3.Connection,
    table: str,
    filters: SearchFilters,
    *,
    games: tuple[str, ...],
    rarity_labels: list[str] | None,
    rarity_include_null: bool,
    limit: int,
    offset: int,
) -> list[BrowseHit]:
    """An empty-query filtered browse, paged in SQL. Returns up to ``limit``
    hits starting at ``offset`` (callers ask for one extra to detect hasMore)."""
    lane = filters.lane
    where = ["lane = ?", f"game IN ({','.join('?' for _ in games)})"]
    params: list[Any] = [lane, *games]
    if lane == LANE_RAW:
        selected = filters.selected_conditions()
        if not selected:
            return []
        where.append(f"condition IN ({','.join('?' for _ in selected)})")
        params.extend(selected)
    elif lane == LANE_GRADED:
        clause, clause_params = _grade_clause(filters)
        where.append(clause)
        params.extend(clause_params)
    if rarity_labels is not None:
        rarity_parts: list[str] = []
        if rarity_labels:
            rarity_parts.append(f"rarity IN ({','.join('?' for _ in rarity_labels)})")
            params.extend(rarity_labels)
        if rarity_include_null:
            rarity_parts.append("rarity IS NULL")
        if not rarity_parts:
            return []
        where.append("(" + " OR ".join(rarity_parts) + ")")
    if filters.language is not None:
        if _has_column(connection, table, "language"):
            where.append("language = ?")
        else:
            # A table built before SCHEMA_VERSION 3 (its rebuild is already
            # kicked as stale): ask `cards` instead of failing the request.
            where.append(f"card_id IN (SELECT id FROM cards WHERE {_CARD_LANGUAGE_SQL} = ?)")
        params.append(filters.language)

    columns = "card_id, lane, condition, grader, grade, grade_value, amount_usd, release_date"
    if lane == LANE_MAIN:
        inner = f"SELECT {columns} FROM {table} WHERE {' AND '.join(where)}"
    else:
        # SQLite bare-column rule: with MIN(), the other columns come from the
        # row holding the minimum — the card's best pick among the selection.
        inner = (
            f"SELECT {columns}, MIN(pick_rank) AS best_rank FROM {table} "
            f"WHERE {' AND '.join(where)} GROUP BY card_id"
        )
    outer_where: list[str] = []
    if filters.price_min is not None:
        outer_where.append("p.amount_usd >= ?")
        params.append(filters.price_min - 1e-9)
    if filters.price_max is not None:
        outer_where.append("p.amount_usd <= ?")
        params.append(filters.price_max + 1e-9)

    price_order = {
        SORT_PRICE_ASC: "p.amount_usd IS NULL, p.amount_usd ASC",
    }.get(filters.sort, "p.amount_usd IS NULL, p.amount_usd DESC")
    join = ""
    if filters.sort == SORT_TRENDING and _table_exists(connection, TRENDS_TABLE):
        join = f" LEFT JOIN {TRENDS_TABLE} t ON t.card_id = p.card_id AND t.window_days = {TRENDS_WINDOW_DAYS}"
        order = f"t.change_pct IS NULL, t.change_pct DESC, {price_order}, p.card_id"
    elif filters.sort == SORT_NEWEST:
        order = f"p.release_date IS NULL, p.release_date DESC, {price_order}, p.card_id"
    else:
        order = f"{price_order}, p.card_id"
    sql = (
        f"SELECT p.card_id, p.lane, p.condition, p.grader, p.grade, p.grade_value, p.amount_usd "
        f"FROM ({inner}) p{join}"
        + (f" WHERE {' AND '.join(outer_where)}" if outer_where else "")
        + f" ORDER BY {order} LIMIT ? OFFSET ?"
    )
    params.extend([int(limit), int(offset)])
    return [BrowseHit(str(row["card_id"]), _row_facet(row)) for row in connection.execute(sql, params)]


@dataclass
class _Ranked:
    card: dict[str, Any]
    facet: Facet
    order: int = 0
    extra: dict[str, Any] = field(default_factory=dict)


def sort_ranked(
    items: list[_Ranked],
    sort: str,
    *,
    trends: dict[str, float] | None = None,
) -> list[_Ranked]:
    """Order a typed-query pool. ``items`` arrive in relevance order; every
    sort is stable so relevance breaks its ties."""
    for index, item in enumerate(items):
        item.order = index

    def amount(item: _Ranked) -> float | None:
        return item.facet.amount_usd

    if sort == SORT_PRICE_ASC:
        return sorted(items, key=lambda i: (amount(i) is None, amount(i) or 0.0, i.order))
    if sort == SORT_PRICE_DESC:
        return sorted(items, key=lambda i: (amount(i) is None, -(amount(i) or 0.0), i.order))
    if sort == SORT_TRENDING:
        trends = trends or {}

        def trend_key(item: _Ranked) -> tuple[Any, ...]:
            change = trends.get(str(item.card.get("id") or ""))
            return (change is None, -(change or 0.0), item.order)

        return sorted(items, key=trend_key)
    if sort == SORT_NEWEST:
        def newest_key(item: _Ranked) -> tuple[Any, ...]:
            date = _normalized_release_date(item.card.get("releaseDate") or item.card.get("setReleaseDate"))
            # Descending on an ISO date string: invert via a sort on the negated ordinal.
            return (date is None, _date_rank(date), item.order)

        return sorted(items, key=newest_key)
    return items


def _date_rank(date: str | None) -> tuple[int, ...]:
    if not date:
        return (0,)
    digits = [int(part) if part.isdigit() else 0 for part in date.split("-")[:3]]
    while len(digits) < 3:
        digits.append(0)
    return tuple(-value for value in digits)
