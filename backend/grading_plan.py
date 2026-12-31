"""Grading agent: "Should I grade this?" (one card) and "Plan my grading" (collection).

Multi-grader math on top of ``grading_analysis`` (same fee file, same tier rule, same
card-page price rows), a deterministic verdict bucket, and ONE small Claude call per
card (or per collection plan) that writes the reason text and a "check before sending"
list from the facts we pass in. Never a predicted grade. Rules text when the AI fails.
Contract + rules: docs/grading-agent-plan-2026-11-29.md.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from concurrent.futures import TimeoutError as FutureTimeoutError
from typing import Any, Callable

import grading_analysis
import grading_trust
from grading_analysis import ALL_GRADES, OUTCOME_GRADES, NoGradingData, PsaFees, normalize_grade

# --- Tunable verdict rules (docs/grading-agent-plan-2026-11-29.md "Rules") -------------
# GRADE needs the break-even grade at or below this.
GRADE_MAX_BREAK_EVEN = 9
# Below this best-case profit the bucket is "skip" (not worth the wait for pocket change).
MIN_PROFIT_USD = 10.0
# HOLD: the graded price we rely on fell faster than this per month over the last ~90 days.
HOLD_MONTHLY_DROP_PCT = 5.0
# A trend needs at least this many daily points to count (fewer -> trend unknown, no HOLD).
TREND_MIN_POINTS = 14
# Expected profit = what the card makes at this grade (conservative; we never predict a 10).
HOPED_GRADE = "9"

# v1.1 PSA-first (docs/grading-agent-plan-2026-11-29.md "v1.1"). "psa" = PSA unless it has
# no prices; "best" = the best-value grader with the liquidity tie-break.
PREFERENCES = ("psa", "best")
DEFAULT_PREFER = "psa"
# Another grader is worth a hint when it nets this much more at PSA's hoped grade (both)...
ALT_MIN_EXTRA_PCT = 0.25
ALT_MIN_EXTRA_USD = 20.0
# ...or comes back this many business days sooner for at least PSA's net.
ALT_MIN_FASTER_DAYS = 20
# Best mode: graders within this share of the top net count as a tie -> more 90-day sales wins.
TIE_BREAK_NET_PCT = 0.10
BUSINESS_DAYS_PER_WEEK = 5

ACTIONS = ("grade", "sell_raw", "hold", "skip")
_ACTION_RANK = {"grade": 0, "sell_raw": 1, "skip": 2}

PLAN_MODEL_ENV = "GRADING_PLAN_MODEL"
CARD_TIMEOUT_SECONDS = 8.0
CARD_MAX_TOKENS = 700
COLLECTION_TIMEOUT_SECONDS = 12.0
COLLECTION_AI_ROWS = 12
COLLECTION_MAX_TOKENS = 1600
# The app's plan runs as a background job (grading_plan_jobs), so it can check a big binder.
MAX_COLLECTION_CARDS = 1000
# The chat's numbers-only read stays synchronous: the most valuable cards only.
CHAT_MAX_COLLECTION_CARDS = 150

GENERIC_CHECKLIST = (
    "Corners: look for whitening on the back corners",
    "Edges: check the back edges for chips or nicks",
    "Surface: tilt it under a light for scratches or print lines",
    "Centering: compare the left/right and top/bottom borders",
)


def _money(value: float) -> float:
    return round(float(value) + 0.0, 2)


def _usd(value: float) -> str:
    value = float(value)
    return f"${abs(value):,.0f}" if abs(value) >= 100 else f"${abs(value):,.2f}"


def _signed_usd(value: float) -> str:
    return ("+" if value >= 0 else "−") + _usd(value)


def declared_value(prices: dict[str, float]) -> float:
    """Graders price by declared value; the 10 is the ceiling (else the best priced grade)."""
    return prices.get("10", max(prices.values()))


def hoped_grade(prices: dict[str, float]) -> str | None:
    """The grade the expected profit is quoted at: 9 when priced, else the best below 10, else 10."""
    if HOPED_GRADE in prices:
        return HOPED_GRADE
    below = [g for g in OUTCOME_GRADES if g != "10" and g in prices]
    if below:
        return below[0]
    return "10" if "10" in prices else None


def break_even_grade(profits: dict[str, float], raw_price_usd: float) -> str | None:
    """Lowest grade that still makes money, walking down from the best priced grade.

    Any loss stops the walk (owner, 2026-11-29): a card that loses even a little at a 9
    needs a 10, so it lands in SELL RAW rather than GRADE."""
    del raw_price_usd  # kept for callers; no "roughly even" tolerance any more
    result: str | None = None
    for grade in OUTCOME_GRADES:
        if grade not in profits:
            continue
        if profits[grade] <= 0:
            break
        result = grade
    return result


def base_action(profits: dict[str, float], break_even: str | None) -> str:
    """grade / sell_raw / skip from the profits alone (HOLD is layered on per card)."""
    if not profits or max(profits.values()) < MIN_PROFIT_USD or break_even is None:
        return "skip"
    if int(break_even) <= GRADE_MAX_BREAK_EVEN:
        return "grade"
    return "sell_raw"


def evaluate_grader(
    grader: str,
    fees: PsaFees,
    raw_price_usd: float,
    prices: dict[str, float],
    *,
    tier: dict[str, Any] | None = None,
    shipping_usd: float | None = None,
) -> dict[str, Any] | None:
    """One grader's numbers for one card; None when it has no priced 10/9/8/7.

    profit(g) = graded price(g) - fee(tier) - shipping - raw NM price (the raw value you
    give up). Every card is treated the same (owned or not) in v1. ``outcomes`` lists every
    priced whole grade 10..1 (the app's grade picker); the verdict, tier and break-even
    still read only the 10/9/8/7 ``profits``."""
    every = {g: float(p) for g, p in prices.items() if g in ALL_GRADES and p is not None and float(p) > 0}
    priced = {g: p for g, p in every.items() if g in OUTCOME_GRADES}
    if not priced:
        return None
    value = declared_value(priced)
    chosen = dict(tier) if tier is not None else grading_analysis.select_tier(fees, value)
    fee = _money(grading_analysis.tier_fee_usd(chosen, value))
    ship = _money(shipping_usd if shipping_usd is not None else grading_analysis.shipping_usd(fees, value))
    raw = _money(raw_price_usd)
    outcomes = []
    profits: dict[str, float] = {}
    for grade in ALL_GRADES:
        if grade in every:
            net = _money(every[grade] - fee - ship - raw)
            if grade in OUTCOME_GRADES:
                profits[grade] = net
            outcomes.append({"grade": grade, "priceUsd": _money(every[grade]), "netUsd": net})
    be = break_even_grade(profits, raw)
    hoped = hoped_grade(priced)
    cap = chosen.get("valueCapUsd")
    return {
        "grader": grader,
        "tier": chosen["id"],
        "tierLabel": chosen["name"],
        "feeUsd": fee,
        "shippingUsd": ship,
        "waitText": chosen["turnaroundText"],
        "waitDays": chosen.get("turnaroundDays"),
        "valueCapUsd": _money(cap) if cap is not None else None,
        "declaredValueUsd": _money(value),
        "outcomes": outcomes,
        "profits": profits,
        "netAt10Usd": profits.get("10"),
        "netAt9Usd": profits.get("9"),
        "breakEvenGrade": be,
        "hopedGrade": hoped,
        "expectedNetUsd": profits.get(hoped) if hoped else None,
        "action": base_action(profits, be),
    }


def _rank(evaluation: dict[str, Any]) -> tuple[Any, ...]:
    expected = evaluation["expectedNetUsd"]
    net10 = evaluation["netAt10Usd"]
    return (
        _ACTION_RANK[evaluation["action"]],
        -(expected if expected is not None else float("-inf")),
        -(net10 if net10 is not None else float("-inf")),
        grading_analysis.PLAN_GRADERS.index(evaluation["grader"]) if evaluation["grader"] in grading_analysis.PLAN_GRADERS else 99,
    )


def trend_pct(points: list[Any] | None) -> float | None:
    values = [float(p) for p in points or [] if isinstance(p, (int, float)) and not isinstance(p, bool)]
    if len(values) < TREND_MIN_POINTS or values[0] <= 0:
        return None
    return round((values[-1] - values[0]) / values[0] * 100.0, 1)


def normalize_prefer(value: Any) -> str | None:
    """'psa' / 'best' (case-insensitive); empty -> the default; anything else -> None."""
    text = str(value or "").strip().lower()
    if not text:
        return DEFAULT_PREFER
    return text if text in PREFERENCES else None


def _best_value_pick(
    evaluations: list[dict[str, Any]], sales90d: Callable[[str], int | None] | None
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """(pick, tie-break or None): the top-ranked grader, unless another grader with the same
    bucket nets within TIE_BREAK_NET_PCT at the top's hoped grade and has more 90-day graded
    sales. Unknown sales (None) on either side -> no tie-break."""
    top = evaluations[0]
    hoped = top["hopedGrade"]
    top_net = top["profits"].get(hoped) if hoped else None
    if sales90d is None or top_net is None or top_net <= 0:
        return top, None
    contenders = [
        e for e in evaluations[1:]
        if e["action"] == top["action"]
        and e["profits"].get(hoped) is not None
        and top_net - e["profits"][hoped] <= TIE_BREAK_NET_PCT * top_net
    ]
    if not contenders:
        return top, None
    top_sales = sales90d(top["grader"])
    if top_sales is None:
        return top, None
    known = [(e, s) for e in contenders if (s := sales90d(e["grader"])) is not None]
    if not known:
        return top, None
    challenger, challenger_sales = max(known, key=lambda item: item[1])  # first max keeps rank order
    if challenger_sales > top_sales:
        return challenger, {"grader": challenger["grader"], "over": top["grader"],
                            "sales90d": challenger_sales, "otherSales90d": top_sales}
    if top_sales > challenger_sales:
        return top, {"grader": top["grader"], "over": challenger["grader"],
                     "sales90d": top_sales, "otherSales90d": challenger_sales}
    return top, None


def _weeks(business_days: int) -> int:
    return max(1, round(business_days / BUSINESS_DAYS_PER_WEEK))


def alternative_line(alt: dict[str, Any]) -> str:
    """'CGC: +$180 more, back ~6 weeks sooner' (one plain line)."""
    parts = []
    if alt["kind"] in ("more", "both"):
        parts.append(f"+${round(alt['extraNetUsd']):,} more")
    if alt["kind"] in ("faster", "both"):
        parts.append(f"back ~{_weeks(alt['fasterBusinessDays'])} weeks sooner")
    return f"{alt['grader']}: " + ", ".join(parts)


def psa_alternative(psa: dict[str, Any], evaluations: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The one other grader worth mentioning next to a PSA verdict, or None.

    Compared at PSA's hoped grade: "more" when it nets >= 25% AND >= $20 more; "faster"
    when it is back >= 20 business days sooner (upper bounds) with net >= PSA's. The
    alternative itself must make money. Most extra net wins, then the faster one."""
    hoped = psa["hopedGrade"]
    psa_net = psa["profits"].get(hoped) if hoped else None
    if psa_net is None:
        return None
    psa_wait = psa.get("waitDays")
    found = []
    for e in evaluations:
        if e is psa or e["grader"] == psa["grader"]:
            continue
        net = e["profits"].get(hoped)
        if net is None or net <= 0:
            continue
        extra = net - psa_net
        more = extra >= ALT_MIN_EXTRA_USD and extra >= ALT_MIN_EXTRA_PCT * abs(psa_net)
        wait = e.get("waitDays")
        sooner = psa_wait - wait if psa_wait is not None and wait is not None else None
        faster = sooner is not None and sooner >= ALT_MIN_FASTER_DAYS and net >= psa_net
        if not (more or faster):
            continue
        alt = {
            "grader": e["grader"],
            "tier": e["tier"],
            "tierLabel": e["tierLabel"],
            "waitText": e["waitText"],
            "netUsd": _money(net),
            "extraNetUsd": _money(extra),
            "fasterBusinessDays": sooner if faster else None,
            "kind": "both" if (more and faster) else ("more" if more else "faster"),
        }
        alt["line"] = alternative_line(alt)
        found.append(alt)
    if not found:
        return None
    found.sort(key=lambda a: (-a["extraNetUsd"], -(a["fasterBusinessDays"] or 0)))
    return found[0]


def evaluate_card(
    *,
    raw_price_usd: float | None,
    grader_prices: dict[str, dict[str, float]],
    grader_trends: dict[str, dict[str, float | None]] | None,
    fees_by_grader: dict[str, PsaFees],
    prefer: str = DEFAULT_PREFER,
    sales90d: Callable[[str], int | None] | None = None,
    thin: set[tuple[str, str]] | None = None,
) -> dict[str, Any]:
    """Every grader we can price, the verdict's grader, the verdict bucket and its trend.

    ``prefer="psa"``: PSA when it has prices (``alternative`` = a clearly better other
    grader, else None), otherwise the best-value grader with ``fallbackFromPsa``.
    ``prefer="best"``: the best-value grader; ``sales90d(grader)`` (graded sales in 90 days,
    None = unknown) breaks near-ties. ``best`` is the verdict's grader in both modes.
    ``thin``: (grader, grade) prices resting on too few sales. When the verdict grader's top
    grade is one, or its prices look wrong (``grading_trust``), the verdict is a leaning
    (``thin`` = that grade), never GRADE or SELL RAW.
    Raises NoGradingData when there's no raw price or no grader with prices AND fees."""
    if raw_price_usd is None or raw_price_usd <= 0:
        raise NoGradingData("no raw Near Mint USD price")
    prefer = normalize_prefer(prefer) or DEFAULT_PREFER
    evaluations = [
        evaluation
        for grader, fees in fees_by_grader.items()
        if (evaluation := evaluate_grader(grader, fees, raw_price_usd, grader_prices.get(grader) or {})) is not None
    ]
    if not evaluations:
        raise NoGradingData("no graded USD prices for any grader with fees")
    evaluations.sort(key=_rank)
    psa = next((e for e in evaluations if e["grader"] == "PSA"), None)

    untrusted = {
        e["grader"]: grading_trust.untrusted_reason(raw_price_usd, grader_prices[e["grader"]]) for e in evaluations
    }

    def thin_grade(evaluation: dict[str, Any]) -> str | None:
        top = next(iter(evaluation["profits"]))
        return top if untrusted[evaluation["grader"]] or (evaluation["grader"], top) in (thin or ()) else None

    # A grader whose numbers rest on one sale, or look wrong, never beats one with real sales.
    solid = [e for e in evaluations if thin_grade(e) is None]
    tie_break = None
    alternative = None
    if prefer == "psa" and psa is not None:
        best = psa
        if thin_grade(psa) is None:
            alternative = psa_alternative(psa, solid)
    else:
        best, tie_break = _best_value_pick(solid or evaluations, sales90d)
    fallback_from_psa = prefer == "psa" and psa is None
    # The trend of the grade the verdict relies on (break-even, else the 10, else the best priced).
    trends = (grader_trends or {}).get(best["grader"]) or {}
    trend_grade = next(
        (g for g in (best["breakEvenGrade"], "10", *(o["grade"] for o in best["outcomes"]))
         if g in OUTCOME_GRADES and trends.get(g) is not None),
        None,
    )
    trend = trends.get(trend_grade) if trend_grade else None
    action = best["action"]
    if action == "grade" and trend is not None and trend / 3.0 <= -HOLD_MONTHLY_DROP_PCT:
        action = "hold"
    thin_at = thin_grade(best)
    if thin_at is not None:
        action = "hold" if best["profits"][thin_at] >= MIN_PROFIT_USD else "skip"
    return {
        "thin": thin_at,
        # Every grade of the verdict grader resting on too few sales, not only its top one.
        "thinGrades": [o["grade"] for o in best["outcomes"] if (best["grader"], o["grade"]) in (thin or ())],
        # Why the verdict grader's prices can't be trusted (a code for logs), else None.
        "untrustedReason": untrusted[best["grader"]],
        # Graders whose top grade is thin or untrusted: no exact nets for them anywhere.
        "thinGraders": [e["grader"] for e in evaluations if e not in solid],
        "rawPriceUsd": _money(raw_price_usd),
        "evaluations": evaluations,
        "best": best,
        "action": action,
        "trendGrade": trend_grade,
        "trend90dPct": trend,
        "prefer": prefer,
        "fallbackFromPsa": fallback_from_psa,
        "alternative": alternative,
        "tieBreak": tie_break,
    }


HEADLINES = {"grade": "Grade it at {grader}", "sell_raw": "Sell raw", "hold": "Hold for now", "skip": "Not worth grading"}


THIN_HEADLINES = {"hold": "Could be worth it", "skip": "Probably not worth grading"}


def _thin_line(card_eval: dict[str, Any]) -> str:
    """The rough price, said as rough."""
    best, grade = card_eval["best"], card_eval["thin"]
    price = next(o["priceUsd"] for o in best["outcomes"] if o["grade"] == grade)
    return f"A {best['grader']} {grade} is roughly {_usd(price)}, but few have sold lately."


def _grade_label(grader: str, grade: str | None) -> str:
    return f"{grader} {grade}" if grade else grader


def verdict_facts(card_eval: dict[str, Any]) -> list[str]:
    """The facts a verdict is built on, as short plain lines (shown with the verdict)."""
    best = card_eval["best"]
    g = best["grader"]
    facts = []
    if card_eval.get("fallbackFromPsa"):
        facts.append(f"No PSA prices for this card yet, so this uses {g}")
    tie = card_eval.get("tieBreak")
    if tie:
        facts.append(
            f"{tie['grader']} over {tie['over']}: within 10% on net, more graded sales in 90 days "
            f"({tie['sales90d']} vs {tie['otherSales90d']})"
        )
    facts.append(f"Raw Near Mint: {_usd(card_eval['rawPriceUsd'])}")
    for outcome in best["outcomes"][:2]:
        facts.append(f"{g} {outcome['grade']} sells for {_usd(outcome['priceUsd'])}")
    facts.append(
        f"{g} {best['tierLabel']}: {_usd(best['feeUsd'])} fee + {_usd(best['shippingUsd'])} shipping, {best['waitText']}"
    )
    if best["breakEvenGrade"]:
        facts.append(f"Break-even: {g} {best['breakEvenGrade']} or better")
    if card_eval["trend90dPct"] is not None:
        facts.append(f"{g} {card_eval['trendGrade']} price {card_eval['trend90dPct']:+.1f}% over ~3 months")
    return facts


def rules_reason(card_eval: dict[str, Any]) -> str:
    """One short line; the numbers sit in the stat chips beside it, so no figures here."""
    best = card_eval["best"]
    g = best["grader"]
    action = card_eval["action"]
    if card_eval.get("thin"):
        return f"{_thin_line(card_eval)} Check the recent sales before you send it in."
    if action == "grade":
        return f"A {g} {best['breakEvenGrade']} or better beats selling it raw."
    if action == "hold":
        return f"It pays at a {best['breakEvenGrade']}, but prices are falling. Wait before sending."
    if action == "sell_raw":
        return "Only a perfect 10 pays. Selling raw is the safer call."
    return "Grading costs more than it adds right now."


def rules_one_liner(row_eval: dict[str, Any]) -> str:
    best = row_eval["best"]
    g = best["grader"]
    profits = best["profits"]
    action = row_eval["action"]
    if row_eval.get("thin"):
        return _thin_line(row_eval)
    if action == "grade":
        hoped = best["hopedGrade"]
        return f"{g} {best['breakEvenGrade']} or better pays; about {_signed_usd(best['expectedNetUsd'])} at a {hoped}."
    if action == "hold":
        return f"Pays at {g} {best['breakEvenGrade']}+, but {g} prices fell {abs(row_eval['trend90dPct']):.0f}% in 3 months."
    if action == "sell_raw":
        tail = f"; a 9 loses {_usd(profits['9'])}" if "9" in profits else ""
        return f"Only a {g} 10 pays ({_signed_usd(profits['10'])}){tail}."
    top_grade = best["outcomes"][0]["grade"]
    if profits[top_grade] > 0:
        return f"A {g} {top_grade} adds just {_usd(profits[top_grade])} after fees."
    return "Grading costs more than it adds."


def build_card_plan(
    *,
    card_id: str,
    variant: str | None,
    card_eval: dict[str, Any],
    sales_by_grade_90d: dict[str, int] | None,
    fees_as_of: str | None,
    prices_as_of: str | None,
    as_of: str,
    sales90d_by_grader: dict[str, int | None] | None = None,
) -> dict[str, Any]:
    """The card view payload with rules text; the AI replaces reason/checklist when it can.

    ``sales_by_grade_90d`` is the verdict grader's per-grade count; ``sales90d_by_grader``
    each grader's 90-day graded sales total (None = unknown)."""
    best = card_eval["best"]
    thin = bool(card_eval.get("thin"))
    thin_graders = set(card_eval.get("thinGraders") or ())
    sales90d_by_grader = sales90d_by_grader or {}
    action = card_eval["action"]
    outcomes_10 = {o["grade"]: o for o in best["outcomes"]}
    market: dict[str, Any] = {
        "grader": best["grader"],
        "trend90dPct": card_eval["trend90dPct"],
        "gapRatio10": round(outcomes_10["10"]["priceUsd"] / card_eval["rawPriceUsd"], 1) if "10" in outcomes_10 else None,
    }
    if sales_by_grade_90d:
        market["salesByGrade90d"] = dict(sales_by_grade_90d)
    return {
        "cardId": card_id,
        "variant": variant,
        "currencyCode": "USD",
        "rawPriceUsd": card_eval["rawPriceUsd"],
        "asOf": as_of,
        "owned": None,
        "prefer": card_eval.get("prefer", DEFAULT_PREFER),
        "verdict": {
            "action": action,
            "grader": best["grader"],
            "tier": best["tier"],
            "headline": THIN_HEADLINES[action] if thin else HEADLINES[action].format(grader=best["grader"]),
            "reason": rules_reason(card_eval),
            "breakEvenGrade": None if thin else best["breakEvenGrade"],
            "source": "rules",
            "facts": [] if thin else verdict_facts(card_eval),
            "fallbackFromPsa": bool(card_eval.get("fallbackFromPsa")),
        },
        "alternative": dict(card_eval["alternative"]) if card_eval.get("alternative") else None,
        # Thin prices: no exact profit anywhere. The app hides its math and bars when these are empty.
        "outcomes": [] if thin else [dict(o) for o in best["outcomes"]],
        "graders": [
            {
                "grader": e["grader"],
                "tier": e["tier"],
                "tierLabel": e["tierLabel"],
                "feeUsd": e["feeUsd"],
                "shippingUsd": e["shippingUsd"],
                "waitText": e["waitText"],
                "waitBusinessDays": e.get("waitDays"),
                "netAt10Usd": None if e["grader"] in thin_graders else e["netAt10Usd"],
                "netAt9Usd": None if e["grader"] in thin_graders else e["netAt9Usd"],
                "breakEvenGrade": None if e["grader"] in thin_graders else e["breakEvenGrade"],
                "sales90d": sales90d_by_grader.get(e["grader"]),
                "best": e is best,
            }
            for e in card_eval["evaluations"]
        ],
        "market": market,
        "checklist": list(GENERIC_CHECKLIST),
        "checklistSource": "rules",
        "pricesAsOf": prices_as_of,
        "feesAsOf": fees_as_of,
    }


def card_cache_fingerprint(plan: dict[str, Any]) -> str:
    """Everything the text depends on: prices, fees, verdict, market."""
    keyed = {
        "raw": plan["rawPriceUsd"],
        "prefer": plan.get("prefer"),
        "verdict": {k: plan["verdict"].get(k) for k in ("action", "grader", "tier", "breakEvenGrade", "fallbackFromPsa")},
        "reason": plan["verdict"]["reason"],
        "outcomes": plan["outcomes"],
        "graders": plan["graders"],
        "market": plan["market"],
        "fees": plan["feesAsOf"],
        "prices": plan["pricesAsOf"],
    }
    return hashlib.sha1(json.dumps(keyed, sort_keys=True, default=str).encode("utf-8")).hexdigest()


# --- AI text -----------------------------------------------------------------------------

_CARD_SYSTEM = (
    "You write two things for a trading-card app's 'Should I grade this?' screen, from the facts given and "
    "nothing else. The verdict is already decided; explain it, never change it.\n"
    "1. reason: ONE short plain-English sentence, under 80 characters, that a casual collector gets at a "
    "glance (e.g. 'A 9 or better beats selling it raw.'). No dollar figures, fees or wait times: the screen "
    "already shows them next to it.\n"
    "2. checklist: 2-4 short items (under 70 characters each) the owner should inspect on THIS card before "
    "sending it, based on what this card is (era, border colour, holo/foil pattern, full-art texture, dark "
    "borders that show wear, known print issues for the set). Items are things to look at, not outcomes.\n"
    "Never predict or suggest what grade the card will get. Never state odds, chances, probabilities, "
    "percentages of a grade, population counts or gem rates. Never invent facts about this copy's condition.\n"
    'Reply with JSON only: {"reason": "...", "checklist": ["...", "..."]}'
)

_BANNED = re.compile(
    r"%|\bodds\b|\bprobab|\bchance|\blikely\b|\bgem rate|\bpop(ulation)?\b|¥|\bJPY\b|\byen\b|\*\*|^#|\bwill (?:grade|get|come back)",
    re.IGNORECASE | re.MULTILINE,
)
# A checklist item names something to inspect, never a grade outcome ("PSA 10 candidate").
_GRADE_MENTION = re.compile(r"\b(?:PSA|BGS|CGC|SGC|TAG|grade[sd]?|gem)\b\s*\d|\b\d+(?:\.5)?\s*(?:candidate|grade)\b", re.IGNORECASE)


def _plan_model() -> str:
    return (os.environ.get(PLAN_MODEL_ENV) or os.environ.get(grading_analysis.SUMMARY_MODEL_ENV) or grading_analysis.SUMMARY_MODEL).strip()


def _response_json(response: dict[str, Any]) -> Any:
    text = grading_analysis._response_text(response)
    text = re.sub(r"^```(?:json)?|```$", "", text.strip()).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        return json.loads(text[start : end + 1])
    except ValueError:
        return None


def _acceptable_reason(text: Any) -> str | None:
    if not isinstance(text, str):
        return None
    text = " ".join(text.split())
    if not text or len(text) > 110 or _BANNED.search(text):
        return None
    if len(re.findall(r"[.!?](?:\s|$)", text)) > 2:
        return None
    return text


def _acceptable_checklist(items: Any) -> list[str] | None:
    if not isinstance(items, list):
        return None
    cleaned = [" ".join(str(item).split()) for item in items if isinstance(item, str)]
    cleaned = [item.rstrip(".") for item in cleaned if item]
    if not 2 <= len(cleaned) <= 4:
        return None
    for item in cleaned:
        if len(item) > 90 or _BANNED.search(item) or _GRADE_MENTION.search(item):
            return None
    return cleaned


def _card_facts(plan: dict[str, Any], card: dict[str, Any] | None) -> dict[str, Any]:
    card = card or {}
    return {
        "card": {
            "name": card.get("name"),
            "set": card.get("setName"),
            "number": card.get("number"),
            "rarity": card.get("rarity"),
            "printing": plan.get("variant"),
            "game": card.get("game"),
            "language": card.get("language"),
            "setReleaseDate": card.get("setReleaseDate"),
            "subtypes": card.get("subtypes"),
        },
        "verdict": {k: plan["verdict"].get(k) for k in ("action", "headline", "grader", "tier", "breakEvenGrade", "fallbackFromPsa")},
        "rawNearMintPriceUsd": plan["rawPriceUsd"],
        # The verdict grades only: the 1-6 picker rows don't change what the AI should say.
        "outcomesAtBestGrader": [o for o in plan["outcomes"] if o["grade"] in OUTCOME_GRADES],
        "graders": [
            {k: g[k] for k in ("grader", "tierLabel", "feeUsd", "shippingUsd", "waitText", "netAt10Usd", "netAt9Usd", "breakEvenGrade")}
            for g in plan["graders"]
        ],
        "market": plan["market"],
        "rulesExplanation": plan["verdict"]["reason"],
    }


def _call(payload: dict[str, Any], request_fn: Callable[..., dict[str, Any]], timeout_seconds: float) -> dict[str, Any] | None:
    future = grading_analysis._executor.submit(request_fn, payload, timeout=max(1, int(timeout_seconds) - 1))
    try:
        return future.result(timeout=timeout_seconds)
    except FutureTimeoutError:
        future.cancel()
        return None
    except Exception:  # noqa: BLE001 - any failure falls back to rules
        return None


def _resolve_request_fn(request_fn: Callable[..., dict[str, Any]] | None) -> Callable[..., dict[str, Any]] | None:
    if request_fn is not None:
        return request_fn
    from anthropic_adapter import anthropic_api_key, anthropic_messages_request

    return anthropic_messages_request if anthropic_api_key() is not None else None


def ai_card_text(
    plan: dict[str, Any],
    card: dict[str, Any] | None,
    *,
    request_fn: Callable[..., dict[str, Any]] | None = None,
    timeout_seconds: float = CARD_TIMEOUT_SECONDS,
) -> tuple[str | None, list[str] | None]:
    """(reason, checklist) from ONE small-model call; either is None when unusable."""
    request_fn = _resolve_request_fn(request_fn)
    if request_fn is None:
        return None, None
    payload = {
        "model": _plan_model(),
        "max_tokens": CARD_MAX_TOKENS,
        "output_config": {"effort": "low"},
        "system": _CARD_SYSTEM,
        "messages": [{
            "role": "user",
            "content": "Facts (netUsd = graded price - fee - shipping - raw price; selling fees ignored):\n"
            + json.dumps(_card_facts(plan, card), ensure_ascii=False),
        }],
    }
    response = _call(payload, request_fn, timeout_seconds)
    data = _response_json(response) if response is not None else None
    if not isinstance(data, dict):
        return None, None
    return _acceptable_reason(data.get("reason")), _acceptable_checklist(data.get("checklist"))


_COLLECTION_SYSTEM = (
    "You write one line per card for a trading-card app's 'Plan my grading' list, from the facts given and "
    "nothing else. Each card's verdict is already decided; explain it in one short sentence (under 110 "
    "characters) that names the grader and the grade that matters. Quote only dollar figures that appear in "
    "that card's facts, written as $. Never predict what grade a card will get; never mention odds, chances, "
    "probabilities, percentages of a grade or population. "
    'Reply with JSON only: {"lines": {"<key>": "...", ...}} using each card\'s key.'
)


def ai_collection_lines(
    rows: list[dict[str, Any]],
    *,
    request_fn: Callable[..., dict[str, Any]] | None = None,
    timeout_seconds: float = COLLECTION_TIMEOUT_SECONDS,
) -> dict[str, str]:
    """{row key: one line} for the given rows from ONE call; {} on any failure."""
    if not rows:
        return {}
    request_fn = _resolve_request_fn(request_fn)
    if request_fn is None:
        return {}
    facts = [
        {
            "key": str(index + 1),
            "card": f"{row['name']} ({row.get('setName') or ''} {row.get('number') or ''})".strip(),
            "verdict": row["action"],
            "grader": row["grader"],
            "breakEvenGrade": row["breakEvenGrade"],
            "rawPriceUsd": row["rawPriceUsd"],
            "netAt10Usd": row["netAt10Usd"],
            "netAt9Usd": row["netAt9Usd"],
            "rulesLine": row["reason"],
        }
        for index, row in enumerate(rows)
    ]
    payload = {
        "model": _plan_model(),
        "max_tokens": COLLECTION_MAX_TOKENS,
        "output_config": {"effort": "low"},
        "system": _COLLECTION_SYSTEM,
        "messages": [{
            "role": "user",
            "content": "Cards (net = graded price - fee - shipping - raw price):\n" + json.dumps(facts, ensure_ascii=False),
        }],
    }
    response = _call(payload, request_fn, timeout_seconds)
    data = _response_json(response) if response is not None else None
    lines = data.get("lines") if isinstance(data, dict) else None
    if not isinstance(lines, dict):
        return {}
    accepted: dict[str, str] = {}
    for index in range(len(rows)):
        text = lines.get(str(index + 1))
        if isinstance(text, str):
            text = " ".join(text.split())
            if text and len(text) <= 160 and not _BANNED.search(text) and len(re.findall(r"[.!?](?:\s|$)", text)) <= 1:
                accepted[str(index + 1)] = text
    return accepted


# --- Collection plan ----------------------------------------------------------------------


def share_shipping(card_evals: list[dict[str, Any]], fees_by_grader: dict[str, PsaFees]) -> list[dict[str, Any]]:
    """The evaluations as sent together: shipping is paid once per package, so each GRADE card
    carries only its share. The package is exactly the cards that are GRADE at that share, so the
    group's total (collection_summary) always covers its shipping. Other cards stay as sent alone."""
    out = list(card_evals)
    for grader, fees in fees_by_grader.items():
        pool = [i for i, e in enumerate(card_evals) if e["best"]["grader"] == grader and not e.get("thin")]
        shared: dict[int, dict[str, Any]] = {}
        while len(pool) >= 2:
            value = sum(card_evals[i]["best"]["declaredValueUsd"] for i in pool) / len(pool)
            share = grading_analysis.shared_shipping_usd(fees, len(pool), value)
            shared = {i: _with_shipping(card_evals[i], min(share, card_evals[i]["best"]["shippingUsd"])) for i in pool}
            paying = [i for i in pool if shared[i]["action"] == "grade"]
            if len(paying) == len(pool):
                break
            pool, shared = paying, {}
        for index, card_eval in shared.items():
            out[index] = card_eval
    return out


def _with_shipping(card_eval: dict[str, Any], shipping_usd: float) -> dict[str, Any]:
    """The evaluation with its verdict grader's shipping replaced and the verdict worked out again."""
    old = card_eval["best"]
    saved = old["shippingUsd"] - shipping_usd
    profits = {g: _money(net + saved) for g, net in old["profits"].items()}
    be = break_even_grade(profits, card_eval["rawPriceUsd"])
    best = {
        **old,
        "shippingUsd": _money(shipping_usd),
        "outcomes": [{**o, "netUsd": _money(o["netUsd"] + saved)} for o in old["outcomes"]],
        "profits": profits,
        "netAt10Usd": profits.get("10"),
        "netAt9Usd": profits.get("9"),
        "breakEvenGrade": be,
        "expectedNetUsd": profits.get(old["hopedGrade"]) if old["hopedGrade"] else None,
        "action": base_action(profits, be),
    }
    thin_at, trend = card_eval.get("thin"), card_eval["trend90dPct"]
    action = best["action"]
    if thin_at:
        action = "hold" if profits[thin_at] >= MIN_PROFIT_USD else "skip"
    elif action == "grade" and trend is not None and trend / 3.0 <= -HOLD_MONTHLY_DROP_PCT:
        action = "hold"
    return {
        **card_eval,
        "best": best,
        "evaluations": [best if e is old else e for e in card_eval["evaluations"]],
        "action": action,
    }


def collection_row(card: dict[str, Any], variant: str | None, card_eval: dict[str, Any]) -> dict[str, Any]:
    best = card_eval["best"]
    return {
        "cardId": card.get("id"),
        "variant": variant,
        "name": card.get("name"),
        "setName": card.get("setName"),
        "number": card.get("number"),
        "imageUrl": card.get("imageSmallURL") or card.get("imageURL"),
        "rawPriceUsd": card_eval["rawPriceUsd"],
        "action": card_eval["action"],
        "grader": best["grader"],
        "tier": best["tier"],
        "breakEvenGrade": None if card_eval.get("thin") else best["breakEvenGrade"],
        "netAt10Usd": None if card_eval.get("thin") else best["netAt10Usd"],
        "netAt9Usd": None if card_eval.get("thin") else best["netAt9Usd"],
        # True: don't show this row's 9 profit as exact. Older apps ignore it.
        "nineIsThin": grading_trust.nine_is_thin(card_eval),
        "reason": rules_one_liner(card_eval),
        # PSA mode only: the one other grader that clearly beats PSA (best mode never).
        "alternativeLine": alt["line"] if card_eval.get("prefer") == "psa" and (alt := card_eval.get("alternative")) else None,
    }


def _row_sort_key(row: dict[str, Any], expected: float | None) -> tuple[Any, ...]:
    return (
        -(expected if expected is not None else float("-inf")),
        -(row["netAt10Usd"] if row["netAt10Usd"] is not None else float("-inf")),
        str(row["cardId"]),
    )


def suggest_submission(
    grade_entries: list[tuple[dict[str, Any], dict[str, Any], dict[str, dict[str, float]]]],
    fees_by_grader: dict[str, PsaFees],
) -> dict[str, Any] | None:
    """The (grader, tier) whose best batch of GRADE cards makes the most total expected profit.

    Each GRADE card can go to any grader we have its prices for. For every grader/tier
    (single-card tiers and open bulk tiers): cards whose declared value fits the tier cap,
    profit at the hoped grade = price - raw - tier fee; the top-k positive cards are taken for
    the k that maximises sum(profit) - one package's shipping, with k >= the tier's minimum."""
    best: dict[str, Any] | None = None
    for grader, fees in fees_by_grader.items():
        for tier in (*fees.tiers, *fees.bulk_tiers):
            gains: list[tuple[float, float, str]] = []
            for row, card_eval, prices in grade_entries:
                if grader in (card_eval.get("thinGraders") or ()):
                    continue
                priced = {g: p for g, p in (prices.get(grader) or {}).items() if g in OUTCOME_GRADES and p and p > 0}
                hoped = hoped_grade(priced) if priced else None
                if hoped is None:
                    continue
                value = declared_value(priced)
                cap = tier.get("valueCapUsd")
                if cap is not None and value > cap:
                    continue
                gain = priced[hoped] - row["rawPriceUsd"] - grading_analysis.tier_fee_usd(tier, value)
                if gain > 0:
                    gains.append((gain, value, row["cardId"]))
            gains.sort(key=lambda item: (-item[0], item[2]))
            best_k: tuple[float, int, float] | None = None
            for k in range(max(1, tier.get("minCards") or 1), len(gains) + 1):
                chosen = gains[:k]
                ship = grading_analysis.package_shipping_usd(fees, k, sum(v for _, v, _ in chosen))
                total = sum(g for g, _, _ in chosen) - ship
                if best_k is None or total > best_k[0]:
                    best_k = (total, k, ship)
            if best_k is None or best_k[0] <= 0:
                continue
            total, k, ship = best_k
            candidate = {
                "grader": grader,
                "tier": tier["id"],
                "tierLabel": tier["name"],
                "waitText": tier["turnaroundText"],
                "cardIds": [card_id for _, _, card_id in gains[:k]],
                "feesUsd": _money(sum(grading_analysis.tier_fee_usd(tier, v) for _, v, _ in gains[:k])),
                "shippingUsd": _money(ship),
                "expectedProfitUsd": _money(total),
                "hopedGrade": HOPED_GRADE,
            }
            if best is None or candidate["expectedProfitUsd"] > best["expectedProfitUsd"]:
                best = candidate
    return best


def collection_summary(
    grade_evals: list[dict[str, Any]], groups: dict[str, list[Any]], fees_by_grader: dict[str, PsaFees]
) -> dict[str, Any]:
    """Counts per group + what the whole GRADE group makes: each GRADE row's net at its hoped
    grade at its own grader (fee + raw, before shipping), minus one package's shipping per
    grader used. ``grader`` = the one grader every GRADE row uses, else None."""
    by_grader: dict[str, list[dict[str, Any]]] = {}
    for best in grade_evals:
        by_grader.setdefault(best["grader"], []).append(best)
    total = 0.0
    for grader, bests in by_grader.items():
        total += sum(b["expectedNetUsd"] + b["shippingUsd"] for b in bests if b["expectedNetUsd"] is not None)
        fees = fees_by_grader.get(grader)
        if fees is not None:
            total -= grading_analysis.package_shipping_usd(fees, len(bests), sum(b["declaredValueUsd"] for b in bests))
    return {
        "gradeCount": len(groups["grade"]),
        "sellRawCount": len(groups["sell_raw"]),
        "holdCount": len(groups["hold"]),
        "skipCount": len(groups["skip"]),
        "expectedProfitUsd": _money(total) if grade_evals else 0.0,
        "grader": next(iter(by_grader)) if len(by_grader) == 1 else None,
    }


def collection_headline(
    checked: int, groups: dict[str, list[Any]], summary: dict[str, Any], prefer: str, no_data_count: int = 0
) -> str:
    """The whole GRADE group: "23 cards worth grading at PSA · about +$4,900" (best mode names
    no grader; psa mode names PSA only when every GRADE row is at PSA)."""
    if checked == 0:
        return "No graded prices for your cards yet" if no_data_count > 0 else "No raw cards to check yet"
    count = summary["gradeCount"]
    if count:
        noun = "card" if count == 1 else "cards"
        at = f" at {summary['grader']}" if prefer == "psa" and summary["grader"] == "PSA" else ""
        return f"{count} {noun} worth grading{at} · about {_signed_usd(summary['expectedProfitUsd'])}"
    if groups["hold"]:
        return f"Nothing to send yet · {len(groups['hold'])} to hold"
    return "Nothing worth grading right now"


def collection_fingerprint(singles: list[tuple[str, str | None]]) -> str:
    joined = "\n".join(sorted(f"{card_id}|{variant or ''}" for card_id, variant in singles))
    return hashlib.sha1(joined.encode("utf-8")).hexdigest()


def build_collection_plan(
    entries: list[tuple[dict[str, Any], str | None, dict[str, Any], dict[str, dict[str, float]]]],
    fees_by_grader: dict[str, PsaFees],
    *,
    as_of: str,
    prefer: str = DEFAULT_PREFER,
    no_data_count: int = 0,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """(payload with rules lines, the top rows for the AI) from per-card evaluations.

    ``no_data_count``: owned raw singles left out because no grader prices them yet.

    ``entries``: (card dict, variant, evaluate_card result (same ``prefer``), grader_prices).
    psa mode: the suggested ("start with") package is PSA-only."""
    prefer = normalize_prefer(prefer) or DEFAULT_PREFER
    groups: dict[str, list[tuple[dict[str, Any], float | None]]] = {action: [] for action in ACTIONS}
    grade_entries = []
    grade_evals = []
    shared = share_shipping([entry[2] for entry in entries], fees_by_grader)
    for (card, variant, _alone, prices), card_eval in zip(entries, shared, strict=True):
        row = collection_row(card, variant, card_eval)
        groups[row["action"]].append((row, card_eval["best"]["expectedNetUsd"]))
        if row["action"] == "grade":
            grade_entries.append((row, card_eval, prices))
            grade_evals.append(card_eval["best"])
    sorted_groups = {
        action: [row for row, _ in sorted(rows, key=lambda item: _row_sort_key(item[0], item[1]))]
        for action, rows in groups.items()
    }
    if prefer == "psa":
        package_fees = {g: f for g, f in fees_by_grader.items() if g == "PSA"}
    else:
        package_fees = fees_by_grader
    suggestion = suggest_submission(grade_entries, package_fees)
    summary = collection_summary(grade_evals, sorted_groups, fees_by_grader)
    payload = {
        "asOf": as_of,
        "currencyCode": "USD",
        "prefer": prefer,
        "checkedCount": len(entries),
        "noGradingDataCount": max(0, int(no_data_count)),
        "headline": collection_headline(len(entries), sorted_groups, summary, prefer, no_data_count),
        "summary": summary,
        "groups": sorted_groups,
        "suggestedSubmission": suggestion,
        "reasonSource": "rules",
    }
    ai_rows = (sorted_groups["grade"] + sorted_groups["sell_raw"] + sorted_groups["hold"])[:COLLECTION_AI_ROWS]
    return payload, ai_rows
