"""Market Analytics tab: one precomputed payload per (game, window).

Definitions live in docs/market-analytics-2026-11-23.md. Split like
``price_lows``: ``compute_market_analytics`` is the daily job (after the price
sync, on the ops prewarm hook, right after ``price_lows``), the request path
only reads ``market_analytics`` / ``market_analytics_sets`` and adds the
caller's own fields (``you``, ``grading[].owned``).

Prices follow the Top Trends / price_lows guardrails (``market_movers``): one
USD source per card (TCGplayer main lane, else Scrydex default-raw for
non-Japanese USD rows; never yen), the same printing at both ends, and
``price_quality`` (stale / raw-above-own-PSA-10) withholds a card everywhere.
Market-wide lists also apply the collectibility filter (``mcp_server.tools``).

Owner rule: never reveal how much price history exists. Payloads carry a
``windowLabel`` ("past 30 days", or "recently" when the store's history does
not cover the window) and no coverage fields.
"""

from __future__ import annotations

import argparse
import json
import re
import unicodedata
import os
import sqlite3
import sys
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from types import SimpleNamespace

import market_index
import meta_pulse
import price_lows
import price_quality
from catalog_tools import (
    GAMES,
    SEALED_SUPERTYPE,
    SUPPORTED_GAMES,
    _normalized_variant_label,
    _table_columns,
    _table_exists,
    _variant_match_key,
    connect,
    pricing_provider,
    utc_now,
)
from duplicate_cards import canonical_ids
from market_movers import (
    MAX_STEP_MULTIPLE,
    MIN_DISTINCT_PRICES,
    NOW_TOLERANCE_DAYS,
    SOURCE_DEFAULT_RAW,
    SOURCE_MAIN_RAW,
    _DailyRow,
    _as_float,
    _is_japanese,
    _latest_rows_per_card,
    _usd_pair,
    has_outlier_step,
)
# mcp_server imports server (circular at server import time): its helpers are
# imported inside the functions that use them. These mirror
# mcp_server.assistant.compact (window phrases) and mcp_server.tools
# (COLLECTIBLE_MIN_PRICE_USD); test_market_analytics pins them equal.
WINDOW_PHRASES = {7: "past week", 30: "past 30 days", 90: "past 90 days", 365: "past year"}
NEUTRAL_WINDOW = "recently"
COLLECTIBLE_MIN_PRICE_USD = 10.0

WINDOWS = {"7d": 7, "30d": 30, "90d": 90, "1y": 365}
# "then" = the newest row within this many days before the window start.
THEN_TOLERANCE_DAYS = {7: 2, 30: 7, 90: 14, 365: 30}
# The store's history must start within this slack of the window start for
# the window's own name; otherwise the label is "recently".
COVERED_SLACK_DAYS = {7: 2, 30: 7, 90: 7, 365: 30}

INDEX_SIZE = 200  # market index basket: the game's top-N priced singles
INDEX_CANDIDATES = 300  # series-guard walk for the basket
LIQUID_MIN_USD = COLLECTIBLE_MIN_PRICE_USD  # breadth set + market-wide lists
BREADTH_FLAT_PCT = 1.0  # |change| under this is flat
# A then->now pair moving more than this multiple is a data glitch, not a move.
MAX_PAIR_MULTIPLE = MAX_STEP_MULTIPLE
HEATMAP_SETS = 40
SET_TOP_CARDS = 40
SPARK_POINTS = 30

BARGAIN_RANGE_DAYS = 90
BARGAIN_MAX_PERCENTILE = 20.0
BARGAIN_MIN_SPREAD_PCT = 15.0  # (high - low) / high: a flat card has no "bottom"
BARGAIN_MIN_DAYS_COVERED = 30
BARGAIN_SET_MIN_CHANGE_PCT = -meta_pulse.SET_MIN_CHANGE_PCT  # set basket flat (inside +-3%) or rising
BARGAIN_COUNT = 12
BARGAIN_CANDIDATES = 200

BREAKOUT_COUNT = 10
BREAKOUT_HIGHS_WINDOW = 90  # price_highs window table read

SETS_EACH = 20  # setsRising / setsFalling (the app shows 5, "Show more" to 20)
CARD_MOVERS_EACH = 20  # cardsRising / cardsFalling
# Per-card moves for every window (the card-mover guardrails), keyed
# (card_id, window_days): catalog search sort=trending reads the 30-day rows,
# smart-search change sorts read the asked window.
TRENDS_WINDOW_DAYS = 30
CARD_TRENDS_TABLE = "market_card_trends"
MOVERS_MIN_PRICE_USD = 5.0  # both ends of the window: keeps penny-card % swings out
GRADING_COUNT = 10
GRADING_FEE_ENV = "MARKET_GRADING_FEE_USD"
DEFAULT_GRADING_FEE_USD = 30.0

STALE_REFRESH_MIN_INTERVAL_S = 900.0
# Bump when the stored payload's shape changes: the next read recomputes.
# 3: the run also writes market_card_trends (catalog search sort=trending).
# 4: setsRising/setsFalling up to 20; market_card_trends holds every window.
# 5: setsRising/setsFalling carry full-set value/change + spark; trends carry source/variant.
# 6: set tiles fall back to the Scrydex logo for sets missing from expansions.
# 7: a card listed twice counts once (duplicate_cards.py).
PAYLOAD_SCHEMA = 7

# Card-page price position.
POSITION_WINDOWS = (365, 90, 30)
POSITION_MIN_SPAN_DAYS = 14
POSITION_CONDITIONS = {"NM": "NM", "LP": "LP", "MP": "MP", "HP": "HP", "DMG": "DM", "DM": "DM"}


def grading_fee_usd() -> float:
    raw = str(os.environ.get(GRADING_FEE_ENV) or "").strip()
    try:
        value = float(raw) if raw else DEFAULT_GRADING_FEE_USD
    except ValueError:
        return DEFAULT_GRADING_FEE_USD
    return value if value >= 0 else DEFAULT_GRADING_FEE_USD


def window_label(window_days: int, *, history_start: str | None, ref_date: date) -> str:
    """The window's honest name, or "recently" when stored history starts after it."""
    if not history_start:
        return NEUTRAL_WINDOW
    start = ref_date - timedelta(days=window_days)
    covered = date.fromisoformat(history_start[:10]) <= start + timedelta(days=COVERED_SLACK_DAYS.get(window_days, 7))
    return WINDOW_PHRASES.get(window_days, NEUTRAL_WINDOW) if covered else NEUTRAL_WINDOW


def _pct(now: float, then: float) -> float:
    return (now - then) / then * 100.0


def _round(value: float | None, digits: int = 2) -> float | None:
    return None if value is None else round(float(value), digits)


def downsample(points: list[Any], target: int = SPARK_POINTS) -> list[Any]:
    count = len(points)
    if count <= target:
        return list(points)
    return [points[i] for i in sorted({round(i * (count - 1) / (target - 1)) for i in range(target)})]


# --- schema / version ----------------------------------------------------------


def ensure_schema(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS market_analytics (
            game TEXT NOT NULL,
            window_days INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            PRIMARY KEY (game, window_days)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS market_analytics_sets (
            game TEXT NOT NULL,
            window_days INTEGER NOT NULL,
            set_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            PRIMARY KEY (game, window_days, set_id)
        )
        """
    )
    _ensure_card_trends_schema(connection)
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS market_analytics_runs (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            version TEXT NOT NULL,
            as_of_date TEXT,
            computed_at TEXT NOT NULL,
            elapsed_ms REAL NOT NULL
        )
        """
    )


def _ensure_card_trends_schema(connection: sqlite3.Connection) -> None:
    """Derived table: an older shape (keyed only by card_id, or without the
    priced source / printing) is dropped and rebuilt; the next analytics run
    refills it."""
    if _table_exists(connection, CARD_TRENDS_TABLE):
        info = list(connection.execute(f"PRAGMA table_info({CARD_TRENDS_TABLE})"))
        pk = [row[1] for row in sorted((r for r in info if r[5]), key=lambda r: r[5])]
        if pk != ["card_id", "window_days"] or not {"source", "variant"} <= {r[1] for r in info}:
            connection.execute(f"DROP TABLE {CARD_TRENDS_TABLE}")
    connection.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {CARD_TRENDS_TABLE} (
            card_id TEXT NOT NULL,
            window_days INTEGER NOT NULL,
            game TEXT NOT NULL,
            change_pct REAL NOT NULL,
            price_usd REAL NOT NULL,
            then_price_usd REAL NOT NULL,
            source TEXT,
            variant TEXT,
            PRIMARY KEY (card_id, window_days)
        )
        """
    )
    # Small (guardrail-passing singles x 4 windows): rankings read one window.
    connection.execute(
        f"CREATE INDEX IF NOT EXISTS idx_{CARD_TRENDS_TABLE}_window "
        f"ON {CARD_TRENDS_TABLE} (window_days, change_pct)"
    )


def version_token(connection: sqlite3.Connection) -> str | None:
    """Prices (newest date + sync generation), the new-highs run, the Market
    Watch run and the fee: everything the stored payloads depend on."""
    prices = price_lows.price_lows_version_token(connection)
    if prices is None:
        return None
    highs = price_lows.stored_version(connection, BREAKOUT_HIGHS_WINDOW, table="price_highs_runs")
    meta = meta_pulse.meta_pulse_version_token(connection)
    index = market_index.version_token(connection)
    return (
        f"{prices}|highs:{highs}|meta:{meta}|idx:{index}|fee:{grading_fee_usd():g}"
        f"|q:{price_quality.PRICE_STALE_DAYS}|schema:{PAYLOAD_SCHEMA}"
    )


def stored_run(connection: sqlite3.Connection) -> dict[str, Any] | None:
    if not _table_exists(connection, "market_analytics_runs"):
        return None
    row = connection.execute(
        "SELECT version, as_of_date, computed_at, elapsed_ms FROM market_analytics_runs WHERE id = 1"
    ).fetchone()
    if row is None:
        return None
    return {"version": row[0], "asOf": row[1], "computedAt": row[2], "elapsedMs": row[3]}


# --- inputs --------------------------------------------------------------------


@dataclass(frozen=True)
class _Card:
    card_id: str
    game: str
    name: str
    set_id: str | None
    set_name: str | None
    number: str | None
    rarity: str | None
    supertype: str | None
    image_url: str | None
    language: str | None

    @property
    def sealed(self) -> bool:
        return self.supertype == SEALED_SUPERTYPE

    @property
    def japanese(self) -> bool:
        return _is_japanese(self.card_id, self.language)

    def collectible(self) -> bool:
        card = {
            "supertype": self.supertype, "rarity": self.rarity, "game": self.game,
            "imageSmallURL": self.image_url,
        }
        from mcp_server.tools import has_card_image, is_low_interest_card

        return has_card_image(card) and not is_low_interest_card(card)


@dataclass
class _Priced:
    card: _Card
    source: str
    variant: str | None
    price: float
    now_date: str
    # window_days -> then price (same source / printing), when paired and sane
    then: dict[int, float]

    def change(self, window_days: int) -> float | None:
        then = self.then.get(window_days)
        return None if then is None else _pct(self.price, then)


def _load_cards(
    connection: sqlite3.Connection, card_ids: list[str] | None = None, *, set_id: str | None = None
) -> dict[str, _Card]:
    game_col = "game" if "game" in _table_columns(connection, "cards") else "'pokemon'"
    sql = (
        f"SELECT id, {game_col}, name, set_id, set_name, number, rarity, supertype, "
        "COALESCE(NULLIF(image_small_url, ''), image_url), language FROM cards"
    )
    params: list[str] = []
    if card_ids is not None:
        sql += f" WHERE id IN ({','.join('?' for _ in card_ids)})"
        params = list(card_ids)
    elif set_id is not None:
        sql += " WHERE set_id = ?"
        params = [set_id]
    out: dict[str, _Card] = {}
    for row in connection.execute(sql, params):
        out[str(row[0])] = _Card(
            str(row[0]), str(row[1] or "pokemon"), str(row[2] or ""), row[3], row[4], row[5], row[6], row[7],
            row[8] or None, row[9],
        )
    return out


def _expansions(connection: sqlite3.Connection) -> dict[str, dict[str, Any]]:
    if not _table_exists(connection, "expansions"):
        return {}
    return {
        str(row[0]): {"name": row[1], "logoUrl": row[2] or None}
        for row in connection.execute("SELECT id, name, logo_url FROM expansions")
    }


def _then_pairs(
    connection: sqlite3.Connection,
    *,
    ref_date: date,
    window_days: int,
    now_rows: dict[str, _DailyRow],
    now_main: dict[str, _DailyRow],
    cards: dict[str, _Card],
    has_main: bool,
    has_variant: bool,
) -> dict[str, float]:
    """card_id -> USD price at the window start, same source and printing as
    now (market_movers._usd_pair), dropped when the pair jumps by a glitch."""
    then_end = ref_date - timedelta(days=window_days)
    then_rows, then_main = _latest_rows_per_card(
        connection,
        start=(then_end - timedelta(days=THEN_TOLERANCE_DAYS.get(window_days, 7))).isoformat(),
        end=then_end.isoformat(),
        has_main_column=has_main,
        has_main_variant_column=has_variant,
        expected_cards=len(now_main) or None,
    )
    out: dict[str, float] = {}
    for card_id, now_row in now_rows.items():
        card = cards.get(card_id)
        if card is None:
            continue
        pair = _usd_pair(
            then_main=then_main.get(card_id), now_main=now_main.get(card_id),
            then_row=then_rows.get(card_id), now_row=now_row, japanese=card.japanese,
        )
        if pair is None:
            continue
        _, then_price, now_price = pair
        if then_price <= 0 or now_price <= 0:
            continue
        if max(then_price, now_price) / min(then_price, now_price) > MAX_PAIR_MULTIPLE:
            continue
        out[card_id] = then_price
    return out


def _quality_ok(connection: sqlite3.Connection, priced: dict[str, _Priced], *, today: date) -> set[str]:
    """Ids whose current price is neither stale nor untrusted (price_quality)."""
    facts = price_quality.load_price_quality(connection, list(priced))
    cutoff = price_quality.stale_cutoff(today)
    ok: set[str] = set()
    for card_id, item in priced.items():
        pricing = {"refreshedAt": item.now_date, "variant": item.variant}
        if item.source == SOURCE_MAIN_RAW:
            pricing["mainPriceSource"] = "tcgcsv"
        verdict = price_quality.assess_price(
            pricing, item.price, facts.get(card_id), graded=False, cutoff=cutoff
        )
        if verdict is None:
            ok.add(card_id)
    return ok


# --- tiles ---------------------------------------------------------------------


def card_tile(card: _Card, variant: str | None = None) -> dict[str, Any]:
    tile: dict[str, Any] = {
        "cardId": card.card_id,
        "name": card.name,
        "setName": card.set_name,
        "number": card.number,
        "imageUrl": card.image_url,
        "game": card.game,
    }
    if variant:
        tile["variant"] = variant
    return tile


def _set_tile(set_id: str, name: str | None, game: str, expansions: dict[str, dict[str, Any]]) -> dict[str, Any]:
    exp = expansions.get(set_id) or {}
    from set_spotlight import _fallback_logo_url  # local: avoids an import cycle

    logo = exp.get("logoUrl") or _fallback_logo_url(set_id, game)
    return {"setId": set_id, "name": name or exp.get("name") or set_id, "logoUrl": logo, "game": game}


def _distinct_key(card: _Card) -> str:
    return f"{' '.join(card.name.split()).casefold()}|{card.set_id or card.set_name or ''}"


def empty_payload(game: str, window: str, *, window_label_text: str = NEUTRAL_WINDOW, as_of: str | None = None) -> dict[str, Any]:
    return {
        "game": game,
        "window": window,
        "windowLabel": window_label_text,
        "asOf": as_of,
        "pulse": {
            "changePct": None,
            "indexValueUsd": None,
            "breadth": {"up": 0, "down": 0, "flat": 0, "upPct": None},
            "sparkline": [],
            # The per-game Market Index (market_index.py); null until computed.
            "index": None,
        },
        "you": None,
        "heatmap": [],
        "bargains": [],
        "breakingOut": [],
        "setsRising": [],
        "setsFalling": [],
        "cardsRising": [],
        "cardsFalling": [],
        "grading": [],
    }


# --- sections ------------------------------------------------------------------


def _series_sum_daily(
    basket: list[_Priced],
    series: dict[str, list[tuple[str, float]]],
    *,
    window_days: int,
    ref_date: date,
) -> list[dict[str, Any]]:
    """Daily basket value over the window (each card's last known price carried
    forward, its window-start price before its first point); the first point is
    the basket's then value, the last its now value."""
    then_end = ref_date - timedelta(days=window_days)
    then_iso = then_end.isoformat()
    days = [(then_end + timedelta(days=i)).isoformat() for i in range(window_days + 1)]
    # Each card's point changes become (day -> delta) steps on a running total.
    steps: dict[str, float] = defaultdict(float)
    total = 0.0
    for item in basket:
        value = item.then[window_days]
        total += value
        for point_date, point_value in series.get(item.card.card_id) or []:
            if point_date <= then_iso or point_date > days[-1]:
                continue
            steps[point_date] += point_value - value
            value = point_value
    out: list[dict[str, Any]] = []
    for day in days:
        total += steps.get(day, 0.0)
        out.append({"date": day, "value": round(total, 2)})
    if out:
        out[0]["value"] = round(sum(item.then[window_days] for item in basket), 2)
        out[-1]["value"] = round(sum(item.price for item in basket), 2)
    return out


def _series_sum_sparkline(
    basket: list[_Priced],
    series: dict[str, list[tuple[str, float]]],
    *,
    window_days: int,
    ref_date: date,
    target: int = SPARK_POINTS,
) -> list[dict[str, Any]]:
    """``_series_sum_daily``, downsampled."""
    return downsample(_series_sum_daily(basket, series, window_days=window_days, ref_date=ref_date), target)


def _pulse(
    connection: sqlite3.Connection,
    liquid: list[_Priced],
    *,
    window_days: int,
    ref_date: date,
) -> dict[str, Any]:
    paired = [item for item in liquid if window_days in item.then]
    up = down = flat = 0
    for item in paired:
        change = item.change(window_days) or 0.0
        if change > BREADTH_FLAT_PCT:
            up += 1
        elif change < -BREADTH_FLAT_PCT:
            down += 1
        else:
            flat += 1
    total = up + down + flat
    breadth = {"up": up, "down": down, "flat": flat, "upPct": round(up / total * 100.0, 1) if total else None}

    candidates = sorted(paired, key=lambda item: (-item.price, item.card.card_id))[:INDEX_CANDIDATES]
    start = (ref_date - timedelta(days=window_days + THEN_TOLERANCE_DAYS.get(window_days, 7))).isoformat()
    series = price_lows._load_series(
        connection, {item.card.card_id: (item.source, item.variant) for item in candidates},
        start=start, end=ref_date.isoformat(),
    ) if candidates else {}
    basket = [
        item for item in candidates
        if not has_outlier_step([value for _, value in series.get(item.card.card_id) or []], max_multiple=MAX_STEP_MULTIPLE)
    ][:INDEX_SIZE]
    if not basket:
        return {"changePct": None, "indexValueUsd": None, "breadth": breadth, "sparkline": [], "index": None}
    value_then = sum(item.then[window_days] for item in basket)
    value_now = sum(item.price for item in basket)
    return {
        "changePct": round(_pct(value_now, value_then), 2) if value_then > 0 else None,
        "indexValueUsd": round(value_now, 2),
        "breadth": breadth,
        "sparkline": _series_sum_sparkline(basket, series, window_days=window_days, ref_date=ref_date),
        "index": None,
    }


def _heatmap_and_sets(
    singles: list[_Priced],
    *,
    window_days: int,
    expansions: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    by_set: dict[str, list[_Priced]] = defaultdict(list)
    for item in singles:
        if item.card.set_id:
            by_set[str(item.card.set_id)].append(item)
    tiles: list[dict[str, Any]] = []
    set_payloads: dict[str, dict[str, Any]] = {}
    for set_id, members in by_set.items():
        total = sum(item.price for item in members)
        paired = [item for item in members if window_days in item.then]
        then_sum = sum(item.then[window_days] for item in paired)
        now_sum = sum(item.price for item in paired)
        name = members[0].card.set_name or (expansions.get(set_id) or {}).get("name") or set_id
        game = members[0].card.game
        tiles.append(
            {
                **_set_tile(set_id, name, game, expansions),
                "totalValueUsd": round(total, 2),
                "changePct": round(_pct(now_sum, then_sum), 2) if then_sum > 0 else None,
                "cardCount": len(members),
            }
        )
        top = sorted(members, key=lambda item: (-item.price, item.card.card_id))[:SET_TOP_CARDS]
        set_payloads[set_id] = {
            "setId": set_id,
            "name": name,
            "cards": [
                {
                    **card_tile(item.card, item.variant),
                    "priceUsd": round(item.price, 2),
                    "changePct": _round(item.change(window_days)),
                }
                for item in top
            ],
        }
    tiles.sort(key=lambda tile: (-tile["totalValueUsd"], tile["setId"]))
    return tiles[:HEATMAP_SETS], set_payloads


def _set_index_changes(connection: sqlite3.Connection, game: str, window_days: int) -> dict[str, float]:
    """Market Watch's per-set basket change (every trackable set) keyed by the
    set key meta_pulse uses (set_id with "/" -> "_")."""
    if not _table_exists(connection, "meta_pulse_groups"):
        return {}
    as_of = meta_pulse._latest_as_of(connection, game) if _table_exists(connection, "meta_pulse_runs") else None
    if not as_of:
        return {}
    out: dict[str, float] = {}
    for key, change in connection.execute(
        "SELECT group_key, median_change_percent FROM meta_pulse_groups WHERE game = ? AND as_of_date = ? "
        "AND window_days = ? AND lane = ? AND segment_key = ?",
        (game, as_of, window_days, meta_pulse.LANE_RAW, meta_pulse.SET_INDEX_SEGMENT_KEY),
    ):
        parts = str(key).split(":")
        if len(parts) >= 3:
            out[":".join(parts[1:-1])] = float(change)
    return out


def _bargains(
    connection: sqlite3.Connection,
    liquid: list[_Priced],
    stats: tuple[dict, dict],
    *,
    window_days: int,
    ref_date: date,
    set_changes: dict[str, float],
) -> list[dict[str, Any]]:
    main_stats, default_stats = stats
    candidates: list[tuple[float, _Priced, float, float]] = []
    for item in liquid:
        set_key = str(item.card.set_id or item.card.set_name or "").replace("/", "_")
        set_change = set_changes.get(set_key)
        if set_change is None or set_change < BARGAIN_SET_MIN_CHANGE_PCT:
            continue
        window_stats = (
            main_stats.get((item.card.card_id, item.variant))
            if item.source == SOURCE_MAIN_RAW
            else default_stats.get(item.card.card_id)
        )
        if window_stats is None:
            continue
        if (ref_date - date.fromisoformat(window_stats.first_date[:10])).days < BARGAIN_MIN_DAYS_COVERED:
            continue
        low, high = min(window_stats.low, item.price), max(window_stats.high, item.price)
        if high <= 0 or (high - low) / high * 100.0 < BARGAIN_MIN_SPREAD_PCT:
            continue
        percentile = (item.price - low) / (high - low) * 100.0
        if percentile > BARGAIN_MAX_PERCENTILE:
            continue
        candidates.append((percentile, item, low, high))
    candidates.sort(key=lambda c: (round(c[0], 1), -c[1].price, c[1].card.card_id))
    candidates = candidates[:BARGAIN_CANDIDATES]
    series = price_lows._load_series(
        connection, {c[1].card.card_id: (c[1].source, c[1].variant) for c in candidates},
        start=(ref_date - timedelta(days=BARGAIN_RANGE_DAYS)).isoformat(), end=ref_date.isoformat(),
    ) if candidates else {}
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for percentile, item, low, high in candidates:
        if price_lows._series_bad([value for _, value in series.get(item.card.card_id) or []]):
            continue
        key = _distinct_key(item.card)
        if key in seen:
            continue
        seen.add(key)
        out.append(
            {
                **card_tile(item.card, item.variant),
                "priceUsd": round(item.price, 2),
                "changePct": _round(item.change(window_days)),
                "position": {"lowUsd": round(low, 2), "highUsd": round(high, 2), "percentile": round(percentile)},
            }
        )
        if len(out) >= BARGAIN_COUNT:
            break
    return out


def _breaking_out(
    connection: sqlite3.Connection,
    game: str,
    priced: dict[str, _Priced],
    *,
    window_days: int,
    ref_date: date,
) -> list[dict[str, Any]]:
    """price_highs (find_new_highs' table) for the game, through the same
    collectibility + quality gates; previous high = the highest price before
    the recent new-high span."""
    if not _table_exists(connection, "price_highs"):
        return []
    rows = connection.execute(
        "SELECT card_id, source, variant, high_usd FROM price_highs WHERE window_days = ? AND game = ? "
        "AND sealed = 0 ORDER BY rank",
        (BREAKOUT_HIGHS_WINDOW, game),
    ).fetchall()
    picked: list[_Priced] = []
    seen: set[str] = set()
    for card_id, source, variant, _ in rows:
        item = priced.get(str(card_id))
        # Same lane + printing as the stored high, current price still served and collectible.
        if item is None or item.source != source or item.variant != variant:
            continue
        if item.price < LIQUID_MIN_USD or not item.card.collectible():
            continue
        if item.card.japanese and item.source != SOURCE_MAIN_RAW:
            continue
        key = _distinct_key(item.card)
        if key in seen:
            continue
        seen.add(key)
        picked.append(item)
        if len(picked) >= BREAKOUT_COUNT:
            break
    if not picked:
        return []
    start = (ref_date - timedelta(days=BREAKOUT_HIGHS_WINDOW)).isoformat()
    series = price_lows._load_series(
        connection, {item.card.card_id: (item.source, item.variant) for item in picked}, start=start,
        end=ref_date.isoformat(),
    )
    recent_start = (ref_date - timedelta(days=price_lows.HIGH_RECENT_DAYS - 1)).isoformat()
    window_start = (ref_date - timedelta(days=window_days)).isoformat()
    out: list[dict[str, Any]] = []
    for item in picked:
        points = series.get(item.card.card_id) or []
        older = [value for day, value in points if day < recent_start]
        in_window = [{"date": day, "value": round(value, 2)} for day, value in points if day >= window_start]
        out.append(
            {
                **card_tile(item.card, item.variant),
                "priceUsd": round(item.price, 2),
                "changePct": _round(item.change(window_days)),
                "previousHighUsd": round(max(older), 2) if older else None,
                "sparkline": downsample(in_window),
            }
        )
    return out


def _mover_change(item: _Priced, window_days: int) -> float | None:
    """The card-mover % change over the window, or None when the guardrails
    (min price at both ends, JP main-lane only, collectible) withhold it. Shared
    by cardsRising/cardsFalling and the per-card trends table (search sort)."""
    then = item.then.get(window_days)
    if then is None or item.price < MOVERS_MIN_PRICE_USD or then < MOVERS_MIN_PRICE_USD:
        return None
    if item.card.japanese and item.source != SOURCE_MAIN_RAW:
        return None
    if not item.card.collectible():
        return None
    return _pct(item.price, then)


def _card_movers(
    singles: list[_Priced], *, window_days: int, each: int = CARD_MOVERS_EACH
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Biggest single-card % moves over the window, ``each`` each way."""
    moves: list[tuple[float, _Priced]] = []
    for item in singles:
        change = _mover_change(item, window_days)
        if change is not None:
            moves.append((change, item))

    def pick(ranked: list[tuple[float, _Priced]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        seen: set[str] = set()
        for change, item in ranked:
            key = _distinct_key(item.card)
            if key in seen:
                continue
            seen.add(key)
            then = item.then[window_days]
            out.append(
                {
                    **card_tile(item.card, item.variant),
                    "priceUsd": round(item.price, 2),
                    "thenPriceUsd": round(then, 2),
                    "changePct": round(change, 2),
                    "changeUsd": round(item.price - then, 2),
                }
            )
            if len(out) >= each:
                break
        return out

    rising = sorted((m for m in moves if m[0] > 0), key=lambda m: (-m[0], -m[1].price, m[1].card.card_id))
    falling = sorted((m for m in moves if m[0] < 0), key=lambda m: (m[0], -m[1].price, m[1].card.card_id))
    return pick(rising), pick(falling)


def _sets_rising_falling(
    connection: sqlite3.Connection, game: str, window_days: int, expansions: dict[str, dict[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Market Watch set baskets (get_market_trends' source), SETS_EACH each
    way, ranked by the basket change. Every gated set is read (the payload
    builder caps KIND_SETS at Market Watch's top 3) and ranked here."""
    if not _table_exists(connection, "meta_pulse_runs"):
        return [], []
    payload = meta_pulse.build_meta_pulse_payload(
        connection, game=game, window_days=window_days, lane=meta_pulse.LANE_RAW,
        kind=meta_pulse.KIND_SETS, max_groups_per_direction=None, top_cards_limit=0,
    )
    rising: list[dict[str, Any]] = []
    falling: list[dict[str, Any]] = []
    for group in payload.get("groups") or []:
        key = str(group.get("groupKey") or "")
        parts = key.split(":")
        if len(parts) < 3:
            continue
        set_id = ":".join(parts[1:-1])
        change = group.get("medianChangePercent")
        if change is None:
            continue
        tile = {**_set_tile(set_id, group.get("label"), game, expansions), "changePct": round(float(change), 2)}
        (rising if change >= 0 else falling).append(tile)
    rising.sort(key=lambda t: (-t["changePct"], t["setId"]))
    falling.sort(key=lambda t: (t["changePct"], t["setId"]))
    return rising[:SETS_EACH], falling[:SETS_EACH]


def _attach_set_stats(
    connection: sqlite3.Connection,
    tiles: list[dict[str, Any]],
    window: str,
    *,
    today: date,
    bounds: tuple[str | None, str | None],
) -> None:
    """setsRising/setsFalling tiles gain the /performance full-set value,
    change and spark (one batched set_performances read per game + window).
    Ranking stays the typical card's ``changePct``."""
    stats = set_performances(connection, [tile["setId"] for tile in tiles], window, today=today, bounds=bounds)
    for tile in tiles:
        perf = stats.get(tile["setId"]) or {}
        tile["fullSetValueUsd"] = perf.get("fullSetValueUsd")
        tile["fullSetChangeUsd"] = perf.get("fullSetChangeUsd")
        tile["fullSetChangePct"] = perf.get("fullSetChangePct")
        tile["spark"] = list(perf.get("spark") or [])


def _grading(
    connection: sqlite3.Connection,
    game: str,
    priced: dict[str, _Priced],
    *,
    fee_usd: float,
    today: date,
) -> list[dict[str, Any]]:
    """Own-card PSA 10 (same printing) minus raw minus a flat fee. The graded
    reads, freshness and outlier rules are find_top_graded's (CollectionTools
    over a connection-only shim)."""
    descriptor = GAMES.get(game)
    if descriptor is None or not descriptor.has_graded_pricing:
        return []
    from mcp_server.tools import CollectionTools

    tools = CollectionTools(SimpleNamespace(connection=connection))
    entries = tools._graded_cell_entries(game, "PSA", "10", japanese_ok=False)
    from_cells = entries is not None
    if entries is None:
        entries = tools._graded_snapshot_entries(
            game, "PSA", "10", japanese_ok=False, fresh_since=price_quality.stale_cutoff(today)
        )
    by_card: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for entry in entries:
        by_card[entry["card_id"]].append(entry)
    candidates: list[tuple[float, _Priced, dict[str, Any]]] = []
    for card_id, slabs in by_card.items():
        item = priced.get(card_id)
        if item is None or item.card.japanese or not item.card.collectible():
            continue
        if item.variant:
            want = _variant_match_key(_normalized_variant_label(item.variant))
            match = [s for s in slabs if _variant_match_key(_normalized_variant_label(s.get("variant"))) == want]
        else:
            # Printing unknown (Scrydex default-raw): only a card with one PSA 10 printing compares.
            keys = {_variant_match_key(_normalized_variant_label(s.get("variant"))) for s in slabs}
            match = slabs if len(keys) == 1 else []
        if not match:
            continue
        slab = max(match, key=lambda s: s["market"])
        if slab["market"] < LIQUID_MIN_USD:
            continue
        net = slab["market"] - item.price - fee_usd
        if net > 0:
            candidates.append((net, item, slab))
    candidates.sort(key=lambda c: (-c[0], c[1].card.card_id))
    candidates = candidates[: GRADING_COUNT * 4]
    peers = tools._graded_peer_entries(game, [c[1].card.card_id for c in candidates], from_cells=from_cells)
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for net, item, slab in candidates:
        if tools._graded_distrust_reason(slab, peers.get(item.card.card_id, []), item.price) is not None:
            continue
        key = _distinct_key(item.card)
        if key in seen:
            continue
        seen.add(key)
        out.append(
            {
                **card_tile(item.card, item.variant),
                "rawUsd": round(item.price, 2),
                "psa10Usd": round(float(slab["market"]), 2),
                "feeUsd": round(fee_usd, 2),
                "netGainUsd": round(net, 2),
                "owned": False,
            }
        )
        if len(out) >= GRADING_COUNT:
            break
    return out


YOUR_MOVERS_EACH = 5


def your_movers(connection: sqlite3.Connection, summary: dict[str, Any] | None, game: str) -> dict[str, Any] | None:
    """The caller's biggest holding moves in this game, from the portfolio
    summary's top_gainers/top_losers (ranked by the holding's change_usd).
    Sealed is left out; null when nothing in the game moved."""
    if not summary:
        return None
    gainers_in = summary.get("top_gainers") or []
    losers_in = summary.get("top_losers") or []
    ids = sorted({str(m["card_id"]) for m in (*gainers_in, *losers_in) if m.get("card_id")})
    if not ids:
        return None
    cards = _load_cards(connection, ids)

    def pick(movers: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for mover in movers:
            card = cards.get(str(mover.get("card_id")))
            if card is None or card.game != game or card.sealed:
                continue
            out.append(
                {
                    **card_tile(card, mover.get("variant")),
                    "quantity": int(mover.get("quantity") or 0),
                    "priceUsd": _round(mover.get("to_usd")),
                    "changeUsd": _round(mover.get("change_usd")),
                    "changePct": _round(mover.get("change_pct")),
                }
            )
            if len(out) >= YOUR_MOVERS_EACH:
                break
        return out

    gainers, losers = pick(gainers_in), pick(losers_in)
    if not gainers and not losers:
        return None
    return {"gainers": gainers, "losers": losers}


# --- compute -------------------------------------------------------------------


def _fold_copies(connection: sqlite3.Connection, priced: dict[str, _Priced]) -> set[str]:
    """Ids of the copies whose Scrydex card is priced too (duplicate_cards.py). A
    new Scrydex row has no older prices yet, so it takes the copy's window starts."""
    duplicates: set[str] = set()
    for copy_id, card_id in canonical_ids(connection, priced).items():
        card = priced.get(card_id)
        if card is None:
            continue
        duplicates.add(copy_id)
        copy = priced[copy_id]
        if (copy.source, copy.variant) == (card.source, card.variant):
            card.then = {**copy.then, **card.then}
    return duplicates


def compute_market_analytics(
    connection: sqlite3.Connection,
    *,
    today: date | None = None,
    games: tuple[str, ...] = SUPPORTED_GAMES,
    card_trends: dict[tuple[str, int], tuple[str, float, float, float, str, str | None]] | None = None,
) -> tuple[str | None, dict[tuple[str, int], dict[str, Any]], dict[tuple[str, int], dict[str, dict[str, Any]]]]:
    """(as_of, {(game, window_days): payload}, {(game, window_days): {set_id: set payload}}).

    ``card_trends`` (optional out-param) is filled with every single's move in
    every window that passes the card-mover guardrails:
    {(card_id, window_days): (game, change_pct, price_usd, then_price_usd, source, variant)}."""
    today = today or datetime.now(timezone.utc).date()
    row = connection.execute("SELECT MIN(price_date), MAX(price_date) FROM card_price_history_daily").fetchone()
    payloads: dict[tuple[str, int], dict[str, Any]] = {}
    sets_out: dict[tuple[str, int], dict[str, dict[str, Any]]] = {}
    if row is None or not row[1]:
        for game in games:
            for window, days in WINDOWS.items():
                payloads[(game, days)] = empty_payload(game, window)
        return None, payloads, sets_out
    history_start = str(row[0])[:10]
    ref_date = date.fromisoformat(str(row[1])[:10])
    as_of = ref_date.isoformat()
    labels = {days: window_label(days, history_start=history_start, ref_date=ref_date) for days in WINDOWS.values()}
    if (today - ref_date).days > NOW_TOLERANCE_DAYS:
        # A stale sync is not a market read.
        for game in games:
            for window, days in WINDOWS.items():
                payloads[(game, days)] = empty_payload(game, window, window_label_text=labels[days], as_of=as_of)
        return as_of, payloads, sets_out

    columns = _table_columns(connection, "card_price_history_daily")
    has_main = "main_raw_market_price" in columns
    has_variant = "main_raw_variant" in columns
    cards = _load_cards(connection)
    expansions = _expansions(connection)
    now_rows, now_main = _latest_rows_per_card(
        connection,
        start=(ref_date - timedelta(days=NOW_TOLERANCE_DAYS)).isoformat(),
        end=as_of,
        has_main_column=has_main,
        has_main_variant_column=has_variant,
        expected_cards=len(cards) or None,
    )
    priced: dict[str, _Priced] = {}
    for card_id, now_row in now_rows.items():
        card = cards.get(card_id)
        if card is None or card.game not in games:
            continue
        main = now_main.get(card_id)
        if main is not None:
            priced[card_id] = _Priced(card, SOURCE_MAIN_RAW, main.main_variant, main.main_raw, main.price_date, {})
        elif not card.japanese and now_row.currency == "USD" and now_row.default_raw is not None:
            priced[card_id] = _Priced(card, SOURCE_DEFAULT_RAW, None, now_row.default_raw, now_row.price_date, {})
    trusted = _quality_ok(connection, priced, today=today)
    priced = {card_id: item for card_id, item in priced.items() if card_id in trusted}
    for days in WINDOWS.values():
        pairs = _then_pairs(
            connection, ref_date=ref_date, window_days=days, now_rows=now_rows, now_main=now_main, cards=cards,
            has_main=has_main, has_variant=has_variant,
        )
        for card_id, then_price in pairs.items():
            if card_id in priced:
                priced[card_id].then[days] = then_price

    duplicates = _fold_copies(connection, priced)

    range_stats = price_lows._window_stats(
        connection,
        starts={BARGAIN_RANGE_DAYS: (ref_date - timedelta(days=BARGAIN_RANGE_DAYS)).isoformat()},
        end=as_of,
        recent_start=as_of,
        has_main=has_main,
        has_variant=has_variant,
    )[BARGAIN_RANGE_DAYS]
    fee = grading_fee_usd()

    for game in games:
        singles = [item for item in priced.values() if item.card.game == game and not item.card.sealed]
        if card_trends is not None:
            for item in singles:
                for days in WINDOWS.values():
                    change = _mover_change(item, days)
                    if change is not None:
                        card_trends[(item.card.card_id, days)] = (
                            game, change, item.price, item.then[days], item.source, item.variant,
                        )
        # The trends table keeps both rows: an owned copy is looked up by its own id.
        singles = [item for item in singles if item.card.card_id not in duplicates]
        liquid = [item for item in singles if item.price >= LIQUID_MIN_USD and item.card.collectible()]
        game_priced = {item.card.card_id: item for item in singles}
        grading = _grading(connection, game, game_priced, fee_usd=fee, today=today)
        for window, days in WINDOWS.items():
            heatmap, set_payloads = _heatmap_and_sets(singles, window_days=days, expansions=expansions)
            rising, falling = _sets_rising_falling(connection, game, days, expansions)
            _attach_set_stats(
                connection, [*rising, *falling], window, today=today, bounds=(history_start, as_of),
            )
            cards_rising, cards_falling = _card_movers(singles, window_days=days)
            payload = empty_payload(game, window, window_label_text=labels[days], as_of=as_of)
            pulse = _pulse(connection, liquid, window_days=days, ref_date=ref_date)
            pulse["index"] = market_index.index_payload(connection, game, days)
            payload.update(
                {
                    "pulse": pulse,
                    "heatmap": heatmap,
                    "bargains": _bargains(
                        connection, liquid, range_stats, window_days=days, ref_date=ref_date,
                        set_changes=_set_index_changes(connection, game, days),
                    ),
                    "breakingOut": _breaking_out(connection, game, game_priced, window_days=days, ref_date=ref_date),
                    "setsRising": rising,
                    "setsFalling": falling,
                    "cardsRising": cards_rising,
                    "cardsFalling": cards_falling,
                    "grading": grading,
                }
            )
            payloads[(game, days)] = payload
            sets_out[(game, days)] = {
                set_id: {**set_payload, "window": window, "windowLabel": labels[days]}
                for set_id, set_payload in set_payloads.items()
            }
    return as_of, payloads, sets_out


def write_market_analytics(
    connection: sqlite3.Connection,
    *,
    as_of: str | None,
    payloads: dict[tuple[str, int], dict[str, Any]],
    sets: dict[tuple[str, int], dict[str, dict[str, Any]]],
    version: str,
    elapsed_ms: float,
    card_trends: dict[tuple[str, int], tuple[str, float, float, float, str, str | None]] | None = None,
) -> None:
    """Atomic swap of every stored payload (and the per-card trends, when given)."""
    ensure_schema(connection)
    with connection:
        if card_trends is not None:
            connection.execute(f"DELETE FROM {CARD_TRENDS_TABLE}")
            connection.executemany(
                f"INSERT INTO {CARD_TRENDS_TABLE} (card_id, game, window_days, change_pct, price_usd, then_price_usd, "
                "source, variant) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (card_id, game, days, round(change, 4), round(price, 2), round(then, 2), source, variant)
                    for (card_id, days), (game, change, price, then, source, variant) in card_trends.items()
                ],
            )
        connection.execute("DELETE FROM market_analytics")
        connection.execute("DELETE FROM market_analytics_sets")
        connection.executemany(
            "INSERT INTO market_analytics (game, window_days, payload_json) VALUES (?, ?, ?)",
            [(game, days, json.dumps(payload, separators=(",", ":"))) for (game, days), payload in payloads.items()],
        )
        connection.executemany(
            "INSERT INTO market_analytics_sets (game, window_days, set_id, payload_json) VALUES (?, ?, ?, ?)",
            [
                (game, days, set_id, json.dumps(set_payload, separators=(",", ":")))
                for (game, days), by_set in sets.items()
                for set_id, set_payload in by_set.items()
            ],
        )
        connection.execute(
            "INSERT INTO market_analytics_runs (id, version, as_of_date, computed_at, elapsed_ms) "
            "VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET version = excluded.version, "
            "as_of_date = excluded.as_of_date, computed_at = excluded.computed_at, elapsed_ms = excluded.elapsed_ms",
            (version, as_of, utc_now(), round(elapsed_ms, 1)),
        )


def refresh_market_analytics(
    connection: sqlite3.Connection, *, force: bool = False, today: date | None = None
) -> dict[str, Any]:
    """Recompute when the inputs' version changed; cheap no-op otherwise. The
    market index tables are brought up to date first (its own no-op check)."""
    ensure_schema(connection)
    connection.commit()
    try:
        index_report = market_index.refresh_market_index(connection)
    except Exception as error:  # noqa: BLE001 - the index must not block the rest of the tab
        connection.rollback()
        index_report = {"error": repr(error)}
    version = version_token(connection)
    report: dict[str, Any] = {"version": version, "marketIndex": index_report}
    if version is None:
        return report
    run = stored_run(connection)
    if not force and run is not None and run["version"] == version:
        report["skipped"] = True
        return report
    started = time.perf_counter()
    card_trends: dict[tuple[str, int], tuple[str, float, float, float, str, str | None]] = {}
    as_of, payloads, sets = compute_market_analytics(connection, today=today, card_trends=card_trends)
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    write_market_analytics(
        connection, as_of=as_of, payloads=payloads, sets=sets, version=version, elapsed_ms=elapsed_ms,
        card_trends=card_trends,
    )
    report.update({"asOf": as_of, "payloads": len(payloads), "elapsedMs": round(elapsed_ms, 1)})
    return report


# --- request-path reads ---------------------------------------------------------


def read_payload(connection: sqlite3.Connection, game: str, window_days: int) -> dict[str, Any] | None:
    if not _table_exists(connection, "market_analytics"):
        return None
    row = connection.execute(
        "SELECT payload_json FROM market_analytics WHERE game = ? AND window_days = ?", (game, window_days)
    ).fetchone()
    return json.loads(row[0]) if row is not None else None


def read_set_payload(connection: sqlite3.Connection, game: str, window_days: int, set_id: str) -> dict[str, Any] | None:
    if not _table_exists(connection, "market_analytics_sets"):
        return None
    row = connection.execute(
        "SELECT payload_json FROM market_analytics_sets WHERE game = ? AND window_days = ? AND set_id = ?",
        (game, window_days, set_id),
    ).fetchone()
    return json.loads(row[0]) if row is not None else None


# --- set performance (Set Spotlight's Performance block) ----------------------------
#
# GET /api/v1/market/sets/{setId}/performance, GET /api/v1/market/sets/summary
# and the setsRising/setsFalling stats in the analytics run all come from
# ``set_performances``: batched reads of card_price_history_daily (the sets'
# card ids x the window, one chunked IN query), with the analytics job's pricing
# rules: one USD source per card, the same printing at both ends,
# price_quality, the card-mover guardrails for % ranks.

SET_PERF_SERIES_POINTS = 60
SET_PERF_MOVERS_EACH = 10
SET_PERF_MIN_TYPICAL_CARDS = 5  # fewer guardrail-passing moves: no "typical card"
SET_SUMMARY_FIELDS = (
    "setId", "game", "name", "logoUrl", "fullSetValueUsd", "fullSetChangeUsd", "fullSetChangePct",
    "typicalChangePct", "spark",
)
SET_SUMMARY_MAX_IDS = 20
_SET_PERF_SQL_CHUNK = 500
_SET_PERF_GROUP_CARDS = 2000


def _sets_meta(connection: sqlite3.Connection, set_ids: list[str]) -> dict[str, dict[str, Any]]:
    if not set_ids or not _table_exists(connection, "expansions"):
        return {}
    game_col = "game" if "game" in _table_columns(connection, "expansions") else "'pokemon'"
    out: dict[str, dict[str, Any]] = {}
    for offset in range(0, len(set_ids), _SET_PERF_SQL_CHUNK):
        chunk = set_ids[offset : offset + _SET_PERF_SQL_CHUNK]
        for row in connection.execute(
            f"SELECT id, name, logo_url, {game_col} FROM expansions WHERE id IN ({','.join('?' for _ in chunk)})",
            chunk,
        ):
            out[str(row[0])] = {"name": row[1], "logoUrl": row[2] or None, "game": str(row[3] or "pokemon")}
    return out


def _sets_cards(connection: sqlite3.Connection, set_ids: list[str]) -> dict[str, dict[str, _Card]]:
    """set_id -> {card_id: card} (idx_cards_set_id reads)."""
    out: dict[str, dict[str, _Card]] = {set_id: {} for set_id in set_ids}
    for set_id in set_ids:
        for card_id, card in _load_cards(connection, set_id=set_id).items():
            out[set_id][card_id] = card
    return out


# One history row as read for set performance / card sparks: (price_date,
# currency, default_raw, main_raw, main_variant). Plain tuples: a batched read
# is millions of rows, a _DailyRow is built only for the two window ends.
_HistRow = tuple[str, str, Any, Any, Any]


def _set_history(
    connection: sqlite3.Connection, card_ids: list[str], *, start: str, end: str
) -> dict[str, list[_HistRow]]:
    """card_id -> daily rows in [start, end], oldest first (per-card index reads)."""
    columns = _table_columns(connection, "card_price_history_daily")
    main_col = "main_raw_market_price" if "main_raw_market_price" in columns else "NULL"
    variant_col = "main_raw_variant" if "main_raw_variant" in columns else "NULL"
    out: dict[str, list[_HistRow]] = defaultdict(list)
    for offset in range(0, len(card_ids), _SET_PERF_SQL_CHUNK):
        chunk = card_ids[offset : offset + _SET_PERF_SQL_CHUNK]
        for card_id, price_date, currency, default_raw, main_raw, variant in connection.execute(
            "SELECT card_id, substr(price_date, 1, 10), upper(COALESCE(display_currency_code, 'USD')), "
            f"default_raw_market_price, {main_col}, {variant_col} FROM card_price_history_daily "
            f"WHERE card_id IN ({','.join('?' for _ in chunk)}) AND price_date BETWEEN ? AND ? "
            "ORDER BY card_id, price_date",
            (*chunk, start, end),
        ):
            out[card_id].append((price_date, currency, default_raw, main_raw, variant))
    return out


def _daily_row(card_id: str, row: _HistRow) -> _DailyRow:
    return _DailyRow(
        card_id=card_id, price_date=row[0], currency=row[1],
        default_raw=_as_float(row[2]), main_raw=_as_float(row[3]), main_variant=row[4],
    )


def _newest(card_id: str, rows: list[_HistRow], start: str, end: str) -> tuple[_DailyRow | None, _DailyRow | None]:
    """(newest row, newest row with a main-lane price) dated within [start, end]."""
    newest = newest_main = None
    for row in reversed(rows):
        if row[0] > end:
            continue
        if row[0] < start:
            break
        if newest is None:
            newest = row
        if _as_float(row[3]) is not None:
            newest_main = row
            break
    return (
        _daily_row(card_id, newest) if newest is not None else None,
        _daily_row(card_id, newest_main) if newest_main is not None else None,
    )


def _card_points(rows: list[_HistRow], item: _Priced, *, after: str) -> list[tuple[str, float]]:
    """The card's USD points after ``after`` on its priced source / printing."""
    points: list[tuple[str, float]] = []
    main = item.source == SOURCE_MAIN_RAW
    for price_date, currency, default_raw, main_raw, variant in rows:
        if price_date <= after:
            continue
        if main:
            value = _as_float(main_raw) if variant == item.variant else None
        else:
            value = _as_float(default_raw) if currency == "USD" else None
        if value is not None:
            points.append((price_date, value))
    return market_index.drop_spikes(points, MAX_STEP_MULTIPLE)


def _history_bounds(connection: sqlite3.Connection) -> tuple[str | None, str | None]:
    # Separate MIN / MAX: together in one SELECT they skip the date index (full scan).
    low = connection.execute("SELECT MIN(price_date) FROM card_price_history_daily").fetchone()[0]
    high = connection.execute("SELECT MAX(price_date) FROM card_price_history_daily").fetchone()[0]
    return (str(low)[:10] if low else None), (str(high)[:10] if high else None)


def set_performances(
    connection: sqlite3.Connection,
    set_ids: list[str],
    window: str,
    *,
    today: date | None = None,
    bounds: tuple[str | None, str | None] | None = None,
) -> dict[str, dict[str, Any]]:
    """set_id -> the set's full-value series and moves over the window; unknown
    sets are left out. One batched history read for every set asked.
    See docs/market-analytics-sets-and-search-plan-2026-11-27.md."""
    days = WINDOWS[window]
    today = today or datetime.now(timezone.utc).date()
    set_ids = list(dict.fromkeys(str(set_id) for set_id in set_ids if set_id))
    metas = _sets_meta(connection, set_ids)
    cards_by_set = _sets_cards(connection, set_ids)
    payloads: dict[str, dict[str, Any]] = {}
    singles: dict[str, dict[str, _Card]] = {}
    for set_id in set_ids:
        meta = metas.get(set_id)
        all_cards = cards_by_set.get(set_id) or {}
        if meta is None and not all_cards:
            continue
        cards = {card_id: card for card_id, card in all_cards.items() if not card.sealed}
        first_card = next(iter(cards.values()), None) or next(iter(all_cards.values()), None)
        game = (meta or {}).get("game") or (first_card.game if first_card else "pokemon")
        name = (meta or {}).get("name") or (first_card.set_name if first_card else None) or set_id
        logo = (meta or {}).get("logoUrl")
        if logo is None:
            from set_spotlight import _fallback_logo_url

            logo = _fallback_logo_url(set_id, game)
        payloads[set_id] = {
            "setId": set_id, "game": game, "name": name, "logoUrl": logo,
            "window": window, "windowLabel": NEUTRAL_WINDOW, "asOf": None,
            "fullSetValueUsd": None, "fullSetChangeUsd": None, "fullSetChangePct": None, "typicalChangePct": None,
            "pricedCardCount": 0, "cardCount": len(cards),
            "series": [], "spark": [], "risers": [], "fallers": [],
        }
        singles[set_id] = cards
    history_start, history_end = bounds if bounds is not None else _history_bounds(connection)
    if not history_end or not any(singles.values()):
        return payloads
    ref_date = date.fromisoformat(history_end)
    label = window_label(days, history_start=history_start, ref_date=ref_date)
    for payload in payloads.values():
        payload["asOf"] = ref_date.isoformat()
        payload["windowLabel"] = label

    then_end = ref_date - timedelta(days=days)
    then_start = then_end - timedelta(days=THEN_TOLERANCE_DAYS.get(days, 7))
    now_start = (ref_date - timedelta(days=NOW_TOLERANCE_DAYS)).isoformat()
    # Sets in groups of <= _SET_PERF_GROUP_CARDS cards: one batched read per
    # group keeps the rows held in memory bounded (a 1y read is ~370 rows a card).
    group: dict[str, dict[str, _Card]] = {}
    group_cards = 0
    for set_id, cards in singles.items():
        if group and group_cards + len(cards) > _SET_PERF_GROUP_CARDS:
            _fill_set_performances(
                connection, payloads, group, days=days, today=today, ref_date=ref_date,
                then_start=then_start, then_end=then_end, now_start=now_start,
            )
            group, group_cards = {}, 0
        group[set_id] = cards
        group_cards += len(cards)
    if group:
        _fill_set_performances(
            connection, payloads, group, days=days, today=today, ref_date=ref_date,
            then_start=then_start, then_end=then_end, now_start=now_start,
        )
    return payloads


def _fill_set_performances(
    connection: sqlite3.Connection,
    payloads: dict[str, dict[str, Any]],
    singles: dict[str, dict[str, _Card]],
    *,
    days: int,
    today: date,
    ref_date: date,
    then_start: date,
    then_end: date,
    now_start: str,
) -> None:
    every_card = sorted({card_id for cards in singles.values() for card_id in cards})
    history = _set_history(connection, every_card, start=then_start.isoformat(), end=ref_date.isoformat())

    priced_all: dict[str, _Priced] = {}
    ends: dict[str, tuple[_DailyRow | None, _DailyRow | None]] = {}
    for cards in singles.values():
        for card_id, card in cards.items():
            rows = history.get(card_id) or []
            now_row, now_main = _newest(card_id, rows, now_start, ref_date.isoformat())
            if now_main is not None:
                item = _Priced(card, SOURCE_MAIN_RAW, now_main.main_variant, now_main.main_raw, now_main.price_date, {})
            elif now_row is not None and not card.japanese and now_row.currency == "USD" and now_row.default_raw is not None:
                item = _Priced(card, SOURCE_DEFAULT_RAW, None, now_row.default_raw, now_row.price_date, {})
            else:
                continue
            priced_all[card_id] = item
            ends[card_id] = (now_row, now_main)
    trusted = _quality_ok(connection, priced_all, today=today) if priced_all else set()

    for set_id, cards in singles.items():
        payload = payloads[set_id]
        priced = {
            card_id: priced_all[card_id] for card_id in cards
            if card_id in priced_all and card_id in trusted and priced_all[card_id].price > 0
        }
        payload["pricedCardCount"] = len(priced)
        if not priced:
            continue
        payload["fullSetValueUsd"] = round(sum(item.price for item in priced.values()), 2)
        for card_id, item in priced.items():
            now_row, now_main = ends[card_id]
            then_row, then_main = _newest(
                card_id, history.get(card_id) or [], then_start.isoformat(), then_end.isoformat()
            )
            pair = _usd_pair(
                then_main=then_main, now_main=now_main, then_row=then_row, now_row=now_row,
                japanese=item.card.japanese,
            )
            if pair is None:
                continue
            _, then_price, now_price = pair
            if then_price <= 0 or now_price <= 0:
                continue
            if max(then_price, now_price) / min(then_price, now_price) > MAX_PAIR_MULTIPLE:
                continue
            item.then[days] = then_price

        # Basket = cards priced at the window start: a card listed mid-window is
        # not a jump in the set's value.
        basket = sorted((item for item in priced.values() if days in item.then), key=lambda item: item.card.card_id)
        if basket:
            value_then = sum(item.then[days] for item in basket)
            value_now = sum(item.price for item in basket)
            payload["fullSetChangeUsd"] = round(value_now - value_then, 2)
            payload["fullSetChangePct"] = round(_pct(value_now, value_then), 2) if value_then > 0 else None
            series = {
                item.card.card_id: _card_points(history.get(item.card.card_id) or [], item, after=then_end.isoformat())
                for item in basket
            }
            daily = _series_sum_daily(basket, series, window_days=days, ref_date=ref_date)
            payload["series"] = [
                {"date": point["date"], "valueUsd": point["value"]}
                for point in downsample(daily, SET_PERF_SERIES_POINTS)
            ]
            payload["spark"] = [point["value"] for point in downsample(daily, SPARK_POINTS)]

        moves = sorted(change for item in basket if (change := _mover_change(item, days)) is not None)
        if len(moves) >= SET_PERF_MIN_TYPICAL_CARDS:
            middle = len(moves) // 2
            median = moves[middle] if len(moves) % 2 else (moves[middle - 1] + moves[middle]) / 2.0
            payload["typicalChangePct"] = round(median, 2)
        payload["risers"], payload["fallers"] = _card_movers(basket, window_days=days, each=SET_PERF_MOVERS_EACH)


def set_performance(
    connection: sqlite3.Connection, set_id: str, window: str, *, today: date | None = None
) -> dict[str, Any] | None:
    """One set's ``set_performances`` payload, or None for an unknown set."""
    return set_performances(connection, [set_id], window, today=today).get(set_id)


def set_summary(payload: dict[str, Any]) -> dict[str, Any]:
    """The /sets/summary entry (and setsRising/setsFalling's stats) of a set_performances payload."""
    return {field: payload.get(field) for field in SET_SUMMARY_FIELDS}


# --- set card list (Market Analytics set view: every card) ----------------------------
#
# GET /api/v1/market/sets/{setId}/cards: every single in the set with its main
# printing's raw NM price and window change, ordered by collector number (the
# app sorts/searches). Same reads and pairing as set_performances, two
# differences: a stale price still counts at its last value (the app shows it),
# only an untrusted one is withheld; and no mover guardrails (min price,
# collectible) since this is a full list, not a ranking.

# A price older than this (newest history row before ref_date) is not listed.
SET_CARDS_NOW_LOOKBACK_DAYS = 30


def _number_sort_key(number: str | None) -> tuple[Any, ...]:
    """Natural collector-number order: 2 < 10 < 100, "TG01" after numerics,
    a missing number last."""
    text = str(number or "").strip().lower()
    if not text:
        return (2,)
    parts = tuple(
        (0, int(token), "") if token.isdigit() else (1, 0, token)
        for token in re.findall(r"\d+|\D+", text)
    )
    return (0 if text[0].isdigit() else 1, parts)


def set_cards(
    connection: sqlite3.Connection,
    set_id: str,
    window: str,
    *,
    today: date | None = None,
    bounds: tuple[str | None, str | None] | None = None,
) -> dict[str, Any] | None:
    """The set's singles with price + window change, or None for an unknown set."""
    days = WINDOWS[window]
    today = today or datetime.now(timezone.utc).date()
    set_id = str(set_id or "").strip()
    if not set_id:
        return None
    meta = _sets_meta(connection, [set_id]).get(set_id)
    all_cards = _load_cards(connection, set_id=set_id)
    if meta is None and not all_cards:
        return None
    cards = {card_id: card for card_id, card in all_cards.items() if not card.sealed}
    first_card = next(iter(all_cards.values()), None)
    game = (meta or {}).get("game") or (first_card.game if first_card else "pokemon")
    ordered = sorted(cards.values(), key=lambda card: (_number_sort_key(card.number), card.name, card.card_id))
    rows_out: dict[str, dict[str, Any]] = {
        card.card_id: {
            "cardId": card.card_id, "name": card.name, "number": card.number, "imageUrl": card.image_url,
            "variant": None, "rarity": card.rarity,
            "priceUsd": None, "thenPriceUsd": None, "changePct": None, "changeUsd": None,
        }
        for card in ordered
    }
    payload: dict[str, Any] = {"setId": set_id, "game": game, "window": window, "asOf": None, "cards": []}
    history_end = (bounds if bounds is not None else _history_bounds(connection))[1]
    if history_end and cards:
        ref_date = date.fromisoformat(history_end)
        payload["asOf"] = ref_date.isoformat()
        _fill_set_cards(connection, cards, rows_out, days=days, ref_date=ref_date)
    payload["cards"] = list(rows_out.values())
    return payload


def _fill_set_cards(
    connection: sqlite3.Connection,
    cards: dict[str, _Card],
    rows_out: dict[str, dict[str, Any]],
    *,
    days: int,
    ref_date: date,
) -> None:
    then_end = ref_date - timedelta(days=days)
    then_start = then_end - timedelta(days=THEN_TOLERANCE_DAYS.get(days, 7))
    now_start = ref_date - timedelta(days=SET_CARDS_NOW_LOOKBACK_DAYS)
    history = _set_history(
        connection, sorted(cards), start=min(then_start, now_start).isoformat(), end=ref_date.isoformat()
    )
    priced: dict[str, _Priced] = {}
    ends: dict[str, tuple[_DailyRow | None, _DailyRow | None]] = {}
    for card_id, card in cards.items():
        now_row, now_main = _newest(card_id, history.get(card_id) or [], now_start.isoformat(), ref_date.isoformat())
        # TCGCSV main is served only while current: an older main price than the
        # newest row (past the movers' tolerance) falls back to the default lane.
        if (
            now_main is not None and now_row is not None
            and (date.fromisoformat(now_row.price_date) - date.fromisoformat(now_main.price_date)).days
            > NOW_TOLERANCE_DAYS
        ):
            now_main = None
        if now_main is not None:
            item = _Priced(card, SOURCE_MAIN_RAW, now_main.main_variant, now_main.main_raw, now_main.price_date, {})
        elif now_row is not None and not card.japanese and now_row.currency == "USD" and now_row.default_raw is not None:
            item = _Priced(card, SOURCE_DEFAULT_RAW, None, now_row.default_raw, now_row.price_date, {})
        else:
            continue
        if item.price <= 0:
            continue
        priced[card_id] = item
        ends[card_id] = (now_row, now_main)
    if not priced:
        return

    # Untrusted only: the "0000" cutoff never calls a price stale.
    facts = price_quality.load_price_quality(connection, list(priced))
    for card_id, item in priced.items():
        pricing = {"refreshedAt": item.now_date, "variant": item.variant}
        if item.source == SOURCE_MAIN_RAW:
            pricing["mainPriceSource"] = "tcgcsv"
        if price_quality.assess_price(pricing, item.price, facts.get(card_id), graded=False, cutoff="0000"):
            continue
        row = rows_out[card_id]
        row["variant"] = item.variant
        row["priceUsd"] = round(item.price, 2)
        now_row, now_main = ends[card_id]
        then_row, then_main = _newest(
            card_id, history.get(card_id) or [], then_start.isoformat(), then_end.isoformat()
        )
        pair = _usd_pair(
            then_main=then_main, now_main=now_main, then_row=then_row, now_row=now_row, japanese=item.card.japanese,
        )
        if pair is None:
            continue
        _, then_price, now_price = pair
        if then_price <= 0 or now_price <= 0:
            continue
        if max(then_price, now_price) / min(then_price, now_price) > MAX_PAIR_MULTIPLE:
            continue
        row["thenPriceUsd"] = round(then_price, 2)
        row["changePct"] = round(_pct(now_price, then_price), 2)
        row["changeUsd"] = round(now_price - then_price, 2)


# --- set search (Market tab) ------------------------------------------------------

SET_SEARCH_LIMIT = 20


def _set_key(text: str) -> str:
    return re.sub(r"[^0-9a-z]+", "", unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower())


def set_catalog(connection: sqlite3.Connection) -> list[dict[str, Any]]:
    """Every set that has cards, named from the cards themselves: staging's frozen
    expansions table lacks older sets (Sandstorm) that the rankings still carry."""
    expansions: dict[str, tuple[Any, ...]] = {}
    if _table_exists(connection, "expansions"):
        for row in connection.execute("SELECT id, name, logo_url, release_date FROM expansions"):
            expansions[str(row[0])] = row
    game_col = "game" if "game" in _table_columns(connection, "cards") else "'pokemon'"
    out: list[dict[str, Any]] = []
    for game, set_id, set_name, count in connection.execute(
        f"SELECT {game_col}, set_id, MAX(set_name), COUNT(*) FROM cards "
        "WHERE set_id IS NOT NULL AND set_id != '' GROUP BY 1, 2"
    ):
        exp = expansions.get(str(set_id))
        name = (exp[1] if exp else None) or set_name or str(set_id)
        out.append({
            "setId": str(set_id),
            "game": str(game or "pokemon"),
            "name": name,
            "logoUrl": _set_tile(str(set_id), name, str(game or "pokemon"),
                                 {str(set_id): {"logoUrl": exp[2]}} if exp else {})["logoUrl"],
            "releaseDate": exp[3] if exp else None,
            "cardCount": int(count),
            "_key": _set_key(name),
        })
    return out


def match_sets(catalog: list[dict[str, Any]], query: str, *, game: str | None, limit: int = SET_SEARCH_LIMIT) -> list[dict[str, Any]]:
    """Name matches (whole text, else every word) — the asked game first, then
    names that START with the text, then newest."""
    whole = _set_key(query)
    words = [_set_key(word) for word in query.split() if _set_key(word)]
    if len(whole) < 2:
        return []
    hits = [
        entry for entry in catalog
        if whole in entry["_key"] or (words and all(word in entry["_key"] for word in words))
    ]
    hits.sort(key=lambda entry: entry["name"])
    hits.sort(key=lambda entry: entry["releaseDate"] or "", reverse=True)  # newest first, undated last
    hits.sort(key=lambda entry: (game is not None and entry["game"] != game, not entry["_key"].startswith(whole)))
    return [{k: v for k, v in entry.items() if k != "_key"} for entry in hits[:limit]]


# --- per-card sparklines (smart-search change rankings) --------------------------

_CARD_SPARK_CACHE: dict[tuple[str, str, int], list[float]] = {}
_CARD_SPARK_CACHE_MAX = 20000


def card_sparks(
    connection: sqlite3.Connection,
    specs: dict[str, tuple[str | None, str | None, float, float]],
    *,
    window_days: int,
    ref_date: date,
    version: str,
) -> dict[str, list[float]]:
    """card_id -> the card's price over the window (<= SPARK_POINTS, oldest
    first) on the source / printing its change was measured on. ``specs``:
    card_id -> (source, main variant, then price, now price) from
    market_card_trends; the line starts at then and ends at now. One batched
    history read for the uncached cards; cached on ``version`` (the run's
    version token + as-of)."""
    out: dict[str, list[float]] = {}
    missing: dict[str, tuple[str | None, str | None, float, float]] = {}
    for card_id, spec in specs.items():
        hit = _CARD_SPARK_CACHE.get((version, card_id, window_days))
        if hit is not None:
            out[card_id] = list(hit)
        else:
            missing[card_id] = spec
    if not missing:
        return out
    then_end = ref_date - timedelta(days=window_days)
    rows = _set_history(connection, sorted(missing), start=then_end.isoformat(), end=ref_date.isoformat())
    if len(_CARD_SPARK_CACHE) + len(missing) > _CARD_SPARK_CACHE_MAX:
        _CARD_SPARK_CACHE.clear()
    for card_id, (source, variant, then_price, now_price) in missing.items():
        card = _Card(card_id, "", "", None, None, None, None, None, None, None)
        item = _Priced(
            card, source or SOURCE_DEFAULT_RAW, variant, float(now_price), ref_date.isoformat(),
            {window_days: float(then_price)},
        )
        points = _card_points(rows.get(card_id) or [], item, after=then_end.isoformat())
        daily = _series_sum_daily([item], {card_id: points}, window_days=window_days, ref_date=ref_date)
        spark = [point["value"] for point in downsample(daily, SPARK_POINTS)]
        _CARD_SPARK_CACHE[(version, card_id, window_days)] = spark
        out[card_id] = list(spark)
    return out


# --- card-page price position ----------------------------------------------------


def _drop_spikes(points: list[tuple[str, float]]) -> list[tuple[str, float]]:
    """Drop single points more than MAX_STEP_MULTIPLE x off BOTH neighbours (a
    glitch print, not a move)."""
    return market_index.drop_spikes(points, MAX_STEP_MULTIPLE)


def _raw_main_points(
    connection: sqlite3.Connection, card_id: str, language: str | None, *, variant: str | None, start: str, end: str
) -> list[tuple[str, float]]:
    columns = _table_columns(connection, "card_price_history_daily")
    if "main_raw_market_price" not in columns:
        main_col, variant_col = "NULL", "NULL"
    else:
        main_col = "main_raw_market_price"
        variant_col = "main_raw_variant" if "main_raw_variant" in columns else "NULL"
    rows = connection.execute(
        f"SELECT price_date, display_currency_code, default_raw_market_price, {main_col}, {variant_col} "
        "FROM card_price_history_daily WHERE card_id = ? AND price_date BETWEEN ? AND ? ORDER BY price_date",
        (card_id, start, end),
    ).fetchall()
    main_rows = [(str(r[0])[:10], _as_float(r[3]), r[4]) for r in rows if _as_float(r[3]) is not None]
    if main_rows:
        if variant:
            want = _variant_match_key(_normalized_variant_label(variant))
            chosen = next(
                (v for _, _, v in reversed(main_rows) if _variant_match_key(_normalized_variant_label(v)) == want), None
            )
            if chosen is None:
                return []
        else:
            chosen = main_rows[-1][2]
        return [(day, value) for day, value, v in main_rows if v == chosen]
    if _is_japanese(card_id, language):
        return []
    return [
        (str(r[0])[:10], float(r[2]))
        for r in rows
        if str(r[1] or "USD").upper() == "USD" and _as_float(r[2]) is not None
    ]


def _cell_points(
    connection: sqlite3.Connection,
    card_id: str,
    *,
    lane: str,
    variant: str | None,
    condition: str | None,
    grader: str | None,
    grade: str | None,
    start: str,
    end: str,
) -> list[tuple[str, float]]:
    if not _table_exists(connection, "card_price_history_cell"):
        return []
    sql = (
        "SELECT price_date, variant_key, market FROM card_price_history_cell "
        "WHERE card_id = ? AND provider = ? AND price_date BETWEEN ? AND ? AND +lane = ? AND market > 0 "
        "AND COALESCE(is_perfect, 0) = 0 AND COALESCE(is_signed, 0) = 0 AND COALESCE(is_error, 0) = 0 "
        "AND UPPER(COALESCE(currency_code, 'USD')) = 'USD'"
    )
    params: list[Any] = [card_id, pricing_provider(), start, end, lane]
    if lane == "graded":
        sql += " AND UPPER(grader) = ?"
        params.append(str(grader or "").upper())
        try:
            sql += " AND CAST(grade AS REAL) = ?"
            params.append(float(str(grade)))
        except ValueError:
            sql += " AND UPPER(grade) = ?"
            params.append(str(grade or "").upper())
    else:
        sql += " AND UPPER(condition) = ?"
        params.append(str(condition or "").upper())
    rows = connection.execute(sql + " ORDER BY price_date", params).fetchall()
    if not rows:
        return []
    keys = [_variant_match_key(_normalized_variant_label(r[1])) for r in rows]
    if variant:
        chosen = _variant_match_key(_normalized_variant_label(variant))
    else:
        chosen = keys[-1]  # the newest observed printing
    by_day: dict[str, float] = {}
    for (day, _, market), key in zip(rows, keys):
        if key == chosen:
            day = str(day)[:10]
            by_day[day] = min(float(market), by_day.get(day, float(market)))
    return sorted(by_day.items())


def price_position(
    connection: sqlite3.Connection,
    card_id: str,
    *,
    variant: str | None = None,
    condition: str | None = None,
    grader: str | None = None,
    grade: str | None = None,
    today: date | None = None,
) -> dict[str, Any] | None:
    """{currentUsd, lowUsd, highUsd, percentile, windowLabel} for one card's raw
    (default) or graded price against its own recent range, or None when there
    is not enough trustworthy data. Raises KeyError for an unknown card."""
    row = connection.execute("SELECT id, language FROM cards WHERE id = ?", (card_id,)).fetchone()
    if row is None:
        raise KeyError(card_id)
    language = row[1]
    today = today or datetime.now(timezone.utc).date()
    end = today.isoformat()
    start = (today - timedelta(days=max(POSITION_WINDOWS))).isoformat()
    graded = bool(grader and grade)
    condition_code = POSITION_CONDITIONS.get(str(condition or "").strip().upper()) if condition else None
    if condition and condition_code is None:
        return None
    if graded:
        if _is_japanese(card_id, language):
            return None  # Scrydex JP graded values may be yen stamped USD
        points = _cell_points(
            connection, card_id, lane="graded", variant=variant, condition=None, grader=grader, grade=grade,
            start=start, end=end,
        )
    elif condition_code and condition_code != "NM":
        if _is_japanese(card_id, language):
            return None
        points = _cell_points(
            connection, card_id, lane="raw", variant=variant, condition=condition_code, grader=None, grade=None,
            start=start, end=end,
        )
    else:
        points = _raw_main_points(connection, card_id, language, variant=variant, start=start, end=end)
    if not points:
        return None
    # Stale: the newest observation is too old to be "the price now".
    if points[-1][0] < price_quality.stale_cutoff(today):
        return None
    # A newest point that teleported from the one before is a glitch, not a price.
    if len(points) >= 2 and has_outlier_step([points[-2][1], points[-1][1]], max_multiple=MAX_STEP_MULTIPLE):
        return None
    points = _drop_spikes(points)
    current = points[-1][1]
    if not graded and condition_code in (None, "NM"):
        facts = price_quality.load_price_quality(connection, [card_id]).get(card_id) or {}
        psa10 = (facts.get("psa10") or {}).get(_variant_match_key(_normalized_variant_label(variant)))
        if psa10 is not None and current > psa10 * price_quality.RAW_OVER_PSA10_MARGIN:
            return None
    first = date.fromisoformat(points[0][0])
    label = NEUTRAL_WINDOW
    window_points = points
    for days in POSITION_WINDOWS:
        window_start = today - timedelta(days=days)
        if first <= window_start + timedelta(days=COVERED_SLACK_DAYS.get(days, 7)):
            label = WINDOW_PHRASES.get(days, NEUTRAL_WINDOW)
            window_points = [p for p in points if p[0] >= window_start.isoformat()]
            break
    else:
        if (date.fromisoformat(points[-1][0]) - first).days < POSITION_MIN_SPAN_DAYS:
            return None
    values = [value for _, value in window_points]
    if len({round(v, 2) for v in values}) < MIN_DISTINCT_PRICES:
        return None
    low, high = min(values), max(values)
    if high <= low:
        return None
    return {
        "currentUsd": round(current, 2),
        "lowUsd": round(low, 2),
        "highUsd": round(high, 2),
        "percentile": round((current - low) / (high - low) * 100.0),
        "windowLabel": label,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compute the market_analytics tables.")
    parser.add_argument("--compute", action="store_true", required=True)
    parser.add_argument("--database-path", required=True)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--as-of", help="Pretend today is this date (stale local DBs).")
    args = parser.parse_args(argv)
    connection = connect(Path(args.database_path), timeout_seconds=30.0)
    today = date.fromisoformat(args.as_of) if args.as_of else None
    print(refresh_market_analytics(connection, force=args.force, today=today))
    return 0


if __name__ == "__main__":
    sys.exit(main())
