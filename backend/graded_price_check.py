"""Does recent eBay evidence support a graded price that moved wildly?

The daily provider price is always the graded price shown. The one exception
(owner, 2026-12-29): a price that is 3x+ away from its own recent history AND that
cached sold comps contradict. Then the sales' price is served, or no price at all when
nothing supports it. A jump alone is not an error: most are a few real sales of a
rarely sold card (Vulpix Aquapolis reverse PSA 10, $412 -> $4,865, sold twice since).
"""

from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any

from recent_sales import sale_sort_date

JUMP_RATIO = 3.0
MIN_PRICE_USD = 100.0
HISTORY_DAYS = 180
SALES_WINDOW_DAYS = 90
# Comps older than this can predate the jump, so they can't judge it.
COMPS_MAX_AGE_DAYS = 14
COMPS_RECHECK_DAYS = 7
SALES_USED = 3
DAILY_LOOKUP_CAP = 40

KEEP, SOLD, HIDE = "keep", "sold", "hide"


def _near(a: float, b: float) -> bool:
    return max(a, b) < JUMP_RATIO * min(a, b)


def has_jumped(price: float, low: float, high: float) -> bool:
    """``low``/``high``: the same price's range over its recent history."""
    return max(price, high) >= MIN_PRICE_USD and not (_near(price, low) and _near(price, high))


def judge(
    price: float,
    *,
    history: tuple[float, float] | None,
    sales: list[dict[str, Any]],
    nine_price: float | None = None,
    page_full: bool = False,
    now: datetime | None = None,
) -> tuple[str, float | None]:
    """(KEEP, None) | (SOLD, price) | (HIDE, None). ``sales`` are cleaned comps (right card and
    printing); ``nine_price`` is the PSA 9 price when judging a 10; ``page_full`` means the comps
    page may have been crowded out by other printings, so "no sales" proves nothing."""
    if price < MIN_PRICE_USD or history is None or not has_jumped(price, *history):
        return KEEP, None
    # Only a climb needs sales behind it; a price back near its low just came off a spike.
    rose = price >= JUMP_RATIO * history[0]
    collapsed = bool(nine_price) and price < nine_price and price * JUMP_RATIO <= history[1]
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=SALES_WINDOW_DAYS)
    priced: list[tuple[datetime, float]] = []
    for sale in sales:
        try:
            amount = float(sale.get("price") or 0)
        except (TypeError, ValueError):
            continue
        if amount > 0 and str(sale.get("currencyCode") or "USD").upper() == "USD":
            priced.append((sale_sort_date(sale.get("soldAt") or sale.get("sold_at")), amount))
    if not priced:
        return (HIDE if (rose or collapsed) and not page_full else KEEP), None
    priced.sort(key=lambda item: item[0], reverse=True)
    recent = [amount for sold_at, amount in priced if sold_at >= cutoff]
    sold = round(median(recent[:SALES_USED]), 2) if recent else None

    # A 10 that collapsed below its own 9 is usually another card's sales mixed in
    # (Base Set 2 Charizard, $50K -> $551): it takes several sales to believe it.
    if collapsed and nine_price:
        if sum(_near(price, amount) for amount in recent) >= SALES_USED:
            return KEEP, None
        if len(recent) >= SALES_USED and sold is not None and sold >= nine_price:
            return SOLD, sold
        return HIDE, None

    if sold is not None:
        return (KEEP, None) if _near(price, sold) else (SOLD, sold)
    supported = any(_near(price, amount) for _, amount in priced)
    return (HIDE if rose and not supported else KEEP), None


def _variant_key(value: Any) -> str:
    text = re.sub(r"\b1st\b", "first", str(value or "").lower())
    return re.sub(r"[^a-z0-9]", "", text)


def graded_history_ranges(
    connection: sqlite3.Connection, card_id: str
) -> dict[tuple[str, str], dict[str, tuple[float, float]]]:
    """{(grader, grade): {printing key: (lowest, highest) USD}} over HISTORY_DAYS."""
    since = (datetime.now(timezone.utc) - timedelta(days=HISTORY_DAYS)).date().isoformat()
    ranges: dict[tuple[str, str], dict[str, tuple[float, float]]] = {}
    try:
        rows = connection.execute(
            """
            SELECT grader, grade, variant_key, MIN(market), MAX(market)
            FROM card_price_history_cell
            WHERE lane = 'graded' AND card_id = ? AND price_date >= ? AND market > 0
              AND is_perfect = 0 AND is_signed = 0 AND is_error = 0
              AND COALESCE(currency_code, 'USD') = 'USD'
            GROUP BY grader, grade, variant_key
            """,
            (card_id, since),
        ).fetchall()
    except sqlite3.OperationalError:  # no cell table yet
        return {}
    for grader, grade, variant, low, high in rows:
        ranges.setdefault((str(grader).upper(), str(grade).upper()), {})[_variant_key(variant)] = (low, high)
    return ranges


def history_for(
    by_variant: dict[str, tuple[float, float]] | None, variant: str | None, price: float
) -> tuple[float, float] | None:
    """The range of the printing the row shows. With no printing named, the one whose range
    holds today's price, so another printing's prices never look like a jump."""
    if not by_variant:
        return None
    if variant:
        return by_variant.get(_variant_key(variant))
    if len(by_variant) == 1:
        return next(iter(by_variant.values()))
    holding = [r for r in by_variant.values() if r[0] - 0.01 <= price <= r[1] + 0.01]
    return holding[0] if len(holding) == 1 else None


def lookup_targets(connection: sqlite3.Connection, *, cap: int = DAILY_LOOKUP_CAP) -> list[tuple[str, str, str]]:
    """(card, grader, grade) whose comps the daily job should fetch, at most ``cap``: prices that
    jumped since the previous day, then earlier jumps whose comps are about to go stale."""
    now = datetime.now(timezone.utc)
    dates = [
        row[0]
        for row in connection.execute(
            "SELECT DISTINCT price_date FROM card_price_history_cell WHERE price_date >= ? "
            "ORDER BY price_date DESC LIMIT 2",
            ((now - timedelta(days=5)).date().isoformat(),),
        )
    ]
    fresh = {
        (row[0], row[1], row[2]): str(row[3] or "")
        for row in connection.execute(
            "SELECT card_id, grader, grade, fetched_at FROM slab_recent_sales_cache WHERE source = 'ebay'"
        )
    }
    recheck_before = (now - timedelta(days=COMPS_RECHECK_DAYS)).isoformat()
    expired_before = (now - timedelta(days=COMPS_MAX_AGE_DAYS * 2)).isoformat()

    targets: dict[tuple[str, str, str], None] = {}
    if len(dates) == 2:
        def day(price_date: str) -> dict[tuple[str, str, str, str], float]:
            return {
                (r[0], str(r[1]).upper(), str(r[2]).upper(), r[3]): r[4]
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

        before = day(dates[1])
        jumps = [
            (max(price, before[key]), key[:3])
            for key, price in day(dates[0]).items()
            if key in before and has_jumped(price, before[key], before[key])
        ]
        for _, key in sorted(jumps, reverse=True):
            if fresh.get(key, "") < recheck_before:
                targets[key] = None
    for key, fetched_at in sorted(fresh.items(), key=lambda item: item[1]):
        if len(targets) >= cap:
            break
        if not expired_before <= fetched_at < recheck_before:
            continue
        ranges = graded_history_ranges(connection, key[0]).get((key[1].upper(), key[2].upper())) or {}
        if any(has_jumped(high, low, high) for low, high in ranges.values()):
            targets[key] = None
    return list(targets)[:cap]
