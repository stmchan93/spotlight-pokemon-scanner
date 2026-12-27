"""Natural-language catalog search: POST /api/v1/assistant/search.

One Claude Haiku call turns search-box text ("eevee alt arts under $50") into a
CardFilter, then CollectionTools.search_cards runs it and the rows are hydrated
exactly like /api/v1/cards/search. A body carrying `interpretation` (chip removal,
paging) skips the model. Every failure answers intent "plain" so the app falls
back to its normal search; nothing here ever blocks the search box.
"""

from __future__ import annotations

import asyncio
import copy
import logging
import re
import threading
import time
from collections import OrderedDict
from typing import Any

from art_search import (
    ART_FACETS,
    ART_POSES,
    GENERATION_LABELS,
    LIST_FILTER_FACETS,
    LOOSE_MIN_CONFIDENCE,
    THEME_LABELS,
    art_text_words,
)
from catalog_tools import SUPPORTED_GAMES, cards_by_ids, game_display_name

from mcp_server.assistant.config import AssistantConfig, cost_usd
from mcp_server.assistant.search_rules import FILLER_WORDS, CardNameIndex, normalize_words, parse_search_query
from mcp_server.assistant.store import AssistantStore, user_day, utc_day
from mcp_server.assistant.tools import _FILTER_SCHEMA
from mcp_server.filters import ART_FILTER_FIELDS, ALL_FIELDS, ToolInputError, normalize_card_filter
from mcp_server.tools import (
    CHANGE_SORTS,
    CHANGE_WINDOWS,
    DEFAULT_CHANGE_WINDOW,
    MAX_RANKING_COUNT,
    OWNED_MODES,
    PRICE_SORTS,
    SEARCH_SORTS,
    CollectionTools,
    mentions_sealed,
)
from request_auth import RequestIdentity

logger = logging.getLogger("ekalight.assistant")

INTENTS = ("search", "question", "plain")
MAX_QUERY_CHARS = 200
MAX_LIMIT = 30
ART_TEXT_MAX_CHARS = 60
INTERPRET_MAX_TOKENS = 400
CACHE_SIZE = 512
TOOL_NAME = "interpret_search"
# Fields that make a filter a real search (language/product/game alone match the whole catalog).
SUBSTANTIVE_FIELDS = (
    "text", "set", "artist", "rarity_bucket", "price_min_usd", "price_max_usd", *ART_FILTER_FIELDS,
)

RARITY_LABELS = {
    "sir": "SIR", "illustration": "Illus. Rare", "ultra": "Full Art", "secret": "Secret",
    "shiny": "Shiny", "promo": "Promo", "standard": "Common", "other": "Other",
}
ALT_ART_BUCKETS = frozenset({"sir", "illustration"})
# search_rules.SWSH_ALT_ART: "Lugia V alt art" (Sword & Shield alt arts are Rare Ultra / Rainbow).
SWSH_ALT_ART_BUCKETS = ALT_ART_BUCKETS | {"ultra", "secret"}
SORT_LABELS = {"price_asc": "Cheapest first", "price_desc": "Priciest first", "newest": "Newest first"}
CHANGE_SORT_LABELS = {"change_desc": "Biggest gainers", "change_asc": "Biggest losers", "change_movers": "Biggest movers"}
WINDOW_LABELS = {"7d": "7 days", "30d": "30 days", "90d": "90 days", "1y": "1 year"}
OWNED_LABELS = {"owned": "Owned", "not_owned": "Not owned"}
ROLE_LABELS = {"main": "Main subject", "background_or_cameo": "Cameo"}
ROLE_FIELDS = ("pokemon_role", "character_role")
FLAG_LABELS = {"shiny_in_art": "Shiny in art", "multiple_forms": "Multiple forms"}
POSE_LABELS = {"hands_raised": "Hands raised"}


def _filter_schema() -> dict[str, Any]:
    """The chat's CardFilter schema, with art facets and themes closed to their vocabularies."""
    schema = copy.deepcopy(_FILTER_SCHEMA)
    props = schema["properties"]
    for facet in LIST_FILTER_FACETS:
        props[facet] = {"type": "array", "items": {"type": "string", "enum": list(ART_FACETS[facet])},
                        "description": "Art facet (single cards, any game)."}
    props["theme"] = {"type": "string", "enum": sorted(THEME_LABELS), "description": "Curated art theme."}
    props["generation"] = {
        "type": "array", "items": {"type": "integer", "enum": sorted(GENERATION_LABELS)},
        "description": "Generation of the card's main Pokémon: Kanto / Gen 1 / original 151 = 1, Johto = 2, "
                       "Hoenn = 3, Sinnoh = 4, Unova = 5, Kalos = 6, Alola = 7, Galar = 8, Paldea = 9.",
    }
    props["art_text"] = {
        "type": "string", "maxLength": ART_TEXT_MAX_CHARS,
        "description": "1-3 plain words for a visual detail no art enum covers, matched against each artwork's "
                       "description (every word must appear), e.g. \"leaf\", \"rainbow\", \"birthday cake\".",
    }
    props["pose"] = {
        "type": "array", "items": {"type": "string", "enum": list(ART_POSES)},
        "description": "Pose of a Pokémon (or other games' character) in the art: hands_raised = both hands / arms / claws raised or reaching "
                       "toward the viewer (\"nu-metal hands\", \"claws up\"). Never for one raised hand or a wave.",
    }
    props["rarity_bucket"]["description"] = (
        "alt art / alternate art = [sir, illustration]; special illustration rare = [sir]; illustration rare = "
        "[illustration]; full art = [ultra]; secret / hyper rare = [secret]; promo = [promo]; shiny = [shiny]."
    )
    return schema


INTERPRET_TOOL: dict[str, Any] = {
    "name": TOOL_NAME,
    "description": "Record how the search text should run against the card catalog.",
    "input_schema": {
        "type": "object",
        "properties": {
            "intent": {"type": "string", "enum": list(INTENTS)},
            "filter": _filter_schema(),
            "owned": {"type": "string", "enum": list(OWNED_MODES)},
            "sort": {"type": "string", "enum": list(SEARCH_SORTS)},
            "window": {
                "type": "string", "enum": list(CHANGE_WINDOWS),
                "description": "Change sorts only: the period the % change is measured over (default 30d).",
            },
            "count": {
                "type": "integer", "minimum": 1, "maximum": MAX_RANKING_COUNT,
                "description": "Change sorts only: how many cards the user asked for (\"top 50\").",
            },
        },
        "required": ["intent"],
        "additionalProperties": False,
    },
}

SYSTEM_PROMPT = """You turn the text a collector typed into the Ekalight app's card search box into a structured \
catalog search. Call interpret_search once.

intent:
- search: the text describes cards to find with something beyond a name: price, rarity, language, artist, set, \
what is in the artwork, ownership, an ordering, or a ranking by price change.
- plain: the text is just a card name, number or set ("charizard 199", "umbreon vmax", "evolving skies").
- question: advice, an opinion, a valuation, or anything the filter cannot express (grading, "is this a good \
deal", what a collection is worth, why a price moved).

Filling the filter (search intent only):
- text = the card name only ("Eevee"); never put prices, rarities, languages, sets or game names in text.
- "under/below/less than $X" = price_max_usd; "over/above/more than $X" = price_min_usd. Prices are USD.
- "cheap/cheapest/budget" = sort price_asc; "priciest/most expensive/top" = sort price_desc; "newest/latest" = \
sort newest.
- Price changes over time are rankings, not questions: "gainers / rising / going up / movers / biggest jumps" = \
sort change_desc; "losers / dropping / falling / crashing / going down" = sort change_asc. window = the period: \
"this week / 7 days" = 7d, "this month / 30 days" = 30d (the default), "3 months / 90 days" = 90d, "this year / \
last year / 12 months" = 1y. count = the number asked for ("top 50" = 50); leave it out when none is given. \
With a change sort "top" means the ranking, not the price.
- Fix typos and nicknames in names: "charizads" = Charizard, "zard" = Charizard, "pikachuu" = Pikachu.
- "my cards / I own / in my collection" = owned "owned"; "I don't own / I'm missing / I need" = owned "not_owned".
- Japanese / English = language. Booster boxes, ETBs, tins = product sealed.
- Artwork content ("Pikachu in the rain", "sleeping Snorlax", "cozy", "at the beach"): put the Pokémon in \
pokemon (who is shown in the art) and use the scene, weather_time, activity, objects, mood, art_style and palette \
enums. With art fields, leave text empty. Art fields work for every game's single cards.
- Other games (One Piece, Lorcana, Gundam, Riftbound): put who is shown in character (the name as typed, \
"Luffy", "Mickey") and set game; a character names its game (Luffy / Zoro / Nami = onepiece, Mickey / Elsa / \
Stitch = lorcana). pokemon, generation, shiny_in_art and multiple_forms are Pokémon only.
- objects = things in the picture: "eating food / snacks" = activity eating + objects food; "with an umbrella" = \
objects umbrella; "cake / candy" = objects sweets.
- A region or generation ("Kanto", "Gen 1", "original 151", "Paldean Pokémon") = generation; it is an art \
filter too, so leave text empty with it.
- art_text = only the visual detail no enum captures, in 1-3 plain words that would appear in a one-sentence \
description of the picture ("Eevee with a green leaf" -> pokemon Eevee, art_text "green leaf"; "rainbow in the \
background" -> weather_time rainbow; "holding a microphone" -> art_text "microphone"). Never put a Pokémon name, \
price, rarity or set in art_text, and leave it out when the enums already say it all.
- shiny_in_art true = a shiny Pokémon somewhere in the art that is not the card's subject ("shiny hidden in the \
background", "shiny cameo"); a shiny card itself is rarity_bucket shiny. multiple_forms true = one species shown in \
different forms ("different forms of the same Pokémon", "Alolan and regular", "male and female", "shiny and \
normal together"). Both are art filters: leave text empty, and leave them out unless asked.
- pose [hands_raised] = a Pokémon with both hands / arms / claws raised or reaching toward the viewer ("nu-metal \
hands", "both hands raised", "claws up", "hands up"); use it instead of art_text for those poses. One raised hand, a \
wave or a salute is not a pose filter. It is an art filter: leave text empty.
- game only when the user names a game (One Piece = onepiece, Disney Lorcana = lorcana) or a character from one.
- Use only enum values; leave out anything the filter cannot express (a release year, a condition).

Examples:
- "top 50 charizard gainers 90 days" -> search, text Charizard, sort change_desc, window 90d, count 50.
- "what's dropping in evolving skies this month" -> search, set Evolving Skies, sort change_asc, window 30d.
- "biggest movers this week" -> search, sort change_desc, window 7d.
- "zard losers last year" -> search, text Charizard, sort change_asc, window 1y.
- "charizads going up" -> search, text Charizard, sort change_desc.
- "pokemon eating food" -> search, activity [eating], objects [food].
- "kanto illustration rares" -> search, generation [1], rarity_bucket [illustration].
- "eevee with a green leaf under $20" -> search, pokemon [Eevee], art_text "green leaf", price_max_usd 20.
- "cards with a shiny pokemon hidden in the background" -> search, shiny_in_art true.
- "cards showing different forms of the same pokemon" -> search, multiple_forms true.
- "pokemon doing the nu-metal hands" -> search, pose [hands_raised].
- "gengar with both hands raised" -> search, pokemon [Gengar], pose [hands_raised].
- "shiny charizard cards" -> search, text Charizard, rarity_bucket [shiny].
- "luffy eating" -> search, game onepiece, character [Luffy], activity [eating].
- "cute lorcana cards" -> search, game lorcana, mood [cute].
- "mickey with a sword" -> search, game lorcana, character [Mickey], art_text "sword"."""


def _num_label(amount: float) -> str:
    return f"${amount:,.0f}" if float(amount).is_integer() else f"${amount:,.2f}"


def _words(values: list[str]) -> str:
    return ", ".join(str(value).replace("_", " ").strip().capitalize() for value in values)


def build_chips(interpretation: dict[str, Any], *, request_game: str | None) -> list[dict[str, str]]:
    """Short removable labels, one per field, derived only from the validated interpretation."""
    card_filter = interpretation.get("filter") or {}
    chips: list[dict[str, str]] = []

    def add(field: str, label: str) -> None:
        if label:
            chips.append({"id": field, "label": label, "field": field})

    if card_filter.get("text"):
        add("text", str(card_filter["text"]))
    if card_filter.get("pokemon"):
        add("pokemon", _words(card_filter["pokemon"]))
    if card_filter.get("character"):
        add("character", ", ".join(str(name).strip() for name in card_filter["character"]))
    for role_field in ROLE_FIELDS:
        if card_filter.get(role_field) in ROLE_LABELS:
            add(role_field, ROLE_LABELS[card_filter[role_field]])
    buckets = card_filter.get("rarity_bucket") or []
    if buckets:
        alt = set(buckets) in (ALT_ART_BUCKETS, SWSH_ALT_ART_BUCKETS)
        add("rarity_bucket", "Alt art" if alt else ", ".join(RARITY_LABELS.get(b, b) for b in buckets))
    for facet in LIST_FILTER_FACETS:
        if card_filter.get(facet):
            add(facet, _words(card_filter[facet]))
    if card_filter.get("generation"):
        add("generation", ", ".join(
            GENERATION_LABELS.get(gen, f"Gen {gen}") for gen in card_filter["generation"]
        ))
    if card_filter.get("art_text"):
        add("art_text", f"“{card_filter['art_text']}”")
    for flag, label in FLAG_LABELS.items():
        if card_filter.get(flag):
            add(flag, label)
    if card_filter.get("pose"):
        add("pose", ", ".join(POSE_LABELS.get(p, _words([p])) for p in card_filter["pose"]))
    if card_filter.get("theme"):
        add("theme", THEME_LABELS.get(card_filter["theme"], _words([card_filter["theme"]])))
    if card_filter.get("set"):
        add("set", str(card_filter["set"]))
    if card_filter.get("artist"):
        add("artist", f"by {card_filter['artist']}")
    if card_filter.get("language"):
        add("language", str(card_filter["language"]))
    if card_filter.get("product") == "sealed":
        add("product", "Sealed")
    if card_filter.get("game") and card_filter["game"] != request_game:
        add("game", game_display_name(card_filter["game"]))
    if "price_min_usd" in card_filter:
        add("price_min_usd", f"Over {_num_label(card_filter['price_min_usd'])}")
    if "price_max_usd" in card_filter:
        add("price_max_usd", f"Under {_num_label(card_filter['price_max_usd'])}")
    if interpretation.get("owned") in OWNED_LABELS:
        add("owned", OWNED_LABELS[interpretation["owned"]])
    if interpretation.get("sort") in SORT_LABELS:
        add("sort", SORT_LABELS[interpretation["sort"]])
    elif interpretation.get("sort") in CHANGE_SORT_LABELS:
        window = interpretation.get("window") or DEFAULT_CHANGE_WINDOW
        add("sort", f"{CHANGE_SORT_LABELS[interpretation['sort']]} · {WINDOW_LABELS.get(window, window)}")
    if interpretation.get("count"):
        add("count", f"Top {interpretation['count']}")
    return chips


_PRICE_TEXT_WORDS = frozenset(
    "under over below above less more than cheaper at most least up to max min bucks buck dollars dollar usd "
    "between".split()
)
_EDGE_FILLER = frozenset({"cards", "card"})


def _clean_text(text: str, card_filter: dict[str, Any]) -> str:
    """Drop words that are not part of a name, so leftovers never become a loose name
    match ("cute cards under 20" must not find "20 Damage" or "Under the Sea")."""
    tokens = text.split()
    bounds = {card_filter.get("price_min_usd"), card_filter.get("price_max_usd")} - {None}
    if bounds:
        kept = []
        for token in tokens:
            word = token.strip(".,!").lower()
            number = word.lstrip("$").replace(",", "")
            is_bound = False
            try:
                is_bound = float(number[:-1]) * 1000 in bounds if number.endswith("k") else float(number) in bounds
            except ValueError:
                pass
            if not (is_bound or word.startswith("$") or word in _PRICE_TEXT_WORDS):
                kept.append(token)
        tokens = kept
    while tokens and tokens[-1].lower() in _EDGE_FILLER:
        tokens.pop()
    while tokens and tokens[0].lower() in _EDGE_FILLER:
        tokens.pop(0)
    if all(word in FILLER_WORDS for word in normalize_words(" ".join(tokens))):
        return ""
    return " ".join(tokens)


def sanitize_filter(raw: Any) -> dict[str, Any]:
    """Field-by-field validation: a bad field is dropped, never fails the search."""
    clean = _sanitize_filter(raw)
    # normalize_card_filter drops product "any"; kept, since search_cards reads a missing
    # product as singles only.
    if isinstance(raw, dict) and str(raw.get("product") or "").strip().lower() == "any" and "product" not in clean:
        clean["product"] = "any"
    return clean


def _sanitize_filter(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, Any] = {}
    for field, value in raw.items():
        if field not in ALL_FIELDS:
            continue
        try:
            clean.update(normalize_card_filter({field: value}))
        except ToolInputError:
            continue
    for facet in LIST_FILTER_FACETS:
        if facet in clean:
            kept = [value for value in clean[facet] if value in ART_FACETS[facet]]
            if kept:
                clean[facet] = kept
            else:
                del clean[facet]
    if "text" in clean:
        cleaned = _clean_text(clean["text"], clean)
        if cleaned:
            clean["text"] = cleaned
        else:
            del clean["text"]
    if clean.get("theme") and clean["theme"] not in THEME_LABELS:
        del clean["theme"]
    if "art_text" in clean:
        # Must leave at least one real word for the description match.
        if len(clean["art_text"]) > ART_TEXT_MAX_CHARS or not art_text_words(clean["art_text"]):
            del clean["art_text"]
    # Art tags cover singles only; normalize_card_filter drops per-game fields
    # (Pokémon-only ones outside Pokémon, character on Pokémon).
    if clean.get("product") == "sealed":
        for field in ART_FILTER_FIELDS:
            clean.pop(field, None)
    try:
        return normalize_card_filter(clean)
    except ToolInputError:
        # The only cross-field rule is min <= max: drop the range.
        clean.pop("price_min_usd", None)
        clean.pop("price_max_usd", None)
        try:
            return normalize_card_filter(clean)
        except ToolInputError:
            return {}


def sanitize_interpretation(raw: Any) -> dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    owned = raw.get("owned") if raw.get("owned") in OWNED_MODES else "any"
    sort = raw.get("sort") if raw.get("sort") in SEARCH_SORTS else "relevance"
    clean = {"filter": sanitize_filter(raw.get("filter")), "owned": owned, "sort": sort}
    if sort in CHANGE_SORTS:
        # window/count mean something only for a change ranking.
        clean["window"] = raw.get("window") if raw.get("window") in CHANGE_WINDOWS else DEFAULT_CHANGE_WINDOW
        count = raw.get("count")
        if isinstance(count, float) and count.is_integer():
            count = int(count)
        if isinstance(count, int) and not isinstance(count, bool) and 1 <= count <= MAX_RANKING_COUNT:
            clean["count"] = count
    return clean


def effective_intent(intent: Any, interpretation: dict[str, Any]) -> str:
    """'search' only when the filter can run and says more than a name; else what the model said or plain."""
    if intent not in INTENTS:
        return "plain"
    if intent != "search":
        return intent
    card_filter = interpretation["filter"]
    # Sealed alone is a real search: "sealed" lists products, not the whole catalog.
    if not any(field in card_filter for field in SUBSTANTIVE_FIELDS) and card_filter.get("product") != "sealed" and not (
        interpretation["sort"] in PRICE_SORTS or interpretation["sort"] in CHANGE_SORTS
        or interpretation["owned"] != "any"
    ):
        return "plain"
    name_only = set(card_filter) <= {"text"} and interpretation["owned"] == "any" and (
        interpretation["sort"] == "relevance"
    )
    return "plain" if name_only else "search"


# --- zero-result relaxation ---------------------------------------------------
# An understood search that finds nothing retries with a looser filter (DB only, no
# model call): price bound first (sorted the way the user leaned), then facets one at
# a time, most specific first. Drops are cumulative; the first step with rows wins.
# Never dropped: the name (text / pokemon / character), game, product, owned, a change
# ranking. A facet step must leave a real anchor, so it never widens to the catalog.
PRICE_FIELDS = ("price_min_usd", "price_max_usd")
RELAX_FACETS = (
    "art_text", "pose", "shiny_in_art", "multiple_forms", "theme", *LIST_FILTER_FACETS, "generation",
    *ROLE_FIELDS, "rarity_bucket", "language", "artist", "set",
)
_ANCHOR_FIELDS = tuple(f for f in SUBSTANTIVE_FIELDS if f not in PRICE_FIELDS and f not in ROLE_FIELDS)
_ROLE_PHRASES = {"main": "as the main subject", "background_or_cameo": "as a cameo"}


# Before any facet is dropped, the same filter retries once with low-confidence art
# tags allowed (LOOSE_MIN_CONFIDENCE): a weak tag that matches beats dropping it.
# Only fields matched through card_art_tags change under the looser floor.
LOOSE_TAG_FIELDS = ("pokemon", "character", "generation", "theme", *LIST_FILTER_FACETS)


def uses_loose_tags(interpretation: dict[str, Any]) -> bool:
    return interpretation["sort"] not in CHANGE_SORTS and any(
        field in interpretation["filter"] for field in LOOSE_TAG_FIELDS
    )


def relax_steps(interpretation: dict[str, Any]) -> list[tuple[dict[str, Any], list[str]]]:
    """Looser interpretations to try in order, each with every field dropped so far."""
    current = copy.deepcopy(interpretation)
    card_filter = current["filter"]
    dropped: list[str] = []
    steps: list[tuple[dict[str, Any], list[str]]] = []
    bounds = [field for field in PRICE_FIELDS if field in card_filter]
    if bounds:
        for field in bounds:
            del card_filter[field]
        dropped.extend(bounds)
        if current["sort"] not in PRICE_SORTS and current["sort"] not in CHANGE_SORTS:
            # Over $X -> priciest first; under $X (or a range) -> cheapest first.
            current["sort"] = "price_desc" if bounds == ["price_min_usd"] else "price_asc"
        steps.append((copy.deepcopy(current), list(dropped)))
    for field in RELAX_FACETS:
        if field not in card_filter:
            continue
        del card_filter[field]
        dropped.append(field)
        if not any(anchor in card_filter for anchor in _ANCHOR_FIELDS):
            break
        steps.append((copy.deepcopy(current), list(dropped)))
    return steps


def _plural(name: str) -> str:
    """'Pikachu' -> 'Pikachus' (owner, 2026-12-07: "No Pikachus over $1,000"). Multi-word
    names ("Charizard ex", "Pikachu with Grey Felt Hat") stay as they are."""
    if " " in name or not name[-1:].isalpha():
        return name
    if name.lower().endswith(("s", "x", "z", "ch", "sh")):
        return name + "es"
    return name + "s"


def _subject(card_filter: dict[str, Any]) -> str:
    if card_filter.get("text"):
        return _plural(str(card_filter["text"]))
    for field in ("pokemon", "character"):
        if card_filter.get(field):
            return " or ".join(str(name).strip() for name in card_filter[field])
    return "cards"


def relax_message(
    original: dict[str, Any], applied: dict[str, Any], dropped: list[str], *, request_game: str | None,
    query: str | None = None,
) -> str:
    """'No "luffy eating", showing the closest matches.' for a typed search (owner,
    2026-12-07: quote what they typed); a chip edit has no text, so it names the
    filter: 'No Pikachus over $10,000, showing the closest matches.' USD only."""
    typed = " ".join(str(query or "").split())
    if typed:
        return f'No "{typed}", showing the closest matches.'
    card_filter = original["filter"]
    labels = {chip["field"]: chip["label"] for chip in build_chips(original, request_game=request_game)}
    subject = _subject(card_filter)
    parts: list[str] = []
    low, high = card_filter.get("price_min_usd"), card_filter.get("price_max_usd")
    if "price_min_usd" in dropped and "price_max_usd" in dropped:
        parts.append(f"between {_num_label(low)} and {_num_label(high)}")
    elif "price_min_usd" in dropped:
        parts.append(f"over {_num_label(low)}")
    elif "price_max_usd" in dropped:
        parts.append(f"under {_num_label(high)}")
    withs = [labels[field] for field in dropped if field in labels and field not in (
        *PRICE_FIELDS, *ROLE_FIELDS, "artist", "set", "language")]
    if withs:
        parts.append("with " + ", ".join(withs))
    for role_field in ROLE_FIELDS:
        if role_field in dropped and card_filter.get(role_field) in _ROLE_PHRASES:
            parts.append(_ROLE_PHRASES[card_filter[role_field]])
    if "artist" in dropped:
        parts.append(f"by {card_filter['artist']}")
    if "set" in dropped:
        parts.append(f"from {card_filter['set']}")
    if "language" in dropped:
        parts.append(f"in {card_filter['language']}")
    # One ending for every case (owner, 2026-12-07); the results still sort by price
    # when a price bound was dropped.
    return f"No {subject} {' '.join(parts)}, showing the closest matches."


def _normalized_query(query: str) -> str:
    return " ".join(query.lower().split())


def _fallback(intent: str = "plain") -> tuple[int, dict[str, Any]]:
    return 200, {"intent": intent, "interpretation": None, "chips": [], "results": [], "nextCursor": None}


class SmartSearch:
    def __init__(
        self, config: AssistantConfig, store: AssistantStore, tools: CollectionTools, client: Any | None
    ) -> None:
        self.config = config
        self.store = store
        self.tools = tools
        self.client = client
        self._cache: OrderedDict[tuple[str, str], tuple[str, dict[str, Any]]] = OrderedDict()
        self._calls: dict[tuple[str, str], int] = {}
        self._lock = threading.Lock()
        self._names = CardNameIndex()

    # --- interpretation cache + per-user call counter (one MCP process) ------

    def _cache_get(self, key: tuple[str, str]) -> tuple[str, dict[str, Any]] | None:
        with self._lock:
            hit = self._cache.get(key)
            if hit is not None:
                self._cache.move_to_end(key)
            return copy.deepcopy(hit) if hit else None

    def _cache_put(self, key: tuple[str, str], value: tuple[str, dict[str, Any]]) -> None:
        with self._lock:
            self._cache[key] = copy.deepcopy(value)
            self._cache.move_to_end(key)
            while len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)

    def _take_call(self, user_id: str, day: str) -> bool:
        limit = self.config.search_limit_for(user_id)
        with self._lock:
            for stale in [key for key in self._calls if key[1] != day]:
                del self._calls[stale]
            used = self._calls.get((user_id, day), 0)
            if limit is not None and used >= limit:
                return False
            self._calls[(user_id, day)] = used + 1
            return True

    # --- request ---------------------------------------------------------------

    async def handle(self, caller: Any, body: Any) -> tuple[int, dict[str, Any]]:
        if not self.config.search_enabled:
            return 404, {"error": "not_found"}
        if not isinstance(body, dict):
            return 400, {"error": "invalid_request", "detail": "body must be a JSON object"}
        raw_game = str(body.get("game") or "all").strip().lower()
        if raw_game != "all" and raw_game not in SUPPORTED_GAMES:
            return 400, {"error": "invalid_request", "detail": "game must be a supported game or all"}
        game = None if raw_game == "all" else raw_game
        limit = body.get("limit", MAX_LIMIT)
        if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MAX_LIMIT:
            return 400, {"error": "invalid_request", "detail": f"limit must be 1..{MAX_LIMIT}"}
        cursor = body.get("cursor")
        if cursor is not None and not isinstance(cursor, str):
            return 400, {"error": "invalid_request", "detail": "cursor must be a string"}

        started = time.monotonic()
        typed_query: str | None = None
        if isinstance(body.get("interpretation"), dict):
            source = "direct"
            interpretation = sanitize_interpretation(body["interpretation"])
            intent = effective_intent("search", interpretation)
        else:
            query = body.get("query")
            if not isinstance(query, str) or not query.strip():
                return 400, {"error": "invalid_request", "detail": "query or interpretation is required"}
            typed_query = query.strip()
            if len(query) > MAX_QUERY_CHARS:
                return 400, {"error": "invalid_request", "detail": f"query must be at most {MAX_QUERY_CHARS} characters"}
            ruled = await asyncio.to_thread(self._rules_parse, query.strip())
            if ruled is not None:
                source, (intent, interpretation) = "rules", ruled
            else:
                source, (intent, interpretation) = await self._interpret(caller, query.strip(), raw_game)
            if source != "rules" and intent == "plain" and mentions_sealed(typed_query):
                # The model read "pikachu booster box" as a plain name, and the app's name
                # search never returns sealed product: search sealed by the typed words,
                # unless they are a real card name ("Booster Energy Capsule").
                interpretation, intent = self._sealed_from_plain(typed_query, interpretation)
            if mentions_sealed(typed_query) and "product" not in interpretation["filter"]:
                # The typed words ask for sealed ("pikachu collection") even when the model left
                # them out of text: both kinds, not search_cards' singles default.
                interpretation = {**interpretation, "filter": {**interpretation["filter"], "product": "any"}}

        if intent != "search":
            logger.info("assistant_search user=%s source=%s intent=%s latency_ms=%d", caller.user_id, source,
                        intent, int((time.monotonic() - started) * 1000))
            return _fallback(intent)
        if caller.is_guest:
            interpretation["owned"] = "any"  # a guest owns nothing worth filtering on
            intent = effective_intent("search", interpretation)
            if intent != "search":
                return _fallback()
        try:
            results, next_cursor = await asyncio.to_thread(
                self._search_sync, caller.user_id, interpretation, game, limit, cursor
            )
        except ToolInputError as error:
            logger.info("assistant_search unusable filter user=%s: %s", caller.user_id, error)
            return _fallback()
        relaxed = None
        loose = False
        if not results and cursor is None and uses_loose_tags(interpretation):
            # Same filter, weaker tags. Normal results (no message); the cursor carries
            # the floor, so page two stays loose without the app knowing.
            try:
                results, next_cursor = await asyncio.to_thread(
                    self._search_sync, caller.user_id, interpretation, game, limit, None, LOOSE_MIN_CONFIDENCE
                )
            except ToolInputError:
                results, next_cursor = [], None
            loose = bool(results)
        if not results and cursor is None:
            # Paging sends back the applied (relaxed) interpretation with a cursor, so only page one relaxes.
            for step, dropped in relax_steps(interpretation):
                try:
                    found, found_cursor = await asyncio.to_thread(
                        self._search_sync, caller.user_id, step, game, limit, None
                    )
                except ToolInputError:
                    continue
                if found:
                    relaxed = {"dropped": dropped,
                               "message": relax_message(interpretation, step, dropped, request_game=game,
                                                        query=typed_query)}
                    interpretation, results, next_cursor = step, found, found_cursor
                    break
        logger.info("assistant_search user=%s source=%s intent=search fields=%s results=%d relaxed=%s%s latency_ms=%d",
                    caller.user_id, source, ",".join(sorted(interpretation["filter"])) or "-", len(results),
                    ",".join(relaxed["dropped"]) if relaxed else "-", " loose=1" if loose else "",
                    int((time.monotonic() - started) * 1000))
        payload = {
            "intent": "search",
            "interpretation": interpretation,
            "chips": build_chips(interpretation, request_game=game),
            "results": results,
            "nextCursor": next_cursor,
        }
        if relaxed is not None:
            payload["relaxed"] = relaxed  # absent unless the filter was loosened; old apps ignore it
        return 200, payload

    def _sealed_from_plain(self, query: str, interpretation: dict[str, Any]) -> tuple[dict[str, Any], str]:
        words = tuple(normalize_words(query))
        if not words or self._names.check(self.tools.conn, words):
            return interpretation, "plain"
        card_filter = {**interpretation["filter"], "product": "sealed"}
        card_filter.setdefault("text", query)
        sealed = sanitize_interpretation({**interpretation, "filter": card_filter})
        return sealed, effective_intent("search", sealed)

    def _rules_parse(self, query: str) -> tuple[str, dict[str, Any]] | None:
        """Common shapes parsed without the model (search_rules); None = ask the model."""
        try:
            parsed = parse_search_query(query, is_name=lambda words: self._names.check(self.tools.conn, words))
        except Exception:  # noqa: BLE001 - the rules are an optimization; the model still answers
            logger.exception("assistant_search rules parse failed")
            return None
        if parsed is None:
            return None
        raw_intent, raw = parsed
        interpretation = sanitize_interpretation(raw)
        return effective_intent(raw_intent, interpretation), interpretation

    async def _interpret(self, caller: Any, query: str, game_key: str) -> tuple[str, tuple[str, dict[str, Any]]]:
        plain = ("plain", sanitize_interpretation(None))
        key = (_normalized_query(query), game_key)
        cached = self._cache_get(key)
        if cached is not None:
            return "cache", cached
        if self.client is None:
            return "unavailable", plain
        day = utc_day()
        pro = await asyncio.to_thread(self.store.spends_as_pro, caller.user_id)
        spent = await asyncio.to_thread(self.store.spend_today, day, pro=pro)
        if spent >= self.config.spend_caps(pro=pro)[0]:
            logger.warning("assistant_search spend cap reached: %.4f", spent)
            return "spend_cap", plain
        if not self._take_call(caller.user_id, day):
            return "daily_limit", plain
        try:
            response = await asyncio.wait_for(
                self.client.messages.create(
                    model=self.config.model,
                    max_tokens=INTERPRET_MAX_TOKENS,
                    system=[{"type": "text", "text": SYSTEM_PROMPT, "cache_control": {"type": "ephemeral"}}],
                    tools=[INTERPRET_TOOL],
                    # Haiku 5.5 accepts a forced tool; it skips thinking, which keeps this fast.
                    tool_choice={"type": "tool", "name": TOOL_NAME},
                    output_config={"effort": "low"},
                    messages=[{"role": "user", "content": f"Search box ({game_key}): {query}"}],
                ),
                timeout=self.config.search_timeout_seconds,
            )
        except Exception as error:  # noqa: BLE001 - any failure falls back to plain search
            logger.warning("assistant_search interpret failed: %s", type(error).__name__)
            return "error", plain
        try:
            # The user's own spend row is their local day (the chat's per-user spend cap).
            await asyncio.to_thread(
                self.store.record_spend, caller.user_id, user_day(getattr(caller, "timezone", None)),
                cost_usd(getattr(response, "usage", None)),
            )
        except Exception:  # noqa: BLE001
            logger.exception("assistant_search spend record failed")
        raw = None
        if getattr(response, "stop_reason", None) != "refusal":
            raw = next(
                (block.input for block in response.content or []
                 if getattr(block, "type", None) == "tool_use" and getattr(block, "name", None) == TOOL_NAME),
                None,
            )
        if not isinstance(raw, dict):
            return "bad_output", plain
        interpretation = sanitize_interpretation(raw)
        value = (effective_intent(raw.get("intent"), interpretation), interpretation)
        self._cache_put(key, value)
        return "model", value

    def _only_game_for_name(self, text: str) -> str | None:
        """The one game whose card names contain `text`, or None (several, or none)."""
        key = " ".join(text.lower().split())
        cache = self.__dict__.setdefault("_name_game_cache", {})
        if key in cache:
            return cache[key]
        # Word start, not substring: "luffy" is inside the Pokémon card "Fluffy Berry".
        pattern = "*[^a-z0-9]" + re.sub(r"([*?\[])", r"[\1]", key) + "*"
        games = [
            game for game in SUPPORTED_GAMES
            if self.tools.conn.execute(
                "SELECT 1 FROM cards WHERE +game = ? AND (' ' || LOWER(name)) GLOB ? LIMIT 1", (game, pattern)
            ).fetchone()
        ]
        only = games[0] if len(games) == 1 else None
        if len(cache) > 2000:
            cache.clear()
        cache[key] = only
        return only

    def _search_sync(
        self, user_id: str, interpretation: dict[str, Any], game: str | None, limit: int, cursor: str | None,
        min_confidence: float | None = None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        card_filter = dict(interpretation["filter"])
        if game and "game" not in card_filter:
            card_filter["game"] = game
        if "game" not in card_filter and card_filter.get("text"):
            # "luffy eating" (owner, 2026-12-07): no game scoped the art search to
            # Pokémon by default. A name found in exactly one game searches that game.
            only = self._only_game_for_name(str(card_filter["text"]))
            if only:
                card_filter["game"] = only
        identity = RequestIdentity(user_id=user_id, auth_source="assistant")
        with self.tools.service.request_identity_context(identity):
            found = self.tools.search_cards(
                user_id, card_filter, owned=interpretation["owned"], sort=interpretation["sort"],
                limit=limit, cursor=cursor,
                window=interpretation.get("window") or DEFAULT_CHANGE_WINDOW, count=interpretation.get("count"),
                **({"min_confidence": min_confidence} if min_confidence is not None else {}),
            )
            found_rows = [item for item in found.get("results") or [] if item.get("card_id")]
            ids = [str(item["card_id"]) for item in found_rows]
            trends = {str(item["card_id"]): item["trend"] for item in found_rows if item.get("trend")}
            cards = cards_by_ids(self.tools.conn, ids)
            # Same rows /api/v1/cards/search returns, so the app renders them with its catalog tiles.
            results = [cards[card_id] for card_id in ids if card_id in cards]
            self.tools.service.hydrate_search_results(results, game=card_filter.get("game"))
            # Change rankings: each row carries the move it was ranked by.
            for card in results:
                trend = trends.get(str(card.get("id") or ""))
                if trend is not None:
                    card["trend"] = dict(trend)
        return results, found.get("next_cursor")
