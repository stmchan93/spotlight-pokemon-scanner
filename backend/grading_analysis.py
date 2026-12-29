""""Worth grading?" analysis: raw Near Mint vs PSA graded outcomes after fees.

Pure math + summary helpers. The server reads the prices (the same stored rows
the card page's Price Trend lanes show) and calls ``build_analysis``; the
2-3 sentence verdict comes from a small Claude call with a rules fallback.
Contract: docs/grading-analysis-2026-11-24.md.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeoutError
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Callable

SUPPORTED_GRADERS = ("PSA",)
# Graders the multi-grader plan compares (docs/grading-agent-plan-2026-11-29.md); a grader
# shows for a card only when the fee file has it AND we hold its graded prices.
PLAN_GRADERS = ("PSA", "CGC", "BGS", "SGC", "TAG")
# The grades the verdict rules and the "Worth grading?" sheet use.
OUTCOME_GRADES = ("10", "9", "8", "7")
# Every whole PSA-style grade, best first: the per-card plan's grade picker shows them all.
ALL_GRADES = tuple(str(grade) for grade in range(10, 0, -1))

# Fees are read from backend/data/grading_fees.json, the single, hand-updated source
# of truth (also used by mcp_server/grading_fees.py). Missing or invalid -> 204.
FEES_PATH = Path(__file__).resolve().parent / "data" / "grading_fees.json"
FEES_PATH_ENV = "SPOTLIGHT_GRADING_FEES_PATH"

# Overrides the whole shipping figure (inbound default + PSA return fee).
SHIPPING_ENV = "GRADING_SHIPPING_USD"

# Same small model the in-app assistant defaults to (mcp_server/assistant/config.py).
SUMMARY_MODEL = "claude-haiku-5-5"
SUMMARY_MODEL_ENV = "GRADING_ANALYSIS_MODEL"
SUMMARY_TIMEOUT_SECONDS = 8.0
SUMMARY_MAX_TOKENS = 220

# Owner rules 2026-12-18 (docs/grading-analysis-2026-11-24.md "Which prices count").
# Under this raw price, a card we have no PSA prices for is "probably not worth grading".
# Only probably: our sales source is sparse (43% of Pokémon cards under $5 have no PSA price,
# and a third of those that do clear the cost at a 10), so missing data is never a flat no.
BULK_RAW_MAX_USD = 5.0
# The collection's "worth grading" list needs at least this much gain over selling raw.
COLLECTION_MIN_GAIN_USD = 20.0

CACHE_MAX_ENTRIES = 2000
# A failed AI call falls back to rules; retry the AI after this instead of all day.
FALLBACK_CACHE_TTL_SECONDS = 600.0


class NoGradingData(Exception):
    """No USD raw NM price or no USD PSA graded prices -> 204."""


@dataclass(frozen=True)
class PsaFees:
    """One grader's fees (named for its first user, the PSA-only sheet)."""

    as_of: str | None
    source_url: str | None
    inbound_shipping_usd: float
    tiers: tuple[dict[str, Any], ...]  # open single-card tiers: name, feeUsd, valueCapUsd (None = unlimited), turnaroundText
    # ((insured value cap or None, return fee for one card), ...), lowest cap first
    return_fees: tuple[tuple[float | None, float], ...]
    grader: str = "PSA"
    # Open tiers with a card minimum (CGC Bulk, TAG Value/Base): submissions only, never one card.
    bulk_tiers: tuple[dict[str, Any], ...] = ()
    # Return fee by package size: ((insured cap or None, {"1-4": fee, "5-9": ..., "20_plus_per_extra_item": ...}), ...)
    return_fee_brackets: tuple[tuple[float | None, dict[str, float]], ...] = ()
    membership_note: str | None = None


GraderFees = PsaFees


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _turnaround_text(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return "turnaround not published"
    return f"~{text.replace('-', '–')} business days"


_INSURED_KEY = re.compile(r"up_to_(\d+)_insured_usd$")


def _parse_tier(item: Any) -> dict[str, Any] | None:
    if not isinstance(item, dict) or item.get("available") is False:
        return None
    fee = _number(item.get("price_usd"))
    if fee is None or fee < 0:
        return None
    min_cards = _number(item.get("min_cards"))
    name = str(item.get("name") or item.get("id") or "").strip()
    note = " ".join(str(item.get(key) or "") for key in ("note", "membership_required")).strip()
    return {
        "id": str(item.get("id") or name).strip().lower().replace(" ", "_") or "tier",
        "name": name,
        "feeUsd": fee,
        # CGC Unlimited Value: $300 + 1% of the card's value.
        "pctOfValue": _number(item.get("price_plus_pct_of_value")) or 0.0,
        "valueCapUsd": _number(item.get("max_declared_value_usd")),
        "turnaroundText": _turnaround_text(item.get("turnaround_business_days")),
        "turnaroundDays": _turnaround_upper_days(item.get("turnaround_business_days")),
        "minCards": int(min_cards) if min_cards is not None and min_cards > 1 else 1,
        "clubRequired": bool(re.search(r"\bclub\b", note, re.IGNORECASE)),
    }


def _turnaround_upper_days(value: Any) -> int | None:
    numbers = [int(n) for n in re.findall(r"\d+", str(value or ""))]
    return max(numbers) if numbers else None


def parse_grader_fees(raw: Any, grader: str) -> PsaFees | None:
    """A grader's open tiers + return fees from the fee file, or None if unusable.

    ``tiers`` = open tiers one card can use (``min_cards`` <= 1) from ``tiers`` AND
    ``other_tiers``; ``bulk_tiers`` = open minimum-count tiers (submissions only).
    Paused/sold-out tiers (``available: false``) are never used."""
    if not isinstance(raw, dict) or not isinstance(raw.get("graders"), dict):
        return None
    code = str(grader or "").strip().upper()
    entry = raw["graders"].get(code)
    if not isinstance(entry, dict) or not isinstance(entry.get("tiers"), list):
        return None
    tiers: list[dict[str, Any]] = []
    bulk: list[dict[str, Any]] = []
    for source in ("tiers", "other_tiers"):
        for item in entry.get(source) or []:
            tier = _parse_tier(item)
            if tier is None:
                continue
            if not tier["name"]:
                tier["name"] = code
            (bulk if tier["minCards"] > 1 else tiers).append(tier)
    if not tiers:
        return None
    inbound = _number(raw.get("shipping_usd"))
    if inbound is None or inbound < 0:
        return None
    return_fees: list[tuple[float | None, float]] = []
    brackets: list[tuple[float | None, dict[str, float]]] = []
    shipping = entry.get("return_shipping")
    if isinstance(shipping, dict):
        for key, value in shipping.items():
            match = _INSURED_KEY.search(str(key))
            if match and isinstance(value, dict):
                fee = _number(value.get("1-4") if value.get("1-4") is not None else value.get("1"))
                if fee is not None and fee >= 0:
                    return_fees.append((float(match.group(1)), fee))
                    brackets.append((float(match.group(1)), {
                        str(k): float(v) for k, v in value.items() if _number(v) is not None
                    }))
    as_of = raw.get("as_of")
    return PsaFees(
        as_of=str(as_of)[:10] if as_of else None,
        source_url=str(entry.get("source_url") or "").strip() or None,
        inbound_shipping_usd=inbound,
        tiers=tuple(tiers),
        return_fees=tuple(sorted(return_fees, key=lambda rate: (rate[0] is None, rate[0] or 0))),
        grader=code,
        bulk_tiers=tuple(bulk),
        return_fee_brackets=tuple(sorted(brackets, key=lambda rate: (rate[0] is None, rate[0] or 0))),
        membership_note=str(entry.get("membership_required") or "").strip() or None,
    )


def parse_psa_fees(raw: Any) -> PsaFees | None:
    """PSA's open single-card tiers + return fees (the card page's PSA-only sheet).

    Kept exactly as before: only ``graders.PSA.tiers`` (never ``other_tiers``)."""
    fees = parse_grader_fees(
        {**raw, "graders": {"PSA": {**raw["graders"]["PSA"], "other_tiers": []}}}
        if isinstance(raw, dict) and isinstance(raw.get("graders"), dict) and isinstance(raw["graders"].get("PSA"), dict)
        else raw,
        "PSA",
    )
    if fees is None:
        return None
    return PsaFees(
        as_of=fees.as_of, source_url=fees.source_url, inbound_shipping_usd=fees.inbound_shipping_usd,
        tiers=fees.tiers, return_fees=fees.return_fees, grader="PSA", bulk_tiers=(),
        return_fee_brackets=fees.return_fee_brackets, membership_note=fees.membership_note,
    )


def parse_all_fees(raw: Any) -> dict[str, PsaFees]:
    """Every plan grader with usable fees, in PLAN_GRADERS order."""
    parsed = {grader: parse_grader_fees(raw, grader) for grader in PLAN_GRADERS}
    return {grader: fees for grader, fees in parsed.items() if fees is not None}


_fees_cache: tuple[str, float, PsaFees] | None = None
_fees_lock = threading.Lock()


def fees_path() -> Path:
    override = str(os.environ.get(FEES_PATH_ENV) or "").strip()
    return Path(override) if override else FEES_PATH


def load_psa_fees() -> PsaFees:
    """Parsed once per file version (re-read only when its mtime changes). Raises NoGradingData."""
    global _fees_cache
    path = fees_path()
    try:
        mtime = path.stat().st_mtime
    except OSError as error:
        raise NoGradingData(f"grading fee file missing: {path}") from error
    with _fees_lock:
        if _fees_cache is not None and _fees_cache[0] == str(path) and _fees_cache[1] == mtime:
            return _fees_cache[2]
        try:
            fees = parse_psa_fees(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError) as error:
            raise NoGradingData(f"grading fee file unreadable: {path}") from error
        if fees is None:
            raise NoGradingData(f"grading fee file has no usable PSA tiers: {path}")
        _fees_cache = (str(path), mtime, fees)
        return fees


_all_fees_cache: tuple[str, float, dict[str, PsaFees]] | None = None


def load_all_fees() -> dict[str, PsaFees]:
    """{grader: fees} for every plan grader the fee file prices; re-read on mtime change.
    Raises NoGradingData when the file is missing/unreadable or prices no grader."""
    global _all_fees_cache
    path = fees_path()
    try:
        mtime = path.stat().st_mtime
    except OSError as error:
        raise NoGradingData(f"grading fee file missing: {path}") from error
    with _fees_lock:
        if _all_fees_cache is not None and _all_fees_cache[0] == str(path) and _all_fees_cache[1] == mtime:
            return _all_fees_cache[2]
        try:
            fees = parse_all_fees(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError) as error:
            raise NoGradingData(f"grading fee file unreadable: {path}") from error
        if not fees:
            raise NoGradingData(f"grading fee file has no usable tiers: {path}")
        _all_fees_cache = (str(path), mtime, fees)
        return fees


def tier_fee_usd(tier: dict[str, Any], declared_value_usd: float) -> float:
    """The tier's per-card fee for this value (flat, or flat + % of value)."""
    return float(tier["feeUsd"]) + float(tier.get("pctOfValue") or 0.0) / 100.0 * max(0.0, declared_value_usd)


def select_tier(fees: PsaFees, declared_value_usd: float) -> dict[str, Any]:
    """Cheapest open tier whose cap covers the value (None = unlimited), else the highest tier."""
    fitting = [t for t in fees.tiers if t["valueCapUsd"] is None or t["valueCapUsd"] >= declared_value_usd]
    if fitting:
        return dict(min(fitting, key=lambda t: tier_fee_usd(t, declared_value_usd)))
    return dict(max(fees.tiers, key=lambda t: (t["valueCapUsd"] is None, t["valueCapUsd"] or 0, t["feeUsd"])))


def shipping_usd(fees: PsaFees, declared_value_usd: float) -> float:
    """Inbound default (file's shipping_usd) + PSA's published return fee covering the
    value, if any. GRADING_SHIPPING_USD replaces the whole figure."""
    override = str(os.environ.get(SHIPPING_ENV) or "").strip()
    if override:
        try:
            value = float(override)
            if value >= 0:
                return value
        except ValueError:
            pass
    return_fee = 0.0
    if fees.return_fees:
        covering = [fee for cap, fee in fees.return_fees if cap is None or declared_value_usd <= cap]
        return_fee = covering[0] if covering else fees.return_fees[-1][1]
    return fees.inbound_shipping_usd + return_fee


# PSA's published return fees stop at a 10-19 card package.
MAX_PACKAGE_CARDS = 19


def shared_shipping_usd(fees: PsaFees, card_count: int, average_value_usd: float) -> float:
    """One card's share of the shipping when ``card_count`` cards go in the same package."""
    count = min(max(1, int(card_count)), MAX_PACKAGE_CARDS)
    return round(package_shipping_usd(fees, count, average_value_usd * count) / count, 2)


def custom_fees(fees: PsaFees, *, fee_usd: float | None, include_shipping: bool) -> PsaFees:
    """The fees with the user's own per-card price ("only count $39.99") and/or no shipping."""
    if fee_usd is not None:
        tier = {**fees.tiers[0], "name": "Your fee", "feeUsd": float(fee_usd), "pctOfValue": 0.0, "valueCapUsd": None}
        fees = replace(fees, tiers=(tier,), bulk_tiers=())
    if not include_shipping:
        fees = replace(fees, inbound_shipping_usd=0.0, return_fees=(), return_fee_brackets=())
    return fees


def package_shipping_usd(fees: PsaFees, card_count: int, declared_total_usd: float) -> float:
    """One package of ``card_count`` cards: inbound default once + the grader's published
    return fee for that many cards at that insured total (largest cap above the top).
    No published return fee -> inbound only. GRADING_SHIPPING_USD replaces it per card."""
    count = max(1, int(card_count))
    override = str(os.environ.get(SHIPPING_ENV) or "").strip()
    if override:
        try:
            value = float(override)
            if value >= 0:
                return value * count
        except ValueError:
            pass
    if not fees.return_fee_brackets:
        return fees.inbound_shipping_usd
    covering = [b for cap, b in fees.return_fee_brackets if cap is None or declared_total_usd <= cap]
    bracket = covering[0] if covering else fees.return_fee_brackets[-1][1]
    if count <= 4:
        fee = bracket.get("1-4")
    elif count <= 9:
        fee = bracket.get("5-9")
    else:
        fee = bracket.get("10-19")
    if fee is None:
        fee = bracket.get("1-4") or 0.0
    if count >= 20:
        fee += float(bracket.get("20_plus_per_extra_item") or 0.0) * (count - 19)
    return fees.inbound_shipping_usd + fee


def normalize_grade(grade: Any) -> str | None:
    """'10' / '10.0' / 10 -> '10' (whole grades 1-10); half grades and junk -> None.

    Callers that only want the verdict grades filter on OUTCOME_GRADES themselves."""
    try:
        value = float(str(grade).strip())
    except (TypeError, ValueError):
        return None
    if not value.is_integer():
        return None
    key = str(int(value))
    return key if key in ALL_GRADES else None


def is_bulk_price(raw_price_usd: float | None) -> bool:
    return raw_price_usd is not None and 0 < raw_price_usd < BULK_RAW_MAX_USD


def single_point_prices(graded_contexts: Any) -> dict[tuple[str, str], set[float]]:
    """{(grader, grade): prices} whose low, market and high are one number: a single sale or
    listing, not a market (Phantasmal Flames Charmander's $699 PSA 10 next to an $18 PSA 9)."""
    graders = graded_contexts.get("graders") if isinstance(graded_contexts, dict) else None
    found: dict[tuple[str, str], set[float]] = {}
    for grader, grades in (graders or {}).items() if isinstance(graders, dict) else ():
        for grade, entries in grades.items() if isinstance(grades, dict) else ():
            normalized = normalize_grade(grade)
            if normalized is None:
                continue
            for entry in entries if isinstance(entries, list) else [entries]:
                if not isinstance(entry, dict) or str(entry.get("currencyCode") or "USD").upper() != "USD":
                    continue
                low, market, high = (_number(entry.get(key)) for key in ("low", "market", "high"))
                if market and low == market == high:
                    found.setdefault((str(grader).upper(), normalized), set()).add(round(market, 2))
    return found


def is_single_point(
    points: dict[tuple[str, str], set[float]], grader: str, grade: str, price_usd: float
) -> bool:
    """Compared by value: a price taken from recorded sales instead is never a single point."""
    return round(float(price_usd), 2) in points.get((grader.upper(), grade), ())


def thin_prices(
    prices: dict[str, dict[str, float]], points: dict[tuple[str, str], set[float]]
) -> set[tuple[str, str]]:
    """(grader, grade) prices with too few sales behind them for an exact profit: one data
    point, or a 10 priced under the same grader's 9."""
    thin = {
        (grader, grade)
        for grader, by_grade in prices.items()
        for grade, price in by_grade.items()
        if is_single_point(points, grader, grade, price)
    }
    thin |= {
        (grader, "10") for grader, by_grade in prices.items() if by_grade.get("10", 0) < by_grade.get("9", 0)
        and "10" in by_grade
    }
    return thin


def trusted_grade_prices(
    prices: dict[str, float], *, points: dict[tuple[str, str], set[float]], grader: str = "PSA"
) -> dict[str, float]:
    return {grade: price for grade, price in prices.items() if not is_single_point(points, grader, grade, price)}


def cheapest_grading_cost(fees: PsaFees | None = None) -> float:
    """The least one card costs to send to PSA (fee + shipping)."""
    fees = fees or load_psa_fees()
    return _money(select_tier(fees, 1.0)["feeUsd"] + shipping_usd(fees, 1.0))


def _money(value: float) -> float:
    return round(float(value) + 0.0, 2)


def build_analysis(
    *,
    card_id: str,
    variant: str | None,
    raw_price_usd: float | None,
    grade_prices_usd: dict[str, float],
    prices_as_of: str | None,
    fees: PsaFees | None = None,
) -> dict[str, Any]:
    """Everything but the summary. Raises NoGradingData when inputs or fees are missing."""
    if raw_price_usd is None or raw_price_usd <= 0:
        raise NoGradingData("no raw Near Mint USD price")
    prices = {
        grade: float(price)
        for grade, price in grade_prices_usd.items()
        if grade in OUTCOME_GRADES and price is not None and float(price) > 0
    }
    if not prices:
        raise NoGradingData("no PSA USD graded prices")

    # PSA prices by declared value; the 10 is the ceiling. Without a 10, the best priced grade.
    declared_value = prices.get("10", max(prices.values()))
    fees = fees or load_psa_fees()
    tier = select_tier(fees, declared_value)
    ship = shipping_usd(fees, declared_value)
    total_cost = _money(tier["feeUsd"] + ship)
    raw = _money(raw_price_usd)

    outcomes: list[dict[str, Any]] = []
    for grade in OUTCOME_GRADES:
        if grade not in prices:
            continue
        price = _money(prices[grade])
        net = _money(price - total_cost)
        gain = _money(net - raw)
        outcomes.append({"grade": grade, "priceUsd": price, "netUsd": net, "gainVsRawUsd": gain, "worthIt": gain > 0})

    worth = [o["grade"] for o in outcomes if o["worthIt"]]
    break_even = worth[-1] if worth else None  # outcomes are best-first
    if not worth:
        verdict = "not_worth_it"
    elif worth == ["10"]:
        verdict = "only_at_10"
    else:
        verdict = "worth_it"

    return {
        "cardId": card_id,
        "grader": "PSA",
        "variant": variant,
        "currencyCode": "USD",
        "rawPriceUsd": raw,
        "tier": {
            "name": tier["name"],
            "feeUsd": _money(tier["feeUsd"]),
            "valueCapUsd": _money(tier["valueCapUsd"]) if tier["valueCapUsd"] is not None else None,
            "turnaroundText": tier["turnaroundText"],
        },
        "shippingUsd": _money(ship),
        "totalCostUsd": total_cost,
        "outcomes": outcomes,
        "breakEvenGrade": break_even,
        "verdict": verdict,
        "summary": "",
        "summarySource": "rules",
        "pricesAsOf": prices_as_of,
        "feesAsOf": fees.as_of,
        "feesSourceUrl": fees.source_url,
    }


def _usd(value: float) -> str:
    return f"${value:,.0f}" if abs(value) >= 100 else f"${value:,.2f}"


def rules_summary(analysis: dict[str, Any]) -> str:
    tier = analysis["tier"]
    cost = (
        f"Grading costs about {_usd(analysis['totalCostUsd'])} "
        f"({tier['name']} {_usd(tier['feeUsd'])} plus {_usd(analysis['shippingUsd'])} shipping) "
        f"and takes {tier['turnaroundText']}."
    )
    raw = _usd(analysis["rawPriceUsd"])
    outcomes = {o["grade"]: o for o in analysis["outcomes"]}
    verdict = analysis["verdict"]
    if verdict == "worth_it":
        grade = analysis["breakEvenGrade"]
        return f"Worth grading: a PSA {grade} or better beats selling it raw at {raw}. {cost}"
    if verdict == "only_at_10":
        gain = _usd(outcomes["10"]["gainVsRawUsd"])
        return (
            f"Worth grading only if you're confident it's a 10. A PSA 10 comes out about {gain} ahead of "
            f"selling raw at {raw}; anything lower leaves you behind. {cost}"
        )
    best = analysis["outcomes"][0]
    return (
        f"Not worth grading at current prices. Even a PSA {best['grade']} comes out "
        f"{_usd(abs(best['gainVsRawUsd']))} behind selling raw at {raw}. {cost}"
    )


_SYSTEM_PROMPT = (
    "You write the verdict line for a trading-card app's 'Worth grading?' panel. "
    "Use ONLY the numbers given. Plain English, at most 3 short sentences. "
    "Lead with the verdict, e.g. \"Worth grading only if you're confident it's a 10.\" "
    "Mention the break-even grade (the lowest PSA grade that beats selling raw) and the wait. "
    "Never state probabilities, odds or percentages of getting a grade. Never invent facts "
    "(population, condition, centering, history). All money is US dollars; write it as $. "
    "Output only the sentences, no heading, no markdown."
)

_VERDICT_TEXT = {
    "worth_it": "worth grading (a grade below 10 also beats selling raw)",
    "only_at_10": "worth grading only at PSA 10",
    "not_worth_it": "not worth grading (no grade beats selling raw)",
}

_BANNED = re.compile(r"%|\bodds\b|\bprobab|\bchance|¥|\bJPY\b|\byen\b|\*\*|^#", re.IGNORECASE | re.MULTILINE)


def summary_prompt(analysis: dict[str, Any], card: dict[str, Any] | None) -> str:
    card = card or {}
    facts = {
        "card": {
            "name": card.get("name"),
            "set": card.get("setName"),
            "number": card.get("number"),
            "printing": analysis.get("variant"),
        },
        "rawNearMintPriceUsd": analysis["rawPriceUsd"],
        "tier": analysis["tier"],
        "shippingUsd": analysis["shippingUsd"],
        "totalGradingCostUsd": analysis["totalCostUsd"],
        "outcomes": analysis["outcomes"],
        "breakEvenGrade": analysis["breakEvenGrade"],
        "verdict": _VERDICT_TEXT[analysis["verdict"]],
    }
    return (
        "Numbers (netUsd = graded price minus grading cost; gainVsRawUsd = netUsd minus the raw price; "
        "selling fees ignored):\n" + json.dumps(facts, ensure_ascii=False)
    )


def _response_text(response: dict[str, Any]) -> str:
    blocks = response.get("content") if isinstance(response, dict) else None
    parts = [
        str(block.get("text") or "")
        for block in blocks or []
        if isinstance(block, dict) and block.get("type") == "text"
    ]
    return " ".join(" ".join(parts).split())


def _acceptable(text: str) -> bool:
    if not text or len(text) > 600 or _BANNED.search(text):
        return False
    return len(re.findall(r"[.!?](?:\s|$)", text)) <= 3


_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="grading-summary")


def ai_summary(
    analysis: dict[str, Any],
    card: dict[str, Any] | None,
    *,
    request_fn: Callable[..., dict[str, Any]] | None = None,
    api_key: str | None = None,
    timeout_seconds: float = SUMMARY_TIMEOUT_SECONDS,
) -> str | None:
    """Claude's 2-3 sentences, or None on a missing key / error / timeout / bad output."""
    if request_fn is None:
        from anthropic_adapter import anthropic_api_key, anthropic_messages_request

        if (api_key if api_key is not None else anthropic_api_key()) is None:
            return None
        request_fn = anthropic_messages_request
    payload = {
        "model": (os.environ.get(SUMMARY_MODEL_ENV) or SUMMARY_MODEL).strip(),
        "max_tokens": SUMMARY_MAX_TOKENS,
        "system": _SYSTEM_PROMPT,
        "messages": [{"role": "user", "content": summary_prompt(analysis, card)}],
    }
    future = _executor.submit(request_fn, payload, timeout=max(1, int(timeout_seconds) - 1))
    try:
        response = future.result(timeout=timeout_seconds)
    except FutureTimeoutError:
        future.cancel()
        return None
    except Exception:  # noqa: BLE001 - any failure falls back to rules
        return None
    text = _response_text(response)
    return text if _acceptable(text) else None


@dataclass
class _Entry:
    payload: dict[str, Any]
    expires_at: float | None


class GradingAnalysisCache:
    """In-memory, bounded FIFO. The key carries the UTC day and a price fingerprint."""

    def __init__(self, max_entries: int = CACHE_MAX_ENTRIES) -> None:
        self._entries: dict[tuple[Any, ...], _Entry] = {}
        self._lock = threading.Lock()
        self._max_entries = max_entries

    @staticmethod
    def key(analysis: dict[str, Any], *, day: str) -> tuple[Any, ...]:
        variant = str(analysis.get("variant") or "").strip().lower()
        fingerprint = (
            analysis["rawPriceUsd"],
            tuple((o["grade"], o["priceUsd"]) for o in analysis["outcomes"]),
            analysis["totalCostUsd"],
            analysis["tier"]["name"],
            analysis.get("feesAsOf"),
            analysis.get("pricesAsOf"),
        )
        return (analysis["cardId"], variant, day, fingerprint)

    def get(self, key: tuple[Any, ...]) -> dict[str, Any] | None:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if entry.expires_at is not None and time.monotonic() >= entry.expires_at:
                self._entries.pop(key, None)
                return None
            return entry.payload

    def put(self, key: tuple[Any, ...], payload: dict[str, Any], *, ttl_seconds: float | None = None) -> None:
        expires_at = time.monotonic() + ttl_seconds if ttl_seconds is not None else None
        with self._lock:
            if key not in self._entries and len(self._entries) >= self._max_entries:
                self._entries.pop(next(iter(self._entries)), None)
            self._entries[key] = _Entry(payload, expires_at)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
