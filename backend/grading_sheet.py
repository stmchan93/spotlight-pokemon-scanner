"""The "You keep" table on the grading result: every PSA grade, and the fees the app can switch between.

The app does the arithmetic (sells for - fees = you keep, next to selling the card today), so
changing the PSA service or the package size needs no request. Additive ``sheet`` on the card
plan; older apps ignore it. Owner mockup, 2026-12-31.
"""

from __future__ import annotations

from typing import Any, Iterable

import grading_analysis
from grading_analysis import PsaFees

WHOLE_GRADES = ("10", "9", "8", "7", "6", "5", "4", "3", "2", "1")


def _grade(text: str) -> str | None:
    """"8.5" -> "8.5", "9.0" -> "9"; None for anything that isn't a PSA number grade."""
    try:
        value = float(text)
    except ValueError:
        return None
    if not 1 <= value <= 10 or not (value * 2).is_integer():
        return None
    return f"{value:g}"


def _usd(row: dict[str, Any]) -> float | None:
    price = row.get("currentPrice")
    if str(row.get("currencyCode") or "").upper() != "USD" or isinstance(price, bool):
        return None
    return round(float(price), 2) if isinstance(price, (int, float)) and price > 0 else None


def build_sheet(
    *,
    rows: Iterable[dict[str, Any]],
    fees: PsaFees | None,
    single_points: dict[tuple[str, str], set[float]],
    thin: Iterable[str] = (),
    unsure: bool = False,
) -> dict[str, Any] | None:
    """``rows``: the card page's PSA rows (card_price_trends). Another printing's price is left
    out. ``fewSales`` = the price rests on one data point or too few sales; ``unsure`` = the
    plan gives no firm verdict. None without a PSA price or PSA fees."""
    if fees is None or not fees.tiers:
        return None
    thin = set(thin)
    prices: dict[str, float] = {}
    for row in rows:
        parts = str((row or {}).get("key") or "").split()
        if len(parts) != 2 or parts[0].upper() != "PSA" or row.get("otherPrinting"):
            continue
        grade, price = _grade(parts[1]), _usd(row)
        if grade is not None and price is not None:
            prices[grade] = price
    if not prices:
        return None
    grades = sorted({*WHOLE_GRADES, *prices}, key=float, reverse=True)
    return {
        "grader": "PSA",
        "unsure": bool(unsure),
        "grades": [
            {
                "grade": grade,
                "priceUsd": prices.get(grade),
                "fewSales": grade in prices and (
                    grade in thin or grading_analysis.is_single_point(single_points, "PSA", grade, prices[grade])
                ),
            }
            for grade in grades
        ],
        "services": [
            {
                "id": tier["id"], "name": tier["name"], "feeUsd": tier["feeUsd"], "valueCapUsd": tier["valueCapUsd"],
                "waitText": tier["turnaroundText"],
            }
            for tier in sorted(fees.tiers, key=lambda tier: tier["feeUsd"])
        ],
        "shipping": {
            "inboundUsd": fees.inbound_shipping_usd,
            # By insured value, lowest cap first; the last one also covers everything above it.
            "returnFees": [
                {
                    "valueCapUsd": cap,
                    "upTo4Usd": bracket.get("1-4"), "upTo9Usd": bracket.get("5-9"), "upTo19Usd": bracket.get("10-19"),
                    "extraCardUsd": bracket.get("20_plus_per_extra_item"),
                }
                for cap, bracket in fees.return_fee_brackets
            ],
        },
    }
