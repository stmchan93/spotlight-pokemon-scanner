"""Which graded prices we trust enough to promise a dollar profit, and the card's band.

Rules only: no database, no network. A real card left out costs little; a false profit
costs the owner a grading fee. Contract: docs/grading-gems-plan-2026-12-29.md section 10.
"""

from __future__ import annotations

from typing import Any

from grading_analysis import ALL_GRADES, BULK_RAW_MAX_USD

BANDS = ("gem", "needs_ten", "thin")

# Judgment calls, checked against real cards in tests/test_grading_trust.py.
MIN_RAW_USD = BULK_RAW_MAX_USD
MAX_BELOW_TEN_RATIO = 25.0
# Real cards checked reach 82x (Base Pikachu 58); the doubtful ones start at 108x.
MAX_TEN_RATIO = 100.0
# A 10 above this many times its own 9 stays out of the collection's "up to" total.
MAX_TEN_OVER_NINE = 15.0


def untrusted_reason(raw_price_usd: float | None, prices: dict[str, float]) -> str | None:
    """None = trusted, else a short code for logs. ``prices`` = one grader's {grade: USD}.

    The usual cause is a raw price and a graded price that belong to different printings."""
    if raw_price_usd is None or raw_price_usd < MIN_RAW_USD:
        return "raw_too_low"
    priced = {g: float(p) for g, p in prices.items() if g in ALL_GRADES and p is not None and float(p) > 0}
    if not priced:
        return "no_prices"
    if any(price > MAX_BELOW_TEN_RATIO * raw_price_usd for grade, price in priced.items() if grade != "10"):
        return "below_ten_too_high"
    if priced.get("10", 0.0) > MAX_TEN_RATIO * raw_price_usd:
        return "ten_too_high"
    return None


def _price_at(card_eval: dict[str, Any], grade: str) -> float | None:
    return next((o["priceUsd"] for o in card_eval["best"]["outcomes"] if o["grade"] == grade), None)


def nine_is_thin(card_eval: dict[str, Any]) -> bool:
    """The verdict grader's 9 has no price, or too few sales for an exact profit."""
    return _price_at(card_eval, "9") is None or "9" in card_eval["thinGrades"]


def _solid_ten(card_eval: dict[str, Any]) -> bool:
    """The 10 has a price, enough sales, and a 9 to check it against that it doesn't dwarf."""
    nine, ten = _price_at(card_eval, "9"), _price_at(card_eval, "10")
    return bool(nine and ten) and "10" not in card_eval["thinGrades"] and ten <= MAX_TEN_OVER_NINE * nine


def candidate_band(card_eval: dict[str, Any]) -> str | None:
    """The band of a ``grading_plan.evaluate_card`` result; None = not a candidate."""
    from grading_plan import MIN_PROFIT_USD  # grading_plan imports this module

    best = card_eval["best"]
    if best["grader"] != "PSA" or card_eval["fallbackFromPsa"] or card_eval["untrustedReason"]:
        return None
    action = card_eval["action"]
    if card_eval["thin"]:
        return "thin" if action == "hold" else None  # a thin "hold" is one that could pay
    if action == "grade":
        # A best bet's PSA 9 profit is shown as real money, so that price must be solid.
        if nine_is_thin(card_eval):
            return "thin"
        if best["netAt9Usd"] >= MIN_PROFIT_USD:
            return "gem"
        # A few dollars at a 9 is no best bet: it is worth sending only for the 10.
    elif action != "sell_raw":
        return None
    if (best["netAt10Usd"] or 0.0) >= MIN_PROFIT_USD:
        return "needs_ten" if _solid_ten(card_eval) else "thin"
    return None


def ten_counts_in_total(card_eval: dict[str, Any]) -> bool:
    """Whether the card's PSA 10 profit may go into a collection dollar total."""
    return candidate_band(card_eval) in ("gem", "needs_ten") and _solid_ten(card_eval)
