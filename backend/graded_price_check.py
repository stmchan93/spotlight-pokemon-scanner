"""Does recent eBay evidence support a graded price that moved wildly?

The daily provider price is always the graded price shown. The one exception
(owner, 2026-12-29): a price that is 3x+ away from what it was before AND that sold comps
fetched since the move contradict. Then the sales' price is served, or no price at all when
nothing supports it. A jump alone is not an error: most are a few real sales of a rarely
sold card (Vulpix Aquapolis reverse PSA 10, $412 -> $4,865, sold twice since).
"""

from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any, NamedTuple

from catalog_tools import runtime_setting, upsert_runtime_setting
from recent_sales import sale_sort_date

JUMP_RATIO = 3.0
MIN_PRICE_USD = 100.0
HISTORY_DAYS = 180
# Days of earlier prices needed to say what the price "was".
MIN_DAYS_BEFORE = 3
SALES_WINDOW_DAYS = 90
COMPS_MAX_AGE_DAYS = 14
COMPS_RECHECK_DAYS = 7
SALES_USED = 3
# Sold comps a day the job may buy (one Scrydex credit each), across every run that day.
DAILY_LOOKUP_CAP = 40
SPEND_SETTING_KEY = "graded_price_check_spend"

KEEP, SOLD, HIDE = "keep", "sold", "hide"
# priceBasis values on a card-page row.
BASIS_SOLD, BASIS_UNSUPPORTED = "ebay_sold", "unsupported"


class Jump(NamedTuple):
    before: float  # the usual price until the move
    since: str  # first day (YYYY-MM-DD) at the current level


def _near(a: float, b: float) -> bool:
    return max(a, b) < JUMP_RATIO * min(a, b)


def variant_key(value: Any) -> str:
    """One spelling per printing: "1st Edition Holofoil" == "firstEditionHolofoil"."""
    text = re.sub(r"[^a-z0-9]", "", str(value or "").lower())
    return text.replace("1stedition", "firstedition")


def find_jump(series: list[tuple[str, float]], price: float) -> Jump | None:
    """The move that put the price where it is, from its daily (date, price) history. The
    earlier level is a median, so one odd day neither makes nor hides a jump."""
    start = len(series)
    while start > 0 and _near(price, series[start - 1][1]):
        start -= 1
    earlier = [amount for _, amount in series[:start]]
    if start == len(series) or len(earlier) < MIN_DAYS_BEFORE:
        return None
    before = float(median(earlier))
    return None if _near(price, before) else Jump(before, series[start][0])


def judge(
    price: float,
    *,
    jump: Jump | None,
    sales: list[dict[str, Any]],
    nine_price: float | None = None,
    page_full: bool = False,
    now: datetime | None = None,
) -> tuple[str, float | None]:
    """(KEEP, None) | (SOLD, price) | (HIDE, None). ``sales`` are cleaned comps of this card
    and printing; ``nine_price`` is the PSA 9 price when judging a 10; ``page_full`` means
    other printings may have crowded this one's sales off the page, so few sales prove nothing."""
    if price < MIN_PRICE_USD or jump is None:
        return KEEP, None
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=SALES_WINDOW_DAYS)
    priced: list[tuple[datetime, float]] = []
    for sale in sales:
        try:
            amount = float(sale.get("price") or 0)
        except (TypeError, ValueError):
            continue
        if amount > 0 and str(sale.get("currencyCode") or "USD").upper() == "USD":
            priced.append((sale_sort_date(sale.get("soldAt") or sale.get("sold_at")), amount))
    priced.sort(key=lambda item: item[0], reverse=True)
    recent = [amount for sold_at, amount in priced if sold_at >= cutoff]
    sold = round(median(recent[:SALES_USED]), 2) if recent else None
    unsupported = KEEP if page_full else HIDE
    # One listing can be the wrong card: a $130 "PSA 10" stood in for a six-figure Legendary Collection
    # Charizard (prod 2026-12-29). A sales price needs a second sale or the old level beside it,
    # and a 10 never sells under its own 9.
    if sold is not None and not _near(price, sold):
        backed = _near(sold, jump.before) or sum(_near(sold, amount) for _, amount in priced) >= 2
        if not backed or (nine_price and sold < nine_price):
            return unsupported, None

    # A 10 that collapsed below its own 9 is usually another card's sales mixed in (Base Set 2
    # Charizard, $50K -> $551), so one sale is not enough to believe it.
    if nine_price and price < nine_price and price < jump.before:
        if len(recent) >= 2 and sold is not None:
            return (KEEP, None) if _near(price, sold) else (SOLD, sold)
        return unsupported, None

    if sold is not None:
        return (KEEP, None) if _near(price, sold) else (SOLD, sold)
    # No recent sale: only a climb needs something behind it.
    if price > jump.before and not any(_near(price, amount) for _, amount in priced):
        return unsupported, None
    return KEEP, None


def graded_series(
    connection: sqlite3.Connection, card_id: str, grader: str, grade: str
) -> dict[str, list[tuple[str, float]]]:
    """{printing key: [(date, USD)] oldest first} over HISTORY_DAYS for one grade."""
    since = (datetime.now(timezone.utc) - timedelta(days=HISTORY_DAYS)).date().isoformat()
    try:
        rows = connection.execute(
            """
            SELECT variant_key, price_date, market FROM card_price_history_cell
            WHERE lane = 'graded' AND card_id = ? AND grader = ? AND grade = ? AND price_date >= ?
              AND market > 0 AND is_perfect = 0 AND is_signed = 0 AND is_error = 0
              AND COALESCE(currency_code, 'USD') = 'USD'
            ORDER BY price_date
            """,
            (card_id, grader, grade, since),
        ).fetchall()
    except sqlite3.OperationalError:  # no cell table yet
        return {}
    series: dict[str, list[tuple[str, float]]] = {}
    for variant, price_date, market in rows:
        series.setdefault(variant_key(variant), []).append((str(price_date), float(market)))
    return series


def pick_printing(series: dict[str, list[tuple[str, float]]], variant: str | None, price: float) -> str | None:
    """The printing a row shows: the one named, else the only one whose latest price it is."""
    if variant:
        key = variant_key(variant)
        return key if key in series else None
    if len(series) == 1:
        return next(iter(series))
    same = [key for key, days in series.items() if abs(days[-1][1] - price) < 0.01]
    return same[0] if len(same) == 1 else None


def check(
    connection: sqlite3.Connection,
    card_id: str,
    grader: str,
    grade: str,
    price: float | None,
    *,
    variant: str | None,
    fetched_at: str | None,
    sales: list[dict[str, Any]],
    nine_price: float | None = None,
    page_full: bool = False,
) -> tuple[str, float | None]:
    """judge() for one stored price and its cached comps. KEEP whenever the comps can't speak
    to it: too old, fetched before the move, or an unknown printing."""
    if price is None or price < MIN_PRICE_USD or not fetched_at:
        return KEEP, None
    if str(fetched_at) < (datetime.now(timezone.utc) - timedelta(days=COMPS_MAX_AGE_DAYS)).isoformat():
        return KEEP, None
    series = graded_series(connection, card_id, grader, grade)
    printing = pick_printing(series, variant, price)
    if printing is None:
        return KEEP, None
    jump = find_jump(series[printing], price)
    if jump is None or str(fetched_at)[:10] < jump.since:
        return KEEP, None
    return judge(
        price,
        jump=jump,
        sales=[s for s in sales if not s.get("variant") or variant_key(s["variant"]) == printing],
        nine_price=nine_price,
        page_full=page_full,
    )


def _graded_day(
    connection: sqlite3.Connection, days_ago: int
) -> dict[tuple[str, str, str, str], float]:
    """{(card, grader, grade, printing): USD} on one day."""
    price_date = (datetime.now(timezone.utc) - timedelta(days=days_ago)).date().isoformat()
    return {
        (r[0], str(r[1]).upper(), str(r[2]).upper(), str(r[3])): float(r[4])
        for r in connection.execute(
            """
            SELECT card_id, grader, grade, variant_key, market FROM card_price_history_cell
            WHERE price_date = ? AND lane = 'graded' AND market > 0
              AND is_perfect = 0 AND is_signed = 0 AND is_error = 0
              AND COALESCE(currency_code, 'USD') = 'USD'
            """,
            (price_date,),
        )
    }


def lookup_targets(connection: sqlite3.Connection, *, cap: int = DAILY_LOOKUP_CAP) -> list[tuple[str, str, str]]:
    """(card, grader, grade) whose comps the daily job should fetch, at most ``cap``: prices that
    jumped in the last two weeks and have no comps from since then (dearest first, so one missed
    or over the cap is picked up another day), then checked jumps whose comps are going stale."""
    if cap <= 0:
        return []
    now = datetime.now(timezone.utc)
    # Two days merged on each side: one game can miss a sync the others made.
    latest = {**_graded_day(connection, 1), **_graded_day(connection, 0)}
    earlier = {**_graded_day(connection, COMPS_MAX_AGE_DAYS + 1), **_graded_day(connection, COMPS_MAX_AGE_DAYS)}
    fetched = {
        (row[0], str(row[1]).upper(), str(row[2]).upper()): str(row[3] or "")
        for row in connection.execute(
            "SELECT card_id, grader, grade, fetched_at FROM slab_recent_sales_cache WHERE source = 'ebay'"
        )
    }
    moved = sorted(
        (
            (max(price, earlier[key]), key) for key, price in latest.items()
            if key in earlier and price >= MIN_PRICE_USD and not _near(price, earlier[key])
        ),
        reverse=True,
    )
    targets: dict[tuple[str, str, str], None] = {}
    for _, (card_id, grader, grade, printing) in moved:
        if len(targets) >= cap:
            break
        key = (card_id, grader, grade)
        jump = find_jump(
            graded_series(connection, *key).get(variant_key(printing)) or [], latest[(*key, printing)]
        )
        if jump is not None and fetched.get(key, "")[:10] < jump.since:
            targets[key] = None
    recheck_before = (now - timedelta(days=COMPS_RECHECK_DAYS)).isoformat()
    forgotten_before = (now - timedelta(days=COMPS_MAX_AGE_DAYS * 2)).isoformat()
    for key, fetched_at in sorted(fetched.items(), key=lambda item: item[1]):
        if len(targets) >= cap:
            break
        if not forgotten_before <= fetched_at < recheck_before:
            continue
        series = graded_series(connection, *key)
        if any(days[-1][1] >= MIN_PRICE_USD and find_jump(days, days[-1][1]) for days in series.values()):
            targets[key] = None
    return list(targets)


def lookups_left_today(connection: sqlite3.Connection) -> int:
    stored = (runtime_setting(connection, SPEND_SETTING_KEY) or {}).get("value") or {}
    today = datetime.now(timezone.utc).date().isoformat()
    spent = int(stored.get("count") or 0) if stored.get("day") == today else 0
    return max(0, DAILY_LOOKUP_CAP - spent)


def count_lookup(connection: sqlite3.Connection) -> None:
    """Counted before the request, so a failed one still uses up the day's budget."""
    spent = DAILY_LOOKUP_CAP - lookups_left_today(connection)
    upsert_runtime_setting(
        connection, key=SPEND_SETTING_KEY,
        value={"day": datetime.now(timezone.utc).date().isoformat(), "count": spent + 1},
    )
    connection.commit()
