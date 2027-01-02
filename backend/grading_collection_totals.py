"""Sell everything, grade everything, or grade only the cards that pay: the collection's
three totals if every graded card comes back a PSA 9.

Pure math on stored grading_candidates rows: no database, no network. Every total adds up
the whole-dollar numbers people see, one per copy, so it can be checked by eye.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Iterable, Mapping

import grading_analysis
import grading_trust

# Fewer cards than this and a total would answer single cards for a free person.
MIN_FREE_CARDS = 5
MAX_PLAN_ROWS = 100


def dollars(value: float) -> int:
    """Nearest whole dollar, halves up like the app (Python's round() takes halves to even)."""
    return math.floor(value + 0.5)


@dataclass(frozen=True)
class Card:
    pair: Any  # grading_candidates.Pair
    raw_usd: float
    nine_usd: int
    fee_usd: int

    @property
    def quantity(self) -> int:
        return self.pair.quantity

    @property
    def gain_usd(self) -> float:
        return self.nine_usd - self.fee_usd - self.raw_usd


@dataclass(frozen=True)
class Comparison:
    worth: list[Card]
    ten_only: list[Card]  # best first; cut to MAX_PLAN_ROWS only when sent
    not_worth: list[Card]
    totals: dict[str, int]  # the response's top-level numbers
    plan: dict[str, int]  # the plan's money, about ``worth`` only

    @property
    def free_may_see(self) -> bool:
        """False when the totals would say what single cards are worth graded."""
        count, worth = self.totals["cardCount"], self.totals["worthCount"]
        pairs = len(self.worth) + len(self.ten_only) + len(self.not_worth)
        return count >= MIN_FREE_CARDS and pairs >= MIN_FREE_CARDS and 0 < worth < count


def _card(pair: Any, row: Any, fees: grading_analysis.PsaFees) -> Card | None:
    """None = no price we can depend on."""
    if row is None or row["band"] == "thin":
        return None
    raw, net, cost = row["raw_usd"], row["net9_usd"], row["cost_usd"]
    if raw is None or raw <= 0 or net is None or cost is None:
        return None
    # The stored profit is price - cost - raw (grading_plan.evaluate_grader), so this is the price.
    nine = round(net + raw + cost, 2)
    if nine <= 0:
        return None
    fee = dollars(grading_analysis.tier_fee_usd(grading_analysis.select_tier(fees, nine), nine))
    card = Card(pair, float(raw), dollars(nine), fee)
    # A stray price must never add profit. One too low to pay does no harm.
    if nine > grading_trust.MAX_BELOW_TEN_RATIO * raw and card.gain_usd > 0:
        return None
    return card


def _copies(cards: Iterable[Card]) -> int:
    return sum(card.quantity for card in cards)


def _if_graded(cards: list[Card], fees: grading_analysis.PsaFees) -> dict[str, int]:
    """All of ``cards`` sent in one package and sold as PSA 9s."""
    sell_for = sum(card.nine_usd * card.quantity for card in cards)
    fee_total = sum(card.fee_usd * card.quantity for card in cards)
    shipping = dollars(grading_analysis.package_shipping_usd(fees, _copies(cards), sell_for)) if cards else 0
    return {
        "sellForUsd": sell_for, "feesUsd": fee_total, "shippingUsd": shipping,
        "keepUsd": sell_for - fee_total - shipping,
    }


def compare(
    pairs: list[Any], rows: Mapping[tuple[str, str], Any], fees: grading_analysis.PsaFees
) -> Comparison | None:
    """None when no card can be compared, or grading everything would leave more."""
    groups: dict[str | None, list[Card]] = {"gem": [], "needs_ten": [], None: []}
    left_out = 0
    for pair in pairs:
        row = rows.get(pair.id)
        card = _card(pair, row, fees)
        if card is None:
            left_out += pair.quantity
        else:
            groups[row["band"]].append(card)
    worth = sorted(groups["gem"], key=lambda c: (-c.gain_usd, c.pair.id))
    ten_only, not_worth = (
        sorted(groups[band], key=lambda c: (-c.raw_usd, c.pair.id)) for band in ("needs_ten", None)
    )
    compared = worth + ten_only + not_worth
    if not compared:
        return None
    today = sum(dollars(card.raw_usd) * card.quantity for card in worth)
    graded = _if_graded(worth, fees)
    sell_all = dollars(sum(card.raw_usd * card.quantity for card in compared))
    grade_all, best = _if_graded(compared, fees)["keepUsd"], sell_all - today + graded["keepUsd"]
    # One shared package can make cards pay that don't alone. The screen says grading only
    # ``worth`` leaves the most, so there is no comparison when that isn't true.
    if grade_all > best:
        return None
    return Comparison(
        worth, ten_only, not_worth,
        totals={
            "cardCount": _copies(compared),
            "leftOutCount": left_out,
            "worthCount": _copies(worth),
            "tenOnlyCount": _copies(ten_only),
            "notWorthCount": _copies(not_worth),
            "sellAllUsd": sell_all,
            "gradeAllUsd": grade_all,
            "bestUsd": best,
        },
        plan={"todayUsd": today, **graded},
    )
