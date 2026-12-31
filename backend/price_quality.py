"""Price quality: when a served price is not a current, trustworthy number.

One rule set shared by the chat/MCP tools and the app's collection endpoints:

- STALE: the price's latest observation is older than ``PRICE_STALE_DAYS``.
  Clocks per lane: a TCGplayer (TCGCSV) main price uses its own refresh stamp
  (that lane is only served while fresh); a Scrydex raw price uses the newest
  ``raw`` cell day (the snapshot's ``updated_at`` also moves on graded-only
  writes); a graded price takes the newer of the newest ``graded`` cell day and
  the snapshot refresh (staging writes no graded cells).
- JUNK GRADED: a stored graded price that is a placeholder (``999999``) or
  dwarfs every other grade of the same card (``graded_price_guard``). Search
  facets, the Price Trend graded rows and "Worth grading?" all drop it.

A raw price is NEVER hidden for being above the card's PSA 10 (owner,
2026-12-30): the PSA 10 is often the wrong number. Infernape LV.X DP10's was $19.75, from two
sales of Infernape V, and it hid a real $350 raw price.

Only the market-wide mover lists still skip such a card (``market_list``).

The chat shows no price for a stale one; the app still shows and counts it. ``load_price_quality`` reads every card's facts in one query per chunk
of ids; ``assess_price`` judges one served pricing summary against them.
"""

from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta, timezone
from dataclasses import dataclass
from typing import Any, Callable

from catalog_tools import (
    RAW_MAIN_PRICE_SOURCE_TCGCSV,
    _amount_to_usd,
    _chunked_sql_values,
    _normalized_variant_label,
    _resolve_graded_context_entry,
    _variant_match_key,
    pricing_provider,
)

PRICE_STALE_DAYS = 14

# Market-wide mover lists only: raw above the card's own PSA 10 is too doubtful to feature.
RAW_OVER_PSA10_MARGIN = 1.0

STATUS_STALE = "stale"
STATUS_UNTRUSTED = "untrusted"

# Marks the facts statement in query traces (read-shape tests tell it apart from
# history-series reads).
QUERY_MARKER = "/* price_quality */"

# Price fields nulled on a withheld summary (same set the phantom guard nulls).
_WITHHELD_PRICE_KEYS = ("market", "low", "mid", "high", "trend", "directLow", "trendsPct")


def stale_cutoff(today: date | None = None) -> str:
    """ISO day before which an observation is stale (UTC calendar)."""
    day = today or datetime.now(timezone.utc).date()
    return (day - timedelta(days=PRICE_STALE_DAYS)).isoformat()


def _has_cells_table(connection: sqlite3.Connection) -> bool:
    return (
        connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'card_price_history_cell'"
        ).fetchone()
        is not None
    )


def load_price_quality(
    connection: sqlite3.Connection, card_ids: list[str] | Any
) -> dict[str, dict[str, Any]]:
    """card_id -> {raw_date, graded_date, psa10}: the newest Scrydex raw/graded
    cell day (the provider's last observation of that lane) and the USD PSA 10
    market per printing (variant match key) on the newest graded day. TCGCSV
    raw_main cells don't count: that lane carries its own clock.

    One statement per chunk of ids; the date lookups walk the
    (card_id, provider, price_date, lane, ...) covering index newest-first, and
    only the newest graded day's PSA 10 rows are fetched."""
    ids = list(dict.fromkeys(str(card_id) for card_id in card_ids if card_id))
    out: dict[str, dict[str, Any]] = {card_id: {} for card_id in ids}
    if not ids or not _has_cells_table(connection):
        return out
    provider = pricing_provider()
    # +lane keeps each lookup on the (card_id, provider, price_date) prefix, newest first.
    latest = (
        "(SELECT cell.price_date FROM card_price_history_cell cell WHERE cell.card_id = cards.id "
        "AND cell.provider = ? AND +cell.lane = ? ORDER BY cell.price_date DESC LIMIT 1)"
    )
    rates: dict[str, float | None] = {}
    for chunk in _chunked_sql_values(ids):
        rows = connection.execute(
            f"""
            /* price_quality */
            WITH latest AS (
                SELECT cards.id AS card_id, {latest} AS raw_date, {latest} AS graded_date
                FROM cards WHERE cards.id IN ({','.join('?' for _ in chunk)})
            )
            SELECT latest.card_id, latest.raw_date, latest.graded_date,
                   psa.variant_key, psa.market, psa.currency_code
            FROM latest
            LEFT JOIN card_price_history_cell psa
              ON psa.card_id = latest.card_id AND psa.provider = ? AND psa.price_date = latest.graded_date
             AND +psa.lane = 'graded' AND UPPER(psa.grader) = 'PSA' AND CAST(psa.grade AS REAL) = 10
             AND COALESCE(psa.is_perfect, 0) = 0 AND COALESCE(psa.is_signed, 0) = 0
             AND COALESCE(psa.is_error, 0) = 0 AND psa.market > 0
            """,
            (provider, "raw", provider, "graded", *chunk, provider),
        ).fetchall()
        for card_id, raw_date, graded_date, variant_key, market, currency in rows:
            facts = out.setdefault(str(card_id), {})
            facts["raw_date"] = raw_date
            facts["graded_date"] = graded_date
            if market is None:
                continue
            code = str(currency or "USD").strip().upper() or "USD"
            if code not in rates:
                rates[code] = _amount_to_usd(connection, 1.0, code)
            rate = rates[code]
            usd = float(market) if code == "USD" else (float(market) * rate if rate is not None else None)
            if usd is None or usd <= 0:
                continue
            key = _variant_match_key(_normalized_variant_label(variant_key))
            psa10 = facts.setdefault("psa10", {})
            psa10[key] = min(usd, psa10.get(key, usd))
    return out


def served_price(pricing: dict[str, Any] | None) -> float | None:
    """The number a holding is valued at: market, else mid, low, trend."""
    if not isinstance(pricing, dict):
        return None
    for key in ("market", "mid", "low", "trend"):
        value = pricing.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return float(value)
    return None


def is_tcgplayer_main(pricing: dict[str, Any] | None) -> bool:
    """The TCGCSV main lane served this summary (its own refresh clock)."""
    return (
        isinstance(pricing, dict)
        and str(pricing.get("mainPriceSource") or "").strip().lower() == RAW_MAIN_PRICE_SOURCE_TCGCSV
    )


def assess_price(
    pricing: dict[str, Any] | None,
    price: float | None,
    facts: dict[str, Any] | None,
    *,
    graded: bool,
    cutoff: str | None = None,
    market_list: bool = False,
) -> dict[str, Any] | None:
    """None for a usable current price (or no price), else the verdict:
    {"status": "stale", "as_of": "YYYY-MM-DD"} or
    {"status": "untrusted", "psa10_usd": float} (``market_list`` only)."""
    if price is None or not isinstance(pricing, dict):
        return None
    facts = facts or {}
    refreshed = str(pricing.get("refreshedAt") or "")[:10] or None
    if is_tcgplayer_main(pricing):
        observed = refreshed
    elif graded:
        observed = max((d for d in (facts.get("graded_date"), refreshed) if d), default=None)
    else:
        observed = facts.get("raw_date") or refreshed
    if observed and observed < (cutoff or stale_cutoff()):
        return {"status": STATUS_STALE, "as_of": observed}
    if market_list and not graded:
        psa10 = (facts.get("psa10") or {}).get(
            _variant_match_key(_normalized_variant_label(pricing.get("variant")))
        )
        if psa10 is not None and price > psa10 * RAW_OVER_PSA10_MARGIN:
            return {"status": STATUS_UNTRUSTED, "psa10_usd": psa10}
    return None


def withheld_pricing(pricing: dict[str, Any], verdict: dict[str, Any]) -> dict[str, Any]:
    """App shape: a copy of ``pricing`` with every price field nulled and the
    reason stamped (``priceStatus`` / ``priceAsOf``, plus ``suppressionReason``
    like the phantom guard). The input is never mutated."""
    out = dict(pricing)
    for key in _WITHHELD_PRICE_KEYS:
        if key in out:
            out[key] = None
    out["suppressionReason"] = verdict["status"]
    out["priceStatus"] = verdict["status"]
    out["priceAsOf"] = verdict.get("as_of")
    if verdict.get("psa10_usd") is not None:
        out["ownPsa10Price"] = round(float(verdict["psa10_usd"]), 2)
    return out


def verdict_from_pricing(pricing: dict[str, Any] | None) -> dict[str, Any] | None:
    """The verdict a ``withheld_pricing`` summary carries (None when served)."""
    if not isinstance(pricing, dict):
        return None
    status = pricing.get("priceStatus")
    if status not in (STATUS_STALE, STATUS_UNTRUSTED):
        return None
    verdict: dict[str, Any] = {"status": status}
    if status == STATUS_STALE:
        verdict["as_of"] = pricing.get("priceAsOf")
    else:
        verdict["psa10_usd"] = pricing.get("ownPsa10Price")
    return verdict


def apply_price_quality(
    pricing: dict[str, Any] | None,
    facts: dict[str, Any] | None,
    *,
    graded: bool,
    cutoff: str | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """(pricing to serve, verdict): the app's one-call form of ``assess_price``.
    Only an untrusted price is withheld. A stale one is still the card's last
    known value, so the app shows and counts it (owner, 2026-11-23: dropping
    23 cards from a collection total over a two-week-old price was wrong)."""
    verdict = assess_price(pricing, served_price(pricing), facts, graded=graded, cutoff=cutoff)
    if verdict is None or pricing is None or verdict.get("status") == STATUS_STALE:
        return pricing, None
    return withheld_pricing(pricing, verdict), verdict


# --- junk graded prices ----------------------------------------------------------
#
# Scrydex graded markets occasionally carry an unsold listing's placeholder ask
# (np-37 Kyogre ex PSA 10 = 999999.0 on staging, 2026-11-25, while its PSA 9 is
# ~$1.1k and every other grade is under $500). Two class-level rules, judged on
# the entries the card page resolves (one per grader/grade for the printing):
#
# 1. SENTINEL: an all-nines amount of five or more digits (99999, 999999,
#    99999.99, ...). Nobody sells a slab for exactly that; it is a "not for
#    sale" / make-offer placeholder.
# 2. DWARFS ITS SIBLINGS: above GRADED_OUTLIER_FLOOR_USD and more than
#    GRADED_OUTLIER_RATIO x the HIGHEST other grade (any grader) of the same
#    printing, when at least GRADED_OUTLIER_MIN_SIBLINGS others are priced.
#    Measured on the local snapshot DB (28,980 cards with graded prices): the
#    15x-60x band holds real pop-scarce gem premiums (JP Shining Charizard PSA
#    10 17x, Mew np-40 36x; 1st-ed Charizard is ~8x) mixed with doubtful ones,
#    so the line sits well above it; every entry >= $10k above 100x is junk
#    (Whimsicott PSA 7 $45k vs $40, Pikachu svp-190 CGC 8 $50k vs $173, Base
#    Set 2 Wigglytuff PSA 10 $39,999.99 vs $225).
#    A lone high grade with no or one sibling (No.2 Trainer PSA 10 $444k, the
#    card's only entry) is never judged: there is nothing to judge it against.
GRADED_SENTINEL_MIN = 99_999.0
GRADED_OUTLIER_RATIO = 100.0
GRADED_OUTLIER_FLOOR_USD = 10_000.0
GRADED_OUTLIER_MIN_SIBLINGS = 2


def is_sentinel_price(amount: Any) -> bool:
    """99999 / 999999 / 99999.99 / 999999.99 ... (all nines, >= 5 digits)."""
    if not isinstance(amount, (int, float)) or isinstance(amount, bool):
        return False
    value = float(amount)
    if value != value or value < GRADED_SENTINEL_MIN:
        return False
    whole = int(value)
    cents = int(round((value - whole) * 100))
    return set(str(whole)) == {"9"} and cents in (0, 99)


def graded_key(grader: Any, grade: Any) -> tuple[str, str]:
    return str(grader or "").strip().upper(), str(grade or "").strip().upper()


@dataclass(frozen=True)
class GradedPriceGuard:
    """Per-(grader, grade) verdicts for one card's resolved graded entries.

    ``references`` holds the highest OTHER priced grade (USD) when enough
    siblings exist; ``rejected`` the keys whose current price is junk."""

    references: dict[tuple[str, str], float | None]
    rejected: frozenset[tuple[str, str]]

    def is_rejected(self, grader: Any, grade: Any) -> bool:
        return graded_key(grader, grade) in self.rejected

    def rejects_amount(self, grader: Any, grade: Any, amount: Any, amount_usd: float | None) -> bool:
        """Would this amount (native + USD) be junk for that grade? Used on
        history points of a kept row, against the same sibling reference."""
        if is_sentinel_price(amount):
            return True
        return graded_price_dwarfs_siblings(amount_usd, self.references.get(graded_key(grader, grade)))


def graded_price_dwarfs_siblings(amount_usd: float | None, reference_usd: float | None) -> bool:
    if amount_usd is None or reference_usd is None or reference_usd <= 0:
        return False
    return amount_usd >= GRADED_OUTLIER_FLOOR_USD and amount_usd > GRADED_OUTLIER_RATIO * reference_usd


def graded_price_guard(
    graded_contexts: dict[str, Any] | None,
    *,
    variant: str | None,
    to_usd: Callable[[Any, Any], float | None],
) -> GradedPriceGuard:
    """Judge every grader/grade of a card the way its resolvers serve them
    (``_resolve_graded_context_entry`` for ``variant``). ``to_usd(amount,
    currency)`` converts for the dollar floor; ratios compare USD to USD."""
    graders = graded_contexts.get("graders") if isinstance(graded_contexts, dict) else None
    if not isinstance(graders, dict):
        return GradedPriceGuard({}, frozenset())
    resolved: dict[tuple[str, str], tuple[Any, float | None, bool]] = {}
    for grader, grade_map in graders.items():
        if not isinstance(grade_map, dict):
            continue
        for grade in grade_map:
            entry = _resolve_graded_context_entry(graded_contexts, grader=grader, grade=grade, variant=variant)
            if not isinstance(entry, dict):
                continue
            market = entry.get("market")
            if not isinstance(market, (int, float)) or isinstance(market, bool) or market <= 0:
                continue
            special = any(bool(entry.get(flag)) for flag in ("isPerfect", "isSigned", "isError"))
            resolved[graded_key(grader, grade)] = (market, to_usd(market, entry.get("currencyCode")), special)

    # Siblings: priced, non-special, non-sentinel entries (a placeholder must not
    # vouch for another placeholder).
    usable = {
        key: usd
        for key, (market, usd, special) in resolved.items()
        if usd is not None and usd > 0 and not special and not is_sentinel_price(market)
    }
    references: dict[tuple[str, str], float | None] = {}
    rejected: set[tuple[str, str]] = set()
    for key, (market, usd, _special) in resolved.items():
        others = [value for other, value in usable.items() if other != key]
        reference = max(others) if len(others) >= GRADED_OUTLIER_MIN_SIBLINGS else None
        references[key] = reference
        if is_sentinel_price(market) or graded_price_dwarfs_siblings(usd, reference):
            rejected.add(key)
    return GradedPriceGuard(references, frozenset(rejected))
