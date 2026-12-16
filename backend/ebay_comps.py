from __future__ import annotations

from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
import hashlib
import inspect
import json
import os
import re
from datetime import datetime, timezone
from threading import Lock
from typing import Any, Callable, Iterable
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from catalog_tools import game_ebay_search_keyword


EBAY_WEB_SEARCH_BASE_URL = "https://www.ebay.com/sch/i.html"
EBAY_BROWSE_API_BASE_URL = "https://api.ebay.com"
EBAY_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
DEFAULT_REQUEST_TIMEOUT_SECONDS = 5
DEFAULT_RESULT_LIMIT = 5
# The PDP "Lowest listed" panel reveals up to 20 on "Show more" (5 shown first);
# the Browse search is one call regardless of page size, so a larger cap costs
# nothing extra. DEFAULT stays 5 for callers that don't ask for more.
MAX_RESULT_LIMIT = 20
EBAY_WEB_LOWEST_PRICE_SORT = "15"
EBAY_BROWSE_LOWEST_PRICE_SORT = "price"
PSA_GRADE_OPTIONS = ("10", "9", "8.5", "8")
EBAY_BROWSE_ENABLED_ENV = "SPOTLIGHT_EBAY_BROWSE_ENABLED"
EBAY_CLIENT_ID_ENV = "EBAY_CLIENT_ID"
EBAY_CLIENT_SECRET_ENV = "EBAY_CLIENT_SECRET"
EBAY_MARKETPLACE_ID_ENV = "EBAY_MARKETPLACE_ID"
EBAY_API_BASE_URL_ENV = "EBAY_API_BASE_URL"
DEFAULT_MARKETPLACE_ID = "EBAY_US"
DEFAULT_BROWSE_FILTER = "buyingOptions:{FIXED_PRICE|AUCTION},priceCurrency:USD"
_EBAY_TOKEN_CACHE_LOCK = Lock()
_EBAY_TOKEN_CACHE: dict[str, Any] = {
    "access_token": None,
    "expires_at": 0.0,
}

# --- Per-consumer call accounting -------------------------------------------
# The whole app shares ONE eBay allocation (5k calls/day by default), so every
# call carries a consumer label and the counters live behind `_request_json`,
# the single HTTP choke point. Cache hits are counted separately from API calls:
# the useful readout is "220 requests, 9 API calls, 96% cache hit", and a lane
# that serves everything from cache must not look idle.
EBAY_CONSUMER_PDP_LOWEST_LISTED = "pdp_lowest_listed"
EBAY_CONSUMER_SOLD_COMP_ENRICHMENT = "sold_comp_enrichment"
EBAY_CONSUMER_WATCH_SCAN = "watch_scan"
EBAY_CONSUMER_OAUTH = "oauth"
# Chat "worth grading?" PSA estimate from active listings when we have no PSA price
# (mcp_server/graded_listing_estimate.py; 24h cache per card+grade).
EBAY_CONSUMER_CHAT_GRADED_ESTIMATE = "chat_graded_estimate"
EBAY_CONSUMERS: tuple[str, ...] = (
    EBAY_CONSUMER_PDP_LOWEST_LISTED,
    EBAY_CONSUMER_SOLD_COMP_ENRICHMENT,
    EBAY_CONSUMER_WATCH_SCAN,
    EBAY_CONSUMER_OAUTH,
    EBAY_CONSUMER_CHAT_GRADED_ESTIMATE,
)
# Unlabelled callers land on the panel that has always owned the quota.
DEFAULT_EBAY_CONSUMER = EBAY_CONSUMER_PDP_LOWEST_LISTED
EBAY_USAGE_EVENTS: tuple[str, ...] = ("api_calls", "cache_hits", "errors")

_EBAY_USAGE_LOCK = Lock()
_EBAY_USAGE: dict[str, dict[str, int]] = {}
_EBAY_USAGE_SINK: Callable[[str, str, int], None] | None = None


def normalize_ebay_consumer(consumer: object) -> str:
    label = str(consumer or "").strip().lower()
    return label if label in EBAY_CONSUMERS else DEFAULT_EBAY_CONSUMER


def _record_ebay_usage(consumer: object, event: str, count: int = 1) -> None:
    if event not in EBAY_USAGE_EVENTS or count <= 0:
        return
    label = normalize_ebay_consumer(consumer)
    with _EBAY_USAGE_LOCK:
        bucket = _EBAY_USAGE.setdefault(label, {name: 0 for name in EBAY_USAGE_EVENTS})
        bucket[event] += int(count)
        sink = _EBAY_USAGE_SINK
    # Outside the lock: a slow/failing sink must not stall an eBay request.
    if sink is not None:
        try:
            sink(label, event, int(count))
        except Exception:  # noqa: BLE001
            pass


def record_ebay_api_call(consumer: object, *, count: int = 1) -> None:
    """One real HTTP call against the eBay allocation."""
    _record_ebay_usage(consumer, "api_calls", count)


def record_ebay_cache_hit(consumer: object, *, count: int = 1) -> None:
    """A request this consumer served WITHOUT spending an eBay call. Callers that
    own a cache (the 1h `card_ebay_listings_cache`, the OAuth token cache) record
    this so the hit rate is measurable."""
    _record_ebay_usage(consumer, "cache_hits", count)


def record_ebay_error(consumer: object, *, count: int = 1) -> None:
    """A call that was spent but failed (transport, auth, rate limit)."""
    _record_ebay_usage(consumer, "errors", count)


def set_ebay_usage_sink(sink: Callable[[str, str, int], None] | None) -> None:
    """Install the persistence hook. `sink(consumer, event, count)` is invoked
    after every increment, off the counter lock; exceptions are swallowed.

    The wiring agent's sink should buffer and upsert into `ebay_usage_daily`
    rather than writing a row per call. `drain_ebay_usage_rows()` is the pull
    alternative for a periodic flush."""
    global _EBAY_USAGE_SINK
    _EBAY_USAGE_SINK = sink


def ebay_usage_snapshot() -> dict[str, dict[str, Any]]:
    """Per-consumer counters since process start (or the last drain/reset)."""
    with _EBAY_USAGE_LOCK:
        raw = {label: dict(bucket) for label, bucket in _EBAY_USAGE.items()}
    snapshot: dict[str, dict[str, Any]] = {}
    for label, bucket in raw.items():
        api_calls = int(bucket.get("api_calls", 0))
        cache_hits = int(bucket.get("cache_hits", 0))
        requests = api_calls + cache_hits
        snapshot[label] = {
            "api_calls": api_calls,
            "cache_hits": cache_hits,
            "errors": int(bucket.get("errors", 0)),
            "requests": requests,
            "cache_hit_rate": round(cache_hits / requests, 4) if requests else 0.0,
        }
    return snapshot


def drain_ebay_usage_rows(*, date: str | None = None) -> list[dict[str, Any]]:
    """Snapshot AND reset, as `ebay_usage_daily` rows. Atomic so a concurrent
    request cannot be counted twice or lost between the read and the reset."""
    day = str(date or "").strip() or datetime.now(timezone.utc).date().isoformat()
    with _EBAY_USAGE_LOCK:
        raw = {label: dict(bucket) for label, bucket in _EBAY_USAGE.items()}
        _EBAY_USAGE.clear()
    return [
        {
            "date": day,
            "consumer": label,
            "api_calls": int(bucket.get("api_calls", 0)),
            "cache_hits": int(bucket.get("cache_hits", 0)),
            "errors": int(bucket.get("errors", 0)),
        }
        for label, bucket in sorted(raw.items())
    ]


def reset_ebay_usage() -> None:
    with _EBAY_USAGE_LOCK:
        _EBAY_USAGE.clear()


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _env_flag(name: str, *, default: bool = False) -> bool:
    raw_value = os.environ.get(name)
    if raw_value is None:
        return default
    return str(raw_value).strip().lower() in {"1", "true", "yes", "on"}


def _strip_html(text: object) -> str:
    cleaned = re.sub(r"<[^>]+>", " ", str(text or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _normalize_grade_label(value: object) -> str:
    text = str(value or "").strip().upper()
    if not text:
        return ""
    try:
        numeric = float(text)
    except ValueError:
        return text
    if numeric.is_integer():
        return str(int(numeric))
    normalized = f"{numeric:.2f}".rstrip("0").rstrip(".")
    return normalized


def _grade_sort_key(value: str) -> tuple[int, float, str]:
    try:
        numeric = float(value)
    except ValueError:
        return (1, 0.0, value)
    return (0, -numeric, value)


def build_psa_grade_options(
    selected_grade: str | None = None,
    *,
    available_grades: Iterable[str] = (),
) -> list[dict[str, Any]]:
    ordered: list[str] = []
    seen: set[str] = set()

    def add(value: object) -> None:
        grade = _normalize_grade_label(value)
        if not grade or grade in seen:
            return
        seen.add(grade)
        ordered.append(grade)

    for grade in PSA_GRADE_OPTIONS:
        add(grade)

    extra_grades = sorted(
        {
            _normalize_grade_label(grade)
            for grade in available_grades
            if _normalize_grade_label(grade)
        },
        key=_grade_sort_key,
    )
    for grade in extra_grades:
        add(grade)

    normalized_selected = _normalize_grade_label(selected_grade) or ordered[0]
    if normalized_selected not in seen:
        ordered.insert(0, normalized_selected)
        seen.add(normalized_selected)

    return [
        {
            "id": grade,
            "label": grade,
            "selected": grade == normalized_selected,
        }
        for grade in ordered
    ]


def _edition_qualifiers(variant: str | None) -> tuple[str | None, str | None]:
    """Map a printing/variant label to eBay edition qualifiers.

    Returns ``(positive_token, web_exclude_token)``:
    - First/1st Edition printings -> positive token ``1st Edition`` (works on both
      the web _nkw search and the Browse-API q).
    - Unlimited printings -> a NEGATIVE web exclusion ``-"1st Edition"``. Unlimited
      eBay listings rarely say "Unlimited", so excluding 1st-Edition listings is the
      only honest way to scope to Unlimited. The exclusion is web-only because the
      Browse-API ``q`` does not support the ``-`` operator cleanly.
    - Anything else (modern Holofoil/Normal, no edition split) -> no qualifier.
    """
    low = str(variant or "").strip().lower()
    if not low:
        return None, None
    if "first edition" in low or "1st edition" in low:
        return "1st Edition", None
    if "unlimited" in low:
        return None, '-"1st Edition"'
    return None, None


def _build_search_query(
    card: dict[str, Any],
    *,
    grader: str,
    selected_grade: str | None,
    variant: str | None = None,
) -> str:
    card_name = str(card.get("name") or card.get("cardName") or "").strip()
    set_name = str(card.get("setName") or card.get("set_name") or "").strip()
    card_number = str(card.get("number") or "").strip()
    edition_token, _ = _edition_qualifiers(variant)
    # Leading game keyword, when the game declares one. Pokémon declares None —
    # its name + set + grade already pin the card, and eBay AND-requires every
    # keyword, so adding a word to a sparse vintage graded search can zero the
    # page. Non-Pokémon character names ("Ace", "Nami", "Elsa") collide with
    # unrelated listings and genuinely need it. The descriptor owns the call.
    game_token = game_ebay_search_keyword(card.get("game"))
    parts = [
        part
        for part in [
            game_token,
            card_name,
            set_name,
            card_number,
            grader,
            selected_grade,
            edition_token,
        ]
        if part
    ]
    return " ".join(parts)


def _build_live_search_url(search_query: str, *, limit: int, exclude: str | None = None) -> str:
    # The web _nkw search supports inline negative phrases (-"phrase"); append the
    # Unlimited exclusion here so the link the user taps is edition-scoped.
    nkw = f"{search_query} {exclude}".strip() if exclude else search_query
    params = {
        "_nkw": nkw,
        "_ipg": str(max(1, min(int(limit), 100))),
        "_sop": EBAY_WEB_LOWEST_PRICE_SORT,
        "rt": "nc",
    }
    return f"{EBAY_WEB_SEARCH_BASE_URL}?{urlencode(params)}"


def _build_browse_search_url(
    search_query: str,
    *,
    limit: int,
    marketplace_id: str,
    max_page_size: int = 100,
    filter_expression: str = DEFAULT_BROWSE_FILTER,
) -> str:
    params = {
        "q": search_query,
        "limit": str(max(1, min(int(limit), int(max_page_size)))),
        "filter": filter_expression,
        "sort": EBAY_BROWSE_LOWEST_PRICE_SORT,
    }
    return f"{_ebay_api_base_url().rstrip('/')}/buy/browse/v1/item_summary/search?{urlencode(params)}"


def _request_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
    timeout_seconds: int = DEFAULT_REQUEST_TIMEOUT_SECONDS,
    consumer: str = DEFAULT_EBAY_CONSUMER,
) -> dict[str, Any]:
    """The single HTTP choke point for every eBay call. `consumer` is the quota
    attribution label (see EBAY_CONSUMERS); the call is counted here so no lane
    can spend the shared allocation without showing up in the accounting."""
    record_ebay_api_call(consumer)
    request = Request(url, data=data, method=method)
    request.add_header("Accept", "application/json")
    if headers:
        for key, value in headers.items():
            request.add_header(key, value)
    try:
        with urlopen(request, timeout=timeout_seconds) as response:
            charset = response.headers.get_content_charset() or "utf-8"
            raw = response.read().decode(charset, errors="replace")
            payload = json.loads(raw or "{}")
            if not isinstance(payload, dict):
                raise ValueError("Expected JSON object")
            return payload
    except Exception:
        record_ebay_error(consumer)
        raise


def _accepts_consumer_kwarg(fetch_json: Callable[..., Any]) -> bool:
    """Injected transports predate the consumer label; only hand it to one that
    declares the parameter, so existing fakes keep their exact signature."""
    try:
        return "consumer" in inspect.signature(fetch_json).parameters
    except (TypeError, ValueError):
        return False


def _call_ebay_json(
    fetch_json: Callable[..., dict[str, Any]] | None,
    url: str,
    *,
    consumer: str = DEFAULT_EBAY_CONSUMER,
    **kwargs: Any,
) -> dict[str, Any]:
    """Call the real or injected transport with the call tagged and counted
    exactly once: `_request_json` counts itself, everything else is counted here."""
    transport = fetch_json or _request_json
    if transport is _request_json:
        return _request_json(url, consumer=consumer, **kwargs)
    if _accepts_consumer_kwarg(transport):
        kwargs["consumer"] = consumer
    record_ebay_api_call(consumer)
    try:
        return transport(url, **kwargs)
    except Exception:
        record_ebay_error(consumer)
        raise


def _ebay_api_base_url() -> str:
    return os.environ.get(EBAY_API_BASE_URL_ENV, EBAY_BROWSE_API_BASE_URL).strip() or EBAY_BROWSE_API_BASE_URL


def _ebay_marketplace_id() -> str:
    return os.environ.get(EBAY_MARKETPLACE_ID_ENV, DEFAULT_MARKETPLACE_ID).strip().upper() or DEFAULT_MARKETPLACE_ID


def _ebay_client_credentials() -> tuple[str, str]:
    client_id = os.environ.get(EBAY_CLIENT_ID_ENV, "").strip()
    client_secret = os.environ.get(EBAY_CLIENT_SECRET_ENV, "").strip()
    if not client_id or not client_secret:
        return "", ""
    return client_id, client_secret


def _ebay_browse_enabled() -> bool:
    return _env_flag(EBAY_BROWSE_ENABLED_ENV, default=False)


def _browse_search_ready_reason() -> str | None:
    if not _ebay_browse_enabled():
        return "browse_disabled"
    client_id, client_secret = _ebay_client_credentials()
    if not client_id or not client_secret:
        return "missing_credentials"
    return None


def _reset_ebay_token_cache() -> None:
    with _EBAY_TOKEN_CACHE_LOCK:
        _EBAY_TOKEN_CACHE["access_token"] = None
        _EBAY_TOKEN_CACHE["expires_at"] = 0.0


def _ebay_app_access_token(
    *,
    timeout_seconds: int = DEFAULT_REQUEST_TIMEOUT_SECONDS,
    request_json: Callable[..., dict[str, Any]] | None = None,
) -> str:
    client_id, client_secret = _ebay_client_credentials()
    if not client_id or not client_secret:
        raise ValueError("Missing eBay client credentials")

    now = datetime.now(timezone.utc).timestamp()
    with _EBAY_TOKEN_CACHE_LOCK:
        cached_token = str(_EBAY_TOKEN_CACHE.get("access_token") or "").strip()
        expires_at = float(_EBAY_TOKEN_CACHE.get("expires_at") or 0.0)
        if cached_token and expires_at > now + 60:
            # A reused app token is a request the `oauth` lane served for free.
            record_ebay_cache_hit(EBAY_CONSUMER_OAUTH)
            return cached_token

    token_url = f"{_ebay_api_base_url().rstrip('/')}/identity/v1/oauth2/token"
    scope = "https://api.ebay.com/oauth/api_scope"
    body = urlencode({"grant_type": "client_credentials", "scope": scope}).encode("utf-8")
    credentials = b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
    request_headers = {
        "Authorization": f"Basic {credentials}",
        "Content-Type": "application/x-www-form-urlencoded",
    }
    payload = _call_ebay_json(
        request_json,
        token_url,
        consumer=EBAY_CONSUMER_OAUTH,
        method="POST",
        headers=request_headers,
        data=body,
        timeout_seconds=timeout_seconds,
    )
    token = str(payload.get("access_token") or "").strip()
    if not token:
        raise ValueError("eBay access token response did not include access_token")

    expires_in = payload.get("expires_in")
    try:
        expires_in_seconds = int(expires_in)
    except (TypeError, ValueError):
        expires_in_seconds = 0
    expires_at = now + max(300, expires_in_seconds - 60)

    with _EBAY_TOKEN_CACHE_LOCK:
        _EBAY_TOKEN_CACHE["access_token"] = token
        _EBAY_TOKEN_CACHE["expires_at"] = expires_at
    return token


def _normalize_listing_date(value: object) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    cleaned = text.replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(cleaned)
    except ValueError:
        return text
    return parsed.date().isoformat()


def _normalize_result_limit(limit: object) -> int:
    try:
        parsed_limit = int(limit)
    except (TypeError, ValueError):
        parsed_limit = DEFAULT_RESULT_LIMIT
    return max(1, min(parsed_limit, MAX_RESULT_LIMIT))


def _browse_item_sale_type(item: dict[str, Any]) -> str | None:
    buying_options = item.get("buyingOptions")
    if not isinstance(buying_options, list):
        return None
    normalized = [str(option or "").strip().upper() for option in buying_options if str(option or "").strip()]
    if not normalized:
        return None
    if "FIXED_PRICE" in normalized:
        return "fixed_price"
    if "AUCTION" in normalized:
        return "auction"
    return normalized[0].lower()


def _browse_item_price(item: dict[str, Any]) -> tuple[float | None, str | None, str | None]:
    candidates = []
    for key in ("price", "currentBidPrice"):
        value = item.get(key)
        if isinstance(value, dict):
            candidates.append(value)
    for price_payload in candidates:
        raw_amount = price_payload.get("value")
        raw_currency = price_payload.get("currency") or price_payload.get("currencyCode")
        amount = None
        try:
            if raw_amount is not None and str(raw_amount).strip():
                amount = float(str(raw_amount).replace(",", ""))
        except ValueError:
            amount = None
        currency_code = str(raw_currency or "").strip() or None
        display = None
        if amount is not None and currency_code:
            display = f"{currency_code} {amount:,.2f}"
        if amount is not None or currency_code is not None:
            return amount, currency_code, display
    return None, None, None


def _stable_transaction_id(*, item_id: str | None, link: str | None, title: str, listing_date: str | None, price_amount: float | None) -> str:
    if item_id:
        return f"ebay:{item_id}"
    digest_source = "|".join(
        [
            link or "",
            title,
            listing_date or "",
            "" if price_amount is None else f"{price_amount:.2f}",
        ]
    )
    digest = hashlib.sha1(digest_source.encode("utf-8")).hexdigest()[:16]
    return f"ebay:{digest}"


def _transaction_payload(
    *,
    item_id: str | None,
    title: str,
    link: str | None,
    listing_date: str | None,
    price_amount: float | None,
    price_currency_code: str | None,
    price_display: str | None,
    grader: str | None,
    grade: str | None,
    sale_type: str | None,
    image_url: str | None = None,
) -> dict[str, Any] | None:
    normalized_title = _strip_html(title)
    if not normalized_title:
        return None
    payload = {
        "imageURL": image_url,
        "id": _stable_transaction_id(
            item_id=item_id,
            link=link,
            title=normalized_title,
            listing_date=listing_date,
            price_amount=price_amount,
        ),
        "title": normalized_title,
        "saleType": sale_type,
        # MISNOMER, kept for the clients that read it: these are ACTIVE listings,
        # so this is the listing's creation date, NOT a sale date. The raw lane
        # (`ebay_listings.py`) calls the same value `listedAt`.
        "soldAt": listing_date,
        "listingDate": listing_date,
        "price": {
            "amount": price_amount,
            "currencyCode": price_currency_code or "USD",
            "display": price_display,
        },
        "currencyCode": price_currency_code or "USD",
        "grader": grader,
        "grade": _normalize_grade_label(grade) or None,
        "listingURL": link,
        "link": link,
    }
    return payload


def _parse_browse_items(items: object, *, selected_grade: str | None) -> list[dict[str, Any]]:
    if not isinstance(items, list):
        return []
    transactions: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        subtitle = str(item.get("subtitle") or "").strip()
        if subtitle and subtitle.lower() not in title.lower():
            title = f"{title} - {subtitle}"
        item_id = str(item.get("itemId") or item.get("legacyItemId") or "").strip() or None
        link = str(item.get("itemWebUrl") or item.get("itemHref") or "").strip() or None
        listing_date = _normalize_listing_date(item.get("itemCreationDate") or item.get("itemOriginDate"))
        price_amount, price_currency_code, price_display = _browse_item_price(item)
        image_url = _browse_item_image_url(item)
        sale_type = _browse_item_sale_type(item)
        parsed_grade = _normalize_grade_label(selected_grade) or None
        transaction = _transaction_payload(
            item_id=item_id,
            title=title,
            link=link,
            listing_date=listing_date,
            price_amount=price_amount,
            price_currency_code=price_currency_code,
            price_display=price_display,
            grader="PSA" if parsed_grade else None,
            grade=parsed_grade,
            sale_type=sale_type,
            image_url=image_url,
        )
        if transaction is not None:
            transactions.append(transaction)
    return transactions


def _browse_item_image_url(item: dict[str, Any]) -> str | None:
    """Primary photo, falling back to the first thumbnail. Browse serves the
    seller's `s-l1600` original; the client scales it."""
    image = item.get("image")
    if isinstance(image, dict):
        url = str(image.get("imageUrl") or "").strip()
        if url:
            return url
    thumbnails = item.get("thumbnailImages")
    if isinstance(thumbnails, list):
        for thumbnail in thumbnails:
            if isinstance(thumbnail, dict):
                url = str(thumbnail.get("imageUrl") or "").strip()
                if url:
                    return url
    return None


def _card_condition_descriptor(item: dict[str, Any]) -> str | None:
    for descriptor in item.get("conditionDescriptors") or []:
        if not isinstance(descriptor, dict):
            continue
        if str(descriptor.get("name") or "").strip().lower() != "card condition":
            continue
        for value in descriptor.get("values") or []:
            content = str((value or {}).get("content") or "").strip() if isinstance(value, dict) else ""
            if content:
                return content
    return None


def _normalize_browse_item(item: dict[str, Any]) -> dict[str, Any]:
    """The slice of a Browse `getItem` response the sold-comps lane uses.

    For an ENDED foreign-currency auction eBay reports the final price already
    converted to the marketplace currency plus the seller's original
    (`convertedFromValue` / `convertedFromCurrency`) and the item location —
    the currency ground truth Scrydex lost (AU $5,900 Rayquaza, 2026-09-07)."""
    price_amount, price_currency_code, _ = _browse_item_price(item)
    price = item.get("price") if isinstance(item.get("price"), dict) else {}
    converted_from_amount: float | None = None
    raw_converted = price.get("convertedFromValue")
    try:
        if raw_converted is not None and str(raw_converted).strip():
            converted_from_amount = float(str(raw_converted).replace(",", ""))
    except ValueError:
        converted_from_amount = None
    location = item.get("itemLocation") if isinstance(item.get("itemLocation"), dict) else {}
    # Seller-entered item specifics ("Card Number", "Grade", "Set", ...): the
    # structured identity check for listings (see ebay_listings.verify_raw_aspects).
    aspects: dict[str, str] = {}
    for aspect in item.get("localizedAspects") or []:
        if not isinstance(aspect, dict):
            continue
        name = str(aspect.get("name") or "").strip()
        value = str(aspect.get("value") or "").strip()
        if name and value and name not in aspects:
            aspects[name] = value
    return {
        "itemID": str(item.get("legacyItemId") or "").strip() or None,
        "title": str(item.get("title") or "").strip() or None,
        "aspects": aspects,
        # The seller's "Card Condition" descriptor for ungraded singles, e.g.
        # "Near Mint or Better" / "Heavily Played (Poor)". Only getItem has it.
        "cardCondition": _card_condition_descriptor(item),
        "imageURL": _browse_item_image_url(item),
        "priceAmount": price_amount,
        "priceCurrency": (price_currency_code or "").upper() or None,
        "convertedFromAmount": converted_from_amount,
        "convertedFromCurrency": str(price.get("convertedFromCurrency") or "").strip().upper() or None,
        "itemLocationCountry": str(location.get("country") or "").strip().upper() or None,
        "itemEndDate": str(item.get("itemEndDate") or "").strip() or None,
        # Live-state fields for the deal-alert sweep (is this listing still
        # buyable, as Buy It Now, at the alerted price?).
        "buyingOptions": [
            str(option or "").strip().upper()
            for option in (item.get("buyingOptions") or [])
            if str(option or "").strip()
        ],
        "availabilityStatus": _browse_item_availability_status(item),
        "shippingAmount": _browse_item_shipping_amount(item),
    }


def _browse_item_availability_status(item: dict[str, Any]) -> str | None:
    """eBay's IN_STOCK / LIMITED_STOCK / OUT_OF_STOCK for the item, or None."""
    for availability in item.get("estimatedAvailabilities") or []:
        if not isinstance(availability, dict):
            continue
        status = str(availability.get("estimatedAvailabilityStatus") or "").strip().upper()
        if status:
            return status
    return None


def _browse_item_shipping_amount(item: dict[str, Any]) -> float | None:
    """The cheapest listed shipping cost, or None when the item lists none."""
    amounts: list[float] = []
    for option in item.get("shippingOptions") or []:
        cost = option.get("shippingCost") if isinstance(option, dict) else None
        if not isinstance(cost, dict):
            continue
        try:
            amounts.append(float(str(cost.get("value")).replace(",", "")))
        except (TypeError, ValueError):
            continue
    return min(amounts) if amounts else None


def fetch_ebay_items_by_legacy_ids(
    item_ids: Iterable[str],
    *,
    timeout_seconds: int = DEFAULT_REQUEST_TIMEOUT_SECONDS,
    max_workers: int = 6,
    fetch_json: Callable[..., dict[str, Any]] | None = None,
    consumer: str = EBAY_CONSUMER_SOLD_COMP_ENRICHMENT,
) -> dict[str, dict[str, Any]]:
    """Browse `get_item_by_legacy_id` for each eBay item id, in parallel, keyed
    by id. Works for ended/sold listings too (verified on 366618245287). Any
    failure — Browse disabled, no credentials, token error, per-item 404 —
    yields no entry for that id; callers treat the map as best-effort.
    Free app-token calls, so a 25-row comps refresh costs no credits."""
    ids = [str(item_id or "").strip() for item_id in item_ids]
    ids = list(dict.fromkeys(item_id for item_id in ids if item_id))
    if not ids or _browse_search_ready_reason() is not None:
        return {}
    fetch_json_fn = fetch_json or _request_json
    try:
        access_token = _ebay_app_access_token(timeout_seconds=timeout_seconds, request_json=fetch_json_fn)
    # Transport failure (OSError) or missing creds / a token body with no token (ValueError).
    except (OSError, ValueError):
        return {}
    headers = {
        "Authorization": f"Bearer {access_token}",
        "X-EBAY-C-MARKETPLACE-ID": _ebay_marketplace_id(),
    }
    base_url = _ebay_api_base_url().rstrip("/")

    def fetch_one(item_id: str) -> tuple[str, dict[str, Any] | None]:
        url = f"{base_url}/buy/browse/v1/item/get_item_by_legacy_id?{urlencode({'legacy_item_id': item_id})}"
        try:
            payload = _call_ebay_json(
                fetch_json_fn,
                url,
                consumer=consumer,
                headers=headers,
                timeout_seconds=timeout_seconds,
            )
        except Exception:  # noqa: BLE001
            return item_id, None
        if not isinstance(payload, dict) or not payload.get("itemId"):
            return item_id, None
        normalized = _normalize_browse_item(payload)
        normalized["itemID"] = normalized.get("itemID") or item_id
        return item_id, normalized

    results: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=max(1, min(max_workers, len(ids)))) as pool:
        for item_id, normalized in pool.map(fetch_one, ids):
            if normalized is not None:
                results[item_id] = normalized
    return results


def _dedupe_transactions(transactions: list[dict[str, Any]], *, limit: int) -> list[dict[str, Any]]:
    deduped: list[dict[str, Any]] = []
    seen: set[str] = set()
    for transaction in transactions:
        transaction_id = str(transaction.get("id") or "").strip()
        if not transaction_id or transaction_id in seen:
            continue
        seen.add(transaction_id)
        deduped.append(transaction)
        if len(deduped) >= limit:
            break
    return deduped


def _transactions_currency_code(transactions: list[dict[str, Any]]) -> str:
    for transaction in transactions:
        raw_currency_code = transaction.get("currencyCode")
        if raw_currency_code is None and isinstance(transaction.get("price"), dict):
            raw_currency_code = transaction["price"].get("currencyCode")
        currency_code = str(raw_currency_code or "").strip()
        if currency_code:
            return currency_code
    return "USD"


def _unavailable_payload(
    *,
    card: dict[str, Any],
    grader: str | None,
    selected_grade: str | None,
    grade_options: list[dict[str, Any]],
    fetched_at: str,
    search_query: str,
    search_url: str,
    status_reason: str,
    unavailable_reason: str,
    error_type: str | None = None,
    error_message: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "cardID": str(card.get("id") or "").strip() or None,
        "cardName": str(card.get("name") or card.get("cardName") or "").strip() or None,
        "setName": str(card.get("setName") or card.get("set_name") or "").strip() or None,
        "number": str(card.get("number") or "").strip() or None,
        "source": "ebay",
        "status": "unavailable",
        "statusReason": status_reason,
        "unavailableReason": unavailable_reason,
        "grader": grader,
        "selectedGrade": selected_grade,
        "availableGradeOptions": grade_options,
        "transactions": [],
        "transactionCount": 0,
        "currencyCode": "USD",
        "fetchedAt": fetched_at,
        "searchURL": search_url,
        "searchQuery": search_query,
    }
    if error_type and error_message:
        payload["error"] = {
            "type": error_type,
            "message": error_message,
        }
    return payload


def fetch_graded_card_ebay_comps(
    card: dict[str, Any],
    *,
    grader: str | None = "PSA",
    selected_grade: str | None = None,
    available_grades: Iterable[str] = (),
    variant: str | None = None,
    limit: int = DEFAULT_RESULT_LIMIT,
    fetch_json: Callable[..., dict[str, Any]] | None = None,
    timeout_seconds: int = DEFAULT_REQUEST_TIMEOUT_SECONDS,
    consumer: str = EBAY_CONSUMER_PDP_LOWEST_LISTED,
) -> dict[str, Any]:
    normalized_grader = str(grader or "").strip().upper() or None
    normalized_selected_grade = _normalize_grade_label(selected_grade) or None
    if normalized_grader is None and normalized_selected_grade is not None:
        normalized_grader = "PSA"
    normalized_limit = _normalize_result_limit(limit)
    has_grade_context = bool(
        normalized_grader
        or normalized_selected_grade
        or any(_normalize_grade_label(grade) for grade in available_grades)
    )
    grade_options: list[dict[str, Any]] = []
    if has_grade_context:
        grade_options = build_psa_grade_options(
            normalized_selected_grade,
            available_grades=available_grades,
        )
        if normalized_selected_grade is None and grade_options:
            normalized_selected_grade = str(grade_options[0]["id"])
        if normalized_selected_grade and all(option["id"] != normalized_selected_grade for option in grade_options):
            grade_options = build_psa_grade_options(
                normalized_selected_grade,
                available_grades=[option["id"] for option in grade_options],
            )

    fetched_at = _utc_now()
    search_query = _build_search_query(
        card,
        grader=normalized_grader or "",
        selected_grade=normalized_selected_grade,
        variant=variant,
    )
    # Web-only Unlimited exclusion (the Browse-API q cannot take a `-` operator);
    # the tapped link is edition-scoped while the Browse fetch stays operator-safe.
    _, web_exclude = _edition_qualifiers(variant)
    search_url = _build_live_search_url(search_query, limit=normalized_limit, exclude=web_exclude)

    browse_search_ready_reason = _browse_search_ready_reason()
    if browse_search_ready_reason is not None:
        if browse_search_ready_reason == "browse_disabled":
            reason = "eBay active listings are disabled in this environment."
        else:
            reason = "eBay active listing credentials are not configured."
        return _unavailable_payload(
            card=card,
            grader=normalized_grader,
            selected_grade=normalized_selected_grade,
            grade_options=grade_options,
            fetched_at=fetched_at,
            search_query=search_query,
            search_url=search_url,
            status_reason=browse_search_ready_reason,
            unavailable_reason=reason,
        )

    fetch_json_fn = fetch_json or _request_json

    try:
        access_token = _ebay_app_access_token(timeout_seconds=timeout_seconds, request_json=fetch_json_fn)
    except Exception as error:  # noqa: BLE001
        return _unavailable_payload(
            card=card,
            grader=normalized_grader,
            selected_grade=normalized_selected_grade,
            grade_options=grade_options,
            fetched_at=fetched_at,
            search_query=search_query,
            search_url=search_url,
            status_reason="fetch_failed",
            unavailable_reason="The backend could not authenticate with eBay Browse.",
            error_type=type(error).__name__,
            error_message=str(error),
        )

    browse_url = _build_browse_search_url(search_query, limit=normalized_limit, marketplace_id=_ebay_marketplace_id())
    browse_headers = {
        "Authorization": f"Bearer {access_token}",
        "X-EBAY-C-MARKETPLACE-ID": _ebay_marketplace_id(),
    }
    try:
        payload = _call_ebay_json(
            fetch_json_fn,
            browse_url,
            consumer=consumer,
            headers=browse_headers,
            timeout_seconds=timeout_seconds,
        )
    except Exception as error:  # noqa: BLE001
        return _unavailable_payload(
            card=card,
            grader=normalized_grader,
            selected_grade=normalized_selected_grade,
            grade_options=grade_options,
            fetched_at=fetched_at,
            search_query=search_query,
            search_url=search_url,
            status_reason="fetch_failed",
            unavailable_reason="The backend could not reach eBay Browse.",
            error_type=type(error).__name__,
            error_message=str(error),
        )

    transactions = _parse_browse_items(payload.get("itemSummaries"), selected_grade=normalized_selected_grade)
    transactions = _dedupe_transactions(transactions, limit=normalized_limit)

    status_reason = None if transactions else "no_results"
    return {
        "cardID": str(card.get("id") or "").strip() or None,
        "cardName": str(card.get("name") or card.get("cardName") or "").strip() or None,
        "setName": str(card.get("setName") or card.get("set_name") or "").strip() or None,
        "number": str(card.get("number") or "").strip() or None,
        "source": "ebay",
        "status": "available",
        "statusReason": status_reason,
        "error": None,
        "grader": normalized_grader,
        "selectedGrade": normalized_selected_grade,
        "availableGradeOptions": grade_options,
        "transactions": transactions,
        "transactionCount": len(transactions),
        "currencyCode": _transactions_currency_code(transactions),
        "fetchedAt": fetched_at,
        "searchURL": search_url,
        "searchQuery": search_query,
        "marketplaceID": _ebay_marketplace_id(),
    }
