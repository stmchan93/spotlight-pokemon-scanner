"""PSA "Worth grading?" numbers for chat answers, the same math as the card page.

The card page's sheet (``SpotlightScanService.card_grading_analysis``) reads the
raw NM and PSA rows of ``card_price_trends`` and runs ``grading_analysis.build_analysis``;
this module reads the same rows the same way, so the chat and the sheet agree.
No AI summary per card: a collection-wide answer is numbers only. SQLite only.
"""
from __future__ import annotations

import logging
from typing import Any

import grading_analysis
import grading_plan
import grading_trust
from graded_price_check import BASIS_SOLD, BASIS_UNSUPPORTED
from catalog_tools import DEFAULT_RAW_CONDITION, PSA_GRADE_PRICING_MODE, RAW_CONDITION_PRIORITY, card_by_id
from mcp_server import graded_listing_estimate

logger = logging.getLogger(__name__)

# Enough for a real binder; each card is a couple of indexed reads.
MAX_COLLECTION_CARDS = 150
MAX_RETURNED = 10
# The AI reads only the top few; the app gets the full list (no extra tokens).
MODEL_TOP = 5


def psa_grade_prices(service: Any, card_id: str, variant: str | None = None) -> dict[str, float]:
    """{grade: USD} from the card's PSA rows, as the card page's sheet reads them."""
    return psa_prices_and_thin(service, card_id, variant)[0]


def psa_prices_and_thin(
    service: Any, card_id: str, variant: str | None = None
) -> tuple[dict[str, float], set[str]]:
    """psa_grade_prices plus the grades with too few sales behind them for an exact profit
    (the same rule as SpotlightScanService.grading_plan_inputs_with_thin)."""
    graded_trends = service.card_price_trends(card_id, mode=PSA_GRADE_PRICING_MODE, variant=variant, grader="PSA") or {}
    grade_prices: dict[str, float] = {}
    thin: set[str] = set()
    unsupported = False
    for row in graded_trends.get("rows") or []:
        parts = str((row or {}).get("key") or "").split()
        if len(parts) != 2 or parts[0].upper() != "PSA" or row.get("otherPrinting"):
            continue
        grade = grading_analysis.normalize_grade(parts[1])
        price = service._usd_trend_price({"rows": [row]}, row.get("key"))
        unsupported = unsupported or (grade is not None and row.get("priceBasis") == BASIS_UNSUPPORTED)
        if grade is not None and price is not None:
            grade_prices[grade] = price
            if row.get("priceBasis") == BASIS_SOLD:
                thin.add(grade)
    thin |= {
        grade for _, grade in grading_analysis.thin_prices(
            {"PSA": grade_prices}, service.single_point_grade_prices(card_id)
        )
    }
    return grade_prices, (set(grade_prices) if unsupported else thin)


def raw_price(service: Any, card_id: str, variant: str | None = None) -> float | None:
    return service._usd_trend_price(
        service.card_price_trends(card_id, mode="raw", variant=variant) or {}, DEFAULT_RAW_CONDITION
    )


def psa_analysis(
    service: Any, card_id: str, variant: str | None = None, *, trusted_only: bool = False,
    fees: grading_analysis.PsaFees | None = None,
) -> dict[str, Any] | None:
    """The sheet's analysis for one card/printing without its summary; None when unpriced.
    Prices resting on one data point are dropped with ``trusted_only`` (the collection list);
    a named card keeps them, listed in ``singlePointGrades``."""
    raw = raw_price(service, card_id, variant)
    grade_prices, thin = psa_prices_and_thin(service, card_id, variant)
    all_prices = grade_prices
    trusted = grading_analysis.trusted_grade_prices(grade_prices, points=service.single_point_grade_prices(card_id))
    single = [grade for grade in grade_prices if grade not in trusted]
    if trusted_only:
        grade_prices, single = trusted, []
    try:
        analysis = grading_analysis.build_analysis(
            card_id=card_id, variant=variant, raw_price_usd=raw, grade_prices_usd=grade_prices, prices_as_of=None,
            fees=fees,
        )
    except grading_analysis.NoGradingData:
        return None
    top = analysis["outcomes"][0]["grade"] if analysis.get("outcomes") else None
    # The original top grade decides: dropping an untrusted 10 must not leave a firm 9 behind.
    first = max(set(grade_prices) | set(single), key=_grade_number, default=None)
    if grading_trust.untrusted_reason(raw, all_prices):
        thin = {first, top}  # prices that look wrong get words, not a gain (as in evaluate_card)
    return {**analysis, "singlePointGrades": single, "thinTop": first if first in thin else (top if top in thin else None)}


def _card_fields(card: dict[str, Any]) -> dict[str, Any]:
    return {
        "card_id": card.get("id"),
        "name": card.get("name"),
        "set": card.get("setName"),
        "number": card.get("number"),
        "language": card.get("language"),
        "image_small_url": card.get("imageSmallURL") or card.get("imageURL"),
        "app_url": f"spotlight://cards/{card.get('id')}",
    }


def candidate(
    service: Any, conn: Any, card_id: str, variant: str | None, *, trusted_only: bool = False,
    fees: grading_analysis.PsaFees | None = None,
) -> dict[str, Any] | None:
    """One card's chat line: the best grade's gain over selling raw, the grade below it, the cost."""
    analysis = psa_analysis(service, card_id, variant, trusted_only=trusted_only, fees=fees)
    card = card_by_id(conn, card_id)
    if analysis is None or card is None:
        return None
    outcomes = analysis.get("outcomes") or []
    if not outcomes:
        return None
    if analysis["thinTop"]:
        return _thin_candidate(card, variant, analysis)
    best = max(outcomes, key=lambda outcome: outcome["gainVsRawUsd"])
    below = next(
        (outcome for outcome in outcomes if _grade_number(outcome["grade"]) == _grade_number(best["grade"]) - 1),
        None,
    )
    return {
        **_card_fields(card),
        "variant": variant,
        "price_usd": analysis["rawPriceUsd"],
        "raw_price_usd": analysis["rawPriceUsd"],
        "best_grade": f"PSA {best['grade']}",
        "best_grade_price_usd": best["priceUsd"],
        "gain_vs_raw_usd": best["gainVsRawUsd"],
        "next_grade": f"PSA {below['grade']}" if below else None,
        "next_grade_gain_vs_raw_usd": below["gainVsRawUsd"] if below else None,
        "grading_cost_usd": analysis["totalCostUsd"],
        "grading_fee_usd": analysis["tier"]["feeUsd"],
        "shipping_usd": analysis["shippingUsd"],
        "verdict": analysis["verdict"],
        **({"single_sale_grades": [f"PSA {grade}" for grade in analysis["singlePointGrades"]]}
           if analysis["singlePointGrades"] else {}),
    }


def _thin_candidate(card: dict[str, Any], variant: str | None, analysis: dict[str, Any]) -> dict[str, Any]:
    """The chat line when few copies of the top grade have sold: a rough price and a leaning, no gain."""
    top = next((o for o in analysis["outcomes"] if o["grade"] == analysis["thinTop"]), analysis["outcomes"][0])
    pays = top["gainVsRawUsd"] >= grading_plan.MIN_PROFIT_USD
    headline = grading_plan.THIN_HEADLINES["hold" if pays else "skip"]
    label = f"PSA {top['grade']}"
    return {
        **_card_fields(card),
        "variant": variant,
        "price_usd": analysis["rawPriceUsd"],
        "raw_price_usd": analysis["rawPriceUsd"],
        "best_grade": label,
        "best_grade_price_usd": top["priceUsd"],
        "gain_vs_raw_usd": None,
        "next_grade": None,
        "next_grade_gain_vs_raw_usd": None,
        "grading_cost_usd": analysis["totalCostUsd"],
        "verdict": "could_be_worth_it" if pays else "probably_not_worth_it",
        "few_recent_sales": True,
        "answer_first": f"**{headline}.** A {label} is roughly {grading_analysis._usd(top['priceUsd'])}, "
                        "but few have sold lately. Check the recent sales before you send it in.",
        **({"single_sale_grades": [f"PSA {grade}" for grade in analysis["singlePointGrades"]]}
           if analysis["singlePointGrades"] else {}),
    }


def bulk_line(service: Any, card: dict[str, Any]) -> dict[str, Any] | None:
    """"Probably not worth grading": a nearly worthless card with no PSA prices or listings found,
    and the PSA price it would need to break even. None when it isn't one (or fees are unknown)."""
    raw = raw_price(service, str(card.get("id")))
    if not grading_analysis.is_bulk_price(raw):
        return None
    try:
        cost = grading_analysis.cheapest_grading_cost()
    except grading_analysis.NoGradingData:
        return None
    return {
        **_card_fields(card),
        "variant": None,
        "price_usd": raw,
        "raw_price_usd": raw,
        "grading_cost_usd": cost,
        "break_even_psa_price_usd": round(raw + cost, 2),
        "verdict": "probably_not_worth_it",
        "reason": "cheap card, no PSA sales in our data (which can miss some)",
        "answer_first": "**Probably not worth grading.** (Keep the word probably: our sales data misses some cards.)",
    }


def _grade_number(grade: Any) -> float:
    try:
        return float(grade)
    except (TypeError, ValueError):
        return -1.0


def owned_raw_singles(conn: Any, owner_user_id: str) -> list[tuple[str, str | None]]:
    """(card_id, printing) for each raw single the owner holds."""
    rows = conn.execute(
        """
        SELECT DISTINCT d.card_id, d.variant_name
        FROM deck_entries d JOIN cards c ON c.id = d.card_id
        WHERE d.owner_user_id = ? AND d.quantity > 0
          AND COALESCE(d.item_kind, '') != 'slab' AND d.grader IS NULL
          AND COALESCE(c.supertype, '') != 'Sealed'
        LIMIT ?
        """,
        (owner_user_id, MAX_COLLECTION_CARDS),
    ).fetchall()
    return [(str(row[0]), row[1]) for row in rows]


def _share_shipping(lines: list[dict[str, Any]], fees: grading_analysis.PsaFees) -> int:
    """The lines as one package, in place: shipping is paid once, so each card carries its share.
    Returns how many cards the package holds (1 = nothing to share)."""
    pool = lines
    share = 0.0
    while pool:
        value = sum(line["best_grade_price_usd"] for line in pool) / len(pool)
        share = grading_analysis.shared_shipping_usd(fees, len(pool), value)
        paying = [
            line for line in pool
            if line["gain_vs_raw_usd"] + line["shipping_usd"] - share >= grading_analysis.COLLECTION_MIN_GAIN_USD
        ]
        if len(paying) == len(pool):
            break
        pool = paying
    if len(pool) < 2:
        return 1
    for line in lines:
        saved = line["shipping_usd"] - share
        if saved <= 0:
            continue
        line["shipping_usd"] = share
        line["grading_cost_usd"] = round(line["grading_cost_usd"] - saved, 2)
        for key in ("gain_vs_raw_usd", "next_grade_gain_vs_raw_usd"):
            if line[key] is not None:
                line[key] = round(line[key] + saved, 2)
        if (line["next_grade_gain_vs_raw_usd"] or 0) > 0:
            line["verdict"] = "worth_it"
        elif line["gain_vs_raw_usd"] > 0 and line["verdict"] == "not_worth_it":
            line["verdict"] = "only_at_10" if line["best_grade"] == "PSA 10" else "worth_it"
    return len(pool)


def collection_candidates(
    service: Any, conn: Any, owner_user_id: str, *, fees: grading_analysis.PsaFees | None = None
) -> dict[str, Any]:
    """Every raw single the owner holds, ranked by what its best PSA grade adds over selling raw,
    sent as one package. ``fees``: the user's own costs instead of PSA's (custom_fees)."""
    singles = owned_raw_singles(conn, owner_user_id)
    scored = [line for card_id, variant in singles if (line := candidate(service, conn, card_id, variant, trusted_only=True, fees=fees))]
    # Too few sales to promise a gain: counted as checked, never listed as worth grading.
    firm = [line for line in scored if not line.get("few_recent_sales")]
    package = _share_shipping(firm, fees or grading_analysis.load_psa_fees()) if firm else 1
    worth = sorted(
        (line for line in firm if line["gain_vs_raw_usd"] >= grading_analysis.COLLECTION_MIN_GAIN_USD),
        key=lambda line: -line["gain_vs_raw_usd"],
    )
    return {
        # Every card that gains, best first: the app's list card shows them all.
        "worth_grading": worth,
        "worth_grading_count": len(worth),
        "checked_count": len(scored),
        "no_psa_prices_count": len(singles) - len(scored),
        "raw_singles_count": len(singles),
        "worth_grading_even_at_next_grade_count": sum((line["next_grade_gain_vs_raw_usd"] or 0) > 0 for line in worth),
        "package_card_count": package,
        "basis": "gain_vs_raw_usd = best PSA grade's price - raw NM price - PSA fee - this card's share of the shipping, "
                 "which is paid once for the whole package",
    }


def listing_estimate_candidate(
    service: Any, card: dict[str, Any], estimates: dict[str, dict[str, Any]],
    *, fees: grading_analysis.PsaFees | None = None,
) -> dict[str, Any] | None:
    """A chat line from active-eBay-listing PSA estimates (graded_listing_estimate), for a card
    with no PSA prices: the same fields as candidate(), flagged grade_price_basis =
    'ebay_active_listings'. Without a raw price there is no gain/verdict, just the listed prices."""
    prices = {grade: estimate["price_usd"] for grade, estimate in estimates.items() if estimate.get("price_usd")}
    if not prices:
        return None
    card_id = str(card.get("id"))
    raw = raw_price(service, card_id)
    listed = {
        "grade_price_basis": graded_listing_estimate.PRICE_BASIS,
        "price_basis": graded_listing_estimate.PRICE_BASIS,
        "listed_prices_usd": {f"PSA {grade}": price for grade, price in prices.items()},
        "listing_counts": {f"PSA {grade}": estimates[grade]["listing_count"] for grade in prices},
    }
    try:
        analysis = grading_analysis.build_analysis(
            card_id=card_id, variant=None, raw_price_usd=raw, grade_prices_usd=prices, prices_as_of=None, fees=fees,
        )
    except grading_analysis.NoGradingData:
        analysis = None
    if analysis is None or not analysis.get("outcomes"):
        return {
            **_card_fields(card), "variant": None, "price_usd": raw, "raw_price_usd": raw,
            "best_grade": None, "best_grade_price_usd": None, "gain_vs_raw_usd": None, "next_grade": None,
            "next_grade_gain_vs_raw_usd": None, "grading_cost_usd": None, "verdict": None, **listed,
        }
    outcomes = analysis["outcomes"]
    if grading_trust.untrusted_reason(raw, prices):
        return {**_thin_candidate(card, None, {**analysis, "thinTop": outcomes[0]["grade"], "singlePointGrades": []}), **listed}
    best = max(outcomes, key=lambda outcome: outcome["gainVsRawUsd"])
    below = next(
        (outcome for outcome in outcomes if _grade_number(outcome["grade"]) == _grade_number(best["grade"]) - 1),
        None,
    )
    return {
        **_card_fields(card),
        "variant": None,
        "price_usd": analysis["rawPriceUsd"],
        "raw_price_usd": analysis["rawPriceUsd"],
        "best_grade": f"PSA {best['grade']}",
        "best_grade_price_usd": best["priceUsd"],
        "gain_vs_raw_usd": best["gainVsRawUsd"],
        "next_grade": f"PSA {below['grade']}" if below else None,
        "next_grade_gain_vs_raw_usd": below["gainVsRawUsd"] if below else None,
        "grading_cost_usd": analysis["totalCostUsd"],
        "verdict": analysis["verdict"],
        **listed,
    }


def cards_candidates(
    service: Any, conn: Any, card_ids: list[str], *, fees: grading_analysis.PsaFees | None = None
) -> dict[str, Any]:
    """The same line for named cards (a scanned card, the scan tray). Cards with no PSA
    prices fall back to active-eBay-listing estimates (asking prices, flagged as such)."""
    ids = list(dict.fromkeys(card_ids))
    by_id = {card_id: line for card_id in ids if (line := candidate(service, conn, card_id, None, fees=fees))}
    # Only cards with NO PSA price at all: a real PSA price always wins over asking prices.
    missing = [
        card for card_id in ids
        if card_id not in by_id and (card := card_by_id(conn, card_id)) is not None
        and not psa_grade_prices(service, card_id)
    ]
    if missing:
        try:
            estimates = graded_listing_estimate.estimates_for_cards(conn, missing)
        except Exception:  # noqa: BLE001 - the fallback never breaks the PSA answer
            logger.exception("graded listing estimate failed")
            estimates = {}
        for card in missing:
            found = estimates.get(str(card["id"]))
            if found and (line := listing_estimate_candidate(service, card, found, fees=fees)):
                by_id[str(card["id"])] = line
    # Still nothing after the eBay look: a $1 card gets a "probably not", not just "no data".
    bulk = {
        str(card["id"]): line for card in missing
        if str(card["id"]) not in by_id and (line := bulk_line(service, card))
    }
    lines = [by_id[card_id] for card_id in ids if card_id in by_id]
    return {
        "cards": lines[:MAX_RETURNED],
        "shipping_basis": "each card priced as if sent alone; shipping is paid once per package, so sending several splits it",
        **({"probably_not_worth_grading": list(bulk.values())[:MAX_RETURNED]} if bulk else {}),
        "no_psa_prices": [cid for cid in card_ids if cid not in by_id and cid not in bulk],
    }


# --- "It's a 5": worth grading at the grade the user expects -----------------------------

NEAREST_GRADES = 3
# TCGplayer condition a worn copy of each PSA grade sells as, when the user only says "worn".
_WORN_CONDITION_BY_GRADE = ((7.0, "LP"), (5.0, "MP"), (3.0, "HP"), (0.0, "DM"))
_CONDITION_LABELS = {"DM": "DMG"}


def normalize_expected_grade(value: Any) -> str | None:
    """'PSA 5' / '5.0' / 5 -> '5', '8.5' -> '8.5'; None for anything PSA doesn't give (no 9.5)."""
    text = str(value if value is not None else "").strip().upper().removeprefix("PSA").strip()
    try:
        grade = float(text)
    except ValueError:
        return None
    if 1 <= grade <= 10 and grade.is_integer():
        return str(int(grade))
    return f"{grade:g}" if 1.5 <= grade <= 8.5 and (grade * 2).is_integer() else None


def _psa_prices_with_halves(service: Any, card_id: str) -> dict[str, float]:
    """psa_grade_prices plus half grades: the same trusted card-page rows, exact grades only."""
    trends = service.card_price_trends(card_id, mode=PSA_GRADE_PRICING_MODE, variant=None, grader="PSA") or {}
    prices: dict[str, float] = {}
    for row in trends.get("rows") or []:
        parts = str((row or {}).get("key") or "").split()
        if len(parts) != 2 or parts[0].upper() != "PSA" or row.get("otherPrinting"):
            continue
        grade = normalize_expected_grade(parts[1])
        price = service._usd_trend_price({"rows": [row]}, row.get("key"))
        if grade is not None and price is not None:
            prices[grade] = price
    return prices


def _raw_for_condition(service: Any, card_id: str, grade: str, raw_condition: str | None) -> tuple[float | None, str]:
    """(USD, condition) to compare against: the worn condition the user described when it has a
    price (else the closest other worn one), otherwise the normal Near Mint price."""
    trends = service.card_price_trends(card_id, mode="raw", variant=None) or {}
    near_mint = service._usd_trend_price(trends, DEFAULT_RAW_CONDITION)
    wanted = str(raw_condition or "").strip().upper()
    if wanted == "WORN":
        wanted = next(code for floor, code in _WORN_CONDITION_BY_GRADE if float(grade) >= floor)
    elif wanted == "DMG":
        wanted = "DM"
    worn = [code for code in RAW_CONDITION_PRIORITY if code != DEFAULT_RAW_CONDITION]
    if wanted in worn:
        for code in sorted(worn, key=lambda code: abs(worn.index(code) - worn.index(wanted))):
            price = service._usd_trend_price(trends, code)
            # A worn copy priced over Near Mint is a stale row, not a market.
            if price is not None and (near_mint is None or price <= near_mint):
                return price, _CONDITION_LABELS.get(code, code)
    return near_mint, DEFAULT_RAW_CONDITION


def _grading_cost_at(fees: grading_analysis.PsaFees, value_usd: float) -> tuple[str, float, float, float]:
    """(tier name, fee, shipping, total) PSA charges for a card worth value_usd."""
    tier = grading_analysis.select_tier(fees, value_usd)
    fee = round(grading_analysis.tier_fee_usd(tier, value_usd), 2)
    shipping = round(grading_analysis.shipping_usd(fees, value_usd), 2)
    return tier["name"], fee, shipping, round(fee + shipping, 2)


def _break_even_price(fees: grading_analysis.PsaFees, raw: float) -> tuple[float, float]:
    """(graded price that only just matches selling raw, grading cost at that price)."""
    price = raw
    for _ in range(len(fees.tiers) + len(fees.return_fees) + 1):
        needed = round(raw + _grading_cost_at(fees, price)[3], 2)
        if needed <= price:
            break
        price = needed
    return price, _grading_cost_at(fees, price)[3]


def expected_grade_line(
    service: Any, card: dict[str, Any], grade: str, *, raw_condition: str | None = None,
    estimate: dict[str, Any] | None = None, fees: grading_analysis.PsaFees | None = None,
) -> dict[str, Any]:
    """One card's answer at the grade the user expects. Fee tier and shipping follow the value AT
    THAT GRADE (never the PSA 10's). No price for the grade = said so, with the nearest grades we
    do have as context; nothing is interpolated. ``estimate`` = an active-eBay-listing price,
    used only when the card has no PSA price at all."""
    card_id = str(card.get("id"))
    fees = fees or grading_analysis.load_psa_fees()
    raw, condition = _raw_for_condition(service, card_id, grade, raw_condition)
    prices = _psa_prices_with_halves(service, card_id)
    price = prices.get(grade)
    asking = price is None and not prices and bool((estimate or {}).get("price_usd"))
    if asking:
        price = float(estimate["price_usd"])
    usd = grading_analysis._usd
    shipped = " with shipping" if grading_analysis.shipping_usd(fees, 1.0) > 0 else ""
    label, name = f"PSA {grade}", str(card.get("name") or "this card")
    raw_text = f"{usd(raw)} ({condition})" if raw is not None else None
    line: dict[str, Any] = {
        **_card_fields(card), "variant": None, "expected_grade": label,
        "raw_price_usd": round(raw, 2) if raw is not None else None,
        "raw_condition": condition if raw is not None else None,
    }
    if price is None:
        nearest = sorted(prices, key=lambda g: (abs(float(g) - float(grade)), -float(g)))[:NEAREST_GRADES]
        nearest.sort(key=float, reverse=True)
        text = [f"There's no {label} price on file for {name}, so I can't say what it's worth at that grade."]
        line["verdict"] = "no_price_at_grade"
        if nearest:
            line["nearest_grade_prices_usd"] = {f"PSA {g}": round(prices[g], 2) for g in nearest}
            text.append("For context, the closest grades with a price: "
                        + ", ".join(f"PSA {g} about {usd(prices[g])}" for g in nearest) + ".")
        if raw is not None:
            needed, cost = _break_even_price(fees, raw)
            line.update(grading_cost_usd=cost, break_even_price_usd=needed)
            text.append(f"Grading would cost at least {usd(cost)}{shipped}, so a {label} has to sell for over "
                        f"{usd(needed)} to beat selling it raw at {raw_text}.")
        return {**line, "summary": " ".join(text)}
    tier_name, fee, shipping, cost = _grading_cost_at(fees, price)
    line.update(
        expected_grade_price_usd=round(price, 2), psa_tier=tier_name, psa_fee_usd=fee,
        shipping_usd=shipping, grading_cost_usd=cost,
    )
    worth = f"At a {label}, {name} is worth about {usd(price)}."
    # Judged on the Near Mint price, like the card page, even when comparing a worn copy.
    doubtful = raw is not None and grading_trust.untrusted_reason(
        raw_price(service, card_id) or raw, prices or {grade: price}
    ) is not None
    thin = doubtful or (not asking and grade in psa_prices_and_thin(service, card_id)[1])
    if asking:
        line["grade_price_basis"] = graded_listing_estimate.PRICE_BASIS
        worth = f"{label} copies of {name} are listed around {usd(price)} (asking prices, not sales)."
    elif thin:
        if grading_analysis.is_single_point(service.single_point_grade_prices(card_id), "PSA", grade, price):
            line["single_sale_grades"] = [label]
        worth = f"A {label} of {name} is roughly {usd(price)}, but few have sold lately."
    if thin:
        line["few_recent_sales"] = True
        if raw is not None:
            pays = round(price - cost - raw, 2) >= grading_plan.MIN_PROFIT_USD
            return {
                **line, "gain_vs_raw_usd": None, "verdict": "could_be_worth_it" if pays else "probably_not_worth_it",
                "summary": f"{worth} {grading_plan.THIN_HEADLINES['hold' if pays else 'skip']} at that grade: grading "
                           f"would cost about {usd(cost)}{shipped} and it sells raw for {raw_text}. "
                           "Check the recent sales first.",
            }
    if raw is None:
        return {**line, "verdict": "no_raw_price", "summary": (
            f"{worth} Grading would cost about {usd(cost)}{shipped}. There's no raw price to compare against.")}
    gain = round(round(price, 2) - cost - round(raw, 2), 2)
    line.update(gain_vs_raw_usd=gain, verdict="worth_it" if gain > 0 else "not_worth_it")
    if gain > 0:
        end = f"so you'd come out about {usd(gain)} ahead of selling it raw at {raw_text}. Worth grading if it gets that {label}."
    elif gain == 0:
        end = f"so you'd only match selling it raw at {raw_text}. I'd keep it raw."
    else:
        end = f"so you'd lose about {usd(-gain)} versus selling it raw at {raw_text}. I'd keep it raw."
    return {**line, "summary": f"{worth} Grading would cost about {usd(cost)}{shipped}, {end}"}


def expected_grade_answer(
    service: Any, conn: Any, card_ids: list[str], grade: str, *, raw_condition: str | None = None,
    fees: grading_analysis.PsaFees | None = None,
) -> dict[str, Any]:
    """worth_grading for named cards at the grade the user expects (numbers + a finished summary)."""
    ids = list(dict.fromkeys(card_ids))[:MAX_RETURNED]
    cards = [card for card_id in ids if (card := card_by_id(conn, card_id)) is not None]
    estimates: dict[str, dict[str, Any]] = {}
    if grade in graded_listing_estimate.ESTIMATE_GRADES:
        unpriced = [card for card in cards if not _psa_prices_with_halves(service, str(card["id"]))]
        if unpriced:
            try:
                estimates = graded_listing_estimate.estimates_for_cards(conn, unpriced, (grade,))
            except Exception:  # noqa: BLE001 - the fallback never breaks the PSA answer
                logger.exception("graded listing estimate failed")
    found = {str(card["id"]) for card in cards}
    missing = [card_id for card_id in ids if card_id not in found]
    return {
        "expected_grade": f"PSA {grade}",
        "cards": [
            expected_grade_line(
                service, card, grade, raw_condition=raw_condition,
                estimate=(estimates.get(str(card["id"])) or {}).get(grade), fees=fees,
            )
            for card in cards
        ],
        **({"not_found": missing} if missing else {}),
    }


def list_card(result: dict[str, Any]) -> dict[str, Any] | None:
    """The chat's "N of your cards are worth grading" card: every card that gains, best first."""
    cards = result.get("worth_grading") or []
    if not cards:
        return None
    # A gated list's count is the whole list (the title); the rows are the free ones.
    total = len(cards) + int((result.get("locked") or {}).get("count") or 0)
    keys = ("card_id", "name", "set", "number", "image_small_url", "raw_price_usd", "best_grade", "best_grade_price_usd",
            "gain_vs_raw_usd", "next_grade", "next_grade_gain_vs_raw_usd", "grading_cost_usd")
    return {
        "kind": "grading_list",
        "count": total,
        "checked_count": result.get("checked_count"),
        "cards": [{key: card.get(key) for key in keys} for card in cards],
        # Ekalight Pro: the cards past the free rows (count + total gain), when gated.
        **({"locked": {"count": locked["count"], "gain_vs_raw_usd": locked["gain_vs_raw_usd"]}}
           if isinstance(locked := result.get("locked"), dict) else {}),
    }


def list_sentence(result: dict[str, Any]) -> str:
    """The chat's one sentence over list_card. Written here: the AI repeated its shipping notes as
    "the gains are split across one package" (prod 2026-12-31)."""
    cards = result.get("worth_grading") or []
    count = int(result.get("worth_grading_count") or 0)
    if not count:
        if not result.get("raw_singles_count"):
            return "There are no raw single cards in your collection to check yet."
        if not result.get("checked_count"):
            return "I don't have PSA prices for your raw cards yet, so I can't say if they're worth grading."
        return "None of your raw cards are worth grading right now."
    at_ten = all(card.get("best_grade") == "PSA 10" for card in cards)
    goal = "PSA 10" if at_ten else "at its best grade" if count == 1 else "at their best grade"
    lower = int(result.get("worth_grading_even_at_next_grade_count") or 0)
    one = count == 1
    line = f"**{count} of your cards** {'is' if one else 'are'} worth grading if {'it comes' if one else 'they come'} back {goal}"
    if count <= 3:
        names = [f"**{card.get('name')}**" for card in cards]
        line += ": " + (names[0] if one else ", ".join(names[:-1]) + f" and {names[-1]}")
    down = "a PSA 9" if all(card.get("next_grade") in (None, "PSA 9") for card in cards) else "one grade lower"
    if not lower:
        return f"{line}. {'It loses' if one else 'None of them gains'} {'money ' if one else ''}at {down}." if any(
            card.get("next_grade_gain_vs_raw_usd") is not None for card in cards) else f"{line}."
    if lower == count:
        return f"{line}. {'It still gains' if one else 'All of them still gain'} at {down}."
    return f"{line}. **{lower}** still {'gains' if lower == 1 else 'gain'} at {down}."


def for_model(result: dict[str, Any]) -> dict[str, Any]:
    """What the AI reads: the count and the top few (the app shows the rest)."""
    return {**result, "worth_grading": (result.get("worth_grading") or [])[:MODEL_TOP]}


def gate_candidates(result: dict[str, Any], free_rows: int) -> dict[str, Any]:
    """Ekalight Pro: a free caller's "worth grading" list is the top ``free_rows`` cards,
    like Grade my collection. ``locked`` = the hidden cards' count and total gain (the
    teaser); the counts stay whole. Unchanged when nothing is hidden."""
    cards = list(result.get("worth_grading") or [])
    keep = max(0, int(free_rows))
    hidden = cards[keep:]
    if not hidden:
        return result
    return {
        **result,
        "worth_grading": cards[:keep],
        "locked": {
            "count": len(hidden),
            "gain_vs_raw_usd": round(sum(float(card.get("gain_vs_raw_usd") or 0) for card in hidden), 2),
            "unlock": "Ekalight Pro shows every card. Say how many more and the total, and that Pro unlocks them.",
        },
    }


def gate_plan_summary(summary: dict[str, Any] | None, free_rows: int) -> dict[str, Any] | None:
    """The chat's plan summary for a free caller: the top GRADE rows cut to ``free_rows``."""
    if not isinstance(summary, dict):
        return summary
    return {**summary, "top_grade": list(summary.get("top_grade") or [])[: max(0, int(free_rows))]}


def gate_card_plans(plans: list[dict[str, Any]] | None) -> list[dict[str, Any]] | None:
    """Compare graders is Pro: each card plan keeps only its verdict grader's row."""
    if not isinstance(plans, list):
        return plans
    out = []
    for plan in plans:
        if not isinstance(plan, dict):
            continue
        best = str(plan.get("best_grader") or "")
        graders = [g for g in plan.get("graders") or [] if isinstance(g, dict) and g.get("grader") == best]
        out.append({**plan, "graders": graders[:1], "graders_locked": True})
    return out


def owned_raw_singles_by_value(conn: Any, owner_user_id: str, limit: int = MAX_COLLECTION_CARDS) -> list[tuple[str, str | None]]:
    """(card_id, printing) for the owner's raw singles, most valuable first (stored main
    price, else a USD Scrydex default), capped at ``limit`` — the "Plan my grading" input."""
    rows = conn.execute(
        """
        SELECT d.card_id, d.variant_name,
               MAX(COALESCE(s.main_raw_market_price,
                            CASE WHEN s.display_currency_code = 'USD' THEN s.default_raw_market_price END,
                            0)) AS value_usd
        FROM deck_entries d
        JOIN cards c ON c.id = d.card_id
        LEFT JOIN card_price_snapshots s ON s.card_id = d.card_id
        WHERE d.owner_user_id = ? AND d.quantity > 0
          AND COALESCE(d.item_kind, '') != 'slab' AND d.grader IS NULL
          AND COALESCE(c.supertype, '') != 'Sealed'
        GROUP BY d.card_id, d.variant_name
        ORDER BY value_usd DESC, d.card_id
        LIMIT ?
        """,
        (owner_user_id, int(limit)),
    ).fetchall()
    return [(str(row[0]), row[1]) for row in rows]


# --- Multi-grader plan for the chat (docs/grading-agent-plan-2026-11-29.md) -------------


def _plan_line(card_id: str, card: dict[str, Any] | None, card_eval: dict[str, Any]) -> dict[str, Any]:
    best = card_eval["best"]
    thin = set(card_eval.get("thinGraders") or ())  # too few sales: words only, no exact nets
    return {
        "card_id": card_id,
        "name": (card or {}).get("name"),
        "action": card_eval["action"],
        # The verdict's grader: PSA unless the card has no PSA prices (fallback_from_psa).
        "best_grader": best["grader"],
        "best_tier": best["tierLabel"],
        "grader_preference": card_eval.get("prefer"),
        "fallback_from_psa": bool(card_eval.get("fallbackFromPsa")),
        # A clearly better other grader (>= 25% and $20 more, or >= 20 business days sooner).
        "alternative": (alt := card_eval.get("alternative")) and {
            "grader": alt["grader"],
            "tier": alt["tierLabel"],
            "kind": alt["kind"],
            "extra_net_usd": alt["extraNetUsd"],
            "faster_business_days": alt["fasterBusinessDays"],
            "line": alt["line"],
        },
        "break_even_grade": None if card_eval.get("thin") else best["breakEvenGrade"],
        **({"few_recent_sales": True} if card_eval.get("thin") else {}),
        "raw_price_usd": card_eval["rawPriceUsd"],
        # The GRADED price's ~3-month move (the verdict grader at trend grade, e.g. PSA 10),
        # not the raw price: named so the answer never calls it "the price" (a Mewtwo ex
        # answer said "down 53%" while its raw chart showed -67%).
        "graded_price_trend_90d_pct": card_eval["trend90dPct"],
        "graded_price_trend_label": (
            f"{best['grader']} {card_eval['trendGrade']}" if card_eval.get("trendGrade") else None
        ),
        "graders": [
            {
                "grader": e["grader"],
                "tier": e["tierLabel"],
                "fee_usd": e["feeUsd"],
                "shipping_usd": e["shippingUsd"],
                "wait": e["waitText"],
                "wait_business_days": e.get("waitDays"),
                "net_at_10_usd": None if e["grader"] in thin else e["netAt10Usd"],
                "net_at_9_usd": None if e["grader"] in thin else e["netAt9Usd"],
                "break_even_grade": None if e["grader"] in thin else e["breakEvenGrade"],
            }
            for e in card_eval["evaluations"]
        ],
        "rules_reason": grading_plan.rules_reason(card_eval),
    }


def plans_for_cards(
    service: Any, conn: Any, card_ids: list[str], prefer: str = grading_plan.DEFAULT_PREFER
) -> list[dict[str, Any]]:
    """Every grader we price for each named card (same math as the card view, PSA-first by
    default); unpriced cards omitted."""
    try:
        fees = grading_analysis.load_all_fees()
    except grading_analysis.NoGradingData:
        return []
    lines = []
    for card_id in list(dict.fromkeys(card_ids))[:MAX_RETURNED]:
        try:
            raw, prices, trends, thin = service.grading_plan_inputs_with_thin(card_id, None)
            card_eval = grading_plan.evaluate_card(
                raw_price_usd=raw, grader_prices=prices, grader_trends=trends, fees_by_grader=fees, prefer=prefer,
                thin=thin,
            )
        except grading_analysis.NoGradingData:
            continue
        lines.append(_plan_line(card_id, card_by_id(conn, card_id), card_eval))
    return lines


def plan_summary(service: Any, owner_user_id: str, prefer: str = grading_plan.DEFAULT_PREFER) -> dict[str, Any] | None:
    """The collection plan's numbers for the chat (no AI call): counts per verdict, what the
    whole GRADE group makes, the suggested ("start with") submission and the top GRADE rows.
    PSA-first by default, like the app."""
    try:
        plan = service.collection_grading_plan(owner_user_id, with_ai=False, prefer=prefer)
    except grading_analysis.NoGradingData:
        return None
    groups = plan.get("groups") or {}
    suggestion = plan.get("suggestedSubmission")
    keys = ("cardId", "name", "grader", "tier", "breakEvenGrade", "netAt10Usd", "netAt9Usd", "alternativeLine")
    summary = plan.get("summary") or {}
    return {
        "grader_preference": plan.get("prefer"),
        "headline": plan.get("headline"),
        "checked_count": plan.get("checkedCount"),
        "grade_count": len(groups.get("grade") or []),
        "sell_raw_count": len(groups.get("sell_raw") or []),
        "hold_count": len(groups.get("hold") or []),
        "skip_count": len(groups.get("skip") or []),
        # Every GRADE card at its own grader, if each comes back a 9, after fees and shipping.
        "grade_group_expected_profit_usd": summary.get("expectedProfitUsd"),
        "grade_group_grader": summary.get("grader"),
        "suggested_submission": {
            "grader": suggestion["grader"],
            "tier": suggestion["tierLabel"],
            "card_count": len(suggestion["cardIds"]),
            "expected_profit_usd": suggestion["expectedProfitUsd"],
            "profit_basis": "every card comes back a 9, after fees and shipping",
            "wait": suggestion["waitText"],
        } if suggestion else None,
        "top_grade": [{key: row.get(key) for key in keys} for row in (groups.get("grade") or [])[:MODEL_TOP]],
    }
