"""Watchlist price targets: the per-row ``target`` object and the
market-price target alerts (docs/watchlist-price-targets-plan-2026-11-28.md).

Two halves, both pure over a sqlite connection:

- ``build_target`` turns numbers the favorites compute already has (market,
  target, start price, the 30-day series, the watch's deal-radar listings) into
  the contract object. No eBay call, no extra history read: the listing comes
  from ``deal_alerts`` (rows the deal radar already validated as US + Near Mint
  or better), the series from the row's own 30-day sparkline read.
- ``run_market_target_alerts`` is the post-sync job. One alert per CROSSING
  in the target's direction, re-armed only once the market moves back
  REARM_HYSTERESIS_PCT past the target the other way.

Direction (owner rule, 2026-11-29): a target set ABOVE the market price is an
"up" target (sell / tell me when it climbs) and hits when the market rises to
or above it; set at/below, it is a "down" target (buy) and hits when the
market falls to or under it. The set-time price is
``card_favorites.target_set_price_cents``; a target without one gets it
derived from the dated history (``derive_set_price_cents``) and pinned there,
so the read never drifts as the window slides.
  Rows land in ``watch_target_alerts`` (NOT ``deal_alerts``: that table's
  readers assume every row is an eBay listing — sweep, re-arm, new-low bar,
  the Deals band) and are pushed through the market-alerts limiter.

Money: this module's API speaks DOLLARS in the contract object and integer
CENTS everywhere it compares.
"""

from __future__ import annotations

import math
import sqlite3
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable, Mapping, Sequence

STATE_HIT = "hit"
STATE_CLOSE = "close"
STATE_FAR = "far"
STATE_NONE = "none"

HIT_BY_MARKET = "market"
HIT_BY_LISTING = "listing"

#: Set below the market: hits on the way down (buy).
DIRECTION_DOWN = "down"
#: Set above the market: hits on the way up (sell / "tell me when it climbs").
DIRECTION_UP = "up"

#: "Close" = within 10%: a down target's market <= target x 1.10, an up
#: target's market x 1.10 >= target.
CLOSE_PCT = 10.0
#: A watch that crossed re-arms only after the market is back 3% past the
#: target the other way. 3% sits above day-to-day TCGplayer jitter on a quiet
#: card (a $40 down target needs $41.20+), so a price wobbling across the line
#: does not buzz the user every sync.
REARM_HYSTERESIS_PCT = 3.0
#: Unsent target alerts stay pushable this long (the limiter sends one push a
#: day and deals go first, so a target can wait a day or two).
PENDING_MAX_AGE_HOURS = 72

SUGGESTION_LOW_30D = "low_30d"
SUGGESTION_UNDER_MARKET_10 = "under_market_10"
UNDER_MARKET_PCT = 10.0

SIDE_ABOVE = "above"
SIDE_BELOW = "below"

ENABLED_ENV = "WATCH_TARGET_ALERTS_ENABLED"


# --- schema -------------------------------------------------------------------


def ensure_schema(connection: sqlite3.Connection) -> None:
    """Two small tables (one row per watch with a target / per crossing). Safe
    at startup: both start empty and stay tiny (crash-loop rule)."""
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS watch_target_state (
            owner_user_id TEXT NOT NULL,
            card_id TEXT NOT NULL,
            variant_key TEXT NOT NULL DEFAULT '',
            target_cents INTEGER NOT NULL,
            side TEXT NOT NULL,
            market_cents INTEGER,
            price_date TEXT,
            checked_at TEXT NOT NULL,
            PRIMARY KEY (owner_user_id, card_id, variant_key)
        )
        """
    )
    # The side machine's direction, pinned per (target, set time). NULL on
    # rows written before up targets existed = down.
    existing = _columns(connection, "watch_target_state")
    if "direction" not in existing:
        connection.execute("ALTER TABLE watch_target_state ADD COLUMN direction TEXT")
    if "target_set_at" not in existing:
        connection.execute("ALTER TABLE watch_target_state ADD COLUMN target_set_at TEXT")
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS watch_target_alerts (
            id TEXT PRIMARY KEY,
            owner_user_id TEXT NOT NULL,
            card_id TEXT NOT NULL,
            variant_key TEXT NOT NULL DEFAULT '',
            target_cents INTEGER NOT NULL,
            market_cents INTEGER NOT NULL,
            previous_cents INTEGER,
            price_date TEXT,
            created_at TEXT NOT NULL,
            push_sent_at TEXT
        )
        """
    )
    # Backstop for the state machine: one alert per (watch, target, price day).
    connection.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS idx_watch_target_alerts_crossing
        ON watch_target_alerts (owner_user_id, card_id, variant_key, target_cents, price_date)
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_watch_target_alerts_owner_created
        ON watch_target_alerts (owner_user_id, created_at DESC)
        """
    )


def _table_exists(connection: sqlite3.Connection, table: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1", (table,)
    ).fetchone()
    return row is not None


def _columns(connection: sqlite3.Connection, table: str) -> set[str]:
    return {str(row[1]) for row in connection.execute(f"PRAGMA table_info({table})").fetchall()}


# --- the contract object ------------------------------------------------------


def _step(price: float) -> float:
    if price < 10:
        return 0.25
    if price < 50:
        return 0.5
    if price < 200:
        return 1.0
    if price < 1000:
        return 5.0
    return 10.0


def round_suggestion(price: float) -> float:
    """Round DOWN to a price a person would type: quarters under $10, halves
    under $50, dollars under $200, $5 under $1,000, else $10. Down, so a
    suggestion never lands above the number it was derived from."""
    step = _step(float(price))
    # The epsilon keeps 45.0 at 45.0 instead of flooring float noise to 44.5.
    return round(math.floor(float(price) / step + 1e-9) * step, 2)


def target_suggestions(
    market_usd: float | None, low_30d_usd: float | None
) -> list[dict[str, Any]]:
    """30-day low, then 10% under market; rounded, deduped, and only when
    strictly below the current price (no current price -> none)."""
    if market_usd is None or market_usd <= 0:
        return []
    out: list[dict[str, Any]] = []
    raw = [
        (SUGGESTION_LOW_30D, low_30d_usd),
        (SUGGESTION_UNDER_MARKET_10, market_usd * (1 - UNDER_MARKET_PCT / 100.0)),
    ]
    seen: set[float] = set()
    for kind, value in raw:
        if value is None or value <= 0:
            continue
        price = round_suggestion(value)
        if price <= 0 or price >= market_usd or price in seen:
            continue
        seen.add(price)
        out.append({"kind": kind, "priceUsd": price})
    return out


def series_stats(values: Sequence[float] | None) -> tuple[float | None, float | None]:
    """(30-day low, 30-day change) from a full oldest->newest series, or
    (None, None) with fewer than two priced days."""
    priced = [float(v) for v in (values or []) if v is not None and float(v) > 0]
    if len(priced) < 2:
        return None, None
    return round(min(priced), 2), round(priced[-1] - priced[0], 2)


def window_change_pcts(
    series: Sequence[tuple[str, float]] | None, *, short_days: int = 7
) -> tuple[float | None, float | None]:
    """(``short_days`` % change, whole-window % change) from a dated
    oldest->newest series (the row's own 30-day read: no extra query).

    The window change runs first -> newest priced day, the same span the row
    chart draws. The short change measures from the last priced day at least
    ``short_days`` before the newest one; None when the series does not reach
    back that far, or with fewer than two priced days."""
    priced = [
        (str(day)[:10], float(value))
        for day, value in (series or ())
        if value is not None and float(value) > 0 and day
    ]
    if len(priced) < 2:
        return None, None
    newest_day, newest = priced[-1]
    window = round((newest - priced[0][1]) / priced[0][1] * 100.0, 2)
    try:
        cutoff = (date.fromisoformat(newest_day) - timedelta(days=short_days)).isoformat()
    except ValueError:
        return None, window
    base = None
    for day, value in priced:
        if day > cutoff:
            break
        base = value
    short = round((newest - base) / base * 100.0, 2) if base is not None else None
    return short, window


def _utc_z(value: Any) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return text
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass(frozen=True)
class WatchListing:
    total_cents: int
    url: str | None
    created_at: str


def listings_by_watch(
    connection: sqlite3.Connection, owner_user_id: str, *, now: datetime | None = None
) -> dict[tuple[str, str], list[WatchListing]]:
    """(card_id, variant_key) -> this owner's live, non-dismissed deal-radar
    listings, newest first. One owner-scoped indexed read; {} before the
    deal-radar tables exist."""
    if not _table_exists(connection, "deal_alerts"):
        return {}
    columns = _columns(connection, "deal_alerts")
    clauses = ["owner_user_id = ?"]
    params: list[Any] = [str(owner_user_id)]
    if "dismissed_at" in columns:
        clauses.append("dismissed_at IS NULL")
    if {"expired_at", "listing_ends_at"} <= columns:
        clauses.append("expired_at IS NULL AND (listing_ends_at IS NULL OR listing_ends_at > ?)")
        params.append((now or datetime.now(timezone.utc)).isoformat())
    variant = "COALESCE(variant_key, '')" if "variant_key" in columns else "''"
    rows = connection.execute(
        f"""
        SELECT card_id, {variant} AS variant_key, total_cents, url, created_at
        FROM deal_alerts
        WHERE {' AND '.join(clauses)}
        ORDER BY created_at DESC, id ASC
        """,
        params,
    ).fetchall()
    out: dict[tuple[str, str], list[WatchListing]] = {}
    for row in rows:
        if row[2] is None:
            continue
        out.setdefault((str(row[0]), str(row[1] or "")), []).append(
            WatchListing(total_cents=int(row[2]), url=row[3], created_at=str(row[4] or ""))
        )
    return out


def listing_fingerprint(connection: sqlite3.Connection, owner_user_id: str) -> str:
    """Cache-token part: moves when an alert lands, is dismissed, expires or
    passes its end time, so a cached Watchlist never shows a dead listing."""
    if not _table_exists(connection, "deal_alerts"):
        return "dl:none"
    columns = _columns(connection, "deal_alerts")
    dismissed = "COUNT(dismissed_at)" if "dismissed_at" in columns else "0"
    expired = "COUNT(expired_at)" if "expired_at" in columns else "0"
    ended = (
        "SUM(CASE WHEN listing_ends_at IS NOT NULL AND listing_ends_at <= ? THEN 1 ELSE 0 END)"
        if "listing_ends_at" in columns
        else "0"
    )
    params: list[Any] = []
    if "listing_ends_at" in columns:
        params.append(datetime.now(timezone.utc).isoformat())
    params.append(str(owner_user_id))
    row = connection.execute(
        f"SELECT COUNT(*), MAX(created_at), {dismissed}, {expired}, {ended} "
        "FROM deal_alerts WHERE owner_user_id = ?",
        params,
    ).fetchone()
    return "dl:" + ":".join(str(value) for value in (row or ()))


def pick_listing(
    listings: Sequence[WatchListing] | None, target_cents: int | None
) -> WatchListing | None:
    """Newest listing at/under the target, else the newest one."""
    if not listings:
        return None
    if target_cents is not None:
        for listing in listings:
            if listing.total_cents <= int(target_cents):
                return listing
    return listings[0]


def _moment(value: Any) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)


def _cents(usd: Any) -> int | None:
    if usd is None:
        return None
    value = float(usd)
    return int(round(value * 100)) if value > 0 else None


def derive_set_price_cents(
    *,
    target_set_at: Any,
    dated_series: Sequence[tuple[str, float]] | None,
    market_usd: float | None,
) -> int | None:
    """The market price when the target was set, read from the row's own
    dated series (for a target with no stored set-time price):

    - no priced day after the set day: today's market (what the user saw);
    - else the last priced day on/before the set day;
    - else (set before the series) the oldest priced day, nearest to the set.

    None without a set time or any priced day: the caller falls back to
    today's market and must not pin that guess."""
    set_moment = _moment(target_set_at)
    if set_moment is None:
        return None
    set_date = set_moment.date().isoformat()
    points = sorted(
        (str(day)[:10], cents)
        for day, value in (dated_series or ())
        if day and (cents := _cents(value)) is not None
    )
    if not points:
        return None
    before = [cents for day, cents in points if day <= set_date]
    after = [cents for day, cents in points if day > set_date]
    if not after:
        market = _cents(market_usd)
        return market if market is not None else before[-1]
    return before[-1] if before else after[0]


def target_direction(target_cents: int, set_price_cents: int | None) -> str:
    """Up when the target sat above the set-time price; else (at/below, or
    unknown) down: the buy-price default."""
    if set_price_cents is not None and int(set_price_cents) < int(target_cents):
        return DIRECTION_UP
    return DIRECTION_DOWN


def target_reached(direction: str, target_cents: int, market_cents: int) -> bool:
    if direction == DIRECTION_UP:
        return int(market_cents) >= int(target_cents)
    return int(market_cents) <= int(target_cents)


def build_target(
    *,
    target_cents: int | None,
    market_usd: float | None,
    start_usd: float | None,
    series: Sequence[float] | None,
    listings: Sequence[WatchListing] | None = None,
    target_set_at: Any = None,
    dated_series: Sequence[tuple[str, float]] | None = None,
    target_set_price_cents: int | None = None,
) -> dict[str, Any]:
    """The contract's ``target`` object for one watchlist entry.

    Direction comes from the set-time price (stored, else derived from
    ``target_set_at`` + ``dated_series``, else today's market). A hit is the
    market at/past the target in that direction; a listing hit only counts
    for a down target and only when found after the set."""
    low_30d, change_30d = series_stats(series)
    market = float(market_usd) if market_usd is not None and float(market_usd) > 0 else None
    suggestions = target_suggestions(market, low_30d)
    if target_cents is None or int(target_cents) <= 0:
        return {"state": STATE_NONE, "suggestions": suggestions}
    target_cents = int(target_cents)
    target_usd = target_cents / 100.0
    market_cents = _cents(market)
    set_price = (
        int(target_set_price_cents)
        if target_set_price_cents is not None and int(target_set_price_cents) > 0
        else derive_set_price_cents(
            target_set_at=target_set_at, dated_series=dated_series, market_usd=market
        )
    )
    set_moment = _moment(target_set_at)
    # No history to place the set: today's price. No set time at all (a
    # legacy row): the original buy-price reading.
    direction = target_direction(
        target_cents,
        set_price if set_price is not None else market_cents if set_moment is not None else None,
    )
    if set_moment is not None:
        # Only listings the radar found after the target existed.
        listings = [
            listing
            for listing in (listings or ())
            if (_moment(listing.created_at) or set_moment) > set_moment
        ]
    listing = pick_listing(listings, target_cents)
    market_hit = market_cents is not None and target_reached(direction, target_cents, market_cents)
    # A cheap listing is the buy side's news only.
    listing_hit = (
        direction == DIRECTION_DOWN
        and listing is not None
        and listing.total_cents <= target_cents
    )
    close = market is not None and (
        market * (1 + CLOSE_PCT / 100.0) >= target_usd - 1e-9
        if direction == DIRECTION_UP
        else market <= target_usd * (1 + CLOSE_PCT / 100.0) + 1e-9
    )
    if market_hit:
        state, hit_by = STATE_HIT, HIT_BY_MARKET
    elif listing_hit:
        state, hit_by = STATE_HIT, HIT_BY_LISTING
    elif close:
        state, hit_by = STATE_CLOSE, None
    else:
        state, hit_by = STATE_FAR, None
    # How far the market still has to move toward the target, in the
    # target's direction (<= 0 once there).
    distance = (
        round((target_usd - market) if direction == DIRECTION_UP else (market - target_usd), 2)
        if market is not None
        else None
    )
    return {
        "state": state,
        "hitBy": hit_by,
        "direction": direction,
        # Echo: lets the client tell this read from one for an older target.
        "targetPriceCents": target_cents,
        "distanceUsd": distance,
        # Share of TODAY'S price the market still has to move.
        "distancePct": round(distance / market * 100.0, 1) if distance is not None else None,
        "startPriceUsd": round(float(start_usd), 2) if start_usd is not None else None,
        # The 30-day PRICE change: negative = closer for a down target,
        # positive = closer for an up one.
        "momentum30dUsd": change_30d,
        "suggestions": suggestions,
        "cheapestListing": (
            {
                "priceUsd": round(listing.total_cents / 100.0, 2),
                "url": listing.url,
                "source": "ebay",
                "seenAt": _utc_z(listing.created_at),
            }
            if listing is not None
            else None
        ),
    }


# --- market-price target alerts ------------------------------------------------


def rearm_line_cents(target_cents: int) -> int:
    """A down target re-arms once the market is back above this."""
    return int(math.ceil(int(target_cents) * (1 + REARM_HYSTERESIS_PCT / 100.0)))


def rearm_floor_cents(target_cents: int) -> int:
    """An up target re-arms once the market is back below this."""
    return int(math.floor(int(target_cents) * (1 - REARM_HYSTERESIS_PCT / 100.0)))


def hit_side(direction: str) -> str:
    """The side of the target a hit lands on."""
    return SIDE_ABOVE if direction == DIRECTION_UP else SIDE_BELOW


def side_of(direction: str, target_cents: int, market_cents: int) -> str:
    """Which side of the target the market is on; the target itself counts as
    the hit side (at/under for down, at/over for up)."""
    reached = target_reached(direction, target_cents, market_cents)
    landing = hit_side(direction)
    if reached:
        return landing
    return SIDE_BELOW if landing == SIDE_ABOVE else SIDE_ABOVE


def next_side(
    *,
    prior_side: str | None,
    target_cents: int,
    market_cents: int,
    direction: str = DIRECTION_DOWN,
) -> tuple[str, bool]:
    """(new side, alert?) for one observation. ``prior_side`` None = no state
    for THIS target yet: record the side, never alert."""
    current = side_of(direction, target_cents, market_cents)
    if prior_side is None:
        return current, False
    landing = hit_side(direction)
    if prior_side != landing:
        # Armed: reaching the target is the crossing.
        return current, current == landing
    rearmed = (
        market_cents < rearm_floor_cents(target_cents)
        if direction == DIRECTION_UP
        else market_cents > rearm_line_cents(target_cents)
    )
    if rearmed:
        return (SIDE_BELOW if landing == SIDE_ABOVE else SIDE_ABOVE), False
    return landing, False


def _date_part(value: Any) -> str:
    return str(value or "")[:10]


def _seed_side(
    baseline: Any, target_cents: int, target_set_at: Any, direction: str = DIRECTION_DOWN
) -> str | None:
    """First observation of a target: the side of the PREVIOUS priced day, so
    the sync that crosses the line on the first day still alerts — but only
    when the target predates today's price (a target set after the user saw
    today's price is not news)."""
    points = getattr(baseline, "points", ()) or ()
    if len(points) < 2:
        return None
    current_date = _date_part(getattr(baseline, "current_market_date", None))
    set_date = _date_part(target_set_at)
    if not set_date or not current_date or set_date >= current_date:
        return None
    return side_of(direction, target_cents, int(points[-2].price_cents))


def baseline_dated_series(baseline: Any) -> list[tuple[str, float]]:
    """A ``watch_signals.WatchBaseline``'s points as the dated dollars series
    ``derive_set_price_cents`` reads."""
    return [
        (str(point.price_date), int(point.price_cents) / 100.0)
        for point in (getattr(baseline, "points", ()) or ())
        if point.price_cents
    ]


def baseline_direction(
    baseline: Any,
    *,
    target_cents: int | None = None,
    target_set_at: Any = None,
    set_price_cents: int | None = None,
) -> str:
    """The direction for a baseline-shaped watch (alerts, deal radar), by the
    same rule as ``build_target``: stored set price, else derived from its
    points, else its current market; no set time at all = down."""
    target = target_cents if target_cents is not None else getattr(baseline, "target_price_cents", None)
    if target is None:
        return DIRECTION_DOWN
    set_at = target_set_at if target_set_at is not None else getattr(baseline, "target_set_at", None)
    stored = set_price_cents if set_price_cents is not None else getattr(baseline, "target_set_price_cents", None)
    if stored is not None and int(stored) > 0:
        return target_direction(int(target), int(stored))
    if _moment(set_at) is None:
        return DIRECTION_DOWN
    market = getattr(baseline, "current_market_cents", None)
    price = derive_set_price_cents(
        target_set_at=set_at,
        dated_series=baseline_dated_series(baseline),
        market_usd=(int(market) / 100.0) if market else None,
    )
    return target_direction(int(target), price if price is not None else market)


def pin_set_price(
    connection: sqlite3.Connection,
    key: tuple[str, str, str],
    target_cents: int,
    set_price_cents: int,
) -> bool:
    """Store a derived set-time price on a target that has none, so its
    direction stops depending on how far back the history read reaches.
    Never overwrites, and only for the same target. Does not commit."""
    columns = _columns(connection, "card_favorites")
    if "target_set_price_cents" not in columns:
        return False
    variant = "COALESCE(variant_key, '')" if "variant_key" in columns else "''"
    cursor = connection.execute(
        f"""
        UPDATE card_favorites SET target_set_price_cents = ?
        WHERE owner_user_id = ? AND card_id = ? AND {variant} = ?
          AND target_price_cents = ? AND target_set_price_cents IS NULL
        """,
        (int(set_price_cents), key[0], key[1], key[2], int(target_cents)),
    )
    return cursor.rowcount > 0


def run_market_target_alerts(
    connection: sqlite3.Connection,
    *,
    now: datetime | None = None,
    baselines: Sequence[Any] | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Walk every watch with a target against its current market price.
    ``baselines`` are ``watch_signals.WatchBaseline``s (the deal radar's own
    batched read); read here when not passed."""
    import watch_signals  # local: keeps this module importable on its own

    moment = now or datetime.now(timezone.utc)
    ensure_schema(connection)
    summary: dict[str, Any] = {"watches": 0, "seeded": 0, "alerts": 0, "rearmed": 0, "noPrice": 0}
    if baselines is None:
        baselines = watch_signals.watched_card_baselines(
            connection, days=14, today=moment.date()
        )
    targeted = [b for b in baselines if b.target_price_cents and int(b.target_price_cents) > 0]
    # Ekalight Pro (paywall flag on): a free owner's first N targeted watches only.
    import pro_entitlements  # local: keeps this module importable on its own

    scope = pro_entitlements.alert_scope(connection, now=moment)
    if scope.enabled:
        kept = [
            b for b in targeted
            if scope.watch_allowed(b.owner_user_id, b.card_id, str(b.variant_key or ""))
        ]
        summary["proLocked"] = len(targeted) - len(kept)
        targeted = kept
    if not targeted:
        return summary
    set_at: dict[tuple[str, str, str], Any] = {}
    set_price: dict[tuple[str, str, str], int | None] = {}
    favorite_columns = _columns(connection, "card_favorites")
    if "target_set_at" in favorite_columns:
        variant = "COALESCE(variant_key, '')" if "variant_key" in favorite_columns else "''"
        price_column = (
            "target_set_price_cents" if "target_set_price_cents" in favorite_columns else "NULL"
        )
        for row in connection.execute(
            f"SELECT owner_user_id, card_id, {variant}, target_set_at, {price_column} "
            "FROM card_favorites WHERE target_price_cents IS NOT NULL"
        ).fetchall():
            key = (str(row[0]), str(row[1]), str(row[2] or ""))
            set_at[key] = row[3]
            set_price[key] = int(row[4]) if row[4] is not None else None
    states = {
        (str(row[0]), str(row[1]), str(row[2] or "")): (
            int(row[3]), str(row[4]), str(row[5] or DIRECTION_DOWN), row[6]
        )
        for row in connection.execute(
            "SELECT owner_user_id, card_id, variant_key, target_cents, side, direction, "
            "target_set_at FROM watch_target_state"
        ).fetchall()
    }
    stamp = moment.isoformat()
    for baseline in targeted:
        summary["watches"] += 1
        key = (baseline.owner_user_id, baseline.card_id, str(baseline.variant_key or ""))
        target = int(baseline.target_price_cents)
        market = baseline.current_market_cents
        if market is None:
            summary["noPrice"] += 1
            continue
        stored = states.get(key)
        # Same target, same set: keep its direction (a derived one would drift
        # as the history window slides).
        same_target = (
            stored is not None
            and stored[0] == target
            and (stored[3] is None or set_at.get(key) is None or stored[3] == set_at.get(key))
        )
        if set_price.get(key) is not None:
            direction = target_direction(target, set_price[key])
        elif same_target:
            direction = stored[2]
        else:
            derived = derive_set_price_cents(
                target_set_at=set_at.get(key),
                dated_series=baseline_dated_series(baseline),
                market_usd=int(market) / 100.0,
            )
            fallback = int(market) if _moment(set_at.get(key)) is not None else None
            direction = target_direction(target, derived if derived is not None else fallback)
            if derived is not None and not dry_run:
                pin_set_price(connection, key, target, derived)
        prior = stored[1] if same_target and stored[2] == direction else None
        seeded = prior is None
        if seeded:
            prior = _seed_side(baseline, target, set_at.get(key), direction)
        side, alert = next_side(
            prior_side=prior, target_cents=target, market_cents=int(market), direction=direction
        )
        if seeded and prior is None:
            summary["seeded"] += 1
        landing = hit_side(direction)
        if not seeded and stored[1] == landing and side != landing:
            summary["rearmed"] += 1
        if alert:
            summary["alerts"] += 1
        if dry_run:
            continue
        if alert:
            previous = (
                int(baseline.points[-2].price_cents) if len(baseline.points) >= 2 else None
            )
            connection.execute(
                """
                INSERT OR IGNORE INTO watch_target_alerts
                    (id, owner_user_id, card_id, variant_key, target_cents, market_cents,
                     previous_cents, price_date, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    uuid.uuid4().hex, key[0], key[1], key[2], target, int(market),
                    previous, baseline.current_market_date, stamp,
                ),
            )
        connection.execute(
            """
            INSERT INTO watch_target_state
                (owner_user_id, card_id, variant_key, target_cents, side, market_cents,
                 price_date, checked_at, direction, target_set_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_user_id, card_id, variant_key) DO UPDATE SET
                target_cents = excluded.target_cents,
                side = excluded.side,
                market_cents = excluded.market_cents,
                price_date = excluded.price_date,
                checked_at = excluded.checked_at,
                direction = excluded.direction,
                target_set_at = excluded.target_set_at
            """,
            (
                *key, target, side, int(market), baseline.current_market_date, stamp,
                direction, set_at.get(key),
            ),
        )
    if not dry_run:
        connection.commit()
    return summary


@dataclass(frozen=True)
class PendingTargetHit:
    alert_id: str
    card_id: str
    card_name: str
    variant_key: str
    target_cents: int
    market_cents: int
    direction: str = DIRECTION_DOWN


def pending_target_hits(
    connection: sqlite3.Connection, owner_user_id: str, now_utc: datetime
) -> list[PendingTargetHit]:
    """This owner's unsent crossings that are still TRUE: the watch still has
    the same target and the market has not re-armed since (the state still
    sits on the hit side for its direction)."""
    if not _table_exists(connection, "watch_target_alerts"):
        return []
    cutoff = (now_utc - timedelta(hours=PENDING_MAX_AGE_HOURS)).isoformat()
    rows = connection.execute(
        f"""
        SELECT a.id, a.card_id, c.name, a.variant_key, a.target_cents, a.market_cents,
               COALESCE(s.direction, '{DIRECTION_DOWN}')
        FROM watch_target_alerts a
        JOIN card_favorites f
          ON f.owner_user_id = a.owner_user_id AND f.card_id = a.card_id
         AND COALESCE(f.variant_key, '') = a.variant_key
         AND f.target_price_cents = a.target_cents
        JOIN watch_target_state s
          ON s.owner_user_id = a.owner_user_id AND s.card_id = a.card_id
         AND s.variant_key = a.variant_key AND s.target_cents = a.target_cents
         AND s.side = CASE WHEN s.direction = '{DIRECTION_UP}' THEN '{SIDE_ABOVE}' ELSE '{SIDE_BELOW}' END
        LEFT JOIN cards c ON c.id = a.card_id
        WHERE a.owner_user_id = ? AND a.push_sent_at IS NULL AND a.created_at >= ?
        ORDER BY a.created_at ASC, a.id ASC
        """,
        (str(owner_user_id), cutoff),
    ).fetchall()
    return [
        PendingTargetHit(
            alert_id=str(r[0]), card_id=str(r[1]), card_name=str(r[2] or ""),
            variant_key=str(r[3] or ""), target_cents=int(r[4]), market_cents=int(r[5]),
            direction=str(r[6] or DIRECTION_DOWN),
        )
        for r in rows
    ]


def mark_pushed(
    connection: sqlite3.Connection, owner_user_id: str, alert_ids: Iterable[str], stamp: str
) -> None:
    for alert_id in alert_ids:
        connection.execute(
            "UPDATE watch_target_alerts SET push_sent_at = ? "
            "WHERE id = ? AND owner_user_id = ? AND push_sent_at IS NULL",
            (stamp, alert_id, str(owner_user_id)),
        )


def is_enabled(environ: Mapping[str, str] | None = None) -> bool:
    import os

    value = (environ if environ is not None else os.environ).get(ENABLED_ENV)
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}
