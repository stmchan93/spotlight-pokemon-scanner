"""Tools the assistant model sees: the CollectionTools reads (owner = the
request user, DB-only), the collection writes that run in the turn (moves, new
collections, holding edits: collection_moves.py; the button answers in
help_actions.py), and the bulk add/remove tools (bulk_actions.py): adds write in
the turn, removals wait for the user's "okay". add_to_collection_now / propose_add_to_collection /
propose_watch_card / propose_remove_holding are no longer offered to the model but
still run (older replays, tests) and back the older-app fallback.

Strict mode: the API caps strict schemas at 24 optional parameters per request,
and the seven filter tools alone carry ~140 (CardFilter x 7), so those seven are
sent non-strict and validated server-side by normalize_card_filter; every other
tool (incl. all propose_* writes) is strict.
"""

from __future__ import annotations

import logging
import re
import sqlite3
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any

import collection_grading
import grading_analysis
import grading_daily_caps
import photo_printing
import price_quality
import pro_entitlements
from catalog_tools import (
    SUPPORTED_GAMES,
    _raw_contexts_payload,
    _table_columns,
    _table_exists,
    card_by_id,
    game_display_name,
    price_snapshot_row,
)
from fx_rates import ensure_fx_rate_snapshot

from mcp_server.filters import ToolInputError, uses_art_filters
from mcp_server.policy import USER_POLICY
from mcp_server.write_tools import CollectionWriteTools
from mcp_server.assistant.direct_add import (
    ADD_NOW_TOOL,
    DirectAdder,
    TurnWrites,
    UndoUnavailable,
    action_id_for,
    condition_stated,
    expires_at,
    grade_stated,
    request_key,
    resolve_variant,
)
from mcp_server.assistant.store import new_id
from mcp_server.assistant import bulk_actions, collection_moves, followups, help_actions, mover_pages, tray_actions
from mcp_server.assistant.finish import with_finish
from photo_printing import spoken_printing
from mcp_server.assistant.verdicts import VerdictTools, deal_card, grading_card, trade_card
from mcp_server.tools import (
    DECK_CONDITION_CODES,
    GAME_FILTER_NOTE,
    INCLUDE_ENERGY_TRAINERS_NOTE,
    GRADING_UPSIDE_DESCRIPTION,
    MARKET_TRENDS_DESCRIPTION,
    MOVERS_DESCRIPTION,
    NEW_HIGHS_DESCRIPTION,
    PRICE_LOWS_DESCRIPTION,
    PRICE_RANK_NOTE,
    PRODUCT_FILTER_NOTE,
    TOP_GRADED_DESCRIPTION,
    WATCHLIST_DESCRIPTION,
    is_japanese_card,
    CollectionTools,
    printing_name,
)
from request_auth import RequestIdentity
from set_spotlight import _fallback_logo_url as scrydex_logo_fallback

logger = logging.getLogger("ekalight.assistant")

CONDITIONS = ("NM", "LP", "MP", "HP", "DMG")
MAX_CARDS = 12
# Ref bookkeeping that never reaches the app: where an earlier-thread ref came from and the
# price its old tile showed (engine._history_ref).
TILE_INTERNAL_KEYS = frozenset({"via", "shown_price_usd"})
MAX_THREAD_MEMORY_LINES = 12
THREAD_MEMORY_HEADER = (
    "Cards from earlier in this conversation (most recent first). When the user refers to one of these "
    '("that Lucario", "the Torchic", "my card from before"), use its card_id: don\'t search again or ask '
    "which printing:"
)
THREAD_MEMORY_VIA = {"photo": " · photo the user attached", "scan": " · from the user's scan tray",
                     "picked": " · the user picked it from your choices",
                     "page": " · the card page the user opened this chat from"}
MAX_CHARTS = 2
MAX_CHART_POINTS = 90
MAX_QUANTITY = 999
MAX_LABEL_CHARS = 40
MAX_WATCHLIST_TILES = 8
MAX_SPARKLINE_POINTS = 30
# A multi-card price answer: every listed card (up to this many) gets a row sparkline.
MAX_LIST_SPARKLINES = 5
LIST_SPARKLINE_DEFAULT_RANGE = "90d"
MAX_GRADING_CANDIDATES = 3


def _swap(text: str, old: str, new: str) -> str:
    if old not in text:
        raise AssertionError(f"shared tool description changed: {old!r}")
    return text.replace(old, new)


# Owner 2026-11-20: the chat never reveals history coverage; compact.py sends window_label instead.
WINDOW_LABEL_NOTE = (
    "window_label is the phrase to use for the window ('past year' when the card's history covers it, "
    "else 'recently': then never name the window)."
)
ASSISTANT_PRICE_LOWS_DESCRIPTION = _swap(
    PRICE_LOWS_DESCRIPTION,
    "days_covered (history actually available; under a year means the '1y low' covers only that span).",
    "window_label. " + WINDOW_LABEL_NOTE,
)
ASSISTANT_NEW_HIGHS_DESCRIPTION = _swap(
    NEW_HIGHS_DESCRIPTION,
    "days_covered (history actually available; under the window means the high covers only that span).",
    "window_label. " + WINDOW_LABEL_NOTE,
)
ASSISTANT_MOVERS_DESCRIPTION = _swap(
    MOVERS_DESCRIPTION,
    "change_pct, days_covered and covers_full_window (false = history starts after the window start: say how much it covers).",
    "change_pct and window_label. " + WINDOW_LABEL_NOTE,
)
# Market/movers tool window -> get_price_history range to fetch (history has no 7d range).
SPARKLINE_RANGES = {"7d": "30d", "30d": "30d", "90d": "90d", "1y": "1y"}
MOVER_SPARKLINE_RANGES = SPARKLINE_RANGES
SPARKLINE_TOOLS = frozenset({"find_price_lows", "find_new_highs", "find_movers", "get_market_trends"})
# Tile caption ranges, longest first; a sparkline is labelled only with a range its series covers.
SPARKLINE_LABEL_DAYS = {"1y": 365, "90d": 90, "30d": 30, "7d": 7}
SPARKLINE_SLACK_DAYS = 7
# Fields the model never needs (tiles carry them); dropping them saves tokens.
MODEL_HIDDEN_KEYS = frozenset({"image_small_url", "app_url", "tcgplayer_id", "buy_links"})
# Per-call ceilings for the model (the MCP tools allow more).
MODEL_LIMITS = {
    "search_cards": 20,
    "find_missing": MAX_CARDS,  # the app shows at most MAX_CARDS tiles; the model sees no more (L026)
    "find_price_lows": 20,
    "find_new_highs": 20,
    "find_movers": 10,
    "get_my_collection": 50,
    "get_my_watchlist": 50,
    "find_top_graded": 20,
}
FILTER_TOOLS = (
    "search_cards", "get_my_collection", "find_missing", "find_price_lows", "find_new_highs", "find_top_graded",
    "find_movers",
)

_FILTER_SCHEMA: dict[str, Any] = {
    "type": "object",
    "description": (
        "All fields optional; combined with AND. Give at least one of text/set/artist/rarity_bucket/game "
        "or an art filter (a price sort may use just {game}). Art filters (scene, mood, activity, art_text, ...) "
        "work for every game via filter.game."
    ),
    "properties": {
        "text": {"type": "string", "description": "Card name search (case-insensitive), optionally with set or number, e.g. 'charizard ex'."},
        "set": {"type": "string", "description": "Set name or code, e.g. 'Evolving Skies'."},
        "artist": {"type": "string", "description": "Illustrator name."},
        "language": {"type": "string", "enum": ["English", "Japanese", "any"]},
        "game": {
            "type": "string",
            "enum": [*SUPPORTED_GAMES, "any"],
            "description": "TCG; default pokemon. One Piece = onepiece, Disney Lorcana = lorcana. Never put a game name in text.",
        },
        "product": {
            "type": "string",
            "enum": ["any", "single", "sealed"],
            "description": "single whenever the user says card/cards (sealed is removed before ranking); sealed for booster boxes, ETBs, bundles, tins; any (default) only for other wording.",
        },
        "rarity_bucket": {
            "type": "array",
            "items": {"type": "string", "enum": ["sir", "illustration", "ultra", "secret", "shiny", "promo", "standard", "other"]},
        },
        "price_min_usd": {"type": "number"},
        "price_max_usd": {"type": "number"},
        "pokemon": {"type": "array", "items": {"type": "string"}, "description": "Pokémon shown in the artwork (art search, incl. cameos); for card names use text. Pokémon only."},
        "pokemon_role": {"type": "string", "enum": ["any", "main", "background_or_cameo"]},
        "character": {"type": "array", "items": {"type": "string"}, "description": "One Piece / Lorcana / Gundam / Riftbound characters shown in the artwork, e.g. ['Luffy'] (set game too). Not for Pokémon."},
        "character_role": {"type": "string", "enum": ["any", "main", "background_or_cameo"]},
        "scene": {"type": "array", "items": {"type": "string"}, "description": "Art facet; values from list_facets."},
        "weather_time": {"type": "array", "items": {"type": "string"}, "description": "Art facet; values from list_facets."},
        "activity": {"type": "array", "items": {"type": "string"}, "description": "Art facet; values from list_facets."},
        "objects": {"type": "array", "items": {"type": "string"}, "description": "Art facet; values from list_facets."},
        "generation": {"type": "array", "items": {"type": "integer"}, "description": "Generation of the main Pokémon in the art (Kanto = 1 ... Paldea = 9). Pokémon only."},
        "art_text": {"type": "string", "description": "Short visual phrase matched against each artwork's description, for details no art facet covers, e.g. 'green leaf', 'rainbow'. All words must appear."},
        "mood": {"type": "array", "items": {"type": "string"}, "description": "Art facet; values from list_facets."},
        "art_style": {"type": "array", "items": {"type": "string"}, "description": "Art facet; values from list_facets."},
        "palette": {"type": "array", "items": {"type": "string"}, "description": "Art facet; values from list_facets."},
        "theme": {"type": "string", "description": "Curated theme id from list_facets.themes."},
        "shiny_in_art": {"type": "boolean", "description": "true = a shiny-colored Pokémon appears in the art besides the main subject (background, cameo, plush). Shiny main Pokémon = rarity_bucket shiny. Pokémon only."},
        "multiple_forms": {"type": "boolean", "description": "true = the art shows one Pokémon species in different forms (regional, Mega, male/female, shiny + normal). Pokémon only."},
        "pose": {"type": "array", "items": {"type": "string", "enum": ["hands_raised"]}, "description": "Pose of a Pokémon (or other games' character) in the art. hands_raised = both hands/arms/claws raised or reaching toward the viewer (\"nu-metal hands\"); not one raised hand."},
    },
    "additionalProperties": False,
}


def _obj(properties: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required, "additionalProperties": False}


# Deal/trade card items. These tools are non-strict (the strict budget is spent); verdicts.py validates.
TRADE_ITEM_SCHEMA = _obj(
    {
        "card_id": {"type": ["string", "null"], "description": "Scanned or searched card id."},
        "name": {"type": ["string", "null"], "description": "Card name (+ set/number) when there is no id."},
        "quantity": {"type": ["integer", "null"]},
        "condition": {"type": ["string", "null"], "description": "NM, LP, MP, HP or DMG; null = NM assumed."},
        "grader": {"type": ["string", "null"]},
        "grade": {"type": ["string", "null"]},
        "variant": {"type": ["string", "null"], "description": "Printing, e.g. 'Reverse Holofoil'."},
    },
    ["card_id", "name", "quantity", "condition", "grader", "grade", "variant"],
)
DEAL_ITEM_SCHEMA = _obj(
    {
        **TRADE_ITEM_SCHEMA["properties"],
        "asking_price_usd": {"type": ["number", "null"], "description": "This card's own price (each), if given."},
    },
    [*TRADE_ITEM_SCHEMA["required"], "asking_price_usd"],
)
VERDICT_TOOLS = ("check_deal", "compare_trade")
# What convert_currency offers. Never JPY (owner: never show yen).
CHAT_CURRENCIES = {"GBP": "£", "EUR": "€", "CAD": "CA$", "AUD": "A$"}
COLLECTION_ACTION_TOOLS = ("propose_remove_holding", *collection_moves.TOOLS)
MAX_CREATE_MOVES = 20


TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": "search_cards",
        "description": (
            "Search Ekalight's card catalog. owned='owned'/'not_owned' limits to cards the user does or does "
            "not own. Prices are USD from Ekalight's stored daily market data. "
            + GAME_FILTER_NOTE + " " + PRODUCT_FILTER_NOTE + " " + PRICE_RANK_NOTE
            + " For 'most expensive cards' (any game) use product='single' with sort=price_desc for the raw "
            "leader AND call find_top_graded for the graded leader. If resolved_owned_card_id is set, use it: it is "
            "the one matching printing the user owns."
        ),
        "input_schema": _obj(
            {
                "filter": _FILTER_SCHEMA,
                "owned": {"type": "string", "enum": ["any", "owned", "not_owned"]},
                "sort": {"type": "string", "enum": ["relevance", "price_asc", "price_desc", "newest"]},
                "limit": {"type": "integer", "description": "1-20, default 10."},
                "cursor": {"type": "string", "description": "next_cursor from the previous call."},
            },
            ["filter"],
        ),
    },
    {
        "name": "get_my_collection",
        "description": (
            "The user's own holdings (use only for questions about their collection) with holding_id, quantity, "
            "condition/grade, printing (variant), price_usd (one copy) and value_usd (price_usd x quantity). "
            "sort: 'price_desc' (per-copy price) for 'most valuable cards'/'priciest card I own'/'most valuable "
            "slab'; 'value_desc' (holding total) for 'top holdings' and what the collection is worth. "
            "holding_type='graded' = slabs only, 'raw' = ungraded only. total_value_usd covers all matching "
            "holdings, not just this page. top_by_unit_price is the single most valuable copy (answer 'my most "
            "valuable card/slab' from it, with grader/grade and price_usd); top_by_total_value is the largest "
            "holding (value_usd). holding_type defaults to 'any' (raw and graded rank together, each copy at "
            "its own price: a slab at its grader/grade price). Every visible collection is included unless "
            "collection_id names one (hidden collections are excluded unless named); each item has its "
            "collection, and collections_note is set when the holdings span more than one."
        ),
        "input_schema": _obj(
            {
                "filter": _FILTER_SCHEMA,
                "collection_id": {"type": "string"},
                "sort": {"type": "string", "enum": ["value_desc", "price_desc", "gain_desc", "added_desc"]},
                "holding_type": {"type": "string", "enum": ["any", "raw", "graded"]},
                "limit": {"type": "integer", "description": "1-50, default 25."},
                "cursor": {"type": "string"},
            },
            [],
        ),
    },
    {
        "name": "find_missing",
        "description": (
            "Cards matching the filter that the user does not own. sort: 'value_desc' (default here: "
            "highest-value first, for 'what am I missing', chase cards, set completion) or 'price_asc' "
            "(cheapest first: only for budget/cheap questions; budget_usd implies it). If total_is_lower_bound "
            "is true, counts are minimums: say 'at least N'. cheapest_completion_usd is set only when every "
            "missing card is priced; otherwise priced_subtotal_usd covers priced_count of missing_count cards "
            "(say e.g. '$X for Y of N missing cards'), never call it the full cost. 'Cards under $X' is "
            "filter.price_max_usd (then missing_count counts only those); budget_usd is a total amount to spend "
            "(cheapest-first fill): missing_count stays every missing card and matching_count is how many fit "
            "the budget. missing lists the first `shown` cards, the ones the app shows: say 'here are <shown>', "
            "never a bigger number. A set name resolves to one set, English unless filter.language says "
            "otherwise (set_resolved). " + GAME_FILTER_NOTE
        ),
        "input_schema": _obj(
            {
                "filter": _FILTER_SCHEMA,
                "collection_id": {"type": "string"},
                "budget_usd": {"type": "number", "description": "Total to spend, not a per-card cap."},
                "sort": {"type": "string", "enum": ["value_desc", "price_asc"]},
                "limit": {"type": "integer", "description": f"1-{MAX_CARDS}, default 10."},
            },
            ["filter"],
        ),
    },
    {
        "name": "list_facets",
        "description": "Valid values for the art filters (scene, mood, palette, ...) and curated themes.",
        "input_schema": _obj({}, []),
        "strict": True,
    },
    {
        "name": "get_card",
        "description": (
            "One card: details, USD price, art tags, similar card ids, language_pair (the card_id of its linked "
            "Japanese/English counterpart: use it for 'is there a Japanese/English version' questions, then "
            "get_card on that id for its price), and the user's own copies (my_holdings, each with holding_id "
            "and printing)."
        ),
        "input_schema": _obj({"card_id": {"type": "string"}}, ["card_id"]),
        "strict": True,
    },
    {
        "name": "get_my_watchlist",
        "description": WATCHLIST_DESCRIPTION,
        "input_schema": _obj(
            {
                "limit": {"type": "integer", "description": "1-50, default 25."},
                "cursor": {"type": "string", "description": "next_cursor from the previous call."},
            },
            [],
        ),
        "strict": True,
    },
    {
        "name": "get_portfolio_summary",
        "description": (
            "The user's collection value in USD, how it moved over the range and top_holdings (largest by value). "
            "focus='movers' for the user's collection gainers/losers ('my biggest gainers this month'): returns only "
            "movers, up to 10 cards ranked by dollar change, biggest first; direction 'up' = gainers, 'down' = losers, "
            "'both' = biggest moves either way. movers_page has total and has_more; when the user asks for more, call it "
            "again and it returns the next cards. Name the dollar and percent leaders only from "
            "top_gainer_by_usd/top_gainer_by_pct/top_loser_by_usd/top_loser_by_pct. focus='value' (default) for "
            "what the collection is worth. "
            "range = the window the user names (week=7d, month=30d, 3 months/90 days=90d, year=1y; default 30d): "
            "one call per window, never repeat it. Each mover has from_usd -> to_usd (one copy, start and now), "
            "change_usd, change_pct and window_label (the phrase for the window; 'recently' = never name it). "
            "Movers within a set, rarity or card name (incl. 'my <set> cards'): find_movers."
        ),
        "input_schema": _obj(
            {
                "range": {"type": "string", "enum": ["7d", "30d", "90d", "1y"]},
                "focus": {"type": "string", "enum": ["value", "movers"]},
                "direction": {"type": "string", "enum": ["up", "down", "both"], "description": "focus='movers' only."},
            },
            [],
        ),
        "strict": True,
    },
    {
        "name": "get_price_history",
        "description": (
            "Daily USD price history for one printing of a card: raw by condition, or graded when grader and "
            "grade are both given (e.g. PSA 10). days_since_as_of says how old the newest point is. "
            "summary has the dated move (first_usd -> last_usd). " + WINDOW_LABEL_NOTE + " variant is a printing (Holofoil, Reverse "
            "Holofoil, 1st Edition), never a rarity; omit it for the card's main printing. An unknown printing "
            "falls back to the main one with variant_note. Graded calls carry has_psa10_sales (whether Ekalight "
            "has any PSA 10 sales for the card): false means say plainly there are no PSA 10 sales."
        ),
        "input_schema": _obj(
            {
                "card_id": {"type": "string"},
                "range": {"type": "string", "enum": ["30d", "90d", "1y"]},
                "condition": {"type": "string", "enum": list(CONDITIONS)},
                "grader": {"type": "string", "description": "e.g. PSA, CGC, BGS. Needs grade."},
                "grade": {"type": "string", "description": "e.g. '10'. Needs grader."},
                "variant": {"type": "string", "description": "Printing, e.g. 'Reverse Holofoil'."},
            },
            ["card_id"],
        ),
        "strict": True,
    },
    {
        "name": "find_price_lows",
        "description": ASSISTANT_PRICE_LOWS_DESCRIPTION,
        "input_schema": _obj(
            {
                "filter": _FILTER_SCHEMA,
                "game": {"type": "string", "enum": list(SUPPORTED_GAMES)},
                "owned": {"type": "string", "enum": ["any", "owned", "not_owned"]},
                "window": {"type": "string", "enum": ["90d", "1y"]},
                "min_price_usd": {"type": "number"},
                "max_price_usd": {"type": "number"},
                "limit": {"type": "integer", "description": "1-20, default 6."},
                "include_energy_trainers": {"type": "boolean", "description": INCLUDE_ENERGY_TRAINERS_NOTE},
            },
            [],
        ),
    },
    {
        "name": "find_new_highs",
        "description": ASSISTANT_NEW_HIGHS_DESCRIPTION,
        "input_schema": _obj(
            {
                "filter": _FILTER_SCHEMA,
                "game": {"type": "string", "enum": list(SUPPORTED_GAMES)},
                "owned": {"type": "string", "enum": ["any", "owned", "not_owned"]},
                "window": {"type": "string", "enum": ["90d", "1y"], "description": "Default 1y."},
                "limit": {"type": "integer", "description": "1-20, default 6."},
                "include_energy_trainers": {"type": "boolean", "description": INCLUDE_ENERGY_TRAINERS_NOTE},
            },
            [],
        ),
    },
    {
        "name": "find_movers",
        "description": ASSISTANT_MOVERS_DESCRIPTION + " " + PRODUCT_FILTER_NOTE,
        "input_schema": _obj(
            {
                "filter": _FILTER_SCHEMA,
                "direction": {"type": "string", "enum": ["up", "down"], "description": "up = gainers, down = decliners."},
                "window": {"type": "string", "enum": ["7d", "30d", "90d", "1y"], "description": "Default 30d."},
                "owned": {"type": "string", "enum": ["any", "owned"]},
                "rank_by": {"type": "string", "enum": ["pct", "usd"], "description": "Default pct."},
                "limit": {"type": "integer", "description": "1-10, default 3."},
                "include_energy_trainers": {"type": "boolean", "description": INCLUDE_ENERGY_TRAINERS_NOTE},
            },
            ["direction"],
        ),
    },
    {
        "name": "find_top_graded",
        "description": TOP_GRADED_DESCRIPTION,
        "input_schema": _obj(
            {
                "filter": _FILTER_SCHEMA,
                "grader": {"type": "string", "description": "e.g. PSA, CGC, BGS."},
                "grade": {"type": "string", "description": "e.g. '10'. Needs grader."},
                "owned": {"type": "string", "enum": ["any", "owned", "not_owned"]},
                "limit": {"type": "integer", "description": "1-20, default 10."},
            },
            [],
        ),
    },
    {
        "name": "worth_grading",
        "description": (
            "PSA 'Worth grading?' with the same numbers as the card page. No card_ids: every raw single the user owns, "
            "ranked by gain_vs_raw_usd (what the best PSA grade adds over selling raw, after the PSA fee and shipping); "
            "worth_grading lists only cards that gain, worth_grading_count is how many. With card_ids: those cards (a "
            "scanned card, the scan tray). Each card has best_grade, gain_vs_raw_usd, next_grade with "
            "next_grade_gain_vs_raw_usd (what the grade below does), grading_cost_usd and verdict. Every grader we "
            "price is compared too, PSA-first like the app: with card_ids, plans[] gives each card's action (grade / "
            "sell_raw / hold / skip) and best_grader (the verdict's grader: PSA, or another grader when "
            "fallback_from_psa because the card has no PSA prices), break_even_grade, alternative (null, or the one "
            "other grader that clearly beats PSA: grader, kind more/faster/both, extra_net_usd, line) and graders[] "
            "(tier, fee, wait, net_at_10_usd, net_at_9_usd per grader); without, plan_summary gives grade_count, "
            "grade_group_expected_profit_usd (every GRADE card, after fees and shipping, if each comes back a 9) and "
            "suggested_submission (the PSA package to start with: grader, tier, card_count, expected_profit_usd). "
            "When the user says what grade they expect ('it's a 5', 'I think it would get a 7', 'worn, maybe a 5', "
            "'what if it gets a 9?'), including as a follow-up to a grading question, call this again (never "
            "check_deal) with that expected_grade and the card's id from the thread. Each card then has "
            "expected_grade_price_usd, grading_cost_usd (the PSA tier and shipping for the value at THAT grade), "
            "raw_price_usd with raw_condition, gain_vs_raw_usd, verdict (worth_it / not_worth_it / no_price_at_grade / "
            "no_raw_price) and summary, the finished answer: use its numbers as they are, never your own math or a "
            "PSA 10's fee. nearest_grade_prices_usd is context only, never the price at the expected grade. "
            "When the user wants other costs ('only count the $39.99 fee', 'don't count shipping'), call this again "
            "with grading_fee_usd and/or include_shipping=false: the numbers come back on their terms."
        ),
        "input_schema": _obj(
            {
                "card_ids": {
                    "anyOf": [{"type": "array", "items": {"type": "string"}}, {"type": "null"}],
                    "description": "Specific cards; null for the whole collection.",
                },
                "expected_grade": {
                    "anyOf": [{"type": "string"}, {"type": "null"}],
                    "description": "PSA grade the user expects their card to get, e.g. '5' or '8.5'. Needs card_ids. "
                    "null when they didn't guess one; never guess it yourself.",
                },
                "raw_condition": {
                    "anyOf": [{"type": "string", "enum": ["NM", "LP", "MP", "HP", "DMG", "worn"]}, {"type": "null"}],
                    "description": "With expected_grade: the raw condition the user named, or 'worn' when they only "
                    "say it's worn or beat up. Else null.",
                },
                "grading_fee_usd": {
                    "anyOf": [{"type": "number"}, {"type": "null"}],
                    "description": "The per-card grading fee the user said to use. null = PSA's own fee.",
                },
                "include_shipping": {
                    "type": "boolean",
                    "description": "false only when the user said to leave shipping out. Else true.",
                },
            },
            ["card_ids", "expected_grade", "raw_condition", "grading_fee_usd", "include_shipping"],
        ),
        "strict": True,
    },
    {
        "name": "grading_upside",
        "description": GRADING_UPSIDE_DESCRIPTION.replace("up to 10 card_ids (usually ", "up to 3 card_ids (")
        .replace("graded market estimate", "graded market price")
        + " Only for BGS or CGC questions; PSA 'worth grading' questions use worth_grading. Answer with one "
        "bullet per card (never a table) and don't call a comp an estimate or say what it's based on. Each card also has "
        "scenarios (PSA 10/9/8; BGS/CGC rows only where a sale or market exists): net_usd = comp - raw - grading fee "
        "- return shipping, break_even (lowest grade that still profits) and recommendation. 'Should I grade this?' "
        "answers from these nets, not the gross premium.",
        "input_schema": _obj(
            {
                "card_ids": {"type": "array", "items": {"type": "string"}, "description": "1-3 card ids, most valuable first."},
                "graders": {
                    "type": "array", "items": {"type": "string", "enum": ["PSA", "BGS", "CGC"]},
                    "description": "Graders to compare; default [PSA]. Add BGS/CGC only when the user names them.",
                },
            },
            ["card_ids"],
        ),
        "strict": True,
    },
    {
        "name": "get_market_trends",
        "description": MARKET_TRENDS_DESCRIPTION,
        "input_schema": _obj(
            {
                "game": {"type": "string", "enum": list(SUPPORTED_GAMES)},
                "window": {"type": "string", "enum": ["7d", "30d", "90d"], "description": "Set-trend window; default 30d."},
                "include_energy_trainers": {"type": "boolean", "description": INCLUDE_ENERGY_TRAINERS_NOTE},
            },
            [],
        ),
        "strict": True,
    },
    {
        "name": "check_deal",
        "description": (
            "Is a price a good deal: the asking (or offered) price vs each card's market price, with a finished "
            "verdict; with no price (asking_total_usd null, no per-card asking price) it returns mode='analysis' "
            "(price history, near low/high, good-buy level, then ask the price). Use it for 'is this a good buy' "
            "about specific cards, and whenever the user gives a price for specific cards ('they want $250 for this', 'is $40 "
            "fair for these 3', 'a vendor offered me $300 for my Charizard'). cards: the scanned card ids (or ids "
            "from search), or a name when there is no id; each with quantity, condition (default NM, not stated = "
            "condition_assumed), grader + grade for a slab, variant (printing), and asking_price_usd only when the user "
            "priced that card on its own. asking_total_usd = one price for the whole lot. side: 'selling' when the "
            "user is being offered money for their cards, else 'buying'. Returns verdict (buying: good_buy / fair / "
            "above_market; selling: strong_offer / typical_offer / low_offer; unknown when a card has no USD price), "
            "verdict_label, asking_usd, market_usd, pct_of_market, diff_usd, good_buy_up_to_usd / fair_up_to_usd "
            "(buying) or strong_offer_from_usd (selling), and per-card items with change_30d_pct and slab solds. "
            "ambiguous + ask_which = several printings match a name: ask which, give no verdict. Never compute "
            "percentages or totals yourself. Not for the grade a raw card might get ('it's a 5', 'maybe a 7'): "
            "that is worth_grading with expected_grade."
        ),
        "input_schema": _obj(
            {
                "cards": {"type": "array", "items": DEAL_ITEM_SCHEMA, "description": "1-20 cards; [] = the scanned cards."},
                "asking_total_usd": {"type": ["number", "null"], "description": "One price for all the cards together."},
                "side": {"type": ["string", "null"], "description": "'buying' (default) or 'selling'."},
            },
            ["cards", "asking_total_usd", "side"],
        ),
    },
    {
        "name": "compare_trade",
        "description": (
            "Trade check in ONE call: side_a = the cards the user gives, side_b = the cards they get (ids from the "
            "scan tray or search, or names; quantity, condition, grader + grade, variant per card). Returns each "
            "side's total_usd, gap_usd and gap_pct (of the bigger side), favors ('you' = the user gets more, 'them' "
            "= the user gives more), verdict fair / slightly_uneven / uneven (unknown when a side has an unpriced or "
            "ambiguous card: then say which and ask, never total it), and balance: who_adds and cash_usd to even it "
            "out, plus up to 2 of the user's own cards near that value when the user should add. Never add up "
            "prices yourself. Scanned cards are 'mine' unless the user says they're theirs."
        ),
        "input_schema": _obj(
            {
                "side_a": {"type": "array", "items": TRADE_ITEM_SCHEMA, "description": "What the user gives (mine)."},
                "side_b": {"type": "array", "items": TRADE_ITEM_SCHEMA, "description": "What the user gets (theirs)."},
            },
            ["side_a", "side_b"],
        ),
    },
    {
        "name": "list_my_collections",
        "description": (
            "The user's named collections: collection_id, name, card_count, hidden (hidden = left out of collection "
            "totals) and is_default. Use it to resolve a collection the user names ('my Binder', 'Grading pile')."
        ),
        "input_schema": _obj({}, []),
        "strict": True,
    },
    # Moves / creates / holding edits run in the turn (owner 2026-12-15): no Confirm card.
    *collection_moves.TOOL_DEFINITIONS,
    # Button answers: copy_listing / open_settings / share_link actions.
    *help_actions.TOOL_DEFINITIONS,
    *bulk_actions.BULK_TOOL_DEFINITIONS,
    *tray_actions.TRAY_TOOL_DEFINITIONS,
    {
        "name": "convert_currency",
        "description": (
            "USD amounts in the currency the user asked for, at the latest daily European Central Bank rate. "
            "converted[] is in the same order as amounts_usd. Only when the user names that currency."
        ),
        "input_schema": _obj(
            {
                "amounts_usd": {"type": "array", "items": {"type": "number"}, "description": "1-20 USD amounts."},
                "currency": {"type": "string", "enum": list(CHAT_CURRENCIES)},
            },
            ["amounts_usd", "currency"],
        ),
        "strict": True,
    },
    {
        "name": "show_cards",
        "description": (
            "Choose the card tiles shown under your answer. Call it once, in the same message as your final "
            "answer, with exactly the cards the answer is about, in display order: every card you name, and "
            "nothing else. Show several candidates only when you ask the user to pick one. Use card ids from "
            "this turn's tool results, the scanned cards, or your earlier answers. Pass grader+grade for a "
            "graded price and variant for a specific printing; otherwise null. label: always null (the app "
            "titles the tiles itself). cards: [] shows no tiles."
        ),
        "input_schema": _obj(
            {
                "cards": {
                    "type": "array",
                    "items": _obj(
                        {
                            "card_id": {"type": "string"},
                            "variant": {"anyOf": [{"type": "string"}, {"type": "null"}]},
                            "grader": {"anyOf": [{"type": "string"}, {"type": "null"}]},
                            "grade": {"anyOf": [{"type": "string"}, {"type": "null"}]},
                        },
                        ["card_id", "variant", "grader", "grade"],
                    ),
                },
                "label": {"anyOf": [{"type": "string"}, {"type": "null"}]},
            },
            ["cards", "label"],
        ),
        "strict": True,
    },
]

READ_TOOLS = (
    "search_cards",
    "get_my_collection",
    "find_missing",
    "list_facets",
    "get_card",
    "get_my_watchlist",
    "get_portfolio_summary",
    "get_price_history",
    "find_price_lows",
    "find_new_highs",
    "find_movers",
    "get_market_trends",
    "find_top_graded",
    "grading_upside",
    "worth_grading",
)


@dataclass
class ToolOutcome:
    content: Any  # JSON-able result for the model
    is_error: bool = False
    cards: list[dict[str, Any]] = field(default_factory=list)
    action: dict[str, Any] | None = None
    chart: dict[str, Any] | None = None
    verdict: dict[str, Any] | None = None  # deal / trade / grading card payload (verdicts.py)
    # Older apps: a bulk tool falls back to one proposal per card (each its own Confirm card).
    more_actions: list[dict[str, Any]] = field(default_factory=list)


def strip_for_model(value: Any) -> Any:
    if isinstance(value, list):
        return [strip_for_model(item) for item in value]
    if isinstance(value, dict):
        return {key: strip_for_model(item) for key, item in value.items() if key not in MODEL_HIDDEN_KEYS}
    return value


def _quantity_owned(value: dict[str, Any]) -> int | None:
    if "holding_id" in value and isinstance(value.get("quantity"), int):
        return value["quantity"]
    holdings = value.get("my_holdings")
    if isinstance(holdings, list):
        # The card-level ref is the raw copy; slab holdings get their own refs (_slab_holding_refs).
        return sum(
            int(item.get("quantity") or 0)
            for item in holdings
            if isinstance(item, dict) and _slab(item)[0] is None
        )
    return None


def _slab_holding_refs(base: dict[str, Any], holdings: Any) -> list[dict[str, Any]]:
    """One ref per owned grader+grade in get_card's my_holdings, so a CGC 9 copy tiles
    as a slab, apart from the raw copies. No price: the card's price_usd is the raw one."""
    refs: list[dict[str, Any]] = []
    for holding in holdings if isinstance(holdings, list) else []:
        if not isinstance(holding, dict):
            continue
        grader, grade = _slab(holding)
        if grader is None or int(holding.get("quantity") or 0) <= 0:
            continue
        existing = next((ref for ref in refs if _slab(ref) == (grader, grade)), None)
        if existing is not None:
            existing["quantity_owned"] += int(holding.get("quantity") or 0)
            continue
        refs.append(
            {
                **base,
                "price_usd": None,
                "variant": holding.get("variant") or base.get("variant"),
                "grader": grader,
                "grade": grade,
                "quantity_owned": int(holding.get("quantity") or 0),
            }
        )
    return refs


def card_refs(value: Any) -> list[dict[str, Any]]:
    """CardRefs for every card-shaped dict (has card_id + name) in a tool result."""
    found: list[dict[str, Any]] = []

    def walk(node: Any) -> None:
        if isinstance(node, list):
            for item in node:
                walk(item)
            return
        if not isinstance(node, dict):
            return
        if node.get("card_id") and node.get("name"):
            ref = {
                "card_id": str(node["card_id"]),
                "name": node.get("name"),
                "set": node.get("set"),
                "number": node.get("number"),
                "language": node.get("language"),
                "image_small_url": node.get("image_small_url"),
                "price_usd": node.get("price_usd"),
                "variant": node.get("variant") or node.get("watch_variant"),
                "grader": node.get("grader"),
                "grade": node.get("grade"),
                "quantity_owned": _quantity_owned(node),
                "app_url": node.get("app_url"),
            }
            found.append(ref)
            found.extend(_slab_holding_refs(ref, node.get("my_holdings")))
        for key, item in node.items():
            if key != "my_holdings":
                walk(item)

    walk(value)
    return found


# Leader copies of list items (get_my_collection): a tile only if the page doesn't list them.
LEADER_COPY_KEYS = ("top_by_unit_price", "top_by_total_value")


def result_refs(result: Any) -> list[dict[str, Any]]:
    """card_refs, with leader copies added only when the listed items don't already hold them."""
    if not isinstance(result, dict) or not any(key in result for key in LEADER_COPY_KEYS):
        return card_refs(result)
    refs = card_refs({key: value for key, value in result.items() if key not in LEADER_COPY_KEYS})
    for key in LEADER_COPY_KEYS:
        for ref in card_refs(result.get(key)):
            if not any(_same_tile(ref, other) for other in refs):
                refs.append(ref)
    return refs


def sparkline_fetch_range(tool: str, content: Any) -> str | None:
    """The get_price_history range behind a market/movers tool's tile sparklines."""
    if not isinstance(content, dict):
        return None
    if tool == "get_market_trends":
        days = content.get("cards_window_days")
        if not isinstance(days, int) or days <= 0:
            return None
        return "30d" if days <= 30 else "90d" if days <= 90 else "1y"
    return SPARKLINE_RANGES.get(str(content.get("window") or ""))


def covered_range(
    points: list[dict[str, Any]], *, max_days: int, today: date | None = None
) -> tuple[str | None, list[dict[str, Any]]]:
    """(longest standard range <= max_days that the series covers, that range's points);
    (None, []) when it covers none with at least 2 points."""
    today = today or datetime.now(timezone.utc).date()
    dated = [p for p in points if isinstance(p, dict) and p.get("date")]
    if not dated:
        return None, []
    first = date.fromisoformat(str(dated[0]["date"])[:10])
    for label, days in SPARKLINE_LABEL_DAYS.items():
        if days > max_days:
            continue
        start = today - timedelta(days=days)
        if first > start + timedelta(days=min(SPARKLINE_SLACK_DAYS, max(1, days // 4))):
            continue
        series = [p for p in dated if str(p["date"])[:10] >= start.isoformat()]
        if len(series) >= 2:
            return label, series
    return None, []


def price_chart(result: Any, *, name: str | None, range_key: str) -> dict[str, Any] | None:
    """Chart attachment from a get_price_history RESULT (USD points), or None
    when there is no line to draw. Downsampled to MAX_CHART_POINTS, ends kept."""
    if not isinstance(result, dict) or not result.get("card_id"):
        return None
    points = [
        {"date": str(point["date"])[:10], "usd": round(float(point["usd"]), 2)}
        for point in result.get("points") or []
        if isinstance(point, dict) and point.get("date") and isinstance(point.get("usd"), (int, float))
    ]
    if len(points) < 2:
        return None
    if len(points) > MAX_CHART_POINTS:
        step = (len(points) - 1) / (MAX_CHART_POINTS - 1)
        points = [points[round(i * step)] for i in range(MAX_CHART_POINTS)]
    return {
        "card_id": str(result["card_id"]),
        "name": name,
        "variant": result.get("variant"),
        "condition": result.get("condition"),
        "grader": result.get("grader"),
        "grade": result.get("grade"),
        "range": range_key,
        "points": points,
        "source": result.get("source"),
    }


def _optional_str(value: Any, *, limit: int = 80) -> str | None:
    text = str(value or "").strip()
    return text[:limit] if text else None


# --- tile selection ----------------------------------------------------------


def clean_label(value: Any) -> str | None:
    text = " ".join(str(value or "").split())
    if not text or any(ch in text for ch in "<>{}[]`"):
        return None
    return text[:MAX_LABEL_CHARS].rstrip()


def _slab(ref: dict[str, Any]) -> tuple[str | None, str | None]:
    grader = str(ref.get("grader") or "").strip().upper() or None
    return grader, (str(ref.get("grade") or "").strip() or None) if grader else None


def _best_ref(candidates: list[dict[str, Any]], grader: str | None, grade: str | None,
              variant: str | None) -> dict[str, Any]:
    """Exact slab + printing, then slab, then the raw ref, then whatever we have."""

    def same_slab(ref: dict[str, Any]) -> bool:
        return _slab(ref) == (grader, grade)

    def same_variant(ref: dict[str, Any]) -> bool:
        return variant is None or str(ref.get("variant") or "").casefold() == variant.casefold()

    for test in (lambda ref: same_slab(ref) and same_variant(ref), same_slab, lambda ref: _slab(ref)[0] is None):
        for ref in candidates:
            if test(ref):
                return ref
    return candidates[0]


def select_tiles(items: Any, refs: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[str]]:
    """Resolve show_cards items against refs the server produced (tool results,
    scanned cards, earlier tiles). Unknown ids are dropped, never invented."""
    by_id: dict[str, list[dict[str, Any]]] = {}
    for ref in refs:
        by_id.setdefault(str(ref["card_id"]), []).append(ref)
    tiles: list[dict[str, Any]] = []
    dropped: list[str] = []
    seen: set[tuple[str, str, str]] = set()
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        card_id = _optional_str(item.get("card_id"), limit=200)
        if not card_id:
            continue
        candidates = by_id.get(card_id) or _unprefixed_match(by_id, card_id)
        if not candidates:
            dropped.append(card_id)
            continue
        grader, grade = _slab(item)
        tile = dict(_best_ref(candidates, grader, grade, _optional_str(item.get("variant"))))
        key = (card_id, *(value or "" for value in _slab(tile)))
        if key in seen:
            continue
        seen.add(key)
        tiles.append(tile)
        if len(tiles) >= MAX_CARDS:
            break
    return tiles, dropped


def _unprefixed_match(by_id: dict[str, list[dict[str, Any]]], card_id: str) -> list[dict[str, Any]] | None:
    """'FBL-242' for 'lorcana~FBL-242': the model sometimes drops the game prefix.
    Only an unambiguous match counts."""
    found = [refs for ref_id, refs in by_id.items() if ref_id.partition("~")[2] == card_id]
    return found[0] if len(found) == 1 else None


def _name_key(ref: dict[str, Any]) -> str:
    return " ".join(str(ref.get("name") or "").split()).casefold()


def _number_in_text(number: Any, text: str) -> bool:
    """The full number ('199/165', '#199/165') or, after '#', its part before the
    slash with or without leading zeros ('#199', '#6' for 006/165)."""
    number = str(number or "").strip().lstrip("#")
    if not number:
        return False
    if re.search(r"(?<![\w/])#?" + re.escape(number) + r"(?!\w)", text, re.IGNORECASE):
        return True
    head = number.split("/")[0]
    return any(
        re.search(r"#" + re.escape(form) + r"(?!\w)", text, re.IGNORECASE)
        for form in {head, head.lstrip("0")} if form and form != number
    )


def _phrase_spans(phrase: str, text: str) -> list[tuple[int, int]]:
    parts = phrase.split()
    if not parts:
        return []
    pattern = r"(?<!\w)" + r"\s+".join(re.escape(part) for part in parts) + r"(?!\w)"
    return [match.span() for match in re.finditer(pattern, text, re.IGNORECASE)]


def _uncovered(matched: dict[str, list[tuple[int, int]]]) -> set[str]:
    """Keys with a mention not inside a longer key's mention ('Charizard' in
    'Charizard ex', set 'Base' in 'Base Set 2')."""

    def covered(key: str) -> bool:
        return all(
            any(
                other != key and len(other) > len(key) and o_start <= start and end <= o_end
                for other, other_spans in matched.items()
                for o_start, o_end in other_spans
            )
            for start, end in matched[key]
        )

    return {key for key, found in matched.items() if found and not covered(key)}


def named_refs(refs: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    """Refs whose card name is in the answer text (a name seen only inside a
    longer matched name doesn't count); a number in the text narrows a name to
    that printing, plus any other printing of it whose set the text names
    ('151 (#199/165) ... the Obsidian Flames Charizard ex')."""
    keys = {_name_key(ref) for ref in refs} - {""}
    names = _uncovered({key: _phrase_spans(key, text) for key in keys})
    named = [ref for ref in refs if _name_key(ref) in names]
    numbered_sets: dict[str, set[str]] = {}
    for ref in named:
        if _number_in_text(ref.get("number"), text):
            numbered_sets.setdefault(_name_key(ref), set()).add(_set_key(ref))
    if not numbered_sets:
        return named
    set_keys = {_set_key(ref) for ref in named} - {""}
    sets_in_text = _uncovered({key: _phrase_spans(key, text) for key in set_keys})

    def keep(ref: dict[str, Any]) -> bool:
        pinned = numbered_sets.get(_name_key(ref))
        if pinned is None or _number_in_text(ref.get("number"), text):
            return True
        return _set_key(ref) in sets_in_text and _set_key(ref) not in pinned

    return [ref for ref in named if keep(ref)]


def _set_key(ref: dict[str, Any]) -> str:
    key = " ".join(str(ref.get("set") or "").split()).casefold()
    return key if len(key) >= 3 else ""


def _slab_mentioned(ref: dict[str, Any], text: str) -> bool:
    grader = _slab(ref)[0]
    return grader is None or bool(_phrase_spans(grader, text))


def pin_printings(refs: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    """Per card name, the printings the text pins (number; or set, when no
    printing of that set is pinned by number and a slab's grader is named),
    else just the first one listed. A pinned card keeps its raw ref and the
    slabs whose grader the text names. Order kept."""
    keep, _ = _pins(refs, text)
    return [ref for ref in refs if id(ref) in keep]


def explicit_pins(refs: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    """Refs the text pins by number or set (not the first-listed fallback)."""
    _, explicit = _pins(refs, text)
    return [ref for ref in refs if id(ref) in explicit]


def _price_in_text(ref: dict[str, Any], text: str) -> bool:
    price = ref.get("price_usd") if ref.get("price_usd") is not None else ref.get("shown_price_usd")
    if not isinstance(price, (int, float)) or isinstance(price, bool) or price <= 0:
        return False
    forms = {f"{price:,.2f}", f"{price:.2f}"}
    if float(price).is_integer():
        forms |= {f"{int(price):,}", str(int(price))}
    return any(re.search(r"\$\s*" + re.escape(form) + r"(?![\d,]|\.\d)", text) for form in forms)


def _unpinned_pick(group: list[dict[str, Any]], text: str) -> dict[str, Any]:
    """A name the text names without number or set: the printing whose price it quotes
    ("your Torchic at $39"), else one the user owns, else the first listed (this turn's
    lookups first, then the most recent earlier tile)."""
    raw = [ref for ref in group if _slab_mentioned(ref, text)] or group
    for test in (lambda ref: _price_in_text(ref, text), lambda ref: (ref.get("quantity_owned") or 0) > 0):
        match = next((ref for ref in raw if test(ref)), None)
        if match is not None:
            return match
    return group[0]


def _pins(refs: list[dict[str, Any]], text: str) -> tuple[set[int], set[int]]:
    groups: dict[str, list[dict[str, Any]]] = {}
    for ref in refs:
        groups.setdefault(_name_key(ref), []).append(ref)
    set_keys = {_set_key(ref) for ref in refs} - {""}
    named_sets = _uncovered({key: _phrase_spans(key, text) for key in set_keys})
    keep: set[int] = set()
    explicit: set[int] = set()
    for group in groups.values():
        numbered = [ref for ref in group if _number_in_text(ref.get("number"), text)]
        # A number pins the copy the text is about: not a slab of it whose grader the text never names
        # ("the Torchic 005/020 at $39" is the raw copy, not the CGC 10 of the same printing).
        by_number = [ref for ref in numbered if _slab_mentioned(ref, text)] or numbered
        numbered_sets = {_set_key(ref) for ref in by_number}
        by_set = [
            ref for ref in group
            if _set_key(ref) in named_sets and _set_key(ref) not in numbered_sets and _slab_mentioned(ref, text)
        ]
        explicit.update(id(ref) for ref in by_number + by_set)
        pins = by_number + by_set or [_unpinned_pick(group, text)]
        pinned = {str(ref["card_id"]) for ref in pins}
        keep.update(id(ref) for ref in pins)
        keep.update(id(ref) for ref in group if str(ref["card_id"]) in pinned and _slab_mentioned(ref, text))
    return keep, explicit


# The answer asks the user to pick ("Which Charizard do you mean?"): candidates stay.
_CHOICE_QUESTION = re.compile(r"[^.?!\n]*\b(which|do you mean|did you mean)\b[^.?!\n]*\?", re.IGNORECASE)
# The answer presents a list and names some of it ("Here are...", "including X", "led by X").
_LIST_MARKER = re.compile(r"\b(here are|here's|including|such as|led by)\b", re.IGNORECASE)
_COUNT_WORDS = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
                "ten": 10, "eleven": 11, "twelve": 12}
_COUNT = r"(\d{1,2}|" + "|".join(_COUNT_WORDS) + r")"
_LIST_COUNT = re.compile(
    r"\b(?:(?:top|my|your|these|the|next|priciest|cheapest)\s+" + _COUNT
    + r"|" + _COUNT + r"\s+(?:most|cheapest|priciest|best|biggest|highest|lowest))\b",
    re.IGNORECASE,
)


def list_count(text: str) -> int | None:
    """N in 'my 5 most valuable', 'top three', 'the priciest eight'."""
    match = _LIST_COUNT.search(text)
    if match is None:
        return None
    word = (match.group(1) or match.group(2)).casefold()
    count = int(word) if word.isdigit() else _COUNT_WORDS[word]
    return count if count >= 2 else None


def asks_to_choose(text: str) -> bool:
    return _CHOICE_QUESTION.search(text) is not None


# Asks the user to pick a card without a question mark ("I need to know which one you want. Tap a card below").
_PICK_PROMPT = re.compile(
    r"\btap (?:a|the|one|your) card\b|\btap (?:the one|one of)\b"
    r"|\bwhich (?:one|printing|version|card)\s+(?:do\s+)?you\s+(?:mean|want|have|own|meant)\b",
    re.IGNORECASE,
)


def asks_to_pick(text: str) -> bool:
    """The answer asks the user which card they mean (with or without a question mark)."""
    return asks_to_choose(text or "") or _PICK_PROMPT.search(text or "") is not None


def _same_tile(a: dict[str, Any], b: dict[str, Any]) -> bool:
    return a.get("card_id") == b.get("card_id") and _slab(a) == _slab(b)


def _append_new(tiles: list[dict[str, Any]], items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    for item in items:
        if not any(_same_tile(item, tile) for tile in tiles):
            tiles.append(item)
    return tiles


def _distinct_ids(tiles: list[dict[str, Any]]) -> int:
    return len({str(tile["card_id"]) for tile in tiles})


def choice_candidates(
    selection: list[dict[str, Any]] | None,
    refs: list[dict[str, Any]],
    text: str,
    keep_ids: frozenset[str] | set[str] = frozenset(),
) -> list[dict[str, Any]]:
    """Tiles for an answer that asks the user to pick: this turn's candidates (and scanned
    cards), not an earlier answer's card the text mentions in passing ("...against your
    Torchic"). With fewer than 2 such cards selected, this turn's matches for the names in
    the text (else all of them) when it found 2+; else the selection as is."""
    allowed = {str(ref["card_id"]) for ref in refs} | set(keep_ids)
    selected = [tile for tile in selection or [] if str(tile["card_id"]) in allowed]
    if _distinct_ids(selected) >= 2:
        return selected
    if _distinct_ids(refs) >= 2:
        named = named_refs(refs, text)
        return named if _distinct_ids(named) >= 2 else list(refs)
    return list(selection) if selection else list(refs)


def choose_tiles(
    selection: list[dict[str, Any]] | None,
    refs: list[dict[str, Any]],
    text: str,
    charts: list[dict[str, Any]],
    *,
    extra_refs: list[dict[str, Any]] | tuple[()] = (),
    keep_ids: frozenset[str] | set[str] = frozenset(),
    always_ids: frozenset[str] | set[str] = frozenset(),
    watchlist_ids: frozenset[str] | set[str] = frozenset(),
    list_ids: frozenset[str] | set[str] = frozenset(),
    question: str = "",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(tiles, charts) = the cards the answer is about, decided in code (the model
    over-selects). refs: this turn's tool-result refs; extra_refs: scanned and
    earlier-tile refs with names. keep_ids: scanned cards (kept when selected);
    always_ids: proposal cards; list_ids: cards from list tools (search,
    find_missing, the user's collection/Watchlist), whose answers may name a few
    cards of a longer list; question: a count the user asked for ('my 5 most
    valuable') sizes the list."""
    pool = list(refs) + [ref for ref in extra_refs if ref.get("name")]
    named = pin_printings(named_refs(pool, text), text)
    named_names = {_name_key(ref) for ref in named}
    always = [ref for ref in pool if ref["card_id"] in always_ids]

    chart_ids = list(dict.fromkeys(str(chart["card_id"]) for chart in charts))
    if chart_ids:
        # A charted card: that card (and its chart) only, plus other cards the text names.
        pinned = [card_id for card_id in chart_ids if any(ref["card_id"] == card_id for ref in named)]
        if len(chart_ids) > 1 and pinned:
            chart_ids = pinned
        charts = [chart for chart in charts if chart["card_id"] in chart_ids]
        candidates_pool = list(selection or []) + pool
        tiles: list[dict[str, Any]] = []
        for chart in charts:
            candidates = [ref for ref in candidates_pool if ref["card_id"] == chart["card_id"]]
            _append_new(tiles, [dict(_best_ref(candidates, *_slab(chart), chart.get("variant"))) if candidates
                                else {"card_id": chart["card_id"]}])
        chart_names = {_name_key(ref) for ref in candidates_pool if ref["card_id"] in chart_ids and ref.get("name")}
        _append_new(tiles, [ref for ref in named if ref["card_id"] not in chart_ids and _name_key(ref) not in chart_names])
        _append_new(tiles, [tile for tile in selection or [] if tile["card_id"] in keep_ids])
        return _append_new(tiles, always), charts

    if asks_to_pick(text):
        return choice_candidates(selection, refs, text, keep_ids)[:MAX_CHOICE_TILES], charts
    if not named:
        return _append_new(list(selection if selection is not None else refs), always), charts
    if watchlist_ids and all(ref["card_id"] in watchlist_ids for ref in named):
        # Watchlist answers show a preview of the list, not just the cards named.
        return (list(selection) if selection else [ref for ref in refs if ref["card_id"] in watchlist_ids]), charts
    requested = list_count(question)
    if selection and requested:
        return _append_new(_append_new(list(selection[:requested]), named), always), charts
    if selection and _LIST_MARKER.search(text) and all(tile["card_id"] in list_ids for tile in selection):
        listed = _append_new(list(selection[: list_count(text) or len(selection)]), named)
        return _append_new(listed, always), charts
    kept = pin_printings([tile for tile in selection or [] if _name_key(tile) in named_names], text)
    covered = {_name_key(tile) for tile in kept}
    # A selected name hides its other printings unless the text pins one ('CGC 9.5 Mickey Mouse from Challenge Promos').
    explicit = {id(ref) for ref in explicit_pins(named, text)}
    _append_new(kept, [ref for ref in named if _name_key(ref) not in covered or id(ref) in explicit])
    return _append_new(kept, always), charts


# --- question-shaped tile rules (deterministic; the model over-selects) -------

MAX_RANKED_TILES = 3  # movers / highs / lows / trends answers name at most three cards
MAX_HOLDING_TILES = 8
HOLDINGS_LABEL = "Top holdings by value"
RANKING_TOOLS = frozenset({"find_new_highs", "find_price_lows", "find_movers", "get_market_trends"})
_VALUE_WORDS = re.compile(r"\b(worth|value|valued)\b", re.IGNORECASE)
_COLLECTION_WORDS = re.compile(r"\b(collection|portfolio|holdings|binder)\b", re.IGNORECASE)
_SINGULAR_TOP = re.compile(
    r"\bthe\s+(most expensive|priciest|most valuable)\s+(?:[\w.'\u2019-]+\s+){0,3}?(card|single|slab)\b(?!s)",
    re.IGNORECASE,
)
_COUNTERPART = re.compile(
    r"\b(japanese|english|jp|en)\s+(version|counterpart|printing|equivalent|release)s?\b"
    r"|\b(version|counterpart|printing|equivalent|release)s?\s+in\s+(japanese|english)\b",
    re.IGNORECASE,
)


def is_collection_value_question(question: str) -> bool:
    """'What's my collection worth?', 'How much is my One Piece collection worth?'."""
    return bool(_VALUE_WORDS.search(question or "")) and bool(_COLLECTION_WORDS.search(question or ""))


def asks_for_single_leader(question: str) -> bool:
    """'What's the most expensive One Piece card?' (singular): one leader per kind (raw, graded)."""
    return bool(_SINGULAR_TOP.search(question or ""))


def counterpart_language(question: str) -> str | None:
    """'Is there a Japanese version of X?' -> 'japanese'; None if not a counterpart question."""
    match = _COUNTERPART.search(question or "")
    if match is None:
        return None
    word = (match.group(1) or match.group(4) or "").casefold()
    return "japanese" if word in ("japanese", "jp") else "english"


def holding_value(ref: dict[str, Any]) -> float:
    price = ref.get("price_usd")
    if not isinstance(price, (int, float)) or isinstance(price, bool):
        return -1.0
    return float(price) * float(ref.get("quantity_owned") or 1)


def order_by_mention(tiles: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    """Named cards in the order the text names them; un-named tiles after (stable)."""

    def first(tile: dict[str, Any]) -> int:
        spans = _phrase_spans(_name_key(tile), text) if _name_key(tile) else []
        return min((start for start, _ in spans), default=len(text) + 1)

    return sorted(tiles, key=first)


def _named_ids(tiles: list[dict[str, Any]], text: str) -> set[int]:
    return {id(tile) for tile in pin_printings(named_refs(tiles, text), text)}


def single_leaders(tiles: list[dict[str, Any]], text: str = "") -> list[dict[str, Any]]:
    """The first raw tile and the first graded tile, plus every tile the text names."""
    raw = next((tile for tile in tiles if _slab(tile)[0] is None), None)
    graded = next((tile for tile in tiles if _slab(tile)[0] is not None), None)
    keep = {id(tile) for tile in (raw, graded) if tile is not None} | _named_ids(tiles, text)
    return [tile for tile in tiles if id(tile) in keep]


def cap_unnamed(tiles: list[dict[str, Any]], text: str, cap: int) -> list[dict[str, Any]]:
    """Every named tile (in mention order), then unnamed ones while under the cap."""
    named = _named_ids(tiles, text)
    room = cap - sum(1 for tile in tiles if id(tile) in named)
    out: list[dict[str, Any]] = []
    for tile in order_by_mention(tiles, text):
        if id(tile) in named:
            out.append(tile)
        elif room > 0:
            out.append(tile)
            room -= 1
    return out


def _slab_phrase(ref: dict[str, Any], text: str) -> bool:
    grader, grade = _slab(ref)
    return bool(grader and grade) and bool(
        re.search(r"(?<!\w)" + re.escape(grader) + r"\s*" + re.escape(grade) + r"(?!\w|\.\d)", text, re.IGNORECASE)
    )


def named_slabs(tiles: list[dict[str, Any]], pool: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    """Tiles plus graded refs the text names with their slab ('CGC 9.5 ... Mickey Mouse')."""
    names = {_name_key(ref) for ref in named_refs(pool, text)}
    out = list(tiles)
    for ref in pool:
        if _name_key(ref) in names and _slab_phrase(ref, text) and not any(
            _name_key(tile) == _name_key(ref) and _slab(tile) == _slab(ref) for tile in out
        ):
            out.append(ref)
    return out


MISSING_LABEL = "Highest-value cards you're missing"
# A budget/cheapest ask sorts find_missing price_asc: those tiles aren't the highest-value ones.
_CHEAP_ASK = re.compile(r"\b(cheap\w*|under|below|less than|budget|afford\w*|least)\b|\$\s*\d", re.IGNORECASE)


def apply_question_rules(
    tiles: list[dict[str, Any]],
    charts: list[dict[str, Any]],
    label: str | None,
    *,
    question: str,
    text: str,
    pool: list[dict[str, Any]],
    holding_refs: list[dict[str, Any]],
    language_pairs: dict[str, str],
    keep_ids: frozenset[str] | set[str] = frozenset(),
    always_ids: frozenset[str] | set[str] = frozenset(),
    tools_used: frozenset[str] | set[str] = frozenset(),
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str | None]:
    """Owner rules keyed on the question shape, applied after choose_tiles:
    collection value -> top holdings by value; counterpart -> the counterpart
    (+ the scanned source); movers/highs/lows/trends -> at most 3 cards; a
    singular 'the most expensive card' -> one raw + one graded leader. Caps
    only drop tiles the text doesn't name."""
    if always_ids:
        return tiles, charts, label  # proposals decide their own tiles
    if label is None and tiles and "find_missing" in tools_used and not _CHEAP_ASK.search(question or ""):
        label = MISSING_LABEL
    wanted = counterpart_language(question)
    if wanted and language_pairs:
        refs_by_id: dict[str, dict[str, Any]] = {}
        for ref in [*tiles, *pool]:
            if _slab(ref)[0] is None:
                refs_by_id.setdefault(str(ref["card_id"]), ref)
        counterparts = [
            target for source, target in language_pairs.items()
            if _language(refs_by_id.get(target) or {"card_id": target}) == wanted
            and _language(refs_by_id.get(source) or {"card_id": source}) != wanted
        ]
        if counterparts:
            sources = [source for source, target in language_pairs.items() if target in counterparts and source in keep_ids]
            ids = list(dict.fromkeys([*sources, *counterparts]))
            picked = [dict(refs_by_id.get(card_id) or {"card_id": card_id}) for card_id in ids]
            return picked, [chart for chart in charts if chart["card_id"] in ids], label
    if holding_refs and is_collection_value_question(question) and not is_movers_question(question) and not charts:
        holding_ids = {ref["card_id"] for ref in holding_refs}
        named_holdings = [tile for tile in tiles if tile["card_id"] in holding_ids]
        ranked = _append_new(list(holding_refs), named_holdings)
        ranked.sort(key=holding_value, reverse=True)
        return ranked[:MAX_HOLDING_TILES], charts, HOLDINGS_LABEL
    if is_movers_question(question) or tools_used & RANKING_TOOLS:
        if len(tiles) > MAX_RANKED_TILES:
            tiles = cap_unnamed(tiles, text, MAX_RANKED_TILES)
        return tiles, charts, label
    if "find_top_graded" in tools_used and not charts:
        tiles = named_slabs(tiles, pool, text)
    if asks_for_single_leader(question) and tools_used & {"search_cards", "find_top_graded"} and not charts:
        return single_leaders(tiles, text), charts, label
    return tiles, charts, label


# --- set tiles (set-level answers show sets, not cards) ----------------------

MAX_SET_TILES = 6
SET_TREND_KEYS = ("rising_sets", "falling_sets")


def trend_set_refs(content: Any) -> list[dict[str, Any]]:
    """SetRefs from a get_market_trends result (rising then falling)."""
    if not isinstance(content, dict):
        return []
    game = _optional_str(content.get("sets_game"), limit=40)
    window = _optional_str(content.get("sets_window"), limit=10)
    refs: list[dict[str, Any]] = []
    for key in SET_TREND_KEYS:
        for entry in content.get(key) or []:
            if not isinstance(entry, dict) or not entry.get("set_id") or not entry.get("set"):
                continue
            change = entry.get("change_pct")
            refs.append({
                "set_id": str(entry["set_id"]),
                "name": str(entry["set"]),
                "game": game,
                "change_pct": float(change) if isinstance(change, (int, float)) and not isinstance(change, bool) else None,
                "window": window,
                "release_year": _optional_str(entry.get("release_year"), limit=4),
            })
    return refs


def _set_name_key(ref: dict[str, Any]) -> str:
    return " ".join(str(ref.get("name") or "").split()).casefold()


def named_sets(refs: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    """Set refs the answer names, in mention order, one per set ('Base' inside
    'Base Set 2' doesn't count)."""
    spans = {key: _phrase_spans(key, text) for key in {_set_name_key(ref) for ref in refs} - {""}}
    names = _uncovered(spans)
    out: list[dict[str, Any]] = []
    for ref in refs:
        key = _set_name_key(ref)
        if key in names and not any(item["set_id"] == ref["set_id"] for item in out):
            out.append(ref)
    out.sort(key=lambda ref: min(start for start, _ in spans[_set_name_key(ref)]))
    return out[:MAX_SET_TILES]


def cards_beside_sets(
    cards: list[dict[str, Any]], sets: list[dict[str, Any]], text: str, *, keep_ids: frozenset[str] | set[str] = frozenset()
) -> list[dict[str, Any]]:
    """With set tiles showing, only the cards the text names itself stay (a card
    name seen only inside a set name doesn't count), plus keep_ids (charted cards)."""
    set_keys = {_set_name_key(ref) for ref in sets} - {""}
    card_keys = {_name_key(card) for card in cards} - {""}
    names = _uncovered({key: _phrase_spans(key, text) for key in card_keys | set_keys})
    return [
        card for card in cards
        if str(card.get("card_id")) in keep_ids or (_name_key(card) in names and _name_key(card) not in set_keys)
    ]


def art_groups(conn: sqlite3.Connection, card_ids: list[str]) -> dict[str, str]:
    ids = list(dict.fromkeys(str(card_id) for card_id in card_ids if card_id))
    groups: dict[str, str] = {}
    try:
        for start in range(0, len(ids), 500):
            chunk = ids[start : start + 500]
            rows = conn.execute(
                "SELECT card_id, art_group_id FROM card_art_group_members "
                f"WHERE card_id IN ({','.join('?' * len(chunk))})",
                chunk,
            ).fetchall()
            groups.update({str(row[0]): str(row[1]) for row in rows})
    except sqlite3.OperationalError:  # no art tables on this DB
        return {}
    return groups


def artwork_groups(conn: sqlite3.Connection, card_ids: list[str]) -> dict[str, str]:
    """art_groups plus EN<->JP linked pairs (card_language_links) merged into one group,
    since a pair tagged before its link landed sits in two groups."""
    ids = list(dict.fromkeys(str(card_id) for card_id in card_ids if card_id))
    groups = art_groups(conn, ids)
    if not ids:
        return groups
    try:
        rows = conn.execute(
            "SELECT card_id, counterpart_card_id FROM card_language_links "
            f"WHERE card_id IN ({','.join('?' * len(ids))})",
            ids,
        ).fetchall()
    except sqlite3.OperationalError:
        return groups
    wanted = set(ids)
    for source, target in rows:
        source, target = str(source), str(target)
        if target not in wanted:
            continue
        key = groups.get(source) or groups.get(target) or source
        stale = {groups.get(source), groups.get(target)} - {None, key}
        for card_id, group in list(groups.items()):
            if group in stale:
                groups[card_id] = key
        groups[source] = groups[target] = key
    return groups


MAX_ART_TILES = 3
_ASKS_JAPANESE = re.compile(r"\b(japanese|jp|jpn)\b", re.IGNORECASE)


def art_search_tiles(
    tiles: list[dict[str, Any]], groups: dict[str, str], *, question: str, text: str
) -> list[dict[str, Any]]:
    """Art/vibe answers: one tile per artwork across languages (English unless the
    user asked for Japanese), named cards first, at most MAX_ART_TILES."""
    preferred = "japanese" if _ASKS_JAPANESE.search(question or "") else "english"
    tiles = collapse_same_art(tiles, groups, preferred_language=preferred)[0]
    named = _named_ids(tiles, text)
    ordered = [tile for tile in order_by_mention(tiles, text) if id(tile) in named]
    ordered += [tile for tile in tiles if id(tile) not in named]
    return ordered[:MAX_ART_TILES]


def _language(item: dict[str, Any]) -> str:
    language = str(item.get("language") or "").strip().casefold()
    if language:
        return language
    return "japanese" if "_ja-" in str(item.get("card_id") or "") else "english"


def collapse_same_art(
    items: list[dict[str, Any]],
    groups: dict[str, str],
    *,
    preferred_language: str | None = None,
    across_languages: bool = True,
) -> tuple[list[dict[str, Any]], int]:
    """One item per artwork (art group), in the slot of its first appearance;
    within a group the preferred language wins. across_languages=False merges
    only same-language reprints, so an EN/JP counterpart pair stays."""
    preferred = (preferred_language or "").casefold() or None
    slots: dict[Any, int] = {}
    out: list[dict[str, Any]] = []
    for item in items:
        group = groups.get(str(item.get("card_id")))
        key = None if group is None else (group if across_languages else (group, _language(item)))
        if key is None or key not in slots:
            if key is not None:
                slots[key] = len(out)
            out.append(item)
            continue
        index = slots[key]
        if out[index].get("card_id") == item.get("card_id"):
            out.append(item)  # same card in another grade: not a duplicate artwork
        elif preferred and _language(out[index]) != preferred and _language(item) == preferred:
            out[index] = item
    return out, len(items) - len(out)


def watchlist_order(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cards with a target first (closest to it first), then by market price, unpriced last."""

    def key(item: dict[str, Any]) -> tuple[int, float]:
        price, target = item.get("price_usd"), item.get("target_price_usd")
        priced = isinstance(price, (int, float)) and not isinstance(price, bool)
        if isinstance(target, (int, float)) and target > 0:
            return (0, price / target) if priced else (1, 0.0)
        return (2, -float(price)) if priced else (3, 0.0)

    return sorted(items, key=key)


def is_price_list_answer(
    cards: list[dict[str, Any]], charts: list[dict[str, Any]], sparkline_windows: dict[str, tuple[str, str | None]]
) -> bool:
    """2+ cards in a price answer (a chart, or a ranking tool's sparklines): the app
    draws every card as a compact row with its own sparkline, so each card needs one."""
    return len(cards) >= 2 and (bool(charts) or any(card["card_id"] in sparkline_windows for card in cards))


def list_sparkline_window(
    card_id: str, charts: list[dict[str, Any]], sparkline_windows: dict[str, tuple[str, str | None]]
) -> tuple[str, str | None]:
    """(range, variant) for a listed card without a ranking-tool window: its own
    chart's series, else the range the other rows use, else 90 days."""
    for chart in charts:
        if str(chart.get("card_id")) == card_id and not chart.get("grader"):
            return str(chart.get("range") or LIST_SPARKLINE_DEFAULT_RANGE), chart.get("variant")
    ranges = Counter(window[0] for window in sparkline_windows.values())
    return (ranges.most_common(1)[0][0] if ranges else LIST_SPARKLINE_DEFAULT_RANGE), None


def downsample(values: list[Any], size: int) -> list[Any]:
    if len(values) <= size:
        return values
    step = (len(values) - 1) / (size - 1)
    return [values[round(i * step)] for i in range(size)]


def _card_label(card: dict[str, Any]) -> str:
    where = " ".join(part for part in (str(card.get("setName") or "").strip(), str(card.get("number") or "").strip()) if part)
    return f"{card.get('name')} ({where})" if where else str(card.get("name"))


_MOVERS_QUESTION = re.compile(
    r"\b(gainers?|losers?|movers?|biggest (gain|drop|jump|loss|fall|mover)s?|"
    r"(up|down|risen|fallen|grown|gained|lost|dropped|fell|rose|climbed|jumped) the most)\b",
    re.IGNORECASE,
)
MOVER_LEADER_KEYS = ("top_gainer_by_usd", "top_gainer_by_pct", "top_loser_by_usd", "top_loser_by_pct")
MOVER_KEYS = ("range", "movers_page", "movers", *MOVER_LEADER_KEYS, "movers_basis", "change_note")
MOVERS_BASIS = (
    "movers is one entry per card, ranked by movers_page.ranked_by (usd = change_usd, dollars), numbers first..last of "
    "total. from_usd -> to_usd is one copy's price at the start and now; change_usd is the total for every copy owned. "
    "Each is the card's MARKET move over the range, even for cards added during it. The top_*_by_usd / top_*_by_pct "
    "leaders are over the whole collection, percent among single cards worth $3 or more."
)


# --- answer-shaping hints in tool results ---------------------------------------

MAX_CHOICE_TILES = 6
MAX_EDITION_ROWS = 20
_PRICE_QUESTION = re.compile(r"\b(how much|price|priced|worth|value|cost|costs|going for)\b", re.IGNORECASE)
# Rankings, history, the user's own cards, lists: not a single-card price lookup.
_NOT_SINGLE_LOOKUP = re.compile(
    r"\b(most|cheapest|priciest|expensive|top|best|highest|lowest|history|trend|chart|over time|why|all|every|"
    r"cards|list|show|my|i own|under|over|below|above)\b|\d",
    re.IGNORECASE,
)
# Rankings and lists span printings: owning one doesn't make it the card meant.
_RANKING_QUESTION = re.compile(
    r"\b(most|cheapest|priciest|expensive|top|best|highest|lowest|all|every|list|under|over|below|above)\b",
    re.IGNORECASE,
)
CONDITION_NAMES = {"NM": "Near Mint", "LP": "Lightly Played", "MP": "Moderately Played", "HP": "Heavily Played",
                   "DMG": "Damaged"}


def _printing_label(item: dict[str, Any]) -> str:
    where = str(item.get("set") or "").strip()
    if item.get("number"):
        where = f"{where} #{item['number']}".strip()
    return where


def _named_printings(result: dict[str, Any], card_filter: Any, question: str) -> list[dict[str, Any]]:
    """One item per (set, number) of the card the filter names (no set filter); [] otherwise."""
    flt = card_filter if isinstance(card_filter, dict) else {}
    text = str(flt.get("text") or "").strip()
    if not text or flt.get("set"):
        return []
    items = [item for item in result.get("results") or [] if isinstance(item, dict) and item.get("card_id")]
    exact = [item for item in items if str(item.get("name") or "").casefold() == text.casefold()]
    candidates = exact or items
    lowered = (question or "").casefold()
    named_sets = [item for item in candidates if item.get("set") and str(item["set"]).casefold() in lowered]
    if named_sets:
        candidates = named_sets
    printings: dict[tuple[str, str], dict[str, Any]] = {}
    for item in candidates:
        printings.setdefault((str(item.get("set") or ""), str(item.get("number") or "")), item)
    return list(printings.values())


def owned_printing_hint(conn: Any, owner_user_id: str, result: dict[str, Any], card_filter: Any,
                        question: str) -> dict[str, Any]:
    """Several printings match but the user owns exactly one: that one is the card they mean."""
    if _RANKING_QUESTION.search(question or ""):
        return {}
    printings = _named_printings(result, card_filter, question)
    if len(printings) < 2:
        return {}
    ids =[str(item["card_id"]) for item in printings]
    marks = ",".join("?" for _ in ids)
    copies = conn.execute(
        "SELECT DISTINCT card_id, TRIM(COALESCE(grader, '')), TRIM(COALESCE(grade, '')) FROM deck_entries "
        f"WHERE owner_user_id = ? AND quantity > 0 AND card_id IN ({marks})",
        [owner_user_id, *ids],
    ).fetchall()
    owned = list(dict.fromkeys(str(row[0]) for row in copies))
    if len(owned) != 1:
        return {}
    item = next(item for item in printings if str(item["card_id"]) == owned[0])
    note = f"The user owns only {item.get('name')} ({_printing_label(item)}): use this printing."
    slabs = sorted({f"{grader} {grade}".strip() for _, grader, grade in copies if grader})
    if slabs:
        # price_usd here is the RAW price: "your Charizard is $1,019.67" was said of a $409,539.86 PSA 10.
        raw_too = any(not grader for _, grader, _ in copies)
        note += (
            f" {'They own it raw and as' if raw_too else 'Their only copy is graded:'} {', '.join(slabs)}. price_usd in "
            "this result is the raw price, so it is not what the graded copy is worth: call get_my_collection with "
            f"filter.text \"{item.get('name')}\" and give their copy's price with its grade. Label a raw price as raw."
        )
    return {"resolved_owned_card_id": owned[0], "resolved_owned_note": note}


# --- a printing the user named ("shining celebi 1st es", prod 2027-01-01) ------------------
# Search rows carry the main printing's price, so the Unlimited $949.99 answered a 1st Edition question.
_FIRST_EDITION = re.compile(r"\b(?:1st|first)\s+(?:ed|es|edition)\b", re.IGNORECASE)
_ENDS_IN_FIRST = re.compile(r"^(?!.*\b(?:my|the|came|is|was)\b)(?:\S+\s+){1,3}1st\W*$", re.IGNORECASE)  # "shining celebi 1st"
_SHADOWLESS = re.compile(r"\bshadow\s?less\b", re.IGNORECASE)
_REVERSE = re.compile(r"\breverse(?:\s+holo\w*)?\b", re.IGNORECASE)
# A comparison, a trade, a ranking, a graded copy or "not 1st edition": one printing's raw price isn't the answer.
_NOT_ONE_PRINTING = re.compile(
    r"\b(?:unlimited|vs|versus|compare[ds]?|difference|trade|not|non|isn'?t|without|no|or|than|cards|holos|list|all|every"
    r"|psa|bgs|cgc|sgc|tag|slab|slabbed|graded?|grading)\b", re.IGNORECASE
)
_VERSION_SUFFIX = re.compile(r"[ -](?:v|vmax|vstar|v-union|ex|gx|break|lv\.?\s?x)", re.IGNORECASE)


def asked_edition(question: str) -> str | None:
    """The printing a raw-price question names: "firstedition", "shadowless", both, "reverse", or None."""
    q = (question or "").replace("’", "'")
    if _NOT_ONE_PRINTING.search(q) or _RANKING_QUESTION.search(q):
        return None
    first = bool(_FIRST_EDITION.search(q) or _ENDS_IN_FIRST.search(q))
    if _SHADOWLESS.search(q):
        return "firstedition shadowless" if first else "shadowless"
    return "firstedition" if first else "reverse" if _REVERSE.search(q) else None


def _edition_key(label: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(label).casefold()).replace("1stedition", "firstedition")


def _is_edition(label: str, edition: str) -> bool:
    key = _edition_key(label)
    if edition == "shadowless" and "firstedition" in key:
        return False
    return all(part in key for part in edition.split())


def _priced_as(item: dict[str, Any], printing: str, price: float | None) -> dict[str, Any]:
    """A card row at the named printing's price; the main printing's price stays beside it."""
    row = {key: value for key, value in item.items() if key not in _PRICE_FLAG_KEYS}
    return {**row, "variant": printing, "price_usd": price, "main_printing_price_usd": item.get("price_usd")}


_PRICE_FLAG_KEYS = frozenset(
    {"price_stale", "price_untrusted", "price_untrusted_reason", "price_as_of", "price_source"})
_NO_EDITION_PRICE = (
    "{card} has a {printing} printing but no reliable price for it: say so. main_printing_price_usd is another printing's "
    "price, never theirs."
)


def named_printing_prices(
    toolbox: Any, result: dict[str, Any], card_filter: Any, question: str, *, only_id: str | None = None
) -> dict[str, Any]:
    """The named card's rows at the raw price of the printing the user named. only_id: the copy they own.
    {} when no row has that printing."""
    edition = asked_edition(question)
    if edition is None:
        return {}
    text = str((card_filter or {}).get("text") or "").strip().casefold() if isinstance(card_filter, dict) else ""
    rows = [item for item in result.get("results") or [] if isinstance(item, dict) and item.get("card_id")]
    named = [item for item in rows if text and str(item.get("name") or "").casefold() == text] or rows
    if only_id:
        named = [item for item in named if str(item["card_id"]) == only_id]
    elif edition != "reverse" and named and not (card_filter or {}).get("set"):
        # The page holds a few of 263 Pikachu: the ones with this edition may not be on it.
        have = {str(item["card_id"]) for item in named}
        named = [*named, *toolbox.edition_siblings(str(named[0].get("name") or ""), have)]
    priced: dict[str, dict[str, Any]] = {}
    for item in named[:MAX_EDITION_ROWS]:
        found = toolbox.edition_price(str(item["card_id"]), edition)
        if found:
            priced[str(item["card_id"])] = _priced_as(item, *found)
    if not priced:
        return {}
    out: dict[str, Any] = {"results": [
        *priced.values(), *(item for item in rows if str(item["card_id"]) not in priced)
    ]}
    english = [item for item in priced.values() if not is_japanese_card(str(item["card_id"]), item.get("language"))]
    candidates = english or list(priced.values())
    if edition != "reverse" and len(candidates) == 1 and not only_id:
        item = candidates[0]
        card = f"{item.get('name')} ({_printing_label(item)})"
        out["default_printing_card_id"] = str(item["card_id"])
        out["default_printing_note"] = f"{card} is the card with the {item['variant']} printing they named: answer for it, " + (
            f"show only that card, and call its price the raw {item['variant']} price. Don't ask which one."
            if item["price_usd"] is not None else "and show only that card. " + _NO_EDITION_PRICE.format(
                card="It", printing=item["variant"])
        )
    else:
        out["named_printing_note"] = (
            "Rows with a variant carry that printing's raw price: say which printing it is. A null price_usd there means no "
            "reliable price for that printing: say so, and never give main_printing_price_usd as its price."
        )
    return out


_GOLD_RARITY = re.compile(r"\b(hyper|gold)\b", re.IGNORECASE)
_HISTORY_QUESTION = re.compile(r"\b(chart|graph|history|trend|trending|doing|over time)\b", re.IGNORECASE)


def default_printing_hint(conn: Any, result: dict[str, Any], card_filter: Any, question: str) -> dict[str, Any]:
    """Several printings of one card, all in ONE set: answer for the priciest one instead of
    asking which (owner, 2026-11-21: "it should have given the expensive one"). Gold / Hyper
    Rare printings count only when the user asks for gold; English is preferred."""
    q = question or ""
    if not (_PRICE_QUESTION.search(q) or _HISTORY_QUESTION.search(q)) or _RANKING_QUESTION.search(q):
        return {}
    flt = card_filter if isinstance(card_filter, dict) else {}
    text = str(flt.get("text") or "").strip().casefold()
    items = [item for item in result.get("results") or [] if isinstance(item, dict) and item.get("card_id")]
    named = [item for item in items if text and str(item.get("name") or "").casefold() == text]
    english = [item for item in named if not is_japanese_card(str(item["card_id"]), item.get("language"))]
    candidates = english or named
    lowered = q.casefold()
    in_named_set = [item for item in candidates if item.get("set") and str(item["set"]).casefold() in lowered]
    candidates = in_named_set or candidates
    if len({str(item.get("card_id")) for item in candidates}) < 2:
        return {}
    if len({str(item.get("set") or "") for item in candidates}) != 1:
        return {}  # different sets: which one is a real question (Charizard)
    ids = [str(item["card_id"]) for item in candidates]
    rarities = {
        str(row[0]): str(row[1] or "")
        for row in conn.execute(
            f"SELECT id, rarity FROM cards WHERE id IN ({','.join('?' for _ in ids)})", ids
        ).fetchall()
    }
    wants_gold = bool(_GOLD_RARITY.search(q))
    pool = [item for item in candidates if bool(_GOLD_RARITY.search(rarities.get(str(item["card_id"]), ""))) == wants_gold]
    priced = [item for item in (pool or candidates) if isinstance(item.get("price_usd"), (int, float))]
    if not priced:
        return {}
    pick = max(priced, key=lambda item: float(item["price_usd"]))
    others = [_printing_label(item) for item in candidates if item is not pick]
    return {
        "default_printing_card_id": str(pick["card_id"]),
        "default_printing_note": (
            f"The user didn't name a printing: use {pick.get('name')} ({_printing_label(pick)}), the most "
            "valuable one. Don't ask which one. Answer for it (call get_price_history for it when they ask "
            "about a chart, trend or how it's doing), show only that card, and mention the other printings "
            f"({', '.join(others[:3])}) in one short clause at the end."
        ),
    }


def ambiguity_hint(result: dict[str, Any], card_filter: Any, question: str) -> dict[str, Any]:
    """{ambiguous, ask_which} when a price question names a card (no set/number) and the
    lookup found several printings; {} when one printing clearly matches."""
    if not _PRICE_QUESTION.search(question or "") or _NOT_SINGLE_LOOKUP.search(question or ""):
        return {}
    candidates = _named_printings(result, card_filter, question)
    if len(candidates) < 2:
        return {}
    text = str((card_filter or {}).get("text") or "").strip()
    options = [_printing_label(item) for item in candidates[:3]]
    name = str(candidates[0].get("name") or text)
    return {
        "ambiguous": True,
        "ask_which": f"Which {name} do you mean: {', '.join(options[:-1])} or {options[-1]}?",
        "ambiguity_note": "Several printings match. Ask which one (set and number) instead of quoting one price.",
    }


def collection_total_first(result: dict[str, Any], card_filter: Any, question: str) -> dict[str, Any]:
    """Scoped collection-value answers lead with the scope's total: put it first and name the scope."""
    flt = card_filter if isinstance(card_filter, dict) else {}
    game = flt.get("game") if flt.get("game") not in (None, "any") else None
    head: dict[str, Any] = {"total_value_usd": result.get("total_value_usd"), "total_count": result.get("total_count")}
    if game:
        head["scope_label"] = game_display_name(game)
    if is_collection_value_question(question):
        head["answer_first"] = "Give total_value_usd first: it is the value of every matching holding."
    return {**head, **{key: value for key, value in result.items() if key not in head}}


def not_counted_line(count: int) -> str:
    """The app's line under a collection total ("2 cards not counted — no recent price"), as a sentence."""
    return "1 card isn't counted — no recent price." if count == 1 else f"{count:,} cards aren't counted — no recent price."


def with_not_counted(result: dict[str, Any]) -> dict[str, Any]:
    """Drops the price-quality exclusion fields from a collection total. Stale prices already count
    (like the app); the app shows no "N cards not counted" line, so chat doesn't either (owner 2026-12-01)."""
    return {
        key: value for key, value in result.items()
        if key not in ("stale_price_count", "untrusted_price_count", "excluded_price_note",
                       "excluded_holding_count", "excluded_card_count")
    }


def neutral_art_coverage(coverage: dict[str, Any]) -> dict[str, Any]:
    """Coverage stats without tag wording, so the answer never talks about 'tags'."""
    covered, total = coverage.get("tagged_cards"), coverage.get("catalog_cards")
    out: dict[str, Any] = {"described_cards": covered, "catalog_cards": total}
    if isinstance(covered, int) and isinstance(total, int):
        out["note"] = f"Artwork descriptions cover {covered:,} of {total:,} cards so far."
    return out


def history_summary(result: dict[str, Any], card: dict[str, Any] | None) -> str:
    """'Charizard ex (151 #199/165), Near Mint Holofoil: $374.44 on 2026-08-22 -> $287.93 on 2026-11-18 (-23.10%).'"""
    if result.get("grader"):
        basis = f"{result['grader']} {result.get('grade')}"
    else:
        code = str(result.get("condition") or "NM")
        basis = CONDITION_NAMES.get(code, code)
    if result.get("variant"):
        basis += f" {result['variant']}"
    who = ""
    if card:
        where = " ".join(p for p in (str(card.get("setName") or ""), f"#{card['number']}" if card.get("number") else "") if p)
        who = f"{card.get('name')}" + (f" ({where})" if where else "") + ", "
    first, last = result.get("first_usd"), result.get("last_usd")
    if not isinstance(first, (int, float)) or not isinstance(last, (int, float)):
        return f"{who}{basis}."
    move = f" ({(last - first) / first * 100:+.2f}%)" if first else ""
    return f"{who}{basis}: ${first:,.2f} on {result.get('first_date')} -> ${last:,.2f} on {result.get('last_date')}{move}."


def is_movers_question(question: str) -> bool:
    return bool(_MOVERS_QUESTION.search(question or ""))


def movers_only(summary: dict[str, Any]) -> dict[str, Any]:
    """Gainers/losers questions: just the page of movers, no collection value or overall change to mention,
    and only the leaders of the side asked about."""
    out = {key: summary[key] for key in MOVER_KEYS if key in summary}
    other_side = {"up": "top_loser_", "down": "top_gainer_"}.get((out.get("movers_page") or {}).get("direction"))
    if other_side:
        out = {key: value for key, value in out.items() if not key.startswith(other_side)}
    if (out.get("movers_page") or {}).get("singles_only"):
        # The dollar leaders count sealed products; the question was about cards.
        out = {key: value for key, value in out.items() if not (key in MOVER_LEADER_KEYS and key.endswith("_usd"))}
    if "movers_basis" in out:
        out["movers_basis"] = MOVERS_BASIS
    return out


def with_photo_printing(spec: dict[str, Any], turn: TurnWrites) -> dict[str, Any]:
    """An add of a photo's card that names no printing gets the one the photo shows."""
    printing = turn.photo_printings.get(str(spec.get("card_id") or ""))
    if not printing or spec.get("variant_name") or spec.get("grader") or spec.get("grade"):
        return spec
    return {**spec, "variant_name": printing}


class AssistantToolbox:
    """Sync tool execution; the engine runs each call in a worker thread."""

    def __init__(self, tools: CollectionTools) -> None:
        self.tools = tools
        self.policy = USER_POLICY

    @property
    def conn(self):
        return self.tools.conn

    def run(
        self, name: str, arguments: dict[str, Any], *, owner_user_id: str, turn: TurnWrites | None = None
    ) -> ToolOutcome:
        identity = RequestIdentity(user_id=owner_user_id, auth_source="assistant")
        if turn is not None and name in ("propose_add_to_collection", ADD_NOW_TOOL):
            arguments = with_photo_printing(dict(arguments or {}), turn)
        try:
            with self.tools.service.request_identity_context(identity):
                if name in READ_TOOLS:
                    return self._read(name, dict(arguments or {}), owner_user_id, question=turn.question if turn else "")
                if name == "propose_add_to_collection":
                    return self._propose_add(dict(arguments or {}), owner_user_id)
                if name == ADD_NOW_TOOL:
                    return self._add_now(dict(arguments or {}), owner_user_id, turn)
                if name in collection_moves.TOOLS or name in collection_moves.LEGACY_NAMES:
                    return collection_moves.run(
                        self, name, dict(arguments or {}), owner_user_id, turn, ToolOutcome, ToolInputError
                    )
                if name in help_actions.TOOLS:
                    return self._help(
                        name, dict(arguments or {}), owner_user_id, buttons=bool(turn is not None and turn.link_actions)
                    )
                if name == "propose_watch_card":
                    return self._propose_watch(dict(arguments or {}), owner_user_id)
                if name in VERDICT_TOOLS:
                    return self._verdict(name, dict(arguments or {}), owner_user_id, turn)
                if name == "convert_currency":
                    return ToolOutcome(self._convert_currency(dict(arguments or {})))
                if name == "list_my_collections":
                    return ToolOutcome(self.list_my_collections(owner_user_id))
                if name == "propose_remove_holding":
                    return self._propose_remove(dict(arguments or {}), owner_user_id)
                if name in tray_actions.TRAY_TOOLS:
                    return self._propose_tray(name, dict(arguments or {}), turn)
                if name in bulk_actions.BULK_TOOLS:
                    return self._bulk(name, dict(arguments or {}), owner_user_id, turn)
            return ToolOutcome({"error": f"Unknown tool {name}."}, is_error=True)
        except (ToolInputError, tray_actions.TrayInputError) as error:
            return ToolOutcome({"error": str(error)}, is_error=True)
        except Exception:  # noqa: BLE001 - never leak internals to the model
            logger.exception("assistant tool %s failed", name)
            return ToolOutcome({"error": "Ekalight could not complete this lookup."}, is_error=True)

    # --- reads ---------------------------------------------------------------

    def _convert_currency(self, args: dict[str, Any]) -> dict[str, Any]:
        currency = str(args.get("currency") or "").strip().upper()
        amounts = args.get("amounts_usd")
        if currency not in CHAT_CURRENCIES:
            raise ToolInputError(f"currency must be one of {', '.join(CHAT_CURRENCIES)}.")
        if not isinstance(amounts, list) or not 1 <= len(amounts) <= 20 or not all(
            isinstance(amount, (int, float)) and not isinstance(amount, bool) for amount in amounts
        ):
            raise ToolInputError("amounts_usd needs 1 to 20 numbers.")
        snapshot = ensure_fx_rate_snapshot(self.conn, base_currency="USD", quote_currency=currency)
        rate = (snapshot or {}).get("rate")
        if not isinstance(rate, (int, float)) or rate <= 0:
            return {"error": "No exchange rate right now: give the USD price and say so."}
        return {
            "currency": currency,
            "symbol": CHAT_CURRENCIES[currency],
            "converted": [{"usd": amount, "amount": round(amount * rate, 2)} for amount in amounts],
            "note": "Approximate: say 'about'.",
        }

    def _owns_anything(self, owner_user_id: str) -> bool:
        """Cards in a hidden collection count: totals skip them, but the collection isn't empty."""
        return self.conn.execute(
            "SELECT 1 FROM deck_entries WHERE owner_user_id = ? AND quantity > 0 LIMIT 1", (owner_user_id,)
        ).fetchone() is not None

    def edition_siblings(self, name: str, have: set[str]) -> list[dict[str, Any]]:
        """Same-name cards outside `have` whose stored prices include a 1st Edition or Shadowless printing."""
        rows = self.conn.execute(
            "SELECT c.id FROM cards c JOIN card_price_snapshots s ON s.card_id = c.id WHERE c.name = ? "
            "AND (s.raw_contexts_json LIKE '%First Edition%' OR s.raw_contexts_json LIKE '%Shadowless%') LIMIT ?",
            (name, MAX_EDITION_ROWS),
        ).fetchall()
        ids = [str(row[0]) for row in rows if str(row[0]) not in have]
        return list(self.tools._summaries(ids).values()) if ids else []

    def edition_price(self, card_id: str, edition: str) -> tuple[str, float | None] | None:
        """(printing name, near-mint raw USD price) of the card's printing that asked_edition() names; None when
        it has none. The price is None when it is old, or a 1st Edition below the Unlimited one: 510 of 4,460
        stored 1st Edition prices were, Base Charizard at $500 among them (prod 2027-01-01)."""
        row = price_snapshot_row(self.conn, card_id)
        if row is None:
            return None
        stored = _raw_contexts_payload(row["raw_contexts_json"])["variants"]

        def near_mint(label: str) -> float | None:
            price = self.printing_price(card_id, label)
            if price is None and str(row["updated_at"] or "")[:10] >= price_quality.stale_cutoff():
                cell = ((stored.get(label) or {}).get("conditions") or {}).get("NM") or {}
                price = cell.get("market") if cell.get("currencyCode") == "USD" else None
            return float(price) if isinstance(price, (int, float)) and price > 0 else None

        labels = list(dict.fromkeys([*photo_printing.printing_entries(row["main_raw_printings_json"]), *stored]))
        matches = sorted((label for label in labels if _is_edition(label, edition)), key=lambda label: (
            "shadowless" in label.casefold() and "shadowless" not in edition, len(label)))
        if not matches:
            return None
        priced = next(((label, price) for label in matches if (price := near_mint(label)) is not None), None)
        if priced is None:
            return printing_name(matches[0]) or matches[0], None
        label, price = priced
        if "firstedition" in _edition_key(label):
            later = [near_mint(other) for other in labels if _edition_key(other).startswith("unlimited")]
            if any(other is not None and other > price for other in later):
                price = None
        return printing_name(label) or label, price

    def _owned_version(
        self, owner_user_id: str, result: dict[str, Any], card_filter: Any, question: str
    ) -> dict[str, Any]:
        """They said "hisuian zoroark" and own only Hisuian Zoroark V: that one leads the choices (prod 2027-01-01)."""
        flt = card_filter if isinstance(card_filter, dict) else {}
        text = " ".join(str(flt.get("text") or "").split())
        narrowed = any(value not in (None, "", "any", "single", [], {}) for key, value in flt.items() if key not in ("text", "game"))
        if not text or narrowed or _RANKING_QUESTION.search(question or ""):
            return {}
        rows = self.conn.execute(
            "SELECT DISTINCT c.id, c.name FROM deck_entries e JOIN cards c ON c.id = e.card_id "
            "WHERE e.owner_user_id = ? AND e.quantity > 0 AND lower(substr(c.name, 1, ?)) = ?",
            (owner_user_id, len(text), text.lower()),
        ).fetchall()
        owned = [(str(row[0]), str(row[1])) for row in rows]
        # Owning the plain card too, or several versions, leaves it open which one they mean.
        if len(owned) != 1 or not _VERSION_SUFFIX.fullmatch(owned[0][1][len(text):]):
            return {}
        card_id = owned[0][0]
        rest = [item for item in result.get("results") or [] if not (isinstance(item, dict) and item.get("card_id") == card_id)]
        item = self.tools._summaries([card_id]).get(card_id)
        if item is None or not rest:
            return {}
        label = f"{item.get('name')} ({_printing_label(item)})"
        return {
            "results": [item, *rest],
            "owned_version_card_id": card_id,
            "owned_version_note": (
                f"The user owns {label}, so they may mean that one. Name it first as the one they own, then ask whether "
                "they mean it or one of the others, and show it first."
            ),
        }

    def _pro_gated(self, owner_user_id: str) -> bool:
        """Ekalight Pro free-tier limits apply to this caller. Never blocks on a read error."""
        try:
            return pro_entitlements.gated(self.conn, owner_user_id)
        except Exception:  # noqa: BLE001
            logger.exception("assistant pro gate read failed")
            return False

    def _read(self, name: str, args: dict[str, Any], owner_user_id: str, *, question: str = "") -> ToolOutcome:
        if name == "worth_grading":
            return self._worth_grading(args, owner_user_id)
        gated_graders = False
        if name == "grading_upside" and self._pro_gated(owner_user_id):
            # Compare graders is Pro: a free caller gets PSA only (+ a note for the answer).
            others = [g for g in args.get("graders") or [] if str(g).upper() != "PSA"]
            if others:
                args = {**args, "graders": ["PSA"]}
                gated_graders = True
        kwargs: dict[str, Any] = {}
        if name in FILTER_TOOLS:
            kwargs["card_filter"] = args.get("filter")
        if name in MODEL_LIMITS:
            default = {
                # Investing answers name at most 3 cards: the model sees about that many.
                "get_my_collection": 25, "get_my_watchlist": 25, "find_price_lows": 3, "find_new_highs": 3,
                "find_movers": 3,
            }.get(name, 10)
            try:
                limit = int(args.get("limit") or default)
            except (TypeError, ValueError):
                limit = default
            kwargs["limit"] = max(1, min(limit, MODEL_LIMITS[name]))
        for key in ("owned", "sort", "cursor", "collection_id", "budget_usd", "card_id", "card_ids", "condition",
                    "grader", "grade", "variant", "game", "window", "min_price_usd", "max_price_usd", "holding_type",
                    "direction", "rank_by", "include_energy_trainers", "graders"):
            if args.get(key) is not None:
                kwargs[key] = args[key]
        if "range" in args and args["range"] is not None:
            kwargs["range_key"] = args["range"]
        movers = name == "get_portfolio_summary" and (args.get("focus") == "movers" or is_movers_question(question))
        if movers:
            # The engine already resolved the page (first or next); a direct call gets the first one.
            wanted = args if "offset" in args else mover_pages.first_page(args, question)
            kwargs = {"range_key": wanted["range"], "movers_page": {
                key: wanted.get(key) for key in ("direction", "rank_by", "singles_only", "offset", "count")
            }}
        if name == "grading_upside" and isinstance(kwargs.get("card_ids"), list):
            # The answer compares every candidate in a table; three keep it readable.
            kwargs["card_ids"] = kwargs["card_ids"][:MAX_GRADING_CANDIDATES]
        if name == "get_card":
            kwargs["include_holdings"] = True
        if name == "find_missing" and "sort" not in kwargs and "budget_usd" not in kwargs:
            kwargs["sort"] = "value_desc"  # chase cards first; cheapest only for budget questions
        try:
            self.policy.check_inputs(kwargs.get("card_filter"), sort=kwargs.get("sort"), owned=kwargs.get("owned"))
        except ValueError as error:
            raise ToolInputError(str(error)) from None
        result = self.policy.shape(getattr(self.tools, name)(owner_user_id, **kwargs))
        if name == "search_cards" and isinstance(result, dict) and uses_art_filters(kwargs.get("card_filter") or {}):
            result = self._collapse_art_results(result, kwargs.get("card_filter") or {}, question)
        if name == "get_portfolio_summary" and isinstance(result, dict):
            empty = movers and not result.get("holdings_count") and not self._owns_anything(owner_user_id)
            result = movers_only(result) if movers else result
            if empty:
                # "No price history for these holdings" was read as "prices stayed flat" (prod 2026-12-31).
                result.update(collection_empty=True, change_note="The user's collection is empty: no cards to move.")
        if name in ("get_portfolio_summary", "get_my_collection") and isinstance(result, dict):
            result.pop("unpriced_count", None)  # owner (L001): no unpriced-holdings note
            result = with_not_counted(result)
        if name == "get_my_collection" and isinstance(result, dict):
            result = collection_total_first(result, kwargs.get("card_filter"), question)
        if name == "search_cards" and isinstance(result, dict) and not uses_art_filters(kwargs.get("card_filter") or {}):
            owned_hint = owned_printing_hint(self.conn, owner_user_id, result, kwargs.get("card_filter"), question)
            default_hint = owned_hint or default_printing_hint(self.conn, result, kwargs.get("card_filter"), question)
            owned_id = owned_hint.get("resolved_owned_card_id")
            # Their only copy is a slab: its graded price is the answer, not a printing's raw one.
            edition_hint = {} if "graded:" in str(owned_hint.get("resolved_owned_note")) else named_printing_prices(
                self, result, kwargs.get("card_filter"), question, only_id=owned_id)
            hint = {**owned_hint, **edition_hint} if edition_hint else (
                default_hint or ambiguity_hint(result, kwargs.get("card_filter"), question))
            plain_search = kwargs.get("owned") in (None, "any") and not kwargs.get("cursor")
            if not hint and plain_search:  # "how much is Charizard" keeps its own "which one?" (owner 2026-11-22)
                hint = self._owned_version(owner_user_id, result, kwargs.get("card_filter"), question)
            result = {**result, **hint}
            result = self._with_set_versions(result, kwargs.get("card_filter") or {})
        if name == "search_cards" and isinstance(result, dict) and isinstance(result.get("art_coverage"), dict):
            result = {**result, "art_coverage": neutral_art_coverage(result["art_coverage"])}
        if name == "get_card" and isinstance(result, dict) and (edition := asked_edition(question)):
            card_name = str(result.get("name") or "")
            slab_only = any(h.get("grader") for h in result.get("my_holdings") or [] if isinstance(h, dict))
            named = card_name and card_name.casefold() in question.casefold() or followups.is_fragment(question)
            found = self.edition_price(str(result.get("card_id") or ""), edition) if named and not slab_only else None
            if found:
                result = _priced_as(result, *found)
                result["named_printing_note"] = (
                    f"price_usd is the raw {found[0]} price, the printing they named." if found[1] is not None
                    else _NO_EDITION_PRICE.format(card=card_name, printing=found[0])
                )
        if name == "get_card" and isinstance(result, dict) and "tags" in result:
            result = {("artwork" if key == "tags" else key): value for key, value in result.items()}
        if name == "get_price_history" and isinstance(result, dict) and result.get("grader"):
            result = {**result, "has_psa10_sales": self.has_psa10_sales(str(result.get("card_id") or ""))}
        if name == "find_missing" and isinstance(result, dict) and isinstance(result.get("missing"), list):
            result = {**result, "shown": len(result["missing"])}
        if name == "get_price_history" and isinstance(result, dict) and result.get("points"):
            summary_card = card_by_id(self.conn, str(result.get("card_id") or ""))
            result = {**result, "summary": history_summary(result, summary_card)}
        if name == "get_my_watchlist" and isinstance(result, dict) and isinstance(result.get("items"), list):
            result["items"] = watchlist_order(result["items"])
            result["order"] = "target price set first (closest to target first), then market price high to low"
        if name in ("search_cards", "get_card"):
            result = with_finish(self.conn, result)
        chart = None
        if name == "get_price_history" and isinstance(result, dict):
            card = card_by_id(self.conn, str(result.get("card_id") or ""))
            chart = price_chart(
                result, name=card.get("name") if card else None, range_key=kwargs.get("range_key") or "90d"
            )
        verdict = grading_card(result) if name == "grading_upside" and isinstance(result, dict) else None
        if gated_graders and isinstance(result, dict):
            result = {**result, "pro_locked": (
                "Comparing BGS and CGC is Ekalight Pro. These are PSA's numbers; say other graders are in Pro."
            )}
        return ToolOutcome(strip_for_model(result), cards=result_refs(result), chart=chart, verdict=verdict)

    def _worth_grading(self, args: dict[str, Any], owner_user_id: str) -> ToolOutcome:
        card_ids = [str(card_id) for card_id in args.get("card_ids") or [] if str(card_id or "").strip()]
        service = self.tools.service
        gated = self._pro_gated(owner_user_id)
        free_rows = pro_entitlements.free_limits()["gradingPlanFreeRows"]
        expected = args.get("expected_grade")
        grade = collection_grading.normalize_expected_grade(expected)
        if expected is not None and grade is None:
            raise ToolInputError("expected_grade must be a PSA grade: 1 to 10, or a half grade from 1.5 to 8.5.")
        if grade is not None and not card_ids:
            raise ToolInputError("expected_grade needs card_ids: pass the card this conversation is about.")
        fee, shipped = args.get("grading_fee_usd"), args.get("include_shipping") is not False
        if fee is not None and (isinstance(fee, bool) or not isinstance(fee, (int, float)) or not 0 <= fee <= 10_000):
            raise ToolInputError("grading_fee_usd must be a dollar amount from 0 to 10000.")
        fees, costs = None, {}
        if fee is not None or not shipped:
            # The user's own costs: the app's plans use PSA's, so they are left out below.
            fees = grading_analysis.custom_fees(grading_analysis.load_psa_fees(), fee_usd=fee, include_shipping=shipped)
            costs = {"user_costs": {"grading_fee_usd": fee, "include_shipping": shipped}}
        if card_ids:
            # The question already counted; opening these cards in the app later today is free.
            grading_daily_caps.mark_cards_checked(self.conn, owner_user_id, card_ids, grading_daily_caps.usage_day())
            if grade is not None:
                result = collection_grading.expected_grade_answer(
                    service, self.conn, card_ids, grade, raw_condition=args.get("raw_condition"), fees=fees
                )
                result.update(costs)
                # Raw tiles show the normal market price; the answer names its own condition.
                tiles = [{**line, "price_usd": collection_grading.raw_price(service, str(line["card_id"]))}
                         for line in result["cards"]]
                return ToolOutcome(strip_for_model(result), cards=card_refs(tiles))
            result = collection_grading.cards_candidates(service, self.conn, card_ids, fees=fees)
            result.update(costs)
            lines = result["cards"]
            plans = None if costs else self._grading_plans(lambda: collection_grading.plans_for_cards(service, self.conn, card_ids))
            if plans:
                result = {**result, "plans": collection_grading.gate_card_plans(plans) if gated else plans}
        else:
            result = collection_grading.collection_candidates(service, self.conn, owner_user_id, fees=fees)
            result.update(costs)
            sentence = None if costs else collection_grading.list_sentence(result)
            summary = None if costs else self._grading_plans(lambda: collection_grading.plan_summary(service, owner_user_id))
            if summary:
                result = {**result, "plan_summary": collection_grading.gate_plan_summary(summary, free_rows) if gated else summary}
            if gated:
                # Grade my collection is Pro past the top rows; the chat list matches it.
                result = collection_grading.gate_candidates(result, free_rows)
            if sentence:
                locked = (result.get("locked") or {}).get("count")
                result = {**result, "list_answer": sentence + (
                    f" Ekalight Pro unlocks the other **{locked}**." if locked else "")}
            # The list card shows every card; no tiles, and the AI reads only the top few.
            return ToolOutcome(
                strip_for_model(collection_grading.for_model(result)),
                verdict=collection_grading.list_card(result),
            )
        # Tiles are exactly the cards the answer names, best first.
        return ToolOutcome(strip_for_model(result), cards=card_refs(lines))

    @staticmethod
    def _grading_plans(build: Any) -> Any:
        """The multi-grader plan rides along with the PSA lines; never breaks the PSA answer."""
        try:
            return build()
        except Exception:  # noqa: BLE001
            logger.exception("worth_grading plan failed")
            return None

    # --- verdict tools (deal / trade) ------------------------------------------

    def _verdict(self, name: str, args: dict[str, Any], owner_user_id: str, turn: TurnWrites | None) -> ToolOutcome:
        verdicts = VerdictTools(self.tools)
        if name == "check_deal":
            result, refs = verdicts.check_deal(
                owner_user_id, cards=args.get("cards"), asking_total_usd=args.get("asking_total_usd"),
                side=args.get("side"), context_card_ids=tuple(getattr(turn, "context_card_ids", ()) or ()),
            )
            card = deal_card(result)
        else:
            result, refs = verdicts.compare_trade(owner_user_id, side_a=args.get("side_a"), side_b=args.get("side_b"))
            card = trade_card(result)
        candidates = [c for problem in result.get("ambiguous") or [] for c in problem.get("candidates") or []]
        if candidates:
            # Ambiguous names: the candidates are the tiles to pick from; no card verdict.
            return ToolOutcome(strip_for_model(result), cards=card_refs(candidates) + refs)
        return ToolOutcome(strip_for_model(result), cards=refs, verdict=card)

    # --- button answers (help_actions.py) -----------------------------------

    def _help(self, name: str, args: dict[str, Any], owner_user_id: str, *, buttons: bool = False) -> ToolOutcome:
        if name == help_actions.SELL_TOOL:
            return help_actions.sell_my_cards(self, args, owner_user_id, ToolOutcome, buttons=buttons)
        if name == help_actions.CAMERA_TOOL:
            return help_actions.camera_settings_help(ToolOutcome, buttons=buttons)
        return help_actions.share_collection_link(
            owner_user_id, ToolOutcome, lookup=self.handle_lookup, buttons=buttons
        )

    # Tests swap in a fake; None = Supabase user_profiles (help_actions.fetch_handle).
    handle_lookup = None

    # --- collections -----------------------------------------------------------

    def list_my_collections(self, owner_user_id: str) -> dict[str, Any]:
        rows = self.conn.execute(
            """
            SELECT c.id, c.name, c.hidden, c.sort_order,
                   (SELECT COALESCE(SUM(d.quantity), 0) FROM deck_entries d
                    WHERE d.owner_user_id = c.owner_user_id AND d.collection_id = c.id AND d.quantity > 0) AS cards
            FROM collections c WHERE c.owner_user_id = ? ORDER BY c.sort_order, c.created_at, c.id
            """,
            (owner_user_id,),
        ).fetchall()
        collections = [
            {
                "collection_id": str(row["id"]),
                "name": str(row["name"] or "").strip() or "Main Collection",
                "card_count": int(row["cards"] or 0),
                "hidden": bool(row["hidden"]),
                "is_default": index == 0,
            }
            for index, row in enumerate(rows)
        ]
        return {"collections": collections, "count": len(collections)}

    def has_psa10_sales(self, card_id: str) -> bool:
        """Any plain PSA 10 graded price on record for the card (any date)."""
        try:
            cells = self.tools._graded_history_cells(card_id, "PSA", "10", "0000-01-01")
        except sqlite3.OperationalError:
            return False
        return any(cells.values())

    def _with_set_versions(self, result: dict[str, Any], card_filter: dict[str, Any]) -> dict[str, Any]:
        """ "30th gengar": plain Gengars fill the page, so add that set's Gengar ex (followups.py)."""
        items = [item for item in result.get("results") or [] if isinstance(item, dict) and item.get("card_id")]
        named = followups.named_set_words(items, str(card_filter.get("text") or ""))
        if named is None:
            return result
        name, set_words = named
        game = card_filter.get("game")
        ids = followups.set_version_ids(self.conn, name, set_words, game=game if game not in (None, "any") else None)
        seen = {str(item["card_id"]) for item in items}
        summaries = self.tools._summaries([card_id for card_id in ids if card_id not in seen])
        shaped = self.policy.shape({"results": list(summaries.values())}).get("results") or []
        versions = followups.pick_versions(shaped, seen=seen)
        if not versions:
            return result
        return {"other_versions_in_set": versions, "other_versions_note": followups.versions_note(name, versions), **result}

    def _collapse_art_results(
        self, result: dict[str, Any], card_filter: dict[str, Any], question: str = ""
    ) -> dict[str, Any]:
        """Art searches show one printing per artwork so the user sees more distinct scenes."""
        items = [item for item in result.get("results") or [] if isinstance(item, dict)]
        language = str(card_filter.get("language") or "")
        if language not in ("English", "Japanese"):
            language = "Japanese" if _ASKS_JAPANESE.search(question or "") else "English"
        kept, hidden = collapse_same_art(
            items, artwork_groups(self.conn, [str(item.get("card_id")) for item in items]), preferred_language=language
        )
        if not hidden:
            return result
        return {**result, "results": kept, "same_art_printings_hidden": hidden}

    # --- proposals -----------------------------------------------------------

    def _card(self, card_id: Any) -> dict[str, Any]:
        card_id = str(card_id or "").strip()
        card = card_by_id(self.conn, card_id) if card_id else None
        if card is None:
            raise ToolInputError(f"Card not found: {card_id or '(empty)'}. Look it up with search_cards first.")
        return card

    def _card_tile(self, card_id: str) -> list[dict[str, Any]]:
        summaries = self.tools._summaries([card_id])
        return card_refs(self.policy.shape(list(summaries.values())))

    @staticmethod
    def _quantity(value: Any, *, default: int | None) -> int | None:
        if value is None:
            return default
        if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value:
            raise ToolInputError("quantity must be a whole number.")
        quantity = int(value)
        if quantity < 1:
            raise ToolInputError("quantity must be at least 1 (removing cards is not supported here).")
        if quantity > MAX_QUANTITY:
            raise ToolInputError(f"quantity must be at most {MAX_QUANTITY}.")
        return quantity

    @staticmethod
    def _condition(value: Any) -> str | None:
        if value is None:
            return None
        code = str(value).strip().upper()
        if code not in CONDITIONS:
            raise ToolInputError(f"condition must be one of {', '.join(CONDITIONS)}.")
        return code

    @staticmethod
    def _action(action_type: str, summary: str, params: dict[str, Any]) -> dict[str, Any]:
        return {"id": new_id("act"), "type": action_type, "summary": summary, "params": params, "state": "proposed"}

    @staticmethod
    def _proposed(action: dict[str, Any], cards: list[dict[str, Any]]) -> ToolOutcome:
        return ToolOutcome(
            {
                "proposed": True,
                "action_id": action["id"],
                "summary": action["summary"],
                "note": "Shown to the user with a Confirm button. Nothing has changed yet.",
            },
            cards=cards,
            action=action,
        )

    def _propose_add(self, args: dict[str, Any], owner_user_id: str) -> ToolOutcome:
        card = self._card(args.get("card_id"))
        quantity = self._quantity(args.get("quantity"), default=1)
        grader = _optional_str(args.get("grader"), limit=12)
        grade = _optional_str(args.get("grade"), limit=12)
        if bool(grader) != bool(grade):
            raise ToolInputError("A slab needs both grader and grade, e.g. grader='PSA', grade='10'.")
        grader = grader.upper() if grader else None
        condition = self._condition(args.get("condition"))
        if grader:
            condition = None  # slabs carry a grade, not a condition
        elif condition is None:
            condition = "NM"
        variant_name = _optional_str(args.get("variant_name"))
        collection_id = self.tools._require_collection(owner_user_id, args.get("collection_id"))
        collection_name = None
        if collection_id:
            row = self.conn.execute(
                "SELECT name FROM collections WHERE id = ? AND owner_user_id = ?", (collection_id, owner_user_id)
            ).fetchone()
            collection_name = str(row["name"]) if row and row["name"] else None
        parts = [f"Add {_card_label(card)}"]
        if variant_name:
            parts.append(variant_name)
        parts.append(f"{grader} {grade}" if grader else str(condition))
        parts.append(f"×{quantity}")
        if collection_name:
            parts.append(f"to {collection_name}")
        action = self._action(
            "add_to_collection",
            " · ".join(parts),
            {
                "card_id": card["id"],
                "quantity": quantity,
                "condition": condition,
                "variant_name": variant_name,
                "grader": grader,
                "grade": grade,
                "collection_id": collection_id,
            },
        )
        return self._proposed(action, self._card_tile(card["id"]))

    def _add_now(self, args: dict[str, Any], owner_user_id: str, turn: TurnWrites | None) -> ToolOutcome:
        card = self._card(args.get("card_id"))
        quantity = self._quantity(args.get("quantity"), default=None)
        grader = _optional_str(args.get("grader"), limit=12)
        grade = _optional_str(args.get("grade"), limit=12)
        grader = grader.upper() if grader else None
        condition = self._condition(args.get("condition"))
        variant_name = _optional_str(args.get("variant_name"))
        question = turn.question if turn else ""
        reason = turn.blocked_reason() if turn else "direct add unavailable"
        if reason is None and quantity is None:
            reason = "quantity not given"
        if reason is None:
            if grader or grade:
                if not (grader and grade):
                    reason = "a slab needs both grader and grade"
                elif not grade_stated(question, grader, grade):
                    reason = "the user didn't state this grader and grade"
                condition = None
            elif condition is None:
                reason = "condition not given"
            elif not condition_stated(question, condition):
                reason = "the user didn't state this condition"
        if reason is None:
            variant_name, reason = resolve_variant(self.tools.service, card["id"], variant_name)
        if reason is not None or turn is None or not turn.client_message_id:
            return self._add_fallback(args, owner_user_id, reason or "direct add unavailable")

        params = {
            "card_id": card["id"], "quantity": quantity, "condition": condition, "variant_name": variant_name,
            "grader": grader, "grade": grade, "collection_id": None,
        }
        key = request_key(turn.client_message_id, params)
        adder = DirectAdder(self.tools.service)
        try:
            stored = adder.add(owner_user_id, key=key, params=params)
        except (ValueError, FileNotFoundError) as error:
            return ToolOutcome({"added": False, "error": f"Not added: {error}"}, is_error=True)
        except Exception:  # noqa: BLE001 - the write rolled back; never leak internals
            logger.exception("assistant direct add failed")
            return ToolOutcome({"added": False, "error": "Ekalight couldn't save this add. Nothing was added."}, is_error=True)
        turn.executed += 1
        parts = [f"Added {_card_label(card)}"]
        if variant_name:
            parts.append(variant_name)
        parts.append(f"{grader} {grade}" if grader else str(condition))
        parts.append(f"×{quantity}")
        action = {
            "id": action_id_for(key),
            "type": "add_to_collection",
            "summary": " · ".join(parts),
            "params": params,
            "state": "done",
            "undo": {
                "deck_entry_id": str(stored["holding_id"]),
                "quantity_added": int(stored["added_quantity"]),
                "expires_at": expires_at(),
            },
        }
        owned_now = adder.total_owned(owner_user_id, card["id"])
        tiles = self._card_tile(card["id"])[:1]
        for tile in tiles:
            tile.update({"quantity_owned": owned_now, "variant": variant_name or tile.get("variant")})
            if grader:
                tile.update({"grader": grader, "grade": grade, "price_usd": None})
        return ToolOutcome(
            {
                "added": True,
                "action_id": action["id"],
                "summary": action["summary"],
                "quantity_added": quantity,
                "quantity_owned_now": owned_now,
                "note": "Saved. Tell the user it was added (there is no Undo button; they can ask you to remove it).",
            },
            cards=tiles,
            action=action,
        )

    def _add_fallback(self, args: dict[str, Any], owner_user_id: str, reason: str) -> ToolOutcome:
        outcome = self._propose_add(args, owner_user_id)
        outcome.content = {
            **outcome.content,
            "added": False,
            "reason": reason,
            "note": f"Not added ({reason}). Shown with a Confirm button; nothing has changed yet.",
        }
        return outcome

    def undo_add(self, owner_user_id: str, action: dict[str, Any]) -> None:
        identity = RequestIdentity(user_id=owner_user_id, auth_source="assistant")
        with self.tools.service.request_identity_context(identity):
            if action.get("type") == bulk_actions.ADD_BATCH:
                self._undo_batch(owner_user_id, action)
            else:
                DirectAdder(self.tools.service).undo(owner_user_id, action)

    # --- bulk adds / removals (bulk_actions.py) ------------------------------

    def _card_tiles(self, card_ids: list[str]) -> list[dict[str, Any]]:
        """One tile per card id, in the given order (one summaries read for the batch)."""
        ids = list(dict.fromkeys(card_ids))
        by_id = {str(ref["card_id"]): ref for ref in card_refs(self.policy.shape(list(self.tools._summaries(ids).values())))}
        return [by_id[card_id] for card_id in ids if card_id in by_id]

    @staticmethod
    def _bulk_items(args: dict[str, Any], key: str) -> list[Any]:
        items = args.get(key)
        if not isinstance(items, list) or not items:
            raise ToolInputError(f"Pass {key} with one entry per card (at least 1).")
        if len(items) > bulk_actions.MAX_BULK_CARDS:
            raise ToolInputError(
                f"At most {bulk_actions.MAX_BULK_CARDS} per call: send the rest as another call in this same message."
            )
        return items

    @staticmethod
    def _proposals(outcomes: list[ToolOutcome], errors: list[str]) -> ToolOutcome:
        """Older apps: one Confirm card per card, all from one tool call."""
        actions = [outcome.action for outcome in outcomes if outcome.action is not None]
        if not actions:
            return ToolOutcome({"proposed": False, "errors": errors}, is_error=True)
        content: dict[str, Any] = {
            "proposed": True,
            "count": len(actions),
            "summaries": [action["summary"] for action in actions],
            "note": "Shown to the user with a Confirm button each. Nothing has changed yet: say they're ready to confirm.",
        }
        if errors:
            content["not_proposed"] = errors
        return ToolOutcome(
            content,
            cards=[card for outcome in outcomes for card in outcome.cards],
            action=actions[0],
            more_actions=actions[1:],
        )

    def _each(self, items: list[Any], run: Any) -> tuple[list[Any], list[str]]:
        done, errors = [], []
        for item in items:
            try:
                done.append(run(item))
            except (ToolInputError, ValueError, FileNotFoundError) as error:
                errors.append(f"{(item or {}).get('card_id') or (item or {}).get('holding_id') or item}: {error}"
                              if isinstance(item, dict) else f"{item}: {error}")
        return done, errors

    def _bulk(self, name: str, args: dict[str, Any], owner_user_id: str, turn: TurnWrites | None) -> ToolOutcome:
        bulk = bool(turn is not None and turn.bulk and turn.client_message_id)
        if name in bulk_actions.ADD_TOOLS and args.get("match") is not None:
            return self._bulk_match(name, args, owner_user_id, turn, bulk=bulk)
        if name == bulk_actions.ADD_COLLECTION_TOOL:
            cards = [item if isinstance(item, dict) else {"card_id": item} for item in self._bulk_items(args, "cards")]
            if turn is not None:
                cards = [with_photo_printing(card, turn) for card in cards]
            if bulk:
                assert turn is not None
                return self._bulk_add_collection(cards, owner_user_id, turn)
            if len(cards) == 1:
                # Older apps: a fully specified single add still goes direct (with Undo), else a proposal.
                return self._add_now(dict(cards[0]), owner_user_id, turn)
            return self._proposals(*self._each(cards, lambda card: self._propose_add(dict(card), owner_user_id)))
        if name == bulk_actions.ADD_WATCHLIST_TOOL:
            cards = [item if isinstance(item, dict) else {"card_id": item} for item in self._bulk_items(args, "cards")]
            if bulk:
                assert turn is not None
                return self._bulk_watch(cards, owner_user_id, turn)
            return self._proposals(*self._each(cards, lambda card: self._propose_watch(dict(card), owner_user_id)))
        if name == bulk_actions.REMOVE_COLLECTION_TOOL:
            holdings = [
                item if isinstance(item, dict) else {"holding_id": item} for item in self._bulk_items(args, "holdings")
            ]
            if not bulk:
                return self._proposals(*self._each(
                    holdings, lambda holding: self._propose_remove(
                        {"holding_id": holding.get("holding_id"), "quantity": holding.get("quantity")}, owner_user_id
                    ),
                ))
            assert turn is not None
            return self._bulk_remove_collection(holdings, owner_user_id, turn)
        card_ids = [str(item.get("card_id") if isinstance(item, dict) else item or "").strip()
                    for item in self._bulk_items(args, "card_ids")]
        if not bulk:
            return ToolOutcome(
                {"error": "Removing Watchlist cards by chat needs the latest Ekalight app. Tell the user to update the "
                          "app, or remove them on the Watchlist screen."},
                is_error=True,
            )
        assert turn is not None
        return self._bulk_remove_watchlist(card_ids, owner_user_id, turn)

    def _bulk_add_collection(
        self, cards: list[dict[str, Any]], owner_user_id: str, turn: TurnWrites, *, noun: str | None = None
    ) -> ToolOutcome:
        service = self.tools.service
        adder = DirectAdder(service)
        assert turn.client_message_id

        def add(spec: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
            card = self._card(spec.get("card_id"))
            quantity = self._quantity(spec.get("quantity"), default=1)
            grader = _optional_str(spec.get("grader"), limit=12)
            grade = _optional_str(spec.get("grade"), limit=12)
            if bool(grader) != bool(grade):
                raise ToolInputError("a slab needs both grader and grade")
            grader = grader.upper() if grader else None
            condition = None if grader else (self._condition(spec.get("condition")) or "NM")
            variant_name = _optional_str(spec.get("variant_name"))
            if variant_name:
                variant_name, reason = resolve_variant(service, card["id"], variant_name)
                if reason:
                    raise ToolInputError(reason)
            params = {
                "card_id": card["id"], "quantity": quantity, "condition": condition, "variant_name": variant_name,
                "grader": grader, "grade": grade, "collection_id": None,
            }
            stored = adder.add(owner_user_id, key=request_key(str(turn.client_message_id), params), params=params)
            return card, {
                "card_id": card["id"], "deck_entry_id": str(stored["holding_id"]),
                "quantity_added": int(stored["added_quantity"]),
            }

        done, errors = self._each(cards, add)
        if not done:
            return ToolOutcome({"added": False, "errors": errors or ["Nothing was added."]}, is_error=True)
        items = [item for _, item in done]
        card_ids = [item["card_id"] for item in items]
        tiles = self._card_tiles(card_ids[: bulk_actions.MAX_BATCH_TILES])
        for tile in tiles:
            tile["quantity_owned"] = adder.total_owned(owner_user_id, str(tile["card_id"]))
        return self._batch_done(
            "collection", [card for card, _ in done], items, tiles, errors, turn,
            copies=sum(item["quantity_added"] for item in items), noun=noun,
        )

    def _favorite_keys(self, owner_user_id: str, card_id: str) -> set[str]:
        return {
            str(row[0] or "")
            for row in self.conn.execute(
                "SELECT COALESCE(variant_key, '') FROM card_favorites WHERE owner_user_id = ? AND card_id = ?",
                (owner_user_id, card_id),
            ).fetchall()
        }

    def _bulk_watch(
        self, cards: list[dict[str, Any]], owner_user_id: str, turn: TurnWrites, *, noun: str | None = None
    ) -> ToolOutcome:
        service = self.tools.service
        ledger = CollectionWriteTools(service)
        assert turn.client_message_id

        def watch(spec: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
            card = self._card(spec.get("card_id"))
            variant = _optional_str(spec.get("variant"))
            target = spec.get("target_price_usd")
            if target is not None:
                if isinstance(target, bool) or not isinstance(target, (int, float)) or not 0 < target <= 1_000_000:
                    raise ToolInputError("target_price_usd must be a positive USD amount")
                target = round(float(target), 2)
            key = bulk_actions.batch_key(
                str(turn.client_message_id), "watch", {"card_id": card["id"], "variant": variant, "target": target}
            )
            stored = ledger._claim_request(owner_user_id, key, "assistant_watch_card")
            if stored is None:
                try:
                    before = self._favorite_keys(owner_user_id, card["id"])
                    service.set_card_favorite(card["id"], is_favorite=True, variant=variant)
                    added_keys = sorted(self._favorite_keys(owner_user_id, card["id"]) - before)
                    if target is not None:
                        service.set_card_favorite_target(
                            card["id"], target_price_cents=int(round(target * 100)), variant=variant
                        )
                except BaseException:
                    ledger._finish_request(owner_user_id, key, None)
                    raise
                stored = {"card_id": card["id"], "added_variant_keys": added_keys}
                ledger._finish_request(owner_user_id, key, stored)
            return card, {"card_id": card["id"], "added_variant_keys": list(stored.get("added_variant_keys") or [])}

        done, errors = self._each(cards, watch)
        if not done:
            return ToolOutcome({"added": False, "errors": errors or ["Nothing was added."]}, is_error=True)
        items = [item for _, item in done]
        tiles = self._card_tiles([item["card_id"] for item in items][: bulk_actions.MAX_BATCH_TILES])
        return self._batch_done("watchlist", [card for card, _ in done], items, tiles, errors, turn, noun=noun)

    def _batch_done(
        self, target: str, cards: list[dict[str, Any]], items: list[dict[str, Any]], tiles: list[dict[str, Any]],
        errors: list[str], turn: TurnWrites, *, copies: int | None = None, noun: str | None = None,
    ) -> ToolOutcome:
        """One compact executed action for the whole batch, with one Undo."""
        where = bulk_actions.TARGET_NAMES[target]
        if len(items) == 1:
            noun = _card_label(cards[0])
        elif noun is None:
            noun = bulk_actions.batch_noun([str(card.get("name") or "") for card in cards], len(items))
        summary = f"Added {noun} to your {where}"
        key = bulk_actions.batch_key(str(turn.client_message_id), f"add_{target}", items)
        turn.executed += 1
        action = {
            "id": bulk_actions.action_id_for(key),
            "type": bulk_actions.ADD_BATCH,
            "summary": summary,
            "params": {
                "target": target,
                "card_ids": list(dict.fromkeys(item["card_id"] for item in items)),
                "count": len(items),
            },
            "state": "done",
            "undo": {"batch": True, "count": len(items), "expires_at": expires_at(), "items": items},
        }
        content: dict[str, Any] = {
            "added": True,
            "count": len(items),
            "summary": summary,
            "note": (
                f"Saved to the user's {where}. Say so in one short sentence (e.g. \"{summary}.\"); the app lists the "
                "cards and shows one Undo. Don't ask them to confirm anything."
            ),
        }
        if copies is not None and copies != len(items):
            content["copies"] = copies
        if len(items) > len(tiles):
            content["shown"] = len(tiles)  # the reply lists the first ones; say the full count
        if errors:
            content["not_added"] = errors
        return ToolOutcome(content, cards=tiles, action=action)

    def _bulk_match(
        self, name: str, args: dict[str, Any], owner_user_id: str, turn: TurnWrites | None, *, bulk: bool
    ) -> ToolOutcome:
        """"Add all the Geodudes": every printing with that card name, resolved here so the model
        never writes out 150 card ids (owner 2026-12-08: that hit the output cap)."""
        spec = args.get("match")
        if not isinstance(spec, dict):
            raise ToolInputError("match must be an object with name (and optional game, language).")
        if args.get("cards"):
            raise ToolInputError("Pass cards or match, not both.")
        wanted = " ".join(str(spec.get("name") or "").split())
        if not wanted or len(wanted) > 60:
            raise ToolInputError("match.name must be the card name the user said, e.g. Geodude.")
        game = spec.get("game")
        if game is not None and str(game).lower() not in SUPPORTED_GAMES:
            raise ToolInputError(f"match.game must be one of {', '.join(SUPPORTED_GAMES)} or null.")
        game = str(game).lower() if game is not None else None
        language_code = spec.get("language")
        if language_code is not None and str(language_code).lower() not in bulk_actions.MATCH_LANGUAGES:
            raise ToolInputError("match.language must be en, ja or null (every language).")
        language = bulk_actions.MATCH_LANGUAGES[str(language_code).lower()] if language_code is not None else None

        rows = bulk_actions.match_cards(self.conn, wanted, game=game, language=language)
        if not rows:
            return ToolOutcome(
                {"added": False, "matched": 0,
                 "error": f'No card is named "{wanted}". Fix the spelling (search_cards finds it) and call again.'},
                is_error=True,
            )
        display = bulk_actions.match_display_name(rows, wanted)
        if len(rows) > bulk_actions.MAX_MATCH_CARDS:
            by_language = Counter(str(row["language"]) for row in rows)
            return ToolOutcome(
                {"added": False, "matched": len(rows), "by_language": dict(by_language),
                 "error": f"{len(rows)} {display} printings match; one add takes at most "
                          f"{bulk_actions.MAX_MATCH_CARDS}. Nothing was added: ask the user whether they want "
                          "English only or Japanese only (give each count), then call again with match.language."},
                is_error=True,
            )
        ids = [str(row["id"]) for row in rows]
        target = "watchlist" if name == bulk_actions.ADD_WATCHLIST_TOOL else "collection"
        if target == "watchlist":
            have = {str(row[0]) for row in self.conn.execute(
                "SELECT DISTINCT card_id FROM card_favorites WHERE owner_user_id = ?", (owner_user_id,)
            ).fetchall()}
        else:
            have = {str(row[0]) for row in self.conn.execute(
                "SELECT DISTINCT card_id FROM deck_entries WHERE owner_user_id = ? AND quantity > 0", (owner_user_id,)
            ).fetchall()}
        already = [card_id for card_id in ids if card_id in have]
        fresh = [card_id for card_id in ids if card_id not in have]
        where = bulk_actions.TARGET_NAMES[target]
        already_key = "already_on_watchlist" if target == "watchlist" else "already_in_collection"
        if not fresh:
            return ToolOutcome({
                "added": False, "matched": len(ids), already_key: len(already),
                "note": f"All {len(ids)} {display} cards are already in the user's {where}; nothing changed. Say so.",
            })
        if not bulk:
            if len(fresh) > bulk_actions.MAX_BULK_CARDS:
                return ToolOutcome(
                    {"added": False, "matched": len(ids),
                     "error": f"Adding {len(fresh)} cards at once needs the latest Ekalight app. Tell the user to "
                              "update the app."},
                    is_error=True,
                )
            return self._bulk(name, {"cards": fresh}, owner_user_id, turn)
        assert turn is not None
        noun = f"{len(fresh)} {display} card{'s' if len(fresh) != 1 else ''}"
        specs = [{"card_id": card_id} for card_id in fresh]
        outcome = (
            self._bulk_watch(specs, owner_user_id, turn, noun=noun) if target == "watchlist"
            else self._bulk_add_collection(specs, owner_user_id, turn, noun=noun)
        )
        if isinstance(outcome.content, dict):
            outcome.content.update({"matched": len(ids), already_key: len(already)})
            if already and outcome.content.get("added"):
                outcome.content["note"] = (
                    f"{outcome.content['note']} {len(already)} more {display} cards were already in their {where}: "
                    "say that too."
                )
        return outcome

    def _bulk_remove_collection(
        self, holdings: list[dict[str, Any]], owner_user_id: str, turn: TurnWrites
    ) -> ToolOutcome:
        def item_for(holding: dict[str, Any]) -> dict[str, Any]:
            row = self._holding_row(holding.get("holding_id"), owner_user_id)
            held = int(row["quantity"])
            quantity = min(self._quantity(holding.get("quantity"), default=held) or held, held)
            return {
                "holding_id": str(row["id"]), "card_id": str(row["card_id"]), "quantity": quantity,
                "remaining_quantity": held - quantity,
            }

        items, errors = self._each(holdings, item_for)
        return self._pending("collection", items, errors, turn)

    def _bulk_remove_watchlist(self, card_ids: list[str], owner_user_id: str, turn: TurnWrites) -> ToolOutcome:
        items: list[dict[str, Any]] = []
        errors: list[str] = []
        for card_id in dict.fromkeys(card_ids):
            keys = self._favorite_keys(owner_user_id, card_id) if card_id else set()
            if not keys:
                errors.append(f"{card_id or '(empty)'}: not on the user's Watchlist (use card ids from get_my_watchlist)")
            items.extend({"card_id": card_id, "variant_key": key} for key in sorted(keys))
        return self._pending("watchlist", items, errors, turn)

    def _pending(self, target: str, items: list[dict[str, Any]], errors: list[str], turn: TurnWrites) -> ToolOutcome:
        if not items:
            return ToolOutcome({"pending_confirmation": False, "errors": errors or ["Nothing to remove."]}, is_error=True)
        turn.pending_removal = bulk_actions.merge_pending(turn.pending_removal, target, items)
        ask = bulk_actions.removal_ask(turn.pending_removal)
        content: dict[str, Any] = {
            "pending_confirmation": True,
            "count": len(items),
            "ask": ask,
            "note": "Nothing is removed yet. Your whole answer is the ask, word for word; the user's next message "
                    "'okay' removes them, anything else cancels.",
        }
        if errors:
            content["not_found"] = errors
        return ToolOutcome(content, cards=self._card_tiles([item["card_id"] for item in items]))

    def _undo_batch(self, owner_user_id: str, action: dict[str, Any]) -> None:
        undo = action.get("undo") or {}
        target = (action.get("params") or {}).get("target")
        undone = 0
        for item in undo.get("items") or []:
            if target == "collection":
                row = self.conn.execute(
                    "SELECT quantity FROM deck_entries WHERE id = ? AND owner_user_id = ? AND quantity > 0",
                    (str(item.get("deck_entry_id") or ""), owner_user_id),
                ).fetchone()
                added = int(item.get("quantity_added") or 0)
                if row is None or added < 1:
                    continue
                remaining = max(0, int(row["quantity"] or 0) - added)
                self.tools.service.set_deck_entry_quantity({"deckEntryID": str(item["deck_entry_id"]), "quantity": remaining})
                undone += 1
            elif target == "watchlist":
                for key in item.get("added_variant_keys") or []:
                    cursor = self.conn.execute(
                        "DELETE FROM card_favorites WHERE owner_user_id = ? AND card_id = ? AND COALESCE(variant_key, '') = ?",
                        (owner_user_id, str(item.get("card_id") or ""), str(key or "")),
                    )
                    undone += int(cursor.rowcount or 0)
        self.conn.commit()
        if not undone and any((item.get("added_variant_keys") or item.get("deck_entry_id")) for item in undo.get("items") or []):
            raise UndoUnavailable("Those cards were already removed.")

    def _propose_update(self, args: dict[str, Any], owner_user_id: str) -> ToolOutcome:
        holding_id = str(args.get("holding_id") or "").strip()
        row = (
            self.conn.execute(
                """
                SELECT id, card_id, quantity, condition, grader, grade FROM deck_entries
                WHERE id = ? AND owner_user_id = ? AND quantity > 0
                """,
                (holding_id, owner_user_id),
            ).fetchone()
            if holding_id
            else None
        )
        if row is None:
            raise ToolInputError("Holding not found in the user's collection. Use holding_id from get_my_collection.")
        quantity = self._quantity(args.get("quantity"), default=None)
        condition = self._condition(args.get("condition"))
        if quantity is None and condition is None:
            raise ToolInputError("Give a new quantity and/or condition.")
        is_slab = bool(str(row["grader"] or "").strip() or str(row["grade"] or "").strip())
        if condition is not None and is_slab:
            raise ToolInputError("Graded slabs have a grade, not a condition.")
        card = self._card(row["card_id"])
        old_condition = DECK_CONDITION_CODES.get(str(row["condition"] or "").strip().lower())
        parts = [f"Update {_card_label(card)}"]
        if is_slab:
            parts.append(f"{str(row['grader']).strip()} {str(row['grade']).strip()}")
        if quantity is not None:
            parts.append(f"×{int(row['quantity'])} → ×{quantity}")
        if condition is not None:
            parts.append(f"{old_condition or '?'} → {condition}")
        action = self._action(
            "update_holding",
            " · ".join(parts),
            {"holding_id": str(row["id"]), "quantity": quantity, "condition": condition},
        )
        return self._proposed(action, self._card_tile(card["id"]))

    def _propose_watch(self, args: dict[str, Any], owner_user_id: str) -> ToolOutcome:
        del owner_user_id  # the card is catalog-wide; the app writes the user's Watchlist
        card = self._card(args.get("card_id"))
        variant = _optional_str(args.get("variant"))
        target = args.get("target_price_usd")
        if target is not None:
            if isinstance(target, bool) or not isinstance(target, (int, float)) or target <= 0:
                raise ToolInputError("target_price_usd must be a positive USD amount.")
            if target > 1_000_000:
                raise ToolInputError("target_price_usd is too large.")
            target = round(float(target), 2)
        parts = [f"Add {_card_label(card)} to Watchlist"]
        if variant:
            parts.append(variant)
        if target is not None:
            parts.append(f"alert at ${target:,.2f} or less")
        action = self._action(
            "watch_card",
            " · ".join(parts),
            {"card_id": card["id"], "variant": variant, "target_price_usd": target},
        )
        return self._proposed(action, self._card_tile(card["id"]))

    def _holding_row(self, holding_id: Any, owner_user_id: str) -> sqlite3.Row:
        holding_id = str(holding_id or "").strip()
        row = (
            self.conn.execute(
                """
                SELECT d.id, d.card_id, d.quantity, d.condition, d.grader, d.grade, d.variant_name, d.collection_id,
                       c.name AS collection_name
                FROM deck_entries d LEFT JOIN collections c ON c.id = d.collection_id AND c.owner_user_id = d.owner_user_id
                WHERE d.id = ? AND d.owner_user_id = ? AND d.quantity > 0
                """,
                (holding_id, owner_user_id),
            ).fetchone()
            if holding_id
            else None
        )
        if row is None:
            raise ToolInputError("Holding not found in the user's collection. Use holding_id from get_my_collection.")
        return row

    def _holding_label(self, row: sqlite3.Row, card: dict[str, Any]) -> list[str]:
        """Card, printing, condition or grade: exactly which copies the action touches."""
        parts = [_card_label(card)]
        if row["variant_name"]:
            parts.append(str(row["variant_name"]))
        if str(row["grader"] or "").strip():
            parts.append(f"{str(row['grader']).strip()} {str(row['grade'] or '').strip()}".strip())
        else:
            parts.append(DECK_CONDITION_CODES.get(str(row["condition"] or "").strip().lower()) or "NM")
        return parts

    def _propose_remove(self, args: dict[str, Any], owner_user_id: str) -> ToolOutcome:
        row = self._holding_row(args.get("holding_id"), owner_user_id)
        held = int(row["quantity"])
        quantity = self._quantity(args.get("quantity"), default=held)
        assert quantity is not None
        quantity = min(quantity, held)
        card = self._card(row["card_id"])
        parts = [f"Remove {quantity} of {held}" if held > 1 else "Remove", *self._holding_label(row, card)]
        if row["collection_name"]:
            parts.append(f"from {row['collection_name']}")
        action = self._action(
            "remove_holding",
            " · ".join(parts),
            {
                "holding_id": str(row["id"]),
                "card_id": card["id"],
                "quantity": quantity,
                "remove_all": quantity >= held,
                "remaining_quantity": held - quantity,
            },
        )
        return self._proposed(action, self._card_tile(card["id"]))

    def _target_collection(self, collection_id: Any, owner_user_id: str) -> sqlite3.Row:
        row = self.conn.execute(
            "SELECT id, name, hidden FROM collections WHERE id = ? AND owner_user_id = ?",
            (str(collection_id or "").strip(), owner_user_id),
        ).fetchone()
        if row is None:
            raise ToolInputError("Collection not found. Use collection_id from list_my_collections.")
        return row

    def _propose_move(self, args: dict[str, Any], owner_user_id: str) -> ToolOutcome:
        row = self._holding_row(args.get("holding_id"), owner_user_id)
        target = self._target_collection(args.get("collection_id"), owner_user_id)
        if str(target["id"]) == str(row["collection_id"] or ""):
            raise ToolInputError(f"That holding is already in {target['name']}.")
        held = int(row["quantity"])
        quantity = min(self._quantity(args.get("quantity"), default=held) or held, held)
        card = self._card(row["card_id"])
        parts = [f"Move {quantity}×" if quantity > 1 or held > 1 else "Move", *self._holding_label(row, card)]
        parts.append(f"to {target['name']}")
        if target["hidden"]:
            parts.append("(hidden: not in totals)")
        action = self._action(
            "move_holding",
            " · ".join(parts),
            {
                "holding_id": str(row["id"]),
                "card_id": card["id"],
                "collection_id": str(target["id"]),
                "collection_name": str(target["name"]),
                "quantity": quantity,
                "move_all": quantity >= held,
            },
        )
        outcome = self._proposed(action, self._card_tile(card["id"]))
        if target["hidden"]:
            outcome.content["hidden_note"] = f"{target['name']} is hidden: its cards don't count in collection totals."
        return outcome

    def _propose_create_collection(self, args: dict[str, Any], owner_user_id: str) -> ToolOutcome:
        name = " ".join(str(args.get("name") or "").split())[:60]
        if not name:
            raise ToolInputError("Give the new collection's name.")
        exists = self.conn.execute(
            "SELECT 1 FROM collections WHERE owner_user_id = ? AND LOWER(TRIM(name)) = LOWER(?)", (owner_user_id, name)
        ).fetchone()
        if exists:
            raise ToolInputError(f"A collection named {name} already exists: use propose_move_holding with its id.")
        holding_ids = [str(value).strip() for value in args.get("holding_ids") or [] if str(value or "").strip()]
        holding_ids = list(dict.fromkeys(holding_ids))[:MAX_CREATE_MOVES]
        rows = [self._holding_row(holding_id, owner_user_id) for holding_id in holding_ids]
        copies = sum(int(row["quantity"]) for row in rows)
        summary = f"Create collection “{name}”"
        if rows:
            summary += f" · move {copies} card{'s' if copies != 1 else ''} into it"
        action = self._action(
            "create_collection", summary, {"name": name, "holding_ids": [str(row["id"]) for row in rows]}
        )
        tiles = [tile for row in rows for tile in self._card_tile(str(row["card_id"]))]
        return self._proposed(action, tiles)

    # --- scan tray (client-side actions; tray_actions.py) ----------------------

    def _propose_tray(self, name: str, args: dict[str, Any], turn: TurnWrites | None) -> ToolOutcome:
        rows = list(getattr(turn, "tray_rows", ()) or ())
        if name == tray_actions.ADD_TRAY_TOOL:
            picked = tray_actions.resolve_rows(rows, args.get("rows"))
            cards = {row["card_id"]: self._card(row["card_id"]) for _, row in picked}
            summary, params = tray_actions.add_action_parts(picked, cards, _card_label)
            action = self._action("add_tray_to_collection", summary, params)
            tiles = [tile for card_id in cards for tile in self._card_tile(card_id)]
            outcome = self._proposed(action, tiles)
            outcome.content["note"] = (
                "Shown to the user with a Confirm button; each row is filed as the tray shows it. Nothing has changed yet."
            )
            return outcome
        number, row = tray_actions.resolve_row(rows, args.get("row"))
        source = self._card(row["card_id"])
        if name == tray_actions.REMOVE_TRAY_TOOL:
            summary, params = tray_actions.remove_action_parts(number, row, source, _card_label)
            return self._proposed(self._action("remove_tray_card", summary, params), self._card_tile(source["id"]))
        target = self._card(args.get("to_card_id"))
        if target["id"] == source["id"]:
            raise tray_actions.TrayInputError(
                f"Row {number} is already {_card_label(source)}. Pick a different card_id (search_cards by its name)."
            )
        tiles = self._card_tile(target["id"])
        summary, params = tray_actions.swap_action_parts(
            number, row, source, target, next((tile for tile in tiles if tile["card_id"] == target["id"]), None), _card_label
        )
        return self._proposed(self._action("swap_tray_card", summary, params), tiles)

    def tray_rows_context(self, rows: list[dict[str, Any]], *, opened_with_tray: bool) -> str | None:
        """The numbered scan-tray block for the model (tray_actions.tray_rows_note)."""
        if not rows:
            return None
        summaries = self.tools._summaries([row["card_id"] for row in rows])
        return tray_actions.tray_rows_note(rows, summaries, opened_with_tray=opened_with_tray)

    # --- tiles ---------------------------------------------------------------

    def finalize_cards(
        self, refs: list[dict[str, Any]], *, keep_imageless: set[str] | frozenset[str] = frozenset(),
        collapse_art: bool = True,
    ) -> list[dict[str, Any]]:
        """Dedupe (card + slab, then same-language reprints of one artwork), cap
        at MAX_CARDS, fill name/image/price from the DB for slim refs. A card with
        no image (small, else large) shows no tile (owner 2026-11-20), except
        keep_imageless ids (a proposal or direct add must show its card). collapse_art=False
        keeps same-art printings apart (a list that names each of them)."""
        seen: set[tuple[str, str, str]] = set()
        unique: list[dict[str, Any]] = []
        for ref in refs:
            key = (ref["card_id"], str(ref.get("grader") or ""), str(ref.get("grade") or ""))
            if key in seen:
                continue
            seen.add(key)
            unique.append({k: v for k, v in ref.items() if k not in TILE_INTERNAL_KEYS})
        groups = art_groups(self.conn, [ref["card_id"] for ref in unique]) if collapse_art else {}
        out = collapse_same_art(unique, groups, across_languages=False)[0][:MAX_CARDS]
        missing = [
            ref["card_id"] for ref in out if not ref.get("image_small_url") or not ref.get("app_url") or not ref.get("name")
        ]
        if missing:
            summaries = self.tools._summaries(missing)
            for ref in out:
                summary = summaries.get(ref["card_id"])
                if summary is None:
                    continue
                for key in ("name", "image_small_url", "app_url", "set", "number", "language"):
                    if not ref.get(key):
                        ref[key] = summary.get(key)
                if ref.get("price_usd") is None and not (ref.get("grader") or ref.get("grade")):
                    printing_price = self.printing_price(ref["card_id"], ref.get("variant"))
                    ref["price_usd"] = summary.get("price_usd") if printing_price is None else printing_price
        # A scanned/earlier id that no longer resolves has no name: no tile.
        return [
            ref for ref in out
            if ref.get("name") and (str(ref.get("image_small_url") or "").strip() or ref["card_id"] in keep_imageless)
        ]

    def build_tiles(
        self,
        *,
        owner_user_id: str,
        turn_refs: list[dict[str, Any]],
        selection: list[dict[str, Any]] | None,
        label: str | None,
        text: str,
        charts: list[dict[str, Any]],
        watchlist_ids: set[str],
        watchlist_total: int | None,
        sparkline_windows: dict[str, tuple[str, str | None]],
        extra_refs: list[dict[str, Any]] | None = None,
        keep_ids: set[str] | None = None,
        always_ids: set[str] | None = None,
        list_ids: set[str] | None = None,
        question: str = "",
        fixed: bool = False,
        holding_refs: list[dict[str, Any]] | None = None,
        language_pairs: dict[str, str] | None = None,
        tools_used: set[str] | frozenset[str] = frozenset(),
        art_search: bool = False,
        collapse_art: bool = True,
        photo_printings: dict[str, str] | None = None,
    ) -> tuple[list[dict[str, Any]], str | None, dict[str, Any] | None, list[dict[str, Any]]]:
        """(cards, cards_label, cards_view_all, charts). fixed=True (an executed
        direct add, a movers list) shows the selection as is; otherwise choose_tiles decides,
        then the question-shaped rules (apply_question_rules)."""
        if fixed:
            tiles = list(selection or [])
        else:
            if selection is None:
                label = None
            extra_refs = self._named_extra_refs(extra_refs or [])
            tiles, charts = choose_tiles(
                selection, list(turn_refs), text, charts, extra_refs=extra_refs, keep_ids=keep_ids or set(),
                always_ids=always_ids or set(), watchlist_ids=watchlist_ids, list_ids=list_ids or set(),
                question=question,
            )
            tiles, charts, label = apply_question_rules(
                tiles, charts, label, question=question, text=text,
                pool=list(turn_refs) + [ref for ref in extra_refs if ref.get("name")],
                holding_refs=holding_refs or [], language_pairs=language_pairs or {},
                keep_ids=keep_ids or set(), always_ids=always_ids or set(), tools_used=tools_used,
            )
            # Counterpart questions keep their EN/JP pair; other art answers show one tile per artwork.
            if art_search and not always_ids and not charts and counterpart_language(question) is None:
                groups = artwork_groups(self.conn, [str(tile["card_id"]) for tile in tiles])
                tiles = art_search_tiles(tiles, groups, question=question, text=text)
        charts = charts[:MAX_CHARTS]
        on_watchlist = bool(watchlist_ids) and bool(tiles) and all(tile["card_id"] in watchlist_ids for tile in tiles)
        if on_watchlist:
            tiles = tiles[:MAX_WATCHLIST_TILES]
        keep = {str(tile["card_id"]) for tile in tiles} if fixed else set(always_ids or ())
        cards = self.finalize_cards(
            self._fresh_owned_counts(owner_user_id, tiles), keep_imageless=keep, collapse_art=collapse_art
        )
        for card in cards:
            # A lookup's ref carries the main printing's price; the photo shows this one.
            printing = (photo_printings or {}).get(str(card["card_id"]))
            if printing and not card.get("grader") and card.get("variant") in (None, "", printing):
                printing_price = self.printing_price(card["card_id"], printing)
                if printing_price is not None:
                    card.update(variant=printing, price_usd=printing_price)
        view_all = None
        if on_watchlist and watchlist_total and watchlist_total > len(cards):
            view_all = {"screen": "watchlist", "total": int(watchlist_total)}
        list_answer = is_price_list_answer(cards, charts, sparkline_windows)
        for index, card in enumerate(cards[:MAX_WATCHLIST_TILES]):
            window = sparkline_windows.get(card["card_id"])
            if window is None and list_answer and index < MAX_LIST_SPARKLINES:
                window = list_sparkline_window(card["card_id"], charts, sparkline_windows)
            if window and not card.get("grader"):
                line = self.sparkline(owner_user_id, card["card_id"], range_key=window[0], variant=window[1])
                if line is not None:
                    card["sparkline"] = line
        return cards, label, view_all, charts

    def _fresh_owned_counts(self, owner_user_id: str, tiles: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """An earlier answer's holding tile ("2x Torchic") shows today's owned count for that
        card + slab, not the count stored with the old tile."""
        out = []
        for tile in tiles:
            if tile.get("via") in ("history", "tile") and tile.get("quantity_owned") is not None:
                grader, grade = _slab(tile)
                row = self.conn.execute(
                    "SELECT COALESCE(SUM(quantity), 0) FROM deck_entries WHERE owner_user_id = ? AND card_id = ? "
                    "AND COALESCE(grader, '') = ? AND COALESCE(grade, '') = ? AND quantity > 0",
                    (owner_user_id, str(tile["card_id"]), grader or "", grade or ""),
                ).fetchone()
                tile = {**tile, "quantity_owned": int(row[0]) if row and row[0] else None}
            out.append(tile)
        return out

    def thread_memory_context(self, refs: list[dict[str, Any]], shown_ids: set[str]) -> str | None:
        """Model note for cards this thread discussed beyond the history the model reads
        (older answers' tiles, scanned / photo cards), most recent first, so "that Lucario"
        resolves to the one from earlier instead of a fresh search."""
        wanted = [ref for ref in refs if str(ref.get("card_id") or "") and str(ref["card_id"]) not in shown_ids]
        if not wanted:
            return None
        summaries = self.tools._summaries(list(dict.fromkeys(str(ref["card_id"]) for ref in wanted)))
        lines = []
        for ref in wanted[:MAX_THREAD_MEMORY_LINES]:
            card_id = str(ref["card_id"])
            summary = summaries.get(card_id) or {}
            name = ref.get("name") or summary.get("name")
            if not name:
                continue
            label = f"{name} · {ref.get('set') or summary.get('set') or '?'} · #{ref.get('number') or summary.get('number') or '?'}"
            grader, grade = _slab(ref)
            if grader and grade:
                label += f" · {grader} {grade}"
            via = THREAD_MEMORY_VIA.get(str(ref.get("origin") or ref.get("via") or ""), "")
            lines.append(f"- {label}{via} (card_id: {card_id})")
        if not lines:
            return None
        return THREAD_MEMORY_HEADER + "\n" + "\n".join(lines)

    def build_set_tiles(
        self,
        set_refs: list[dict[str, Any]],
        text: str,
        cards: list[dict[str, Any]],
        charts: list[dict[str, Any]] | None = None,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        """(sets, cards): the sets the answer names become set tiles (logo, name,
        % change) and replace the card tiles, except cards the text names too."""
        sets = named_sets(set_refs, text)
        if not sets:
            return [], cards
        charted = {str(chart.get("card_id")) for chart in charts or []}
        return [self._set_tile(ref) for ref in sets], cards_beside_sets(cards, sets, text, keep_ids=charted)

    def _set_tile(self, ref: dict[str, Any]) -> dict[str, Any]:
        game = ref.get("game") or "pokemon"
        row = None
        if _table_exists(self.conn, "expansions"):
            has_game = "game" in _table_columns(self.conn, "expansions")
            game_sql = " AND game = ?" if has_game else ""
            select = "SELECT id, name, logo_url, symbol_url, image_url FROM expansions"
            row = self.conn.execute(f"{select} WHERE id = ?{game_sql}", (ref["set_id"], *((game,) if has_game else ()))).fetchone()
            if row is None:
                # Older group keys carry the label, not the id.
                row = self.conn.execute(
                    f"{select} WHERE name = ?{game_sql} ORDER BY (language = 'en') DESC, release_date DESC LIMIT 1",
                    (ref["name"], *((game,) if has_game else ())),
                ).fetchone()
        set_id = str(row[0]) if row is not None else ref["set_id"]
        logo = (row[2] or row[4]) if row is not None else None
        return {
            "set_id": set_id,
            "name": ref["name"],
            "game": game,
            "logo_url": logo or scrydex_logo_fallback(set_id, game),
            "symbol_url": row[3] if row is not None else None,
            "change_pct": ref.get("change_pct"),
            "window": ref.get("window"),
            "release_year": ref.get("release_year"),
        }

    def printing_price(self, card_id: str, printing: Any) -> float | None:
        if not printing:
            return None
        pricing = self.tools.service.photo_printing_pricing(str(card_id), str(printing))
        return pricing["market"] if pricing is not None else None

    def photo_refs(self, card_ids: list[str], printings: dict[str, list[str]] | None) -> list[dict[str, Any]]:
        """Bare refs of a photo's cards, one per printing seen (photo_scan.photo_printings)."""
        return [
            {"card_id": card_id, **({"variant": printing} if printing else {})}
            for card_id in card_ids for printing in (printings or {}).get(card_id) or [""]
        ]

    def _named_extra_refs(self, refs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Scanned-card refs arrive as bare ids: add name/set/number so the
        answer's text can name them (and they become tiles)."""
        bare = [str(ref["card_id"]) for ref in refs if not ref.get("name")]
        if not bare:
            return refs
        summaries = self.tools._summaries(bare)
        out = []
        for ref in refs:
            summary = summaries.get(str(ref["card_id"])) if not ref.get("name") else None
            if summary is None:
                out.append(ref)
                continue
            out.append({**ref, **{key: summary.get(key) for key in (
                "name", "set", "number", "language", "price_usd", "image_small_url", "app_url",
            )}})
            printing_price = self.printing_price(ref["card_id"], ref.get("variant"))
            if printing_price is not None:
                out[-1]["price_usd"] = printing_price
        return out

    def sparkline(
        self, owner_user_id: str, card_id: str, *, range_key: str, variant: str | None
    ) -> dict[str, Any] | None:
        """Compact stored-history series for a tile (DB-only), or None."""
        identity = RequestIdentity(user_id=owner_user_id, auth_source="assistant")
        chart = None
        try:
            with self.tools.service.request_identity_context(identity):
                for wanted in dict.fromkeys((variant, None)):
                    result = self.tools.get_price_history(owner_user_id, card_id, range_key=range_key, variant=wanted)
                    chart = price_chart(result, name=None, range_key=range_key)
                    if chart is not None:
                        break
        except Exception:  # noqa: BLE001 - a missing sparkline never fails an answer
            logger.debug("assistant sparkline failed for %s", card_id, exc_info=True)
            return None
        if chart is None:
            return None
        label, series = covered_range(chart["points"], max_days=SPARKLINE_LABEL_DAYS.get(range_key, 365))
        if label is None:
            return None
        points = downsample([point["usd"] for point in series], MAX_SPARKLINE_POINTS)
        first, last = points[0], points[-1]
        return {
            "range": label,
            "points": points,
            "change_pct": round((last - first) / first * 100, 1) if first else None,
        }

    def scanner_context(self, card_ids: list[str], printings: dict[str, list[str]] | None = None) -> str | None:
        """The scan tray lines for the model ("The user's scan tray contains: …"). `printings`: the
        ones a photo shows (photo_scan.photo_printings), one line and price each."""
        summaries = self.tools._summaries(card_ids)
        if not summaries:
            return None
        lines = []
        for card_id in card_ids:
            summary = summaries.get(card_id)
            if summary is None:
                continue
            seen = (printings or {}).get(card_id) or [""]
            for printing in seen:
                price, note = summary.get("price_usd"), ""
                if printing:
                    price = self.printing_price(card_id, printing)
                    note = f'{spoken_printing(printing)} (variant "{printing}") · '
                elif len(seen) > 1:
                    note = "main printing · "
                lines.append(
                    f"- {summary.get('name')} · {summary.get('set') or '?'} · #{summary.get('number') or '?'} · {note}"
                    f"{'$' + format(price, ',.2f') if price is not None else 'no price'} (card_id: {card_id})"
                )
        if not lines:
            return None
        return "The user's scan tray contains:\n" + "\n".join(lines)
