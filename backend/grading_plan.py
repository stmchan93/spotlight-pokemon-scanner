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
from grading_analysis import OUTCOME_GRADES, NoGradingData, PsaFees, normalize_grade

# --- Tunable verdict rules (docs/grading-agent-plan-2026-11-29.md "Rules") -------------
# GRADE needs the break-even grade at or below this.
GRADE_MAX_BREAK_EVEN = 9
# Below this best-case profit the bucket is "skip" (not worth the wait for pocket change).
MIN_PROFIT_USD = 10.0
# A lower grade "roughly breaks even" when it loses no more than this; losing more is
# "meaningful" (the SELL RAW line). max(floor, pct of the raw price).
NEAR_EVEN_FLOOR_USD = 5.0
NEAR_EVEN_PCT_OF_RAW = 0.02
# HOLD: the graded price we rely on fell faster than this per month over the last ~90 days.
HOLD_MONTHLY_DROP_PCT = 5.0
# A trend needs at least this many daily points to count (fewer -> trend unknown, no HOLD).
TREND_MIN_POINTS = 14
# Expected profit = what the card makes at this grade (conservative; we never predict a 10).
HOPED_GRADE = "9"

ACTIONS = ("grade", "sell_raw", "hold", "skip")
_ACTION_RANK = {"grade": 0, "sell_raw": 1, "skip": 2}

PLAN_MODEL_ENV = "GRADING_PLAN_MODEL"
CARD_TIMEOUT_SECONDS = 8.0
CARD_MAX_TOKENS = 700
COLLECTION_TIMEOUT_SECONDS = 12.0
COLLECTION_AI_ROWS = 12
COLLECTION_MAX_TOKENS = 1600
MAX_COLLECTION_CARDS = 150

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


def near_even_usd(raw_price_usd: float) -> float:
    return max(NEAR_EVEN_FLOOR_USD, NEAR_EVEN_PCT_OF_RAW * float(raw_price_usd))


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
    """Lowest grade that still pays, walking down from the best priced grade.

    The best priced grade must make money; each grade below it counts while it loses no
    more than ``near_even_usd`` (roughly even). Stops at the first grade that loses more."""
    tolerance = near_even_usd(raw_price_usd)
    result: str | None = None
    for grade in OUTCOME_GRADES:
        if grade not in profits:
            continue
        if result is None:
            if profits[grade] <= 0:
                return None
            result = grade
            continue
        if profits[grade] < -tolerance:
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
    give up). Every card is treated the same (owned or not) in v1."""
    priced = {g: float(p) for g, p in prices.items() if g in OUTCOME_GRADES and p is not None and float(p) > 0}
    if not priced:
        return None
    value = declared_value(priced)
    chosen = dict(tier) if tier is not None else grading_analysis.select_tier(fees, value)
    fee = _money(grading_analysis.tier_fee_usd(chosen, value))
    ship = _money(shipping_usd if shipping_usd is not None else grading_analysis.shipping_usd(fees, value))
    raw = _money(raw_price_usd)
    outcomes = []
    profits: dict[str, float] = {}
    for grade in OUTCOME_GRADES:
        if grade in priced:
            net = _money(priced[grade] - fee - ship - raw)
            profits[grade] = net
            outcomes.append({"grade": grade, "priceUsd": _money(priced[grade]), "netUsd": net})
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


def evaluate_card(
    *,
    raw_price_usd: float | None,
    grader_prices: dict[str, dict[str, float]],
    grader_trends: dict[str, dict[str, float | None]] | None,
    fees_by_grader: dict[str, PsaFees],
) -> dict[str, Any]:
    """Every grader we can price, the best one, the verdict bucket and its trend.

    Raises NoGradingData when there's no raw price or no grader with prices AND fees."""
    if raw_price_usd is None or raw_price_usd <= 0:
        raise NoGradingData("no raw Near Mint USD price")
    evaluations = [
        evaluation
        for grader, fees in fees_by_grader.items()
        if (evaluation := evaluate_grader(grader, fees, raw_price_usd, grader_prices.get(grader) or {})) is not None
    ]
    if not evaluations:
        raise NoGradingData("no graded USD prices for any grader with fees")
    evaluations.sort(key=_rank)
    best = evaluations[0]
    # The trend of the grade the verdict relies on (break-even, else the 10, else the best priced).
    trends = (grader_trends or {}).get(best["grader"]) or {}
    trend_grade = next(
        (g for g in (best["breakEvenGrade"], "10", *(o["grade"] for o in best["outcomes"])) if g and trends.get(g) is not None),
        None,
    )
    trend = trends.get(trend_grade) if trend_grade else None
    action = best["action"]
    if action == "grade" and trend is not None and trend / 3.0 <= -HOLD_MONTHLY_DROP_PCT:
        action = "hold"
    return {
        "rawPriceUsd": _money(raw_price_usd),
        "evaluations": evaluations,
        "best": best,
        "action": action,
        "trendGrade": trend_grade,
        "trend90dPct": trend,
    }


HEADLINES = {"grade": "Grade it at {grader}", "sell_raw": "Sell raw", "hold": "Hold for now", "skip": "Not worth grading"}


def _grade_label(grader: str, grade: str | None) -> str:
    return f"{grader} {grade}" if grade else grader


def verdict_facts(card_eval: dict[str, Any]) -> list[str]:
    """The facts a verdict is built on, as short plain lines (shown with the verdict)."""
    best = card_eval["best"]
    g = best["grader"]
    facts = [f"Raw Near Mint: {_usd(card_eval['rawPriceUsd'])}"]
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
    best = card_eval["best"]
    g = best["grader"]
    raw = _usd(card_eval["rawPriceUsd"])
    profits = best["profits"]
    cost = f"after the {_usd(best['feeUsd'])} {best['tierLabel']} fee and shipping"
    action = card_eval["action"]
    if action in ("grade", "hold"):
        be = best["breakEvenGrade"]
        hoped = best["hopedGrade"]
        line = f"A {g} {be} or better beats selling it raw at {raw} {cost}."
        if hoped and best["expectedNetUsd"] is not None:
            line += f" A {g} {hoped} comes out about {_signed_usd(best['expectedNetUsd'])}."
        if action == "hold":
            return (
                f"{line} But {g} {card_eval['trendGrade']} prices fell {abs(card_eval['trend90dPct']):.0f}% over the last "
                f"3 months and the wait is {best['waitText']}, so hold and check again before sending."
            )
        return f"{line} Expect {best['waitText']}."
    if action == "sell_raw":
        line = f"Only a {g} 10 beats selling raw at {raw} ({_signed_usd(profits['10'])} {cost})."
        if "9" in profits:
            line += f" A 9 comes out {_usd(profits['9'])} behind."
        return line + " Unless you're sure it's flawless, selling raw is the safer call."
    top_grade = best["outcomes"][0]["grade"]
    top = profits[top_grade]
    if top > 0:
        return (
            f"Even a {g} {top_grade} adds only {_usd(top)} over selling raw at {raw} {cost}, "
            f"which isn't worth {best['waitText']} of waiting."
        )
    return f"No grade beats selling raw at {raw} {cost}; even a {g} {top_grade} comes out {_usd(top)} behind."


def rules_one_liner(row_eval: dict[str, Any]) -> str:
    best = row_eval["best"]
    g = best["grader"]
    profits = best["profits"]
    action = row_eval["action"]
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
        return f"Even a {g} {top_grade} adds only {_usd(profits[top_grade])} after fees."
    return "No grade beats selling raw after fees."


def build_card_plan(
    *,
    card_id: str,
    variant: str | None,
    card_eval: dict[str, Any],
    sales_by_grade_90d: dict[str, int] | None,
    fees_as_of: str | None,
    prices_as_of: str | None,
    as_of: str,
) -> dict[str, Any]:
    """The card view payload with rules text; the AI replaces reason/checklist when it can."""
    best = card_eval["best"]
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
        "verdict": {
            "action": action,
            "grader": best["grader"],
            "tier": best["tier"],
            "headline": HEADLINES[action].format(grader=best["grader"]),
            "reason": rules_reason(card_eval),
            "breakEvenGrade": best["breakEvenGrade"],
            "source": "rules",
            "facts": verdict_facts(card_eval),
        },
        "outcomes": [dict(o) for o in best["outcomes"]],
        "graders": [
            {
                "grader": e["grader"],
                "tier": e["tier"],
                "tierLabel": e["tierLabel"],
                "feeUsd": e["feeUsd"],
                "shippingUsd": e["shippingUsd"],
                "waitText": e["waitText"],
                "netAt10Usd": e["netAt10Usd"],
                "netAt9Usd": e["netAt9Usd"],
                "breakEvenGrade": e["breakEvenGrade"],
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
        "verdict": {k: plan["verdict"][k] for k in ("action", "grader", "tier", "breakEvenGrade")},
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
    "1. reason: 2-3 short plain-English sentences. Lead with the verdict in your own words, name the grader, "
    "the break-even grade (the lowest grade that still beats selling raw) and the wait. Quote only dollar "
    "figures that appear in the facts. All money is US dollars, written as $.\n"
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
    if not text or len(text) > 600 or _BANNED.search(text):
        return None
    if len(re.findall(r"[.!?](?:\s|$)", text)) > 3:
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
        "verdict": {k: plan["verdict"][k] for k in ("action", "headline", "grader", "tier", "breakEvenGrade")},
        "rawNearMintPriceUsd": plan["rawPriceUsd"],
        "outcomesAtBestGrader": plan["outcomes"],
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
        "breakEvenGrade": best["breakEvenGrade"],
        "netAt10Usd": best["netAt10Usd"],
        "netAt9Usd": best["netAt9Usd"],
        "reason": rules_one_liner(card_eval),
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
            for row, _card_eval, prices in grade_entries:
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


def collection_headline(checked: int, groups: dict[str, list[Any]], suggestion: dict[str, Any] | None) -> str:
    if checked == 0:
        return "No priced raw cards to check yet"
    if suggestion:
        count = len(suggestion["cardIds"])
        noun = "card" if count == 1 else "cards"
        return f"Grade {count} {noun} → about +{_usd(suggestion['expectedProfitUsd'])} after fees"
    if groups["hold"]:
        return f"Nothing to send right now · {len(groups['hold'])} to hold while prices settle"
    return f"None of your {checked} cards gain from grading at today's prices"


def collection_fingerprint(singles: list[tuple[str, str | None]]) -> str:
    joined = "\n".join(sorted(f"{card_id}|{variant or ''}" for card_id, variant in singles))
    return hashlib.sha1(joined.encode("utf-8")).hexdigest()


def build_collection_plan(
    entries: list[tuple[dict[str, Any], str | None, dict[str, Any], dict[str, dict[str, float]]]],
    fees_by_grader: dict[str, PsaFees],
    *,
    as_of: str,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """(payload with rules lines, the top rows for the AI) from per-card evaluations.

    ``entries``: (card dict, variant, evaluate_card result, grader_prices) for each priced card."""
    groups: dict[str, list[tuple[dict[str, Any], float | None]]] = {action: [] for action in ACTIONS}
    grade_entries = []
    for card, variant, card_eval, prices in entries:
        row = collection_row(card, variant, card_eval)
        groups[row["action"]].append((row, card_eval["best"]["expectedNetUsd"]))
        if row["action"] == "grade":
            grade_entries.append((row, card_eval, prices))
    sorted_groups = {
        action: [row for row, _ in sorted(rows, key=lambda item: _row_sort_key(item[0], item[1]))]
        for action, rows in groups.items()
    }
    suggestion = suggest_submission(grade_entries, fees_by_grader)
    payload = {
        "asOf": as_of,
        "currencyCode": "USD",
        "checkedCount": len(entries),
        "headline": collection_headline(len(entries), sorted_groups, suggestion),
        "groups": sorted_groups,
        "suggestedSubmission": suggestion,
        "reasonSource": "rules",
    }
    ai_rows = (sorted_groups["grade"] + sorted_groups["sell_raw"] + sorted_groups["hold"])[:COLLECTION_AI_ROWS]
    return payload, ai_rows
