"""Trending cards: the biggest raw-price risers or fallers over 1d/7d/30d.

Built on the Top Trends machinery in ``market_movers`` (same date-scan, same
same-source/same-printing USD pairing, same distinct-price and outlier-step
series filters) with these owner rules on top:
- raw main-lane price only (main lane when "now" has one, else USD
  default-raw for non-Japanese cards — the ``_usd_pair`` rule), USD only;
- prices are short medians: "now" = median of the last 3 daily prices,
  "then" = median of the 3 nearest the window start (>= 2 points each; 1d
  uses the last 2 vs the 2 before them); ``priceNow`` (the now-median) >= $20;
- "then" strictly older than "now";
- the move must hold (>= 2 of the last 3 prices within 15% of the
  now-median), |change| under a per-window plausibility cap, and a
  listing-like price (.99 / whole dollar) moving >= 50% must be flat for
  3 days; a >= 50% move needs >= 3 distinct prices inside the window
  (single-step repricing in a thin market is dropped);
- ``max(then, now) / min(then, now)`` above the movers glitch cap is dropped
  in either direction;
- FALLING skips sets released in the last ``NEW_SET_EXCLUSION_DAYS`` (new
  sets always drop); RISING keeps them; an unknown release date keeps the card;
- one row per card_id (a card's printing is pinned by ``main_raw_variant``).

``build_trending_pool`` does the two heavy history reads once per window and
keeps only the per-game, per-direction head of the ranking (bounded memory);
``select_trending`` walks that head through the series filter. The service
caches both per version token.
"""

from __future__ import annotations

import sqlite3
import statistics
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta, timezone
from typing import Any

from catalog_tools import SUPPORTED_GAMES, _table_columns, utc_now
from duplicate_cards import canonical_ids
from market_movers import (
    CANDIDATE_BATCH,
    CANDIDATE_MAX_EXAMINED,
    DEFAULT_MAX_CHANGE_PCT,
    MIN_DISTINCT_PRICES,
    NOW_TOLERANCE_DAYS,
    SOURCE_DEFAULT_RAW,
    SOURCE_MAIN_RAW,
    Candidate,
    _as_float,
    _card_games_and_languages,
    _dates_in_window,
    _is_japanese,
    has_outlier_step,
)

DIRECTION_RISING = "rising"
DIRECTION_FALLING = "falling"
DIRECTIONS = (DIRECTION_RISING, DIRECTION_FALLING)
WINDOW_DAYS = {"1d": 1, "7d": 7, "30d": 30}
GAME_ALL = "all"
DEFAULT_DIRECTION = DIRECTION_RISING
DEFAULT_WINDOW = "7d"
DEFAULT_GAME = "pokemon"
MAX_LIMIT = 50
MIN_PRICE_USD = 20.0
NEW_SET_EXCLUSION_DAYS = 30
# "then" may sit this far before the window edge (sync holes), scaled so a
# 1d window still means roughly a day.
THEN_TOLERANCE_BY_WINDOW = {1: 1, 7: 3, 30: 7}
# The distinct-price filter needs history even for 1d/7d windows.
MIN_SERIES_LOOKBACK_DAYS = 30
# Prices are short medians (3 days; 2 for 1d), not single days.
# Persistence: >= 2 of the last 3 prices within this fraction of the now-median.
HOLD_TOLERANCE = 0.15
# Plausibility cap on |changePercent|; beyond it is a data glitch.
MAX_ABS_CHANGE_PCT = 300.0
# 30d is tighter: thin markets re-listed at .99 prices drifted past 200% over a month.
MAX_ABS_CHANGE_PCT_BY_WINDOW = {1: 150.0, 7: 300.0, 30: 200.0}
# Listing-like price (.99 / whole dollar) with a big move must be flat (all 3
# recent points within this spread) or it is dropped.
LISTING_GUARD_MIN_CHANGE_PCT = 50.0
LISTING_GUARD_SPREAD = 0.10
# A big move (|change| >= this) needs >= THIN_MARKET_MIN_DISTINCT distinct
# daily prices from the oldest then-point to the newest now-point: one
# repricing step in a thin market is not a trend.
THIN_MARKET_MIN_CHANGE_PCT = 50.0
THIN_MARKET_MIN_DISTINCT = 3
# Now-side scan: enough dates for 4 lane points (1d needs now pair + then pair).
_NOW_SIDE_SCAN_DAYS = NOW_TOLERANCE_DAYS + 5
_NOW_SIDE_POINTS = 4

_Point = tuple[str, float]  # (price_date, USD value)


@dataclass
class TrendingPool:
    window_days: int
    as_of_date: str | None
    series_start: str | None
    # (game, direction) -> ranked candidates, best first, capped.
    ranked: dict[tuple[str, str], list[Candidate]] = field(default_factory=dict)
    release_dates: dict[str, str | None] = field(default_factory=dict)
    # TCGplayer-only copy -> the Scrydex card it is shown as (duplicate_cards.py).
    canonical: dict[str, str] = field(default_factory=dict)


def validate_params(
    *, direction: str | None, window: str | None, game: str | None, limit: Any
) -> tuple[str, str, str, int]:
    """Normalized (direction, window, game, limit); ValueError with a
    client-facing message on bad input."""
    direction = (direction or DEFAULT_DIRECTION).strip().lower()
    if direction not in DIRECTIONS:
        raise ValueError("direction must be rising or falling")
    window = (window or DEFAULT_WINDOW).strip().lower()
    if window not in WINDOW_DAYS:
        raise ValueError("window must be one of 1d, 7d, 30d")
    game = (game or DEFAULT_GAME).strip().lower()
    if game != GAME_ALL and game not in SUPPORTED_GAMES:
        raise ValueError(f"game must be 'all' or one of {', '.join(SUPPORTED_GAMES)}")
    if limit in (None, ""):
        limit_value = MAX_LIMIT
    else:
        try:
            limit_value = int(limit)
        except (TypeError, ValueError):
            raise ValueError("limit must be an integer") from None
        if limit_value < 1:
            raise ValueError("limit must be between 1 and 50")
        limit_value = min(limit_value, MAX_LIMIT)
    return direction, window, game, limit_value


def _parse_release_date(value: Any) -> str | None:
    """Scrydex stores ``2024/11/08``; normalize to ISO or None."""
    if not value:
        return None
    text = str(value).strip().replace("/", "-")[:10]
    try:
        return date.fromisoformat(text).isoformat()
    except ValueError:
        return None


def _release_dates(connection: sqlite3.Connection, card_ids: list[str]) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    card_columns = _table_columns(connection, "cards")
    card_release = "c.set_release_date" if "set_release_date" in card_columns else "NULL"
    for offset in range(0, len(card_ids), 900):
        chunk = card_ids[offset : offset + 900]
        rows = connection.execute(
            f"SELECT c.id, COALESCE(e.release_date, {card_release}) "
            "FROM cards c LEFT JOIN expansions e ON e.id = c.set_id "
            f"WHERE c.id IN ({','.join('?' for _ in chunk)})",
            tuple(chunk),
        ).fetchall()
        for card_id, release in rows:
            out[str(card_id)] = _parse_release_date(release)
    return out


def _is_new_set(release_date: str | None, today: date) -> bool:
    if release_date is None:
        return False
    return date.fromisoformat(release_date) > today - timedelta(days=NEW_SET_EXCLUSION_DAYS)


def _within_glitch_cap(price_then: float, price_now: float, max_change_pct: float) -> bool:
    ratio = max(price_then, price_now) / min(price_then, price_now)
    return ratio <= 1.0 + max_change_pct / 100.0


def _median(values: list[float]) -> float:
    return float(statistics.median(values))


def _is_listing_like(price: float) -> bool:
    cents = round(price * 100) % 100
    return cents in (0, 99)


def _now_side(
    connection: sqlite3.Connection,
    *,
    ref_date: date,
    has_main_column: bool,
    has_main_variant_column: bool,
    points_needed: int = _NOW_SIDE_POINTS,
) -> tuple[dict[str, tuple[list[_Point], list[_Point]]], dict[str, Any]]:
    """Per card, newest-first: (main-lane points of the newest printing,
    USD default-raw points), each capped at ``points_needed``; plus that
    printing (``main_raw_variant``) per card. Stops early once every
    main-lane card is full."""
    main_col = "main_raw_market_price" if has_main_column else "NULL"
    variant_col = "main_raw_variant" if has_main_variant_column else "NULL"
    out: dict[str, tuple[list[_Point], list[_Point]]] = {}
    variants: dict[str, Any] = {}
    start = (ref_date - timedelta(days=_NOW_SIDE_SCAN_DAYS)).isoformat()
    for price_date in _dates_in_window(connection, start, ref_date.isoformat()):
        rows = connection.execute(
            "SELECT card_id, display_currency_code, default_raw_market_price, "
            f"{main_col}, {variant_col} FROM card_price_history_daily WHERE price_date = ?",
            (price_date,),
        )
        for card_id, currency, default_raw, main_raw, variant in rows:
            entry = out.get(card_id)
            if entry is None:
                entry = out[card_id] = ([], [])
            main_points, default_points = entry
            main_value = _as_float(main_raw)
            if main_value is not None and len(main_points) < points_needed:
                if not main_points:
                    variants[card_id] = variant
                if variants.get(card_id) == variant:
                    main_points.append((price_date, main_value))
            default_value = _as_float(default_raw)
            if (
                default_value is not None
                and len(default_points) < points_needed
                and str(currency or "USD").upper() == "USD"
            ):
                default_points.append((price_date, default_value))
        if variants and all(len(out[c][0]) >= points_needed for c in variants):
            break
    return out, variants


def _then_points(
    connection: sqlite3.Connection,
    specs: dict[str, tuple[str, Any]],
    *,
    start: str,
    end: str,
    has_main_column: bool,
    has_main_variant_column: bool,
    stop_after: str | None = None,
) -> dict[str, list[_Point]]:
    """Lane points in [start, end] for ``specs`` (card_id -> (source, variant)),
    one date at a time like the movers scan."""
    main_col = "main_raw_market_price" if has_main_column else "NULL"
    variant_col = "main_raw_variant" if has_main_variant_column else "NULL"
    out: dict[str, list[_Point]] = {}
    for price_date in _dates_in_window(connection, start, end):
        rows = connection.execute(
            "SELECT card_id, display_currency_code, default_raw_market_price, "
            f"{main_col}, {variant_col} FROM card_price_history_daily WHERE price_date = ?",
            (price_date,),
        )
        for card_id, currency, default_raw, main_raw, variant in rows:
            spec = specs.get(card_id)
            if spec is None:
                continue
            source, want_variant = spec
            if source == SOURCE_MAIN_RAW:
                value = _as_float(main_raw) if variant == want_variant else None
            else:
                value = _as_float(default_raw) if str(currency or "USD").upper() == "USD" else None
            if value is not None:
                out.setdefault(card_id, []).append((price_date, value))
        # Newest-first: past the anchor, older dates can't beat 3 points
        # already within a day of it.
        if stop_after is not None and price_date <= stop_after and all(len(v) >= 3 for v in out.values()):
            break
    return out


def _closest(points: list[_Point], anchor: str, count: int) -> list[_Point]:
    anchor_date = date.fromisoformat(anchor)
    return sorted(
        points,
        key=lambda p: (abs((date.fromisoformat(p[0]) - anchor_date).days), p[0]),
    )[:count]


def passes_move_guards(
    *, recent: list[float], now_median: float, change_pct: float, window_days: int
) -> bool:
    """Persistence, plausibility cap and listing-like guard. ``recent`` is the
    last <= 3 daily prices, newest first."""
    if abs(change_pct) > MAX_ABS_CHANGE_PCT_BY_WINDOW.get(window_days, MAX_ABS_CHANGE_PCT):
        return False
    held = sum(1 for p in recent if abs(p - now_median) <= HOLD_TOLERANCE * now_median)
    if held < 2:
        return False
    if abs(change_pct) >= LISTING_GUARD_MIN_CHANGE_PCT and (
        _is_listing_like(now_median) or _is_listing_like(recent[0])
    ):
        if len(recent) < 3 or max(recent) > min(recent) * (1.0 + LISTING_GUARD_SPREAD):
            return False
    return True


def build_trending_pool(
    connection: sqlite3.Connection,
    *,
    window_days: int,
    today: date | None = None,
    min_price_usd: float = MIN_PRICE_USD,
    max_change_pct: float = DEFAULT_MAX_CHANGE_PCT,
    per_bucket: int = CANDIDATE_MAX_EXAMINED,
) -> TrendingPool:
    today = today or datetime.now(timezone.utc).date()
    pool = TrendingPool(window_days=window_days, as_of_date=None, series_start=None)
    row = connection.execute("SELECT MAX(price_date) FROM card_price_history_daily").fetchone()
    max_date_raw = row[0] if row is not None else None
    if not max_date_raw:
        return pool
    try:
        ref_date = date.fromisoformat(str(max_date_raw)[:10])
    except ValueError:
        return pool
    pool.as_of_date = ref_date.isoformat()
    if (today - ref_date).days > NOW_TOLERANCE_DAYS:
        return pool  # stale sync: no trend

    history_columns = _table_columns(connection, "card_price_history_daily")
    has_main_column = "main_raw_market_price" in history_columns
    has_main_variant_column = "main_raw_variant" in history_columns
    now_count = 2 if window_days == 1 else 3
    now_side, variants = _now_side(
        connection, ref_date=ref_date,
        has_main_column=has_main_column, has_main_variant_column=has_main_variant_column,
        points_needed=_NOW_SIDE_POINTS if window_days == 1 else 3,
    )
    freshest = (ref_date - timedelta(days=NOW_TOLERANCE_DAYS)).isoformat()

    # Lane per card: main lane whenever "now" has one (never demoted to
    # Scrydex), else USD default-raw for non-Japanese cards.
    lanes: dict[str, tuple[str, Any, list[_Point]]] = {}
    for card_id, (main_points, default_points) in now_side.items():
        if main_points:
            lanes[card_id] = (SOURCE_MAIN_RAW, variants.get(card_id), main_points)
        elif default_points:
            lanes[card_id] = (SOURCE_DEFAULT_RAW, None, default_points)
    del now_side
    # Cheap floor before the catalog read: the now-median must clear it.
    lanes = {
        card_id: lane for card_id, lane in lanes.items()
        if lane[2][0][0] >= freshest
        and len(lane[2]) >= 2
        and _median([p[1] for p in lane[2][:now_count]]) >= min_price_usd
    }
    games = _card_games_and_languages(connection, list(lanes))
    lanes = {
        card_id: lane for card_id, lane in lanes.items()
        # English only: JP raw prices are the unreliable lane (owner, 2026-12-03).
        if card_id in games
        and not _is_japanese(card_id, games[card_id][1])
    }

    then_end = ref_date - timedelta(days=window_days)
    if window_days == 1:
        # 1d: the two points right before the "now" pair (no sync holes wider
        # than THEN_TOLERANCE_BY_WINDOW[1] + 2 days).
        then_by_card = {}
        for card_id, lane in lanes.items():
            oldest_now = date.fromisoformat(lane[2][now_count - 1][0])
            floor = (oldest_now - timedelta(days=THEN_TOLERANCE_BY_WINDOW[1] + 2)).isoformat()
            then_by_card[card_id] = [p for p in lane[2][now_count:now_count + 2] if p[0] >= floor]
        then_start = then_end - timedelta(days=THEN_TOLERANCE_BY_WINDOW[1])
    else:
        then_start = then_end - timedelta(days=THEN_TOLERANCE_BY_WINDOW.get(window_days, 7))
        raw_then = _then_points(
            connection,
            {card_id: (lane[0], lane[1]) for card_id, lane in lanes.items()},
            start=then_start.isoformat(),
            end=(then_end + timedelta(days=1)).isoformat(),
            has_main_column=has_main_column,
            has_main_variant_column=has_main_variant_column,
            stop_after=(then_end - timedelta(days=1)).isoformat(),
        )
        then_by_card = {
            card_id: _closest(points, then_end.isoformat(), 3) for card_id, points in raw_then.items()
        }
    pool.series_start = min(then_start, ref_date - timedelta(days=MIN_SERIES_LOOKBACK_DAYS)).isoformat()

    candidates: list[Candidate] = []
    for card_id, (source, variant, points) in lanes.items():
        now_points = points[:now_count]
        then_points = then_by_card.get(card_id) or []
        if len(then_points) < 2:
            continue
        if max(p[0] for p in then_points) >= min(p[0] for p in now_points):
            continue  # "then" must be strictly older than "now"
        price_now = _median([p[1] for p in now_points])
        price_then = _median([p[1] for p in then_points])
        if price_now < min_price_usd or price_then <= 0 or price_now == price_then:
            continue
        if not _within_glitch_cap(price_then, price_now, max_change_pct):
            continue
        change_pct = (price_now - price_then) / price_then * 100.0
        if not passes_move_guards(
            recent=[p[1] for p in points[:3]], now_median=price_now,
            change_pct=change_pct, window_days=window_days,
        ):
            continue
        candidates.append(
            Candidate(
                card_id=card_id,
                game=games[card_id][0],
                source=source,
                currency="USD",
                price_then=price_then,
                price_now=price_now,
                then_date=min(p[0] for p in then_points),
                now_date=now_points[0][0],
                change_pct=change_pct,
                main_variant=variant if source == SOURCE_MAIN_RAW else None,
            )
        )

    pool.release_dates = _release_dates(
        connection, [c.card_id for c in candidates if c.change_pct < 0]
    )
    by_bucket: dict[tuple[str, str], list[Candidate]] = {}
    for candidate in candidates:
        if candidate.change_pct > 0:
            by_bucket.setdefault((candidate.game, DIRECTION_RISING), []).append(candidate)
        elif not _is_new_set(pool.release_dates.get(candidate.card_id), today):
            by_bucket.setdefault((candidate.game, DIRECTION_FALLING), []).append(candidate)
    for (game, direction), rows in by_bucket.items():
        sign = -1.0 if direction == DIRECTION_RISING else 1.0
        rows.sort(key=lambda c: (sign * c.change_pct, c.card_id))
        pool.ranked[(game, direction)] = rows[:per_bucket]
    kept = [c for rows in pool.ranked.values() for c in rows]
    pool.canonical = canonical_ids(connection, [c.card_id for c in kept])
    pool.release_dates = _release_dates(connection, [*(c.card_id for c in kept), *pool.canonical.values()])
    return pool


def _dated_series(
    connection: sqlite3.Connection,
    candidates: list[Candidate],
    *,
    start: str,
    end: str,
    has_main_column: bool,
    has_main_variant_column: bool,
) -> dict[str, list[_Point]]:
    """Like ``market_movers._series_for_candidates`` (same lane/printing/USD
    rules) but keeps the dates."""
    if not candidates:
        return {}
    by_id = {c.card_id: c for c in candidates}
    main_col = "main_raw_market_price" if has_main_column else "NULL"
    variant_col = "main_raw_variant" if has_main_variant_column else "NULL"
    rows = connection.execute(
        "SELECT card_id, price_date, display_currency_code, "
        f"default_raw_market_price, {main_col}, {variant_col} "
        "FROM card_price_history_daily "
        f"WHERE card_id IN ({','.join('?' for _ in by_id)}) AND price_date BETWEEN ? AND ? "
        "ORDER BY card_id, price_date ASC",
        (*by_id.keys(), start, end),
    ).fetchall()
    out: dict[str, list[_Point]] = {card_id: [] for card_id in by_id}
    for card_id, price_date, currency, default_raw, main_raw, variant in rows:
        candidate = by_id[str(card_id)]
        if candidate.source == SOURCE_MAIN_RAW:
            value = _as_float(main_raw) if variant == candidate.main_variant else None
        else:
            value = _as_float(default_raw) if str(currency or "USD").upper() == "USD" else None
        if value is not None:
            out[str(card_id)].append((str(price_date), value))
    return out


def _surviving(
    connection: sqlite3.Connection, pool: TrendingPool, *, game: str, direction: str, limit: int
) -> list[Candidate]:
    rows = pool.ranked.get((game, direction)) or []
    if not rows or pool.series_start is None or pool.as_of_date is None:
        return []
    history_columns = _table_columns(connection, "card_price_history_daily")
    kept: list[Candidate] = []
    kept_ids: set[str] = set()
    for offset in range(0, len(rows), CANDIDATE_BATCH):
        batch = rows[offset : offset + CANDIDATE_BATCH]
        series = _dated_series(
            connection, batch, start=pool.series_start, end=pool.as_of_date,
            has_main_column="main_raw_market_price" in history_columns,
            has_main_variant_column="main_raw_variant" in history_columns,
        )
        for candidate in batch:
            dated = series.get(candidate.card_id) or []
            points = [value for _, value in dated]
            if len({round(p, 2) for p in points}) < MIN_DISTINCT_PRICES:
                continue
            if has_outlier_step(points):
                continue
            if abs(candidate.change_pct) >= THIN_MARKET_MIN_CHANGE_PCT:
                # then_date is the OLDEST then-point.
                in_window = {
                    round(v, 2) for d, v in dated if candidate.then_date <= d <= candidate.now_date
                }
                if len(in_window) < THIN_MARKET_MIN_DISTINCT:
                    continue
            shown_id = pool.canonical.get(candidate.card_id, candidate.card_id)
            if shown_id in kept_ids:
                continue
            kept_ids.add(shown_id)
            kept.append(replace(candidate, card_id=shown_id))
            if len(kept) >= limit:
                return kept
    return kept


def _metadata(connection: sqlite3.Connection, card_ids: list[str]) -> dict[str, dict[str, Any]]:
    if not card_ids:
        return {}
    rows = connection.execute(
        "SELECT id, name, number, set_name, image_small_url FROM cards "
        f"WHERE id IN ({','.join('?' for _ in card_ids)})",
        tuple(card_ids),
    ).fetchall()
    return {
        str(r[0]): {"name": r[1], "number": r[2], "setName": r[3], "imageUrl": r[4]}
        for r in rows
    }


def select_trending(
    connection: sqlite3.Connection,
    pool: TrendingPool,
    *,
    direction: str,
    game: str,
    window: str,
    limit: int = MAX_LIMIT,
) -> dict[str, Any]:
    games = list(SUPPORTED_GAMES) if game == GAME_ALL else [game]
    winners: list[Candidate] = []
    for game_id in games:
        winners.extend(_surviving(connection, pool, game=game_id, direction=direction, limit=limit))
    sign = -1.0 if direction == DIRECTION_RISING else 1.0
    winners.sort(key=lambda c: (sign * c.change_pct, c.card_id))
    winners = winners[:limit]
    metadata = _metadata(connection, [c.card_id for c in winners])
    items: list[dict[str, Any]] = []
    for candidate in winners:
        meta = metadata.get(candidate.card_id)
        if meta is None:
            continue
        items.append(
            {
                "cardId": candidate.card_id,
                "game": candidate.game,
                "name": meta["name"],
                "number": meta["number"],
                "setName": meta["setName"],
                "imageUrl": meta["imageUrl"],
                "priceNow": round(candidate.price_now, 2),
                "pricePrev": round(candidate.price_then, 2),
                "changePercent": round(candidate.change_pct, 1),
                "currencyCode": "USD",
                "setReleaseDate": pool.release_dates.get(candidate.card_id),
            }
        )
    return {
        "computedAt": utc_now(),
        "window": window,
        "direction": direction,
        "game": game,
        "items": items,
    }


def compute_trending_cards(
    connection: sqlite3.Connection,
    *,
    direction: str = DEFAULT_DIRECTION,
    window: str = DEFAULT_WINDOW,
    game: str = DEFAULT_GAME,
    limit: int = MAX_LIMIT,
    today: date | None = None,
    min_price_usd: float = MIN_PRICE_USD,
) -> dict[str, Any]:
    """Uncached one-shot (tests, tools); the service caches the pool."""
    pool = build_trending_pool(
        connection, window_days=WINDOW_DAYS[window], today=today, min_price_usd=min_price_usd
    )
    return select_trending(connection, pool, direction=direction, game=game, window=window, limit=limit)


def slice_payload(payload: dict[str, Any], limit: int) -> dict[str, Any]:
    if len(payload.get("items") or []) <= limit:
        return payload
    return {**payload, "items": payload["items"][:limit]}


__all__ = [
    "DIRECTIONS",
    "GAME_ALL",
    "MAX_LIMIT",
    "MIN_PRICE_USD",
    "NEW_SET_EXCLUSION_DAYS",
    "WINDOW_DAYS",
    "TrendingPool",
    "build_trending_pool",
    "compute_trending_cards",
    "select_trending",
    "slice_payload",
    "validate_params",
]
