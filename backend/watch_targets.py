"""Watchlist price targets: the per-row ``target`` object and the
market-price target alerts (docs/watchlist-price-targets-plan-2026-11-28.md).

Two halves, both pure over a sqlite connection:

- ``build_target`` turns numbers the favorites compute already has (market,
  target, start price, the 30-day series, the watch's deal-radar listings) into
  the contract object. No eBay call, no extra history read: the listing comes
  from ``deal_alerts`` (rows the deal radar already validated as US + Near Mint
  or better), the series from the row's own 30-day sparkline read.
- ``run_market_target_alerts`` is the post-sync job. One alert per CROSSING:
  a watch is "below" once the market is at/under its target and only re-arms
  when the market climbs back above target x (1 + REARM_HYSTERESIS_PCT/100).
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

#: "Close" = market <= target x (1 + 10%).
CLOSE_PCT = 10.0
#: A watch that crossed re-arms only after the market is back above
#: target x 1.03. 3% sits above day-to-day TCGplayer jitter on a quiet card
#: (a $40 target needs $41.20+), so a price wobbling across the line does not
#: buzz the user every sync.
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


def build_target(
    *,
    target_cents: int | None,
    market_usd: float | None,
    start_usd: float | None,
    series: Sequence[float] | None,
    listings: Sequence[WatchListing] | None = None,
) -> dict[str, Any]:
    """The contract's ``target`` object for one watchlist entry."""
    low_30d, change_30d = series_stats(series)
    market = float(market_usd) if market_usd is not None and float(market_usd) > 0 else None
    suggestions = target_suggestions(market, low_30d)
    if target_cents is None or int(target_cents) <= 0:
        return {"state": STATE_NONE, "suggestions": suggestions}
    target_cents = int(target_cents)
    target_usd = target_cents / 100.0
    listing = pick_listing(listings, target_cents)
    market_hit = market is not None and round(market * 100) <= target_cents
    listing_hit = listing is not None and listing.total_cents <= target_cents
    if market_hit:
        state, hit_by = STATE_HIT, HIT_BY_MARKET
    elif listing_hit:
        state, hit_by = STATE_HIT, HIT_BY_LISTING
    elif market is not None and market <= target_usd * (1 + CLOSE_PCT / 100.0) + 1e-9:
        state, hit_by = STATE_CLOSE, None
    else:
        state, hit_by = STATE_FAR, None
    distance = round(market - target_usd, 2) if market is not None else None
    return {
        "state": state,
        "hitBy": hit_by,
        "distanceUsd": distance,
        # Share of TODAY'S price the market still has to fall (negative = under).
        "distancePct": round(distance / market * 100.0, 1) if distance is not None else None,
        "startPriceUsd": round(float(start_usd), 2) if start_usd is not None else None,
        # The target is fixed, so the change in distance IS the 30-day price change.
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
    return int(math.ceil(int(target_cents) * (1 + REARM_HYSTERESIS_PCT / 100.0)))


def next_side(
    *,
    prior_side: str | None,
    target_cents: int,
    market_cents: int,
) -> tuple[str, bool]:
    """(new side, alert?) for one observation. ``prior_side`` None = no state
    for THIS target yet: record the side, never alert."""
    if prior_side is None:
        return (SIDE_BELOW if market_cents <= target_cents else SIDE_ABOVE), False
    if prior_side == SIDE_ABOVE:
        if market_cents <= target_cents:
            return SIDE_BELOW, True
        return SIDE_ABOVE, False
    if market_cents > rearm_line_cents(target_cents):
        return SIDE_ABOVE, False
    return SIDE_BELOW, False


def _date_part(value: Any) -> str:
    return str(value or "")[:10]


def _seed_side(baseline: Any, target_cents: int, target_set_at: Any) -> str | None:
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
    return SIDE_BELOW if int(points[-2].price_cents) <= target_cents else SIDE_ABOVE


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
    if not targeted:
        return summary
    set_at: dict[tuple[str, str, str], Any] = {}
    if "target_set_at" in _columns(connection, "card_favorites"):
        variant = (
            "COALESCE(variant_key, '')"
            if "variant_key" in _columns(connection, "card_favorites")
            else "''"
        )
        for row in connection.execute(
            f"SELECT owner_user_id, card_id, {variant}, target_set_at FROM card_favorites "
            "WHERE target_price_cents IS NOT NULL"
        ).fetchall():
            set_at[(str(row[0]), str(row[1]), str(row[2] or ""))] = row[3]
    states = {
        (str(row[0]), str(row[1]), str(row[2] or "")): (int(row[3]), str(row[4]))
        for row in connection.execute(
            "SELECT owner_user_id, card_id, variant_key, target_cents, side FROM watch_target_state"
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
        prior = stored[1] if stored is not None and stored[0] == target else None
        seeded = prior is None
        if seeded:
            prior = _seed_side(baseline, target, set_at.get(key))
        side, alert = next_side(prior_side=prior, target_cents=target, market_cents=int(market))
        if seeded and prior is None:
            summary["seeded"] += 1
        if stored is not None and stored[0] == target and stored[1] == SIDE_BELOW and side == SIDE_ABOVE:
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
                 price_date, checked_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_user_id, card_id, variant_key) DO UPDATE SET
                target_cents = excluded.target_cents,
                side = excluded.side,
                market_cents = excluded.market_cents,
                price_date = excluded.price_date,
                checked_at = excluded.checked_at
            """,
            (*key, target, side, int(market), baseline.current_market_date, stamp),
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


def pending_target_hits(
    connection: sqlite3.Connection, owner_user_id: str, now_utc: datetime
) -> list[PendingTargetHit]:
    """This owner's unsent crossings that are still TRUE: the watch still has
    the same target and the market has not re-armed since."""
    if not _table_exists(connection, "watch_target_alerts"):
        return []
    cutoff = (now_utc - timedelta(hours=PENDING_MAX_AGE_HOURS)).isoformat()
    rows = connection.execute(
        """
        SELECT a.id, a.card_id, c.name, a.variant_key, a.target_cents, a.market_cents
        FROM watch_target_alerts a
        JOIN card_favorites f
          ON f.owner_user_id = a.owner_user_id AND f.card_id = a.card_id
         AND COALESCE(f.variant_key, '') = a.variant_key
         AND f.target_price_cents = a.target_cents
        JOIN watch_target_state s
          ON s.owner_user_id = a.owner_user_id AND s.card_id = a.card_id
         AND s.variant_key = a.variant_key AND s.target_cents = a.target_cents
         AND s.side = 'below'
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
