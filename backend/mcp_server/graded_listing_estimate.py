"""PSA price estimate from ACTIVE eBay listings, for chat grading answers when we
have no PSA price for a card (common for Japanese cards).

Owner 2026-12-15: "worth grading?" answered "I have no PSA prices for this card".
This is the fallback: search active fixed-price eBay listings for the card at
PSA 10 / PSA 9, keep titles that clearly name the card (name words AND collector
number, the right language, exactly that PSA grade, no lots/proxies/other
graders), and take the median of at least MIN_LISTINGS asking prices.

Rules:
- Never used when a real PSA price exists (callers only ask for cards/grades without one).
- These are ASKING prices, not sales: every estimate carries
  price_basis = "ebay_active_listings" and listing_count, and answers say
  "listed around", never "sells for".
- USD only: non-USD prices and listings converted from another currency are dropped.
- 24h cache per card+grade (card_ebay_listings_cache, its own variant key so the
  card page's "Lowest Listed" rows are untouched). Successful fetches only,
  including "no estimate", so a card with no listings is not re-searched all day.
- Never blocks the chat: all fetches for one tool call share a BUDGET_SECONDS
  wall-clock budget; anything slower simply has no estimate.
"""

from __future__ import annotations

import logging
import math
import os
import re
import statistics
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import datetime, timezone
from typing import Any, Callable
from urllib.parse import urlencode

import ebay_comps
from catalog_tools import card_ebay_listings_cache, replace_card_ebay_listings_cache
from ebay_listings import title_denylist_reason, title_not_a_card_reason
from market_movers import _is_japanese

logger = logging.getLogger(__name__)

ENABLED_ENV = "SPOTLIGHT_CHAT_PSA_LISTING_ESTIMATE"
PRICE_BASIS = "ebay_active_listings"
ESTIMATE_GRADES = ("10", "9")
MIN_LISTINGS = 3
SEARCH_LIMIT = 50
CACHE_HOURS = 24.0
CACHE_GRADER = "PSA"
CACHE_VARIANT = "chat_active_listings_estimate"
BUDGET_SECONDS = 4.0
MAX_CARDS_PER_CALL = 3
MAX_WORKERS = 6
BROWSE_FILTER = "buyingOptions:{FIXED_PRICE},priceCurrency:USD"

_OTHER_GRADERS = re.compile(r"\b(bgs|cgc|sgc|beckett|tag|ags|ace|hga|gma)\b")
_PSA_GRADE = re.compile(r"\bpsa\s*-?\s*(?:gem\s*(?:mint|mt)\s*)?(\d{1,2}(?:\.5)?)\b")
_JAPANESE = re.compile(r"\b(japanese|japan|jpn|jp)\b")
_OTHER_LANGUAGE = re.compile(r"\b(japanese|japan|jpn|korean|chinese|kor|chn|thai|indonesian)\b")


def _fold(text: Any) -> str:
    folded = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode().casefold()
    return " ".join(re.sub(r"[^a-z0-9.]+", " ", re.sub(r"['’]", "", folded)).split())


def _number_token(card: dict[str, Any]) -> str:
    return str(card.get("number") or "").strip().split("/")[0].strip()


def _number_key(token: str) -> tuple[str, int] | None:
    match = re.fullmatch(r"([a-z]*)0*(\d+)", token)
    return (match.group(1), int(match.group(2))) if match else None


def is_japanese(card: dict[str, Any]) -> bool:
    return _is_japanese(str(card.get("id") or ""), card.get("language"))


def search_query(card: dict[str, Any], grade: str) -> str:
    """'<name> <number> PSA <grade>' (+ 'Japanese' for Japanese cards). The set name is
    left out: listings name sets inconsistently (JP sets especially) and eBay ANDs every word."""
    parts = [str(card.get("name") or "").strip(), _number_token(card), "PSA", grade]
    if is_japanese(card):
        parts.append("Japanese")
    return " ".join(part for part in parts if part)


def title_matches(title: Any, card: dict[str, Any], grade: str) -> bool:
    """The title clearly names this card at exactly this PSA grade: every name word, the
    collector number, the card's language, one PSA grade and no other grader, no lot/proxy/merch."""
    text = _fold(title)
    if not text or title_denylist_reason(title) or title_not_a_card_reason(title):
        return False
    grades = {match.group(1) for match in _PSA_GRADE.finditer(text)}
    if grades != {grade} or _OTHER_GRADERS.search(text):
        return False
    tokens = set(re.sub(r"\bpsa\s*-?\s*\d{1,2}(\.5)?\b", " ", text).replace(".", " ").split())
    name_words = _fold(card.get("name")).replace(".", " ").split()
    if name_words and not all(word in tokens for word in name_words):
        return False
    wanted = _number_key(_fold(_number_token(card)).replace(" ", ""))
    if wanted is None or wanted not in {key for token in tokens if (key := _number_key(token)) is not None}:
        return False
    if is_japanese(card):
        return bool(_JAPANESE.search(text))
    return not _OTHER_LANGUAGE.search(text)


def _usd_price(item: dict[str, Any]) -> float | None:
    price = item.get("price")
    if not isinstance(price, dict):
        return None
    if str(price.get("currency") or "").strip().upper() != "USD":
        return None
    converted = str(price.get("convertedFromCurrency") or "").strip().upper()
    if converted and converted != "USD":
        return None
    try:
        value = float(str(price.get("value")).replace(",", ""))
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def estimate_from_items(items: Any, card: dict[str, Any], grade: str) -> dict[str, Any] | None:
    """Median USD asking price of the matching listings, or None under MIN_LISTINGS."""
    prices: list[float] = []
    seen: set[str] = set()
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        item_id = str(item.get("itemId") or item.get("legacyItemId") or "")
        if item_id and item_id in seen:
            continue
        if not title_matches(item.get("title"), card, grade):
            continue
        price = _usd_price(item)
        if price is None:
            continue
        seen.add(item_id)
        prices.append(price)
    if len(prices) < MIN_LISTINGS:
        return None
    return {
        "grader": "PSA",
        "grade": grade,
        "price_usd": round(statistics.median(prices), 2),
        "listing_count": len(prices),
        "price_basis": PRICE_BASIS,
    }


def _fetch_items(card: dict[str, Any], grade: str, *, timeout_seconds: int, fetch_json: Callable | None) -> list[Any]:
    """One Browse search (best match, fixed price, USD). Raises on any eBay failure."""
    token = ebay_comps._ebay_app_access_token(timeout_seconds=timeout_seconds, request_json=fetch_json)
    params = {"q": search_query(card, grade), "limit": str(SEARCH_LIMIT), "filter": BROWSE_FILTER}
    url = f"{ebay_comps._ebay_api_base_url().rstrip('/')}/buy/browse/v1/item_summary/search?{urlencode(params)}"
    payload = ebay_comps._call_ebay_json(
        fetch_json,
        url,
        consumer=ebay_comps.EBAY_CONSUMER_CHAT_GRADED_ESTIMATE,
        headers={
            "Authorization": f"Bearer {token}",
            "X-EBAY-C-MARKETPLACE-ID": ebay_comps._ebay_marketplace_id(),
        },
        timeout_seconds=timeout_seconds,
    )
    return payload.get("itemSummaries") or []


def _cached(conn: Any, card_id: str, grade: str) -> tuple[bool, dict[str, Any] | None]:
    """(fresh cache hit, estimate or None)."""
    try:
        row = card_ebay_listings_cache(conn, card_id=card_id, grader=CACHE_GRADER, grade=grade, variant=CACHE_VARIANT)
    except Exception:  # noqa: BLE001 - cache is best-effort
        return False, None
    if not row:
        return False, None
    try:
        fetched = datetime.fromisoformat(str(row.get("fetchedAt") or "").replace("Z", "+00:00"))
        if fetched.tzinfo is None:
            fetched = fetched.replace(tzinfo=timezone.utc)
    except ValueError:
        return False, None
    if (datetime.now(timezone.utc) - fetched).total_seconds() >= CACHE_HOURS * 3600:
        return False, None
    payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
    ebay_comps.record_ebay_cache_hit(ebay_comps.EBAY_CONSUMER_CHAT_GRADED_ESTIMATE)
    estimate = payload.get("estimate")
    return True, estimate if isinstance(estimate, dict) else None


def _store(conn: Any, card_id: str, grade: str, estimate: dict[str, Any] | None) -> None:
    try:
        replace_card_ebay_listings_cache(
            conn, card_id=card_id, grader=CACHE_GRADER, grade=grade, variant=CACHE_VARIANT,
            status="available", status_reason=None if estimate else "no_estimate",
            result_count=int((estimate or {}).get("listing_count") or 0),
            payload={"estimate": estimate},
        )
        conn.commit()
    except Exception:  # noqa: BLE001 - cache write never fails the answer
        logger.debug("graded listing estimate cache write failed", exc_info=True)


def enabled() -> bool:
    """Kill switch, default OFF: set SPOTLIGHT_CHAT_PSA_LISTING_ESTIMATE=1 per env (staging on
    2026-12-15). Off also keeps local test runs (backend/.env has real eBay creds) off the network."""
    return os.environ.get(ENABLED_ENV, "").strip().lower() in ("1", "true", "yes", "on")


def browse_ready() -> bool:
    return enabled() and ebay_comps._browse_search_ready_reason() is None


def estimates_for_cards(
    conn: Any,
    cards: list[dict[str, Any]],
    grades: tuple[str, ...] = ESTIMATE_GRADES,
    *,
    budget_seconds: float = BUDGET_SECONDS,
    fetch_json: Callable | None = None,
) -> dict[str, dict[str, dict[str, Any]]]:
    """{card_id: {grade: estimate}} for at most MAX_CARDS_PER_CALL cards. Cache first;
    misses are fetched in parallel under one wall-clock budget (late ones are dropped)."""
    out: dict[str, dict[str, dict[str, Any]]] = {}
    if not enabled():
        return out
    misses: list[tuple[dict[str, Any], str]] = []
    for card in cards[:MAX_CARDS_PER_CALL]:
        card_id = str(card.get("id") or "")
        if not card_id or not str(card.get("name") or "").strip() or _number_key(_fold(_number_token(card)).replace(" ", "")) is None:
            continue
        for grade in grades:
            hit, estimate = _cached(conn, card_id, grade)
            if hit:
                if estimate:
                    out.setdefault(card_id, {})[grade] = estimate
            else:
                misses.append((card, grade))
    if not misses or not enabled() or (fetch_json is None and not browse_ready()):
        return out
    deadline = time.monotonic() + budget_seconds
    timeout = max(1, math.ceil(budget_seconds))
    pool = ThreadPoolExecutor(max_workers=min(MAX_WORKERS, len(misses)))
    try:
        futures = {
            pool.submit(_fetch_items, card, grade, timeout_seconds=timeout, fetch_json=fetch_json): (card, grade)
            for card, grade in misses
        }
        done, _ = wait(futures, timeout=max(0.0, deadline - time.monotonic()))
        for future in done:
            card, grade = futures[future]
            try:
                items = future.result()
            except Exception:  # noqa: BLE001 - eBay down/slow: no estimate, nothing cached
                logger.info("graded listing estimate fetch failed for %s PSA %s", card.get("id"), grade)
                continue
            estimate = estimate_from_items(items, card, grade)
            _store(conn, str(card["id"]), grade, estimate)
            if estimate:
                out.setdefault(str(card["id"]), {})[grade] = estimate
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return out
