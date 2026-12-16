"""Public web page for a collector's collection: ``GET /u/<handle>``.

Anyone with the link can open it in a browser — no sign-in, no app. When the
viewer has the app installed, the SAME https link opens the in-app profile
instead (iOS universal links / Android app links), which is what the
``/.well-known/apple-app-site-association`` and ``/.well-known/assetlinks.json``
routes below are for. Both take effect only for a native build that declares
the associated domain (``apps/spotlight-rn/app.config.js``).

WHAT IS PUBLIC (owner decision, 2026-12-15): every user with a claimed @handle
gets a page — there is no privacy switch yet. The page shows exactly what the
in-app public profile's Collection tab already shows any signed-in visitor:
display name, @handle, avatar, the collection's total value and card count, and
the most valuable cards. Never on it: emails, user ids, scan images / scan
artifacts (private per AGENTS.md), cost basis, cert numbers, collection names,
and anything in a HIDDEN collection (the un-scoped inventory read already drops
those). Prices are USD only — a non-USD price is not shown at all.

Handle -> user id comes from Supabase's ``public_profiles`` view (the
moderation-filtered one: suspended / shadowbanned users have no row, so they
have no page either), read server-side with the service-role key and cached
briefly. Rendered pages are cached for five minutes.

``public_profile_url(owner_user_id)`` is the reusable helper for other backend
surfaces (e.g. the assistant): the public link for a user, or None when they
have no handle.
"""

from __future__ import annotations

import html
import json
import os
import re
import threading
import time
import traceback
from typing import Any, Callable
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

PAGE_PATH_PREFIX = "/u/"
AASA_PATHS = ("/.well-known/apple-app-site-association", "/apple-app-site-association")
ASSETLINKS_PATH = "/.well-known/assetlinks.json"

# Same rule the database enforces (social_25 `ck_user_profiles_handle_format`).
HANDLE_RE = re.compile(r"^[a-z0-9][a-z0-9_]{2,19}$")
USER_ID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)

TOP_CARD_LIMIT = 24
PAGE_CACHE_TTL_SECONDS = 300.0
NOT_FOUND_CACHE_TTL_SECONDS = 60.0
PROFILE_CACHE_TTL_SECONDS = 60.0
SUPABASE_TIMEOUT_SECONDS = 4.0
# Inventory read size: the same first page the public profile grid and summary
# share, so a web visit rides the same cached compute.
INVENTORY_PAGE_SIZE = 1000

APPLE_TEAM_ID = "DR794CMJC4"
IOS_APP_STORE_ID = "6778252784"
APP_STORE_URL = f"https://apps.apple.com/app/id{IOS_APP_STORE_ID}"
APP_SCHEME = "spotlight"

# Per deployed environment (SPOTLIGHT_DEPLOY_ENVIRONMENT, written by
# deploy_to_vm.sh). Staging serves both the staging (TestFlight) and dev builds:
# both talk to the staging API.
PUBLIC_BASE_URL_BY_ENV = {
    "production": "https://api.ekalight.com",
    "staging": "https://staging-api.ekalight.com",
}
IOS_BUNDLE_IDS_BY_ENV = {
    "production": ("com.ekalight.app",),
    "staging": ("com.ekalight.app.staging", "com.ekalight.app.dev"),
}
ANDROID_PACKAGES_BY_ENV = {
    "production": ("com.ekalight.app",),
    "staging": ("com.ekalight.app.staging", "com.ekalight.app.dev"),
}
PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.ekalight.app"

# Env overrides. ANDROID_APP_SHA256 is the release signing certificate's
# SHA-256 fingerprint(s), comma separated ("AB:CD:..."), from the Play Console
# (App integrity -> App signing) or `eas credentials`. Unset = no
# assetlinks.json (404), so Android shows the browser page — never a broken
# verification.
PUBLIC_WEB_BASE_URL_ENV = "SPOTLIGHT_PUBLIC_WEB_BASE_URL"
DEPLOY_ENVIRONMENT_ENV = "SPOTLIGHT_DEPLOY_ENVIRONMENT"
IOS_APP_IDS_ENV = "SPOTLIGHT_IOS_APP_IDS"
ANDROID_PACKAGES_ENV = "SPOTLIGHT_ANDROID_PACKAGES"
ANDROID_SHA256_ENV = "ANDROID_APP_SHA256"


# --------------------------------------------------------------------------
# Environment
# --------------------------------------------------------------------------


def _deploy_environment() -> str:
    value = str(os.environ.get(DEPLOY_ENVIRONMENT_ENV) or "").strip().lower()
    return value if value in PUBLIC_BASE_URL_BY_ENV else "staging"


def public_base_url() -> str:
    """The https origin public pages are served on for this deployment."""
    explicit = str(os.environ.get(PUBLIC_WEB_BASE_URL_ENV) or "").strip().rstrip("/")
    if explicit.startswith("https://") or explicit.startswith("http://"):
        return explicit
    return PUBLIC_BASE_URL_BY_ENV[_deploy_environment()]


def _csv_env(name: str) -> list[str]:
    raw = str(os.environ.get(name) or "")
    return [part.strip() for part in re.split(r"[,\s]+", raw) if part.strip()]


def ios_app_ids() -> list[str]:
    explicit = _csv_env(IOS_APP_IDS_ENV)
    if explicit:
        return explicit
    return [f"{APPLE_TEAM_ID}.{bundle}" for bundle in IOS_BUNDLE_IDS_BY_ENV[_deploy_environment()]]


def android_packages() -> list[str]:
    return _csv_env(ANDROID_PACKAGES_ENV) or list(ANDROID_PACKAGES_BY_ENV[_deploy_environment()])


def apple_app_site_association() -> dict[str, Any]:
    """AASA for universal links on ``/u/*`` (iOS 13+ ``components`` form, plus
    the legacy ``paths`` form for older devices)."""
    app_ids = ios_app_ids()
    return {
        "applinks": {
            "apps": [],
            "details": [
                {
                    "appIDs": app_ids,
                    "components": [{"/": "/u/*", "comment": "Public collection pages"}],
                },
                *({"appID": app_id, "paths": ["/u/*"]} for app_id in app_ids),
            ],
        }
    }


def asset_links() -> list[dict[str, Any]] | None:
    """Android Digital Asset Links, or None while ANDROID_APP_SHA256 is unset."""
    fingerprints = [value.upper() for value in _csv_env(ANDROID_SHA256_ENV)]
    if not fingerprints:
        return None
    return [
        {
            "relation": ["delegate_permission/common.handle_all_urls"],
            "target": {
                "namespace": "android_app",
                "package_name": package,
                "sha256_cert_fingerprints": fingerprints,
            },
        }
        for package in android_packages()
    ]


# --------------------------------------------------------------------------
# Supabase profile reads (service role, server-side only)
# --------------------------------------------------------------------------


def _supabase_env() -> tuple[str, str]:
    url = str(
        os.environ.get("SUPABASE_URL")
        or os.environ.get("EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL")
        or os.environ.get("SPOTLIGHT_SUPABASE_URL")
        or ""
    ).strip().rstrip("/")
    key = str(
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SPOTLIGHT_SUPABASE_SERVICE_ROLE_KEY")
        or ""
    ).strip()
    return url, key


def _supabase_get_rows(table: str, params: dict[str, str]) -> list[dict[str, Any]]:
    """GET ``/rest/v1/<table>`` with the service-role key. Raises on failure."""
    base, key = _supabase_env()
    if not base or not key:
        raise RuntimeError("supabase_not_configured")
    request = Request(
        f"{base}/rest/v1/{table}?{urlencode(params)}",
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"},
    )
    with urlopen(request, timeout=SUPABASE_TIMEOUT_SECONDS) as response:
        payload = json.loads(response.read().decode("utf-8"))
    return [row for row in payload if isinstance(row, dict)] if isinstance(payload, list) else []


# Tests swap this for a fake.
supabase_get_rows: Callable[[str, dict[str, str]], list[dict[str, Any]]] = _supabase_get_rows

_PROFILE_COLUMNS = "user_id,display_name,avatar_url,handle"
_lock = threading.Lock()
# key -> (expires_at, value)
_profile_cache: dict[str, tuple[float, dict[str, Any] | None]] = {}
_page_cache: dict[str, tuple[float, int, str]] = {}


def clear_caches() -> None:
    with _lock:
        _profile_cache.clear()
        _page_cache.clear()


def normalize_handle(raw: str | None) -> str | None:
    handle = str(raw or "").strip().lstrip("@").lower()
    return handle if HANDLE_RE.match(handle) else None


def _cached_profile_lookup(cache_key: str, column: str, value: str) -> dict[str, Any] | None:
    now = time.monotonic()
    with _lock:
        hit = _profile_cache.get(cache_key)
        if hit and hit[0] > now:
            return hit[1]
    rows = supabase_get_rows(
        "public_profiles",
        {"select": _PROFILE_COLUMNS, column: f"eq.{value}", "limit": "1"},
    )
    profile = rows[0] if rows else None
    with _lock:
        _profile_cache[cache_key] = (now + PROFILE_CACHE_TTL_SECONDS, profile)
    return profile


def profile_for_handle(handle: str) -> dict[str, Any] | None:
    """The public profile row for a (normalized) handle, or None."""
    return _cached_profile_lookup(f"h:{handle}", "handle", handle)


def profile_for_user_id(owner_user_id: str) -> dict[str, Any] | None:
    return _cached_profile_lookup(f"u:{owner_user_id.lower()}", "user_id", owner_user_id.lower())


def public_profile_url(owner_user_id: str | None) -> str | None:
    """``https://<api host>/u/<handle>`` for a user, or None when they have no
    claimed handle, have no public profile (suspended / shadowbanned), or the
    lookup fails. Never raises."""
    owner = str(owner_user_id or "").strip()
    if not USER_ID_RE.match(owner):
        return None
    try:
        profile = profile_for_user_id(owner)
    except Exception:  # noqa: BLE001 - a link is optional; never break the caller
        traceback.print_exc()
        return None
    handle = normalize_handle((profile or {}).get("handle"))
    if not handle:
        return None
    return f"{public_base_url()}{PAGE_PATH_PREFIX}{quote(handle)}"


# --------------------------------------------------------------------------
# Collection data
# --------------------------------------------------------------------------


def _usd_price(service: Any, entry: dict[str, Any]) -> float | None:
    """The served USD unit price, by the same rule Search's PEOPLE cards use
    (stale / untrusted / non-USD prices count as no price)."""
    try:
        return service._public_top_holding_price(entry)  # noqa: SLF001
    except Exception:  # noqa: BLE001
        return None


def _usd_line_value(entry: dict[str, Any]) -> float:
    """What a holding adds to the headline total: the inventory read's own rule
    (market, else mid / low / trend, times quantity; withheld stale/untrusted
    prices are already gone) — but a price in any currency other than USD adds
    nothing, so a yen price can never leak into the total."""
    try:
        quantity = max(0, int(entry.get("quantity") or 0))
    except (TypeError, ValueError):
        return 0.0
    pricing = (entry.get("card") or {}).get("pricing")
    if not quantity or not isinstance(pricing, dict) or pricing.get("priceStatus"):
        return 0.0
    if str(pricing.get("currencyCode") or "USD").strip().upper() != "USD":
        return 0.0
    for key in ("market", "mid", "low", "trend"):
        value = pricing.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return float(value) * quantity
    return 0.0


def _http_url(value: Any) -> str | None:
    text = str(value or "").strip()
    return text if text.startswith("https://") or text.startswith("http://") else None


def _price_label(entry: dict[str, Any]) -> str:
    slab = entry.get("slabContext")
    if isinstance(slab, dict):
        grader = str(slab.get("grader") or "").strip().upper()
        grade = str(slab.get("grade") or "").strip()
        label = " ".join(part for part in (grader, grade) if part)
        return label or "Graded"
    return "Raw"


def _card_view(service: Any, entry: dict[str, Any]) -> dict[str, Any]:
    """Only display fields, picked by name — nothing else from the entry or card
    can reach the page."""
    card = entry.get("card") or {}
    image = (
        _http_url(entry.get("printingImageSmallUrl"))
        or _http_url(card.get("imageSmallURL"))
        or _http_url(card.get("imageLargeURL"))
    )
    try:
        quantity = max(0, int(entry.get("quantity") or 0))
    except (TypeError, ValueError):
        quantity = 0
    return {
        "name": str(card.get("name") or "Card").strip(),
        "setName": str(card.get("setName") or "").strip(),
        "number": str(card.get("number") or "").strip(),
        "image": image,
        "price": _usd_price(service, entry),
        "label": _price_label(entry),
        "quantity": quantity,
    }


def collection_snapshot(service: Any, owner_user_id: str, *, limit: int = TOP_CARD_LIMIT) -> dict[str, Any]:
    """Total value, card count and the top ``limit`` cards for an owner, from
    the same series-free cached inventory compute the in-app public profile
    reads. Hidden collections are already excluded by that read."""
    payload = service.deck_entries_for_owner(
        owner_user_id,
        limit=INVENTORY_PAGE_SIZE,
        offset=0,
        include_inactive=False,
        favorites_only=False,
        compute_day_change=False,
        include_series=False,
        log_surface="public_web_page",
    )
    entries = [entry for entry in payload.get("entries") or [] if isinstance(entry, dict)]
    owned = []
    card_count = 0
    for entry in entries:
        view = _card_view(service, entry)
        if view["quantity"] <= 0:
            continue
        card_count += view["quantity"]
        owned.append(view)
    # Priced cards by value first, then unpriced ones in the owner's order.
    priced = sorted((v for v in owned if v["price"] is not None), key=lambda v: v["price"], reverse=True)
    unpriced = [v for v in owned if v["price"] is None]
    return {
        "totalValue": round(sum(_usd_line_value(entry) for entry in entries), 2),
        "cardCount": card_count,
        "cards": (priced + unpriced)[: max(0, int(limit))],
    }


# --------------------------------------------------------------------------
# HTML
# --------------------------------------------------------------------------


def _usd(amount: float | None) -> str:
    if amount is None:
        return ""
    return f"${amount:,.2f}"


def _esc(value: Any) -> str:
    return html.escape(str(value or ""), quote=True)


_CSS = """
*{box-sizing:border-box;margin:0;padding:0}
body{background:#FFFFFF;color:#1A1A1A;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:720px;margin:0 auto;padding:24px 16px 48px}
.brand{font-weight:800;letter-spacing:.06em;font-size:13px;color:#A54BFA;text-transform:uppercase;text-decoration:none}
.head{display:flex;align-items:center;gap:16px;margin:20px 0 16px}
.avatar{width:72px;height:72px;border-radius:50%;object-fit:cover;background:#F2F2F2;flex:none}
.initials{width:72px;height:72px;border-radius:50%;background:#F7EEFF;color:#7000FF;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:26px;flex:none}
h1{font-size:22px;font-weight:700;line-height:1.2}
.handle{color:#717171;font-size:15px;margin-top:2px}
.stats{display:flex;gap:12px;margin:8px 0 20px}
.stat{flex:1;background:#F7F7F7;border-radius:16px;padding:14px 16px}
.stat b{display:block;font-size:22px;font-weight:700}
.stat span{color:#717171;font-size:12px;text-transform:uppercase;letter-spacing:.05em}
.cta{display:flex;gap:10px;margin-bottom:28px}
.btn{flex:1;text-align:center;padding:14px 12px;border-radius:999px;font-weight:700;font-size:15px;text-decoration:none}
.primary{background:#7000FF;color:#FFFFFF}
.secondary{background:#F7EEFF;color:#7000FF}
h2{font-size:13px;color:#717171;text-transform:uppercase;letter-spacing:.06em;margin-bottom:12px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
@media(min-width:560px){.grid{grid-template-columns:repeat(4,1fr)}}
.card{min-width:0}
.card img,.ph{width:100%;aspect-ratio:63/88;border-radius:8px;object-fit:cover;background:#F2F2F2;display:block}
.name{font-size:13px;font-weight:600;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meta{font-size:11px;color:#717171;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.price{font-size:13px;font-weight:700;margin-top:2px}
.tag{font-size:10px;font-weight:700;color:#7000FF;background:#F7EEFF;border-radius:6px;padding:1px 5px;margin-left:4px;vertical-align:1px}
.empty{color:#717171;padding:24px 0}
.foot{margin-top:36px;color:#A0A0A0;font-size:12px;text-align:center}
.foot a{color:#717171}
"""


def _initials(name: str) -> str:
    parts = [p for p in re.split(r"\s+", name.strip().lstrip("@")) if p]
    return "".join(p[0] for p in parts[:2]).upper() or "E"


def render_collection_page(
    *, profile: dict[str, Any], snapshot: dict[str, Any], page_url: str
) -> str:
    handle = normalize_handle(profile.get("handle")) or ""
    display_name = str(profile.get("display_name") or "").strip() or f"@{handle}"
    avatar = _http_url(profile.get("avatar_url"))
    total = snapshot.get("totalValue")
    count = int(snapshot.get("cardCount") or 0)
    cards = snapshot.get("cards") or []

    title = f"{display_name}'s collection on Ekalight"
    count_text = f"{count:,} card{'' if count == 1 else 's'}"
    description = (
        f"{count_text} worth {_usd(total)}. See @{handle}'s top cards on Ekalight."
        if total
        else f"{count_text}. See @{handle}'s collection on Ekalight."
    )
    og_image = next((c["image"] for c in cards if c.get("image")), None) or avatar
    app_link = f"{APP_SCHEME}://u/{quote(handle)}"

    tiles = []
    for card in cards:
        meta = " · ".join(part for part in (card["setName"], card["number"]) if part)
        image = (
            f'<img src="{_esc(card["image"])}" alt="{_esc(card["name"])}" loading="lazy">'
            if card.get("image")
            else '<div class="ph"></div>'
        )
        price = (
            f'<div class="price">{_esc(_usd(card["price"]))}<span class="tag">{_esc(card["label"])}</span></div>'
            if card.get("price") is not None
            else f'<div class="price"><span class="tag">{_esc(card["label"])}</span></div>'
        )
        tiles.append(
            f'<div class="card">{image}<div class="name">{_esc(card["name"])}</div>'
            f'<div class="meta">{_esc(meta)}</div>{price}</div>'
        )
    grid = (
        f'<div class="grid">{"".join(tiles)}</div>'
        if tiles
        else '<p class="empty">No cards in this collection yet.</p>'
    )
    avatar_html = (
        f'<img class="avatar" src="{_esc(avatar)}" alt="">'
        if avatar
        else f'<div class="initials">{_esc(_initials(display_name))}</div>'
    )
    meta_tags = [
        f'<meta name="description" content="{_esc(description)}">',
        f'<meta name="apple-itunes-app" content="app-id={IOS_APP_STORE_ID}, app-argument={_esc(page_url)}">',
        '<meta property="og:type" content="profile">',
        '<meta property="og:site_name" content="Ekalight">',
        f'<meta property="og:title" content="{_esc(title)}">',
        f'<meta property="og:description" content="{_esc(description)}">',
        f'<meta property="og:url" content="{_esc(page_url)}">',
        f'<meta name="twitter:card" content="{"summary_large_image" if og_image else "summary"}">',
        f'<meta name="twitter:title" content="{_esc(title)}">',
        f'<meta name="twitter:description" content="{_esc(description)}">',
    ]
    if og_image:
        meta_tags.append(f'<meta property="og:image" content="{_esc(og_image)}">')
        meta_tags.append(f'<meta name="twitter:image" content="{_esc(og_image)}">')

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{_esc(title)}</title>
<link rel="canonical" href="{_esc(page_url)}">
{chr(10).join(meta_tags)}
<style>{_CSS}</style>
</head>
<body>
<main class="wrap">
<a class="brand" href="{_esc(APP_STORE_URL)}">Ekalight</a>
<div class="head">{avatar_html}<div><h1>{_esc(display_name)}</h1><div class="handle">@{_esc(handle)}</div></div></div>
<div class="stats">
<div class="stat"><b>{_esc(_usd(total) if total is not None else "—")}</b><span>Collection value</span></div>
<div class="stat"><b>{count:,}</b><span>Cards</span></div>
</div>
<div class="cta">
<a class="btn primary" href="{_esc(app_link)}">Open in Ekalight</a>
<a class="btn secondary" href="{_esc(APP_STORE_URL)}">Get the app</a>
</div>
<h2>Top cards</h2>
{grid}
<p class="foot">Prices in USD, updated daily. <a href="{_esc(PLAY_STORE_URL)}">Get Ekalight on Android</a></p>
</main>
</body>
</html>
"""


def render_not_found_page() -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Collector not found · Ekalight</title>
<style>{_CSS}</style>
</head>
<body>
<main class="wrap">
<a class="brand" href="{_esc(APP_STORE_URL)}">Ekalight</a>
<h1 style="margin:28px 0 8px">Collector not found</h1>
<p class="empty" style="padding:0 0 24px">This link doesn't match anyone on Ekalight. The handle may have changed.</p>
<div class="cta"><a class="btn primary" href="{_esc(APP_STORE_URL)}">Get the app</a></div>
</main>
</body>
</html>
"""


# --------------------------------------------------------------------------
# Page assembly + cache
# --------------------------------------------------------------------------


def page_for_handle(service: Any, raw_handle: str) -> tuple[int, str]:
    """``(status, html)`` for ``/u/<raw_handle>``, cached ~5 minutes."""
    handle = normalize_handle(raw_handle)
    if not handle:
        return 404, render_not_found_page()
    now = time.monotonic()
    with _lock:
        hit = _page_cache.get(handle)
        if hit and hit[0] > now:
            return hit[1], hit[2]
    profile = profile_for_handle(handle)
    owner = str((profile or {}).get("user_id") or "").strip()
    if not profile or not USER_ID_RE.match(owner):
        status, body, ttl = 404, render_not_found_page(), NOT_FOUND_CACHE_TTL_SECONDS
    else:
        snapshot = collection_snapshot(service, owner)
        page_url = f"{public_base_url()}{PAGE_PATH_PREFIX}{quote(handle)}"
        status, body, ttl = 200, render_collection_page(profile=profile, snapshot=snapshot, page_url=page_url), PAGE_CACHE_TTL_SECONDS
    with _lock:
        _page_cache[handle] = (now + ttl, status, body)
    return status, body


def _send(handler: Any, status: int, content_type: str, body: bytes, *, cache_seconds: int, head: bool) -> None:
    handler.send_response(status)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", f"public, max-age={cache_seconds}")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    if head:
        return
    try:
        handler.wfile.write(body)
    except (BrokenPipeError, ConnectionResetError):
        handler._http_client_disconnected = True  # noqa: SLF001


def handle_http(handler: Any, method: str, parsed: Any) -> bool:
    """Routes ``/u/<handle>``, the AASA and assetlinks. True = handled.

    Unauthenticated by design (a browser has no token) and read-only."""
    if method not in ("GET", "HEAD"):
        return False
    path = parsed.path
    head = method == "HEAD"

    if path in AASA_PATHS:
        body = json.dumps(apple_app_site_association(), separators=(",", ":")).encode("utf-8")
        _send(handler, 200, "application/json", body, cache_seconds=3600, head=head)
        return True

    if path == ASSETLINKS_PATH:
        links = asset_links()
        if links is None:
            _send(handler, 404, "application/json", b'{"error":"Not found"}', cache_seconds=300, head=head)
        else:
            body = json.dumps(links, separators=(",", ":")).encode("utf-8")
            _send(handler, 200, "application/json", body, cache_seconds=3600, head=head)
        return True

    if not path.startswith(PAGE_PATH_PREFIX):
        return False
    slug = path[len(PAGE_PATH_PREFIX) :].strip("/")
    if "/" in slug:
        # /u/<handle>/followers etc. are app-only routes; the web has the page itself.
        slug = slug.split("/", 1)[0]
    try:
        status, page = page_for_handle(handler.service, slug)
    except Exception:  # noqa: BLE001 - a broken page must not 500 the share link
        traceback.print_exc()
        status = 503
        page = render_not_found_page().replace(
            "Collector not found", "Temporarily unavailable"
        ).replace(
            "This link doesn't match anyone on Ekalight. The handle may have changed.",
            "We couldn't load this collection right now. Try again in a minute.",
        )
    _send(
        handler,
        status,
        "text/html; charset=utf-8",
        page.encode("utf-8"),
        cache_seconds=300 if status == 200 else 60,
        head=head,
    )
    return True
