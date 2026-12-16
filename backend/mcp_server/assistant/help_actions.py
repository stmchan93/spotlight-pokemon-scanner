"""Button answers (owner 2026-12-15): selling help, camera permission, sharing the collection.

Real prod questions got a flat refusal or generic advice. Each tool here answers with a
message action the app renders as a button (docs/ai-chat-contracts-2026-11-17.md,
"2026-12-15" section). None of them writes anything.

- sell_my_cards ("where/how do I sell my cards"): up to 3 of the user's cards with a
  suggested list price each, plus one `copy_listing` action per card (title, description,
  price, marketplace link built like the app's marketplace-urls.ts via marketplace_links).
- camera_settings_help ("it won't let me take a picture"): one `open_settings` action.
- share_collection_link ("share my collection"): the user's public profile link
  https://<api host>/u/<handle> as a `share_link` action; no handle = set one in Edit Profile.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
from typing import Any, Callable
from urllib.parse import quote
from urllib.request import Request, urlopen

from mcp_server import marketplace_links

logger = logging.getLogger("ekalight.assistant")

SELL_TOOL = "sell_my_cards"
CAMERA_TOOL = "camera_settings_help"
SHARE_TOOL = "share_collection_link"
TOOLS = (SELL_TOOL, CAMERA_TOOL, SHARE_TOOL)

COPY_LISTING = "copy_listing"
LINK_ACTIONS_CAPABILITY = "link_actions"
OPEN_SETTINGS = "open_settings"
SHARE_LINK = "share_link"

MAX_LISTINGS = 3
# Pages of get_my_collection read to find the holdings the model named (100 per page).
MAX_HOLDING_PAGES = 10
PRODUCTION_API_HOST = "api.ekalight.com"
STAGING_API_HOST = "staging-api.ekalight.com"
HANDLE_TIMEOUT_SECONDS = 3.0

CONDITION_NAMES = {"NM": "Near Mint", "LP": "Lightly Played", "MP": "Moderately Played", "HP": "Heavily Played",
                   "DMG": "Damaged"}

TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": SELL_TOOL,
        "description": (
            "\"Where/how do I sell my cards\", \"how should I list this\", \"what should I ask for it\": suggested "
            "list prices + a ready-to-copy listing per card. holding_ids = the holdings the user named (from "
            "get_card my_holdings or get_my_collection); card_ids = a named card they don't hold yet (e.g. "
            f"scanned); both empty = their top raw cards by price. At most {MAX_LISTINGS}. The app shows a Copy "
            "listing button with a marketplace link under each card."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "holding_ids": {"type": "array", "items": {"type": "string"}},
                "card_ids": {"type": "array", "items": {"type": "string"}},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": CAMERA_TOOL,
        "description": (
            "The camera won't open, won't take a picture, or scanning shows a black screen / permission message: "
            "the app shows an Open Settings button so the user can turn camera access on."
        ),
        "input_schema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": SHARE_TOOL,
        "description": (
            "\"Share my collection\", \"send someone a link to my cards\", \"how can I share my account/profile\": "
            "returns the user's public profile link (it shows their collection) and the app shows a Share button. "
            "has_handle=false: tell them to set a handle in Edit Profile first."
        ),
        "input_schema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
]


# --- environment ---------------------------------------------------------------------


def api_host(environment: str | None = None) -> str:
    """The public API host for this box, read like analytics.py (ASSISTANT_ANALYTICS_ENV)."""
    env = (environment if environment is not None else os.environ.get("ASSISTANT_ANALYTICS_ENV") or "").strip().lower()
    return PRODUCTION_API_HOST if env == "production" else STAGING_API_HOST


def profile_url(handle: str, environment: str | None = None) -> str:
    return f"https://{api_host(environment)}/u/{quote(handle.strip().lstrip('@'), safe='')}"


def _supabase_env() -> tuple[str, str]:
    url = str(
        os.environ.get("SUPABASE_URL")
        or os.environ.get("EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL")
        or os.environ.get("SPOTLIGHT_SUPABASE_URL")
        or ""
    ).strip().rstrip("/")
    key = str(
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SPOTLIGHT_SUPABASE_SERVICE_ROLE_KEY") or ""
    ).strip()
    return url, key


class HandleUnavailable(RuntimeError):
    """The handle couldn't be read (no Supabase config, network error)."""


def fetch_handle(user_id: str) -> str | None:
    """The user's @handle from Supabase user_profiles (service role, PostgREST); None = no handle.
    Raises HandleUnavailable when the lookup itself can't run."""
    url, key = _supabase_env()
    if not url or not key:
        raise HandleUnavailable("supabase_not_configured")
    request = Request(
        f"{url}/rest/v1/user_profiles?select=handle&user_id=eq.{quote(user_id, safe='')}&limit=1",
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"},
    )
    try:
        with urlopen(request, timeout=HANDLE_TIMEOUT_SECONDS) as response:  # noqa: S310 - fixed https base
            rows = json.loads(response.read() or b"[]")
    except (OSError, ValueError) as error:
        raise HandleUnavailable(str(error)) from error
    if isinstance(rows, list) and rows and isinstance(rows[0], dict):
        handle = str(rows[0].get("handle") or "").strip()
        return handle or None
    return None


# --- actions ---------------------------------------------------------------------------


def _action_id(kind: str, *parts: Any) -> str:
    return "act_" + hashlib.sha256(json.dumps([kind, *parts], default=str).encode()).hexdigest()[:24]


def open_settings_action() -> dict[str, Any]:
    return {"id": _action_id(OPEN_SETTINGS), "type": OPEN_SETTINGS, "state": "ready", "label": "Open Settings",
            "summary": "Open Settings"}


def share_link_action(url: str) -> dict[str, Any]:
    return {"id": _action_id(SHARE_LINK, url), "type": SHARE_LINK, "state": "ready", "url": url, "label": "Share",
            "summary": "Share your collection"}


def listing_title(item: dict[str, Any]) -> str:
    """"<Name> <Set> <Number> <Condition or PSA 10>"."""
    if item.get("grader"):
        grade = f"{item['grader']} {item.get('grade') or ''}".strip()
    else:
        grade = CONDITION_NAMES.get(str(item.get("condition") or "NM"), "Near Mint")
    parts = [item.get("name"), item.get("set"), item.get("number"), grade]
    return " ".join(str(part).strip() for part in parts if part and str(part).strip())


def listing_description(item: dict[str, Any]) -> str:
    where = " ".join(p for p in (str(item.get("set") or "").strip(),
                                 f"#{item['number']}" if item.get("number") else "") if p)
    lines = [f"{item.get('name')}" + (f" from {where}" if where else "") + "."]
    if item.get("grader"):
        lines.append(f"Graded {item['grader']} {item.get('grade') or ''}".rstrip() + ", in the slab.")
    else:
        condition = CONDITION_NAMES.get(str(item.get("condition") or "NM"), "Near Mint")
        printing = f", {item['variant']}" if item.get("variant") else ""
        lines.append(f"Raw (ungraded), {condition}{printing}.")
    if str(item.get("language") or "").lower() == "japanese":
        lines.append("Japanese card.")
    return "\n".join(lines[:3])


def marketplace_url(item: dict[str, Any], *, game: str | None) -> str | None:
    """Graded: eBay sold search (the app's graded link). Raw: the TCGplayer product page when the
    product id is known, else TCGplayer search (the app's buildTcgPlayerCardUrl)."""
    name, set_name, number = str(item.get("name") or ""), str(item.get("set") or ""), str(item.get("number") or "")
    if item.get("grader"):
        return marketplace_links.ebay_search_url(
            name=name, set_name=set_name, card_number=number, grader=str(item["grader"]),
            grade=str(item.get("grade") or ""), language=item.get("language"), game=game,
            epn_custom_id="assistant_copy_listing",
        )
    condition = CONDITION_NAMES.get(str(item.get("condition") or "NM"))
    product_id = (
        str(item.get("tcgplayer_id") or "").strip()
        or marketplace_links.tcgplayer_product_id_from_card_id(str(item.get("card_id") or ""))
    )
    if product_id:
        return marketplace_links.tcgplayer_product_url(product_id, condition=condition)
    return marketplace_links.tcgplayer_search_url(
        name=name, set_name=set_name, card_number=number, condition=condition, printing=item.get("variant"), game=game,
    )


def copy_listing_action(item: dict[str, Any], *, game: str | None) -> dict[str, Any]:
    title = listing_title(item)
    price = item.get("price_usd")
    return {
        "id": _action_id(COPY_LISTING, item.get("holding_id") or item.get("card_id"), title),
        "type": COPY_LISTING,
        "state": "ready",
        "card_id": str(item.get("card_id") or ""),
        "title": title,
        "description": listing_description(item),
        "price_usd": round(float(price), 2) if isinstance(price, (int, float)) else None,
        "marketplace_url": marketplace_url(item, game=game),
        "summary": f"Copy listing · {title}",
    }


# --- tool runs (called by AssistantToolbox.run inside the owner's identity) -----------------


def _card_games(conn: Any, card_ids: list[str]) -> dict[str, tuple[str | None, str | None]]:
    if not card_ids:
        return {}
    marks = ",".join("?" * len(card_ids))
    rows = conn.execute(f"SELECT id, game, language FROM cards WHERE id IN ({marks})", card_ids).fetchall()  # noqa: S608
    return {str(row["id"]): (row["game"], row["language"]) for row in rows}


def _owned_items(box: Any, owner_user_id: str, holding_ids: list[str]) -> tuple[list[dict[str, Any]], list[str]]:
    """The named holdings (priced like get_my_collection), or the top raw cards by price."""
    tools = box.tools
    if not holding_ids:
        result = tools.get_my_collection(owner_user_id, sort="price_desc", holding_type="raw", limit=MAX_LISTINGS * 3)
        items = [item for item in result.get("items") or [] if isinstance(item.get("price_usd"), (int, float))]
        return items[:MAX_LISTINGS], []
    wanted = list(dict.fromkeys(holding_ids))[:MAX_LISTINGS]
    found: dict[str, dict[str, Any]] = {}
    cursor = None
    for _ in range(MAX_HOLDING_PAGES):
        page = tools.get_my_collection(owner_user_id, sort="price_desc", limit=100, cursor=cursor)
        for item in page.get("items") or []:
            if str(item.get("holding_id")) in wanted:
                found[str(item["holding_id"])] = item
        cursor = page.get("next_cursor")
        if len(found) == len(wanted) or not cursor:
            break
    missing = [holding_id for holding_id in wanted if holding_id not in found]
    return [found[holding_id] for holding_id in wanted if holding_id in found], missing


def sell_my_cards(
    box: Any, args: dict[str, Any], owner_user_id: str, outcome_type: Callable[..., Any], *, buttons: bool = False,
) -> Any:
    holding_ids = [str(value).strip() for value in args.get("holding_ids") or [] if str(value or "").strip()]
    card_ids = [str(value).strip() for value in args.get("card_ids") or [] if str(value or "").strip()]
    items, missing = ([], []) if card_ids and not holding_ids else _owned_items(box, owner_user_id, holding_ids)
    for card_id in list(dict.fromkeys(card_ids))[: max(0, MAX_LISTINGS - len(items))]:
        tiles = box._card_tile(card_id)
        if tiles:
            tile = tiles[0]
            items.append({"card_id": tile["card_id"], "name": tile.get("name"), "set": tile.get("set"),
                          "number": tile.get("number"), "language": tile.get("language"), "condition": "NM",
                          "price_usd": tile.get("price_usd"), "tcgplayer_id": tile.get("tcgplayer_id")})
        else:
            missing.append(card_id)
    if not items:
        error = ("None of those holdings are in the user's collection (holding_id from get_my_collection)."
                 if holding_ids or card_ids else "The user has no priced raw cards to list.")
        return outcome_type({"listings": [], "error": error}, is_error=bool(holding_ids or card_ids))
    games = _card_games(box.conn, [str(item["card_id"]) for item in items])
    actions, listings = [], []
    for item in items:
        game, language = games.get(str(item["card_id"]), (None, None))
        item = {**item, "language": item.get("language") or language}
        action = copy_listing_action(item, game=game)
        actions.append(action)
        listings.append({
            "card_id": item["card_id"], "name": item.get("name"), "title": action["title"],
            "suggested_price_usd": action["price_usd"],
            "listing_text": f"{action['title']}" + (f" - ${action['price_usd']:,.2f}" if action["price_usd"] else ""),
            "marketplace_url": action.get("marketplace_url"),
            "graded": bool(item.get("grader")),
            "where_online": "eBay" if item.get("grader") else "TCGplayer",
        })
    content: dict[str, Any] = {
        "listings": listings,
        "note": (
            "One short line per card: **name** and its suggested list price (suggested_price_usd; none = say "
            "there's no recent price). Then ONE line on the trade-off: a local card shop or card show is the "
            "fastest (expect an offer under market), selling online (TCGplayer for raw, eBay for graded) usually "
            "gets more after fees. " + (
                "The app shows a Copy listing button and an Open marketplace link under each card. "
                if buttons else
                "There are NO buttons: give each card's listing_text on its own line so they can copy it "
                "(press and hold the message to copy), and tell them where to post it: search the card on "
                "TCGplayer (raw) or eBay (graded) and paste it into a new listing. Don't paste raw URLs. "
            ) + "Never say you can't help with selling."
        ),
    }
    if missing:
        content["not_found"] = missing
    cards = box._card_tiles([str(item["card_id"]) for item in items])
    if not buttons:
        return outcome_type(content, cards=cards)
    return outcome_type(content, cards=cards, action=actions[0], more_actions=actions[1:])


def camera_settings_help(outcome_type: Callable[..., Any], *, buttons: bool = False) -> Any:
    if not buttons:
        return outcome_type({
            "note": (
                "Answer in 2-3 short sentences with numbered steps, no button: camera access is probably off for "
                "Ekalight. 1. Open the phone's Settings app. 2. Scroll down and tap Ekalight (Android: Apps → "
                "Ekalight → Permissions). 3. Turn on Camera, then come back and scan."
            ),
        })
    return outcome_type(
        {
            "note": (
                "Answer in 1-2 sentences: camera access is probably off for Ekalight; tap Open Settings below, turn "
                "on Camera, then come back and scan. The app shows the Open Settings button."
            ),
        },
        action=open_settings_action(),
    )


def _public_page_handle(user_id: str) -> str | None:
    """The handle the public page at /u/<handle> serves (public_profiles: a suspended or
    shadowbanned user has no row there, so chat never hands out a link that 404s)."""
    import public_collection_page

    try:
        profile = public_collection_page.profile_for_user_id(user_id)
    except Exception as error:  # noqa: BLE001 - an optional link; say so instead
        raise HandleUnavailable(type(error).__name__) from error
    return public_collection_page.normalize_handle((profile or {}).get("handle"))


def _public_page_url(handle: str) -> str:
    import public_collection_page

    return f"{public_collection_page.public_base_url()}{public_collection_page.PAGE_PATH_PREFIX}{quote(handle)}"


def share_collection_link(
    owner_user_id: str,
    outcome_type: Callable[..., Any],
    *,
    lookup: Callable[[str], str | None] | None = None,
    buttons: bool = False,
) -> Any:
    try:
        handle = (lookup or _public_page_handle)(owner_user_id)
    except HandleUnavailable as error:
        logger.warning("assistant share link: handle lookup unavailable (%s)", error)
        return outcome_type({
            "has_handle": None,
            "note": (
                "The profile link couldn't be loaded right now. Say to try again in a minute; they need a handle "
                "(Profile → Edit Profile) for a link."
            ),
        })
    if not handle:
        return outcome_type({
            "has_handle": False,
            "note": "Say they need a handle first: Profile → Edit Profile → pick a handle; then ask again for the link.",
        })
    url = _public_page_url(handle) if lookup is None else profile_url(handle)
    if not buttons:
        return outcome_type({
            "has_handle": True,
            "url": url,
            "note": (
                f"No Share button here: put the link ({url}) on its own line and say to press and hold this message "
                "to copy it, then paste it anywhere (text, DM, Discord). Anyone with it sees their collection in a "
                "browser."
            ),
        })
    return outcome_type(
        {
            "has_handle": True,
            "url": url,
            "note": (
                f"Give the link ({url}) in one sentence: anyone with it sees their public profile and collection; "
                "opening it on a phone with Ekalight opens the app. The app shows a Share button."
            ),
        },
        action=share_link_action(url),
    )
