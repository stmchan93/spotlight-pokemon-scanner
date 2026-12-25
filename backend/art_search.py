"""Search cards by what is in the picture (card art knowledge graph, Phase 1).

Reads the tables written offline by ``tools/tag_card_art.py``
(``card_art_groups`` / ``card_art_group_members`` / ``card_art_tags``) plus the
catalog. DB-only: never touches a provider, never refreshes pricing.

Only cards that belong to a tagged art group are searchable here; the regular
``/api/v1/cards/search`` is untouched.
"""

from __future__ import annotations

import base64
import copy
import hashlib
import json
import re
import sqlite3
import time
import unicodedata
from typing import Any, Iterable

from catalog_tools import RARITY_BUCKET_KEYS, SUPPORTED_GAMES, rarity_bucket
from duplicate_cards import canonical_ids
from similar_cards import base_name, base_name_key

VOCAB_VERSION = "v1.1"
GAME_POKEMON = "pokemon"
# card_filter["game"]: a catalog game, or "all" (no game scope). Absent =
# pokemon, except a `character` filter alone scopes to every game.
GAME_ALL = "all"
# Tags below this are stored (for review) but never match a search.
MIN_CONFIDENCE = 0.6
# search_card_ids(min_confidence=...): the AI search's one retry before it drops
# an art facet ("luffy eating": Luffy holding meat is tagged eating at 0.5).
LOOSE_MIN_CONFIDENCE = 0.4
MAX_LIMIT = 50

PALETTE_COLORS: dict[str, tuple[int, int, int]] = {
    "black": (20, 20, 20),
    "white": (245, 245, 245),
    "gray": (128, 128, 128),
    "red": (210, 40, 40),
    "orange": (240, 140, 30),
    "yellow": (245, 215, 50),
    "gold": (200, 160, 60),
    "brown": (120, 75, 40),
    "beige": (225, 200, 160),
    "green": (60, 160, 60),
    "teal": (30, 150, 150),
    "light_blue": (140, 200, 240),
    "blue": (40, 80, 200),
    "navy": (25, 35, 90),
    "purple": (130, 60, 170),
    "pink": (240, 150, 190),
}

ART_FACETS: dict[str, tuple[str, ...]] = {
    "scene": (
        "beach", "ocean_underwater", "river_lake", "forest", "jungle", "field_meadow",
        "flowers_garden", "mountain", "cave", "desert", "snow_ice", "volcano",
        "sky_clouds", "space_stars", "city_street", "town_village", "indoor_home",
        "bedroom", "kitchen_food", "restaurant_cafe", "shop_market", "school_library",
        "lab", "stadium_arena", "festival_fair", "ruins_temple", "abstract_background",
        "other",
    ),
    "weather_time": (
        "day", "sunset_sunrise", "night", "rain", "snow", "storm", "fog", "rainbow",
        "none_visible",
    ),
    "activity": (
        "sleeping", "eating", "cooking", "playing", "swimming", "flying", "running",
        "battling", "posing", "reading", "celebrating", "resting", "hugging_group",
        "hiding", "other",
    ),
    "mood": (
        "cozy", "cute", "funny", "dramatic", "fierce", "peaceful", "spooky",
        "melancholy", "festive", "majestic", "cheerful", "adventurous",
    ),
    "objects": (
        "food", "drinks", "sweets", "umbrella", "books", "toys", "balloons", "flowers",
        "gifts", "lanterns", "pokeballs", "instruments", "vehicles", "furniture",
        "bed_pillow", "tableware", "trees", "rocks", "water_splash",
        # v1.1: gaps found while drafting the gold set (objects "other" on 58/127 cards).
        "energy_effects", "crystals_gems", "plants", "items_medicine", "lights_lamps",
        "containers", "paper_signs", "gym_equipment", "coins_treasure", "weapons",
        "other",
    ),
    "art_style": (
        "painterly", "watercolor", "pencil_sketch", "anime_cel", "cgi_3d", "papercraft",
        "clay_model", "pixel", "graphic_flat", "photo_composite", "mixed",
    ),
    "composition": (
        "full_art_scene", "framed_window", "character_closeup", "panorama",
        "group_shot", "text_heavy",
    ),
    "palette": tuple(PALETTE_COLORS),
}

POKEMON_ROLES = ("main", "secondary", "background", "cameo")
# National dex range per generation; `generation` matches a card whose MAIN
# Pokémon (art tag) falls in any of the listed generations.
GENERATION_DEX_RANGES: dict[int, tuple[int, int]] = {
    1: (1, 151), 2: (152, 251), 3: (252, 386), 4: (387, 493), 5: (494, 649),
    6: (650, 721), 7: (722, 809), 8: (810, 905), 9: (906, 1025),
}
GENERATION_REGIONS = {
    "kanto": 1, "johto": 2, "hoenn": 3, "sinnoh": 4, "unova": 5, "kalos": 6, "alola": 7,
    "galar": 8, "hisui": 8, "paldea": 9,
}
GENERATION_LABELS = {gen: region.capitalize() for region, gen in GENERATION_REGIONS.items() if region != "hisui"}


def parse_generation(value: Any) -> int | None:
    """1, "1", "gen 1", "Kanto" -> 1; anything else -> None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value in GENERATION_DEX_RANGES else None
    text = _norm_text(value)
    if text in GENERATION_REGIONS:
        return GENERATION_REGIONS[text]
    digits = re.sub(r"^(gen(eration)?)\s*", "", text)
    return int(digits) if digits.isdigit() and int(digits) in GENERATION_DEX_RANGES else None
# Facets the HTTP/filter layer accepts as lists (palette included: computed locally).
LIST_FILTER_FACETS = ("scene", "weather_time", "activity", "objects", "mood", "art_style", "palette")
SORTS = ("relevance", "price_asc", "price_desc", "newest")
OWNED_MODES = ("any", "owned", "not_owned")
LANGUAGES = {"english": "English", "japanese": "Japanese", "any": None}
POKEMON_ROLE_FILTERS = ("any", "main", "background_or_cameo")
# Pokémon-only art filters; ignored when the game scope is another game.
POKEMON_ONLY_FILTERS = ("pokemon", "pokemon_role", "generation", "shiny_in_art", "multiple_forms")
# Card supertypes that name a character, per non-Pokémon game (None = any non-sealed card).
CHARACTER_SUPERTYPES: dict[str, tuple[str, ...] | None] = {
    "onepiece": ("Character", "Leader"),
    "lorcana": ("Character",),
    "gundam": None,
    "riftbound": None,
}
SEALED_SUPERTYPE = "Sealed"
# Subject kinds whose pose / holding_doing text counts (Pokémon art, other games).
_ACTOR_KINDS = "('pokemon', 'character')"

THEME_LABELS = {
    "beach_day": "Beach day",
    "rainy_day": "Rainy day",
    "cozy_home": "Cozy at home",
    "food": "Food",
    "night_sky": "Night sky",
    "festival": "Festival",
    "snow_day": "Snow day",
    "sleepy": "Sleepy",
}

# Free-text word -> (facet, value). Every vocab value and its underscore parts
# are added below; these cover everyday spellings.
_TEXT_SYNONYMS: dict[str, tuple[tuple[str, str], ...]] = {
    "rainy": (("weather_time", "rain"),),
    "raining": (("weather_time", "rain"),),
    "snowy": (("weather_time", "snow"), ("scene", "snow_ice")),
    "snowing": (("weather_time", "snow"),),
    "winter": (("weather_time", "snow"), ("scene", "snow_ice")),
    "ice": (("scene", "snow_ice"),),
    "sleep": (("activity", "sleeping"),),
    "asleep": (("activity", "sleeping"),),
    "sleepy": (("activity", "sleeping"),),
    "nap": (("activity", "sleeping"),),
    "napping": (("activity", "sleeping"),),
    "eat": (("activity", "eating"),),
    "cook": (("activity", "cooking"),),
    "swim": (("activity", "swimming"),),
    "fly": (("activity", "flying"),),
    "sunset": (("weather_time", "sunset_sunrise"),),
    "sunrise": (("weather_time", "sunset_sunrise"),),
    "stars": (("scene", "space_stars"),),
    "starry": (("scene", "space_stars"), ("weather_time", "night")),
    "underwater": (("scene", "ocean_underwater"),),
    "sea": (("scene", "ocean_underwater"),),
    "lake": (("scene", "river_lake"),),
    "river": (("scene", "river_lake"),),
    "garden": (("scene", "flowers_garden"),),
    "cafe": (("scene", "restaurant_cafe"),),
    "library": (("scene", "school_library"),),
    "festival": (("scene", "festival_fair"), ("mood", "festive")),
    "spooky": (("mood", "spooky"),),
    "halloween": (("mood", "spooky"),),
    "christmas": (("mood", "festive"),),
}
_TEXT_STOPWORDS = {"a", "an", "the", "in", "on", "at", "of", "with", "and", "is", "card", "cards", "pokemon"}

# Free-text match over each group's one-sentence alt_text (art_text filter).
# The FTS5 table is built OFFLINE (build_art_text_index via the tagger / pull
# tool); without it the match falls back to per-word LIKE over alt_text.
ART_TEXT_INDEX_TABLE = "card_art_text_fts"
ART_TEXT_MAX_WORDS = 8
# bm25 column weights: alt_text, tags, details (p2 description + subjects).
# Details is long and broad, so a word there counts for less. A pre-p2
# 3-column index ignores the extra weight.
ART_TEXT_WEIGHTS = (1.0, 3.0, 0.5)
_ART_TEXT_STOPWORDS = _TEXT_STOPWORDS | {
    "pokémon", "are", "its", "it", "their", "his", "her", "them", "some", "any", "art", "arts",
    "artwork", "illustration", "picture", "showing", "shows", "featuring", "has", "have", "from",
    "for", "to", "by", "or", "that", "who", "which", "very",
}


# p2-describe pass (tools/tag_card_art.py --prompt p2-describe): per-subject
# detail + a short description per art group. Same DDL is in schema.sql; reads
# must tolerate the tables being absent or empty (fall back, never error).
ART_DESCRIPTIONS_TABLE = "card_art_descriptions"
DESCRIBE_TABLES_SQL = """
CREATE TABLE IF NOT EXISTS card_art_descriptions (
    art_group_id TEXT PRIMARY KEY REFERENCES card_art_groups(art_group_id),
    description TEXT,
    same_species_multiple_forms INTEGER NOT NULL DEFAULT 0,
    multiple_forms INTEGER NOT NULL DEFAULT 0,
    shiny_in_art INTEGER NOT NULL DEFAULT 0,
    subjects_json TEXT NOT NULL DEFAULT '[]',
    tagger_model TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    described_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS card_art_subjects (
    art_group_id TEXT NOT NULL REFERENCES card_art_groups(art_group_id),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    dex INTEGER,
    role TEXT NOT NULL,
    shiny TEXT NOT NULL,
    form TEXT,
    pose TEXT,
    holding_doing TEXT,
    PRIMARY KEY (art_group_id, position)
);
CREATE INDEX IF NOT EXISTS idx_art_subjects_dex ON card_art_subjects(dex, art_group_id);
"""
# Bool art filters backed by card_art_descriptions; per group, an undescribed
# group falls back to a word in its p1 alt_text.
DESCRIPTION_FLAG_FILTERS = {"shiny_in_art": "shiny", "multiple_forms": "forms"}

# shiny_in_art: species whose NORMAL forms already come in several colours, so
# a describer calls an ordinary one "shiny" (Tatsugiri, Minior cores, Squawkabilly
# plumages, Vivillon wings, Flabébé line flowers, Alcremie, Oricorio, Shellos /
# Gastrodon seas, Basculin stripes, Burmy / Wormadam cloaks, Deerling / Sawsbuck
# seasons, Furfrou trims, Castform weathers).
SHINY_MULTICOLOR_DEX = frozenset({
    351, 412, 413, 422, 423, 550, 585, 586, 666, 669, 670, 671, 676, 741, 774, 869, 931, 978,
})
_COLOUR = (
    r"(?:red|orange|yellow|gold(?:en)?|green|lime|olive|teal|turquoise|cyan|blue|navy|purple|violet|"
    r"lavender|pink|magenta|black|white|gray|grey|silver|brown|tan|cream|beige)"
)
_COLOUR_RE = re.compile(rf"\b{_COLOUR}\b")
_COLOUR_PHRASE = rf"(?:(?:light|dark|pale|bright|deep|vivid)\s+)?{_COLOUR}(?:(?:-|\s+and\s+|-and-|\s+)(?:(?:light|dark|pale)\s+)?{_COLOUR})*"
# Words that say "not the usual colours" anywhere in the description.
_SHINY_WORD_RE = re.compile(r"\b(?:shiny|usual|unusual|darker|lighter|different colou?r(?:s|ing)?|normal colou?r(?:s|ing)?|recolou?red|off-colou?r(?:ed)?)\b", re.I)
# A colour counts as a species' usual one when it is at least this share of the
# species' most-named colour across other descriptions (min count below).
SHINY_USUAL_COLOUR_SHARE = 0.5
SHINY_USUAL_COLOUR_MIN = 3

# pose filter: named poses matched over Pokémon subjects' p2 `pose` text.
# hands_raised = both hands / arms / claws up or reaching toward the viewer
# ("nu-metal hands"); a single raised hand never counts.
ART_POSES = ("hands_raised",)
_LIMBS = (
    r"(?:(?:both|two)\s+(?:[\w-]+\s+){0,2}?(?:arms?|hands?|claws?|fists?|paws?|pincers?)"
    r"|arms|hands|claws|fists|paws|pincers|fingers)"
)
_HANDS_RAISED_RE = re.compile(
    rf"\b{_LIMBS}\b(?:\s+[\w-]+){{0,3}}?\s+(?:raised|up|upward|lifted|high|overhead|reaching|thrust|toward|towards)\b"
    rf"|\b(?:raised|raising|raises|lifting|lifts|thrusting|reaching)\s+(?:[\w-]+\s+){{0,2}}?{_LIMBS}\b"
)
_HANDS_RAISED_NOT_RE = re.compile(
    r"\b(?:one|other|single|a|left|right)\s+(?:[\w-]+\s+)?(?:arm|hand|claw|fist|paw)\b"
    r"|\b(?:clasped|crossed|folded|behind|lowered|holding|hugging|clutching|carrying|cradling)\b"
    r"|\bto (?:its|her|his|their) (?:chin|mouth|chest|face|cheeks?|ears?)\b"
)
_HANDS_TOWARD_VIEWER_RE = re.compile(
    rf"\b{_LIMBS}\b(?:\s+[\w-]+){{0,4}}?\s+(?:toward|towards|at) the viewer\b"
    r"|\b(?:fingers|claws|talons) (?:spread|splayed|curled|hooked)\b"
)
# activity=eating: a Pokémon subject doing the eating ranks above people holding food.
_EATING_WORDS = (
    " eat", " bite", " biting", " chew", " munch", " nibbl", " gobbl", " devour", " swallow", " stuffing",
    " feeding", " snack", " lick", " slurp", " chomp", " gnaw", " tasting", " inhal",
)


class ArtFilterError(ValueError):
    """A filter value outside the vocabulary; the message lists valid values."""


# --- vocab helpers ------------------------------------------------------------


def _norm_text(value: Any) -> str:
    return unicodedata.normalize("NFKC", str(value or "")).strip().casefold()


def _build_text_index() -> dict[str, tuple[tuple[str, str], ...]]:
    index: dict[str, list[tuple[str, str]]] = {}
    for facet, values in ART_FACETS.items():
        for value in values:
            if value in {"other", "none_visible", "mixed"}:
                continue
            keys = {value, *value.split("_")}
            for key in keys:
                if len(key) >= 3 and key not in _TEXT_STOPWORDS:
                    index.setdefault(key, []).append((facet, value))
    for word, pairs in _TEXT_SYNONYMS.items():
        index.setdefault(word, []).extend(pairs)
    return {key: tuple(dict.fromkeys(pairs)) for key, pairs in index.items()}


_TEXT_INDEX = _build_text_index()


def validate_facet_values(facet: str, values: Iterable[Any]) -> list[str]:
    allowed = ART_FACETS.get(facet)
    if allowed is None:
        raise ArtFilterError(f"unknown facet {facet!r}; valid facets: {', '.join(ART_FACETS)}")
    out: list[str] = []
    for raw in values:
        value = _norm_text(raw)
        if not value:
            continue
        if value not in allowed:
            raise ArtFilterError(
                f"unknown {facet} value {raw!r}; valid values: {', '.join(allowed)}"
            )
        out.append(value)
    return list(dict.fromkeys(out))


def _as_list(value: Any) -> list[Any]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return list(value)
    return [part for part in str(value).split(",")]


# --- pokemon names ------------------------------------------------------------


_NAME_INDEX_CACHE: dict[tuple[str, int], dict[str, int]] = {}


def pokemon_name_index(conn: sqlite3.Connection) -> dict[str, int]:
    """Cached per (database file, Pokémon card count): a request-time read must
    not rescan the catalog on every text search."""
    try:
        db_file = str(conn.execute("PRAGMA database_list").fetchone()[2] or "")
    except (sqlite3.Error, TypeError, IndexError):
        db_file = ""
    count = int(conn.execute("SELECT COUNT(*) FROM cards WHERE game = ?", (GAME_POKEMON,)).fetchone()[0])
    key = (db_file, count)
    if db_file and key in _NAME_INDEX_CACHE:
        return _NAME_INDEX_CACHE[key]
    index = build_pokemon_name_index(conn)
    if db_file:
        _NAME_INDEX_CACHE.clear()
        _NAME_INDEX_CACHE[key] = index
    return index


def build_pokemon_name_index(conn: sqlite3.Connection) -> dict[str, int]:
    """base-name key -> national dex number, from single-dex Pokémon cards in
    the catalog (majority vote per name). Never invents a name."""
    votes: dict[str, dict[int, int]] = {}
    # The column is empty on synced catalogs; Scrydex's payload still carries
    # the numbers, so fall back to it.
    rows = conn.execute(
        "SELECT name, supertype, CASE WHEN national_pokedex_numbers_json NOT IN ('', '[]') "
        "THEN national_pokedex_numbers_json "
        "ELSE json_extract(source_payload_json, '$.national_pokedex_numbers') END AS dex "
        "FROM cards WHERE game = ?",
        (GAME_POKEMON,),
    ).fetchall()
    for name, supertype, dex_json in rows:
        try:
            dex = json.loads(dex_json or "[]")
        except (TypeError, ValueError):
            continue
        if not isinstance(dex, list) or len(dex) != 1 or not isinstance(dex[0], int):
            continue
        key = base_name_key(name, game=GAME_POKEMON, supertype=supertype)
        if key:
            bucket = votes.setdefault(key, {})
            bucket[dex[0]] = bucket.get(dex[0], 0) + 1
    return {key: max(counts.items(), key=lambda item: (item[1], -item[0]))[0] for key, counts in votes.items()}


def resolve_pokemon_name(name: Any, index: dict[str, int]) -> int | None:
    text = unicodedata.normalize("NFKC", str(name or "")).strip()
    if not text:
        return None
    for key in (base_name_key(text, game=GAME_POKEMON), text.casefold()):
        if key in index:
            return index[key]
    return None


# --- characters (non-Pokémon games) ------------------------------------------


def _name_key(text: Any) -> str:
    folded = unicodedata.normalize("NFKD", str(text or "")).casefold()
    return "".join(ch for ch in folded if ch.isalnum())


def _name_words(text: Any) -> frozenset[str]:
    folded = unicodedata.normalize("NFKD", str(text or "")).casefold()
    return frozenset(w for w in re.split(r"[^0-9a-z]+", folded) if w)


def character_names_from_card(name: str, game: str) -> list[str]:
    """Character names a card name carries: "Akali, Deadly Weapon" -> Akali,
    "Mickey Mouse & Minnie Mouse" -> both, "Mr.3(Galdino)" -> Mr.3(Galdino)
    and Galdino, "Zeta Gundam (EX)" -> Zeta Gundam."""
    out: list[str] = []
    for part in re.split(r"\s+&\s+|\s+and\s+", str(name or "")):
        part = part.strip()
        alias = re.fullmatch(r"(.+?)\s*\(([^()]+)\)", part)
        if alias and game == "onepiece":  # Mr.3(Galdino): the parenthesis is the real name
            out.extend([part, alias.group(2).strip()])
            continue
        if alias:  # Zeta Gundam (EX): the parenthesis is a version tag
            part = alias.group(1).strip()
        part = base_name(part, game=game)
        if part:
            out.append(part)
    return [n for n in out if _name_key(n)]


def build_character_index(conn: sqlite3.Connection, game: str) -> dict[str, str]:
    """normalized key -> catalog character name, from this game's own card names."""
    supertypes = CHARACTER_SUPERTYPES.get(game)
    index: dict[str, str] = {}
    for name, supertype in conn.execute("SELECT name, supertype FROM cards WHERE game = ?", (game,)):
        if supertype == SEALED_SUPERTYPE or (supertypes is not None and supertype not in supertypes):
            continue
        for character in character_names_from_card(str(name or ""), game):
            index.setdefault(_name_key(character), character)
    return index


def resolve_character_name(name: Any, index: dict[str, str]) -> str | None:
    """Exact (punctuation-free) match, else the ONE catalog name containing every
    word of `name` ("Luffy" -> "Monkey.D.Luffy"). Never invents a name."""
    key = _name_key(name)
    if not key:
        return None
    if key in index:
        return index[key]
    # "Unicorn Gundam (Awakened)": the catalog keys version tags off.
    bare = _name_key(re.sub(r"\s*\([^()]*\)", "", str(name)))
    if bare in index:
        return index[bare]
    words = _name_words(name)
    # Only a proper name ("Luffy") may match by words; a noun ("pirate") never does.
    if not str(name).strip()[:1].isupper() or not words or max(len(w) for w in words) < 3:
        return None
    matches = {canonical for canonical in index.values() if words <= _name_words(canonical)}
    return matches.pop() if len(matches) == 1 else None


def resolve_character_values(name: Any, index: dict[str, str]) -> list[str]:
    """Search side of resolve_character_name: every catalog character the text
    names, as `character` tag values. Same matching, but a search wants all
    word matches ("Luffy" -> "Luffy" and "Monkey.D.Luffy"), any case."""
    text = str(name or "").strip()
    found: list[str] = []
    for candidate in (text, re.sub(r"\s*\([^()]*\)", "", text)):
        hit = index.get(_name_key(candidate))
        if hit:
            found.append(hit)
    words = _name_words(re.sub(r"\s*\([^()]*\)", "", text))
    if words and max(len(w) for w in words) >= 3:
        found.extend(sorted(c for c in set(index.values()) if words <= _name_words(c)))
    return list(dict.fromkeys(c.casefold() for c in found))


_CHARACTER_INDEX_CACHE: dict[tuple[str, str, int], dict[str, str]] = {}


def character_index(conn: sqlite3.Connection, game: str) -> dict[str, str]:
    """build_character_index, cached per (database file, game, card count);
    built lazily on the first character search, never at startup."""
    try:
        db_file = str(conn.execute("PRAGMA database_list").fetchone()[2] or "")
    except (sqlite3.Error, TypeError, IndexError):
        db_file = ""
    count = int(conn.execute("SELECT COUNT(*) FROM cards WHERE game = ?", (game,)).fetchone()[0])
    key = (db_file, game, count)
    if db_file and key in _CHARACTER_INDEX_CACHE:
        return _CHARACTER_INDEX_CACHE[key]
    index = build_character_index(conn, game)
    if db_file:
        for stale in [k for k in _CHARACTER_INDEX_CACHE if k[:2] == key[:2]]:
            del _CHARACTER_INDEX_CACHE[stale]
        _CHARACTER_INDEX_CACHE[key] = index
    return index


# --- price (USD only) ---------------------------------------------------------

# Same stored headline the catalog shows: TCGCSV main lane (already USD), else
# the Scrydex default only when that snapshot is USD. JPY-only rows count as
# unpriced; nothing here converts or refreshes.
_PRICE_USD_SQL = (
    "COALESCE(p.main_raw_market_price, "
    "CASE WHEN UPPER(p.display_currency_code) = 'USD' THEN p.default_raw_market_price END)"
)


# --- cursor -------------------------------------------------------------------


def _filter_fingerprint(card_filter: dict, owned_mode: str, sort: str) -> str:
    blob = json.dumps({"f": card_filter, "o": owned_mode, "s": sort}, sort_keys=True, default=str)
    return hashlib.sha1(blob.encode("utf-8")).hexdigest()[:12]


def _encode_cursor(offset: int, fingerprint: str) -> str:
    raw = json.dumps({"o": offset, "h": fingerprint}, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode_cursor(cursor: str, fingerprint: str) -> int:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
        offset = int(payload["o"])
        fp = str(payload["h"])
    except Exception as error:  # noqa: BLE001
        raise ArtFilterError("invalid cursor") from error
    if fp != fingerprint or offset < 0:
        raise ArtFilterError("cursor does not match this filter/sort")
    return offset


# --- query building -----------------------------------------------------------


class _Query:
    def __init__(self, min_confidence: float = MIN_CONFIDENCE) -> None:
        # Tag confidence floor for every tag clause; a float literal in the SQL.
        self.min_confidence = float(min_confidence)
        # A derived table that must drive the join (FTS hits), else None.
        self.lead_sql: str | None = None
        self.lead_params: list[Any] = []
        self.where: list[str] = []
        self.params: list[Any] = []
        self.score_terms: list[str] = []
        self.score_params: list[Any] = []
        # Relevance tier, sorted before score (confirmed p2 match > fallback).
        self.tier_terms: list[str] = []
        self.joins: list[str] = []
        # Required tag filters that can drive the join instead of a scan of
        # every catalog card: (pairs, where index, params start, score index,
        # score params start); the positions let _lead_with_tag drop the
        # filter's own correlated lookups once the lead carries them.
        self.tag_leads: list[tuple[list[tuple[str, str]], int, int, int, int]] = []

    def tag_exists(self, pairs: Iterable[tuple[str, str]], *, roles: tuple[str, ...] | None = None) -> tuple[str, list[Any]]:
        pairs = list(pairs)
        clause = " OR ".join("(t.facet = ? AND t.value = ?)" for _ in pairs)
        params: list[Any] = [x for pair in pairs for x in pair]
        role_sql = ""
        if roles:
            role_sql = f" AND t.role IN ({','.join('?' for _ in roles)})"
            params.extend(roles)
        sql = (
            "SELECT MAX(t.confidence) FROM card_art_tags t WHERE t.art_group_id = m.art_group_id "
            f"AND t.confidence >= {self.min_confidence} AND ({clause}){role_sql}"
        )
        return sql, params

    def add_tag_filter(self, pairs: list[tuple[str, str]], **kwargs: Any) -> None:
        sql, params = self.tag_exists(pairs, **kwargs)
        if not kwargs.get("roles"):
            self.tag_leads.append((list(pairs), len(self.where), len(self.params), len(self.score_terms),
                                   len(self.score_params)))
        self.where.append(f"({sql}) IS NOT NULL")
        self.params.extend(params)
        self.score_terms.append(f"COALESCE(({sql}), 0)")
        self.score_params.extend(params)


def _main_dex_sql() -> str:
    return "EXISTS (SELECT 1 FROM json_each(c.national_pokedex_numbers_json) j WHERE j.value = ?)"


def _pokemon_clause(q: _Query, dex: int, role_filter: str) -> None:
    dex_value = str(dex)
    if role_filter == "background_or_cameo":
        sql, params = q.tag_exists([("pokemon", dex_value)], roles=("background", "cameo"))
        q.where.append(f"(({sql}) IS NOT NULL AND NOT {_main_dex_sql()})")
        q.params.extend([*params, dex])
        q.score_terms.append(f"COALESCE(({sql}), 0)")
        q.score_params.extend(params)
        return
    roles = ("main",) if role_filter == "main" else None
    sql, params = q.tag_exists([("pokemon", dex_value)], roles=roles)
    q.where.append(f"({_main_dex_sql()} OR ({sql}) IS NOT NULL)")
    q.params.extend([dex, *params])
    q.score_terms.append(f"(CASE WHEN {_main_dex_sql()} THEN 1.0 ELSE COALESCE(({sql}), 0) END)")
    q.score_params.extend([dex, *params])


def _resolve_pokemon_filter(conn: sqlite3.Connection, values: list[Any]) -> list[int]:
    dexes: list[int] = []
    index: dict[str, int] | None = None
    for raw in values:
        text = str(raw).strip()
        if not text:
            continue
        if text.isdigit():
            dexes.append(int(text))
            continue
        if index is None:
            index = pokemon_name_index(conn)
        dex = resolve_pokemon_name(text, index)
        # Unknown names match nothing rather than erroring: user-typed input.
        dexes.append(dex if dex is not None else -1)
    return list(dict.fromkeys(dexes))


def _glob_escape(word: str) -> str:
    """GLOB treats * ? [ as wildcards; bracket them so they match literally."""
    return re.sub(r"([*?\[])", r"[\1]", word)


def _text_clause(conn: sqlite3.Connection, q: _Query, text: str, *, game: str = GAME_POKEMON) -> None:
    words = [w for w in re.findall(r"[\w']+", _norm_text(text)) if w not in _TEXT_STOPWORDS]
    if not words:
        return
    # Pokémon names resolve to dex clauses only where Pokémon cards are in scope.
    index: dict[str, int] | None = None if game in (GAME_POKEMON, GAME_ALL) else {}
    i = 0
    while i < len(words):
        word = words[i]
        # Two-word Pokémon names ("mr mime", "tapu koko").
        if index is None:
            index = pokemon_name_index(conn)
        if i + 1 < len(words) and f"{word} {words[i + 1]}" in index:
            _pokemon_clause(q, index[f"{word} {words[i + 1]}"], "any")
            i += 2
            continue
        if word in index:
            _pokemon_clause(q, index[word], "any")
            i += 1
            continue
        like = f"%{word}%"
        # The description matches at a word start only: "luffy" was finding
        # "fluffy" Wooloo (owner, 2026-12-07). GLOB is case-sensitive, hence LOWER.
        word_start = f"*[^a-z0-9]{_glob_escape(word)}*"
        pairs = list(_TEXT_INDEX.get(word, ()))
        # The card name too: "luffy" must not find the "Fluffy Berry" card.
        alts = ["(' ' || LOWER(g.alt_text)) GLOB ?", "(' ' || LOWER(c.name)) GLOB ?", "c.artist LIKE ?"]
        alt_params: list[Any] = [word_start, word_start, like]
        if pairs:
            sql, params = q.tag_exists(pairs)
            q.where.append(f"(({sql}) IS NOT NULL OR {' OR '.join(alts)})")
            q.params.extend([*params, *alt_params])
            q.score_terms.append(f"COALESCE(({sql}), CASE WHEN (' ' || LOWER(g.alt_text)) GLOB ? THEN 0.3 ELSE 0.1 END)")
            q.score_params.extend([*params, word_start])
        else:
            q.where.append(f"({' OR '.join(alts)})")
            q.params.extend(alt_params)
            q.score_terms.append("(CASE WHEN (' ' || LOWER(g.alt_text)) GLOB ? THEN 0.3 ELSE 0.1 END)")
            q.score_params.append(word_start)
        i += 1


def _has_table(conn: sqlite3.Connection, name: str) -> bool:
    return conn.execute(
        "SELECT 1 FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')", (name,)
    ).fetchone() is not None


def art_text_words(text: Any) -> list[str]:
    words = [w for w in re.findall(r"\w+", _norm_text(text)) if len(w) >= 2 and w not in _ART_TEXT_STOPWORDS]
    return list(dict.fromkeys(words))[:ART_TEXT_MAX_WORDS]


def _art_text_clause(conn: sqlite3.Connection, q: _Query, text: str) -> None:
    """Every word must appear in the art description (AND)."""
    words = art_text_words(text)
    if not words:
        return
    if _has_table(conn, ART_TEXT_INDEX_TABLE):
        # Words are \w+ only, so quoting makes them safe FTS5 strings. Porter
        # stemming covers plurals/-ing; no prefix match ("form*" hit "formations").
        match = " AND ".join(f'"{w}"' for w in words)
        weights = ", ".join(str(w) for w in ART_TEXT_WEIGHTS)
        q.lead_sql = (
            "(SELECT art_group_id AS fts_group_id, "
            f"-bm25({ART_TEXT_INDEX_TABLE}, 0.0, {weights}) AS fts_rank "
            f"FROM {ART_TEXT_INDEX_TABLE} WHERE {ART_TEXT_INDEX_TABLE} MATCH ?) ft"
        )
        q.lead_params.append(match)
        # 1.0 for the match, plus a bm25 tiebreak squashed into [0, 1).
        q.score_terms.append("(1.0 + ft.fts_rank / (1.0 + ABS(ft.fts_rank)))")
        return
    for word in words:
        stem = word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word
        q.where.append("g.alt_text LIKE ?")
        q.params.append(f"%{stem}%")
    q.score_terms.append("1.0")


def description_details_text(description: Any, subjects: Iterable[dict[str, Any]], *, multiple_forms: bool) -> str:
    """p2 text for the FTS `details` column: the description plus one phrase
    per subject ("shiny Alolan Raichu background, both arms raised, ...")."""
    parts = [str(description or "").strip()]
    for subject in subjects:
        words = [
            "shiny" if subject.get("shiny") == "true" else "",
            str(subject.get("form") or ""),
            str(subject.get("name") or ""),
            str(subject.get("role") or ""),
            str(subject.get("pose") or ""),
            str(subject.get("holding_doing") or ""),
        ]
        parts.append(" ".join(w for w in words if w.strip()))
    if multiple_forms:
        parts.append("multiple different forms")
    return " . ".join(p for p in parts if p)


def _description_details(conn: sqlite3.Connection) -> dict[str, str]:
    if not _has_table(conn, ART_DESCRIPTIONS_TABLE):
        return {}
    out: dict[str, str] = {}
    for group_id, description, subjects_json, multiple_forms in conn.execute(
        f"SELECT art_group_id, description, subjects_json, multiple_forms FROM {ART_DESCRIPTIONS_TABLE}"
    ):
        try:
            subjects = json.loads(subjects_json or "[]")
        except (TypeError, ValueError):
            subjects = []
        subjects = [s for s in subjects if isinstance(s, dict)] if isinstance(subjects, list) else []
        out[str(group_id)] = description_details_text(description, subjects, multiple_forms=bool(multiple_forms))
    return out


def build_art_text_index(conn: sqlite3.Connection) -> int:
    """Offline only (never at server startup): (re)build the FTS5 table over
    alt_text, each group's confident tag values and (when the p2 pass ran) its
    description + subject details. Returns rows indexed."""
    details = _description_details(conn)
    with conn:
        conn.execute(f"DROP TABLE IF EXISTS {ART_TEXT_INDEX_TABLE}")
        conn.execute(
            f"CREATE VIRTUAL TABLE {ART_TEXT_INDEX_TABLE} USING fts5("
            "art_group_id UNINDEXED, alt_text, tags, details, tokenize = 'porter unicode61 remove_diacritics 2')"
        )
        tags: dict[str, list[str]] = {}
        for group_id, facet, value in conn.execute(
            f"SELECT art_group_id, facet, value FROM card_art_tags WHERE confidence >= {MIN_CONFIDENCE} "
            "AND facet NOT IN ('pokemon', 'palette') AND value NOT IN ('other', 'none_visible', 'mixed')"
        ):
            tags.setdefault(str(group_id), []).append(str(value).replace("_", " "))
        rows = [
            (str(group_id), str(alt_text or ""), " ".join(tags.get(str(group_id), [])), details.get(str(group_id), ""))
            for group_id, alt_text in conn.execute("SELECT art_group_id, alt_text FROM card_art_groups")
        ]
        conn.executemany(
            f"INSERT INTO {ART_TEXT_INDEX_TABLE} (art_group_id, alt_text, tags, details) VALUES (?, ?, ?, ?)", rows
        )
    return len(rows)


def parse_flag(value: Any, key: str) -> bool:
    """True/False from a bool or its usual spellings; anything else raises."""
    if isinstance(value, bool):
        return value
    if value is None:
        return False
    text = _norm_text(value)
    if text in {"true", "1", "yes"}:
        return True
    if text in {"false", "0", "no", ""}:
        return False
    raise ArtFilterError(f"{key} must be true or false")


# Within the confirmed tier: how strongly the description shows the thing.
# multiple_forms: the model's own flag, plus extra (species, form, shiny)
# variants among resolved subjects. shiny_in_art ranks by
# shiny_in_art_group_scores instead.
_FLAG_RELEVANCE_SQL = {
    "multiple_forms": (
        "(0.5 * d.same_species_multiple_forms + 0.5 * (SELECT COUNT(DISTINCT s.dex || '|' || "
        "LOWER(COALESCE(s.form, '')) || '|' || (s.shiny = 'true')) > COUNT(DISTINCT s.dex) "
        "FROM card_art_subjects s WHERE s.art_group_id = m.art_group_id AND s.dex IS NOT NULL))"
    ),
}


def _colours(text: str) -> set[str]:
    return {c.replace("grey", "gray").replace("golden", "gold") for c in _COLOUR_RE.findall(text.lower())}


def _name_colour_re(name: str) -> re.Pattern[str]:
    word = re.escape(name)
    return re.compile(
        rf"\b({_COLOUR_PHRASE})(?:-(?:bodied|colou?red|shelled|skinned|haired))?\s+{word}\b"
        rf"|\b{word}\s+in\s+({_COLOUR_PHRASE})\b",
        re.I,
    )


def _name_colours(description: str, name: str, pattern: re.Pattern[str] | None = None) -> set[str]:
    """Colours written right next to `name`: "red-orange Gyarados", "Lucario in green and blue"."""
    if name.casefold() not in description.casefold():
        return set()
    found: set[str] = set()
    for before, after in (pattern or _name_colour_re(name)).findall(description):
        found |= _colours(before or after)
    return found


_SPECIES_COLOUR_CACHE: dict[tuple[str, int, str], dict[int, dict[str, int]]] = {}


def _species_colours(conn: sqlite3.Connection, names: dict[int, str]) -> dict[int, dict[str, int]]:
    """Per dex: how often each colour is written next to the species' name
    across the descriptions of groups showing it. Cached per DB + p2 state."""
    if not names:
        return {}
    try:
        db_file = str(conn.execute("PRAGMA database_list").fetchone()[2] or "")
    except (sqlite3.Error, TypeError, IndexError):
        db_file = ""
    count, latest = conn.execute(f"SELECT COUNT(*), MAX(described_at) FROM {ART_DESCRIPTIONS_TABLE}").fetchone()
    key = (db_file, int(count or 0), str(latest or ""))
    cached = _SPECIES_COLOUR_CACHE.get(key) if db_file else None
    if cached is None:
        _SPECIES_COLOUR_CACHE.clear()
        cached = {}
        if db_file:
            _SPECIES_COLOUR_CACHE[key] = cached
    missing = {dex: name for dex, name in names.items() if dex not in cached}
    if missing:
        patterns = {dex: _name_colour_re(name) for dex, name in missing.items()}
        for dex in missing:
            cached[dex] = {}
        rows = conn.execute(
            f"SELECT DISTINCT s.dex, d.art_group_id, d.description FROM card_art_subjects s "
            f"JOIN {ART_DESCRIPTIONS_TABLE} d ON d.art_group_id = s.art_group_id "
            f"WHERE s.dex IN ({','.join('?' for _ in missing)})",
            list(missing),
        ).fetchall()
        for dex, _group_id, description in rows:
            counts = cached[int(dex)]
            for colour in _name_colours(str(description or ""), missing[int(dex)], patterns[int(dex)]):
                counts[colour] = counts.get(colour, 0) + 1
    return {dex: cached[dex] for dex in names}


def _usual(colours: set[str], counts: dict[str, int]) -> bool:
    top = max(counts.values(), default=0)
    floor = max(SHINY_USUAL_COLOUR_MIN, SHINY_USUAL_COLOUR_SHARE * top)
    return bool(colours) and all(counts.get(c, 0) >= floor for c in colours)


def shiny_in_art_group_scores(conn: sqlite3.Connection) -> dict[str, float]:
    """{art_group_id: relevance} for described groups that pass shiny_in_art:
    the p2 flag, no shiny main subject (a shiny card, or a tinted picture), and
    a non-main Pokémon subject with a resolved dex, not a many-coloured species,
    that the description backs with an off-colour cue: a "shiny"/"usual colour"
    word, or a colour written next to its name that is not that species' usual
    one. Relevance 0.5, +0.3 for an explicit word, +0.2 when that subject is
    background/cameo (the hidden shiny)."""
    flagged = {
        str(gid): str(description or "")
        for gid, description in conn.execute(
            f"SELECT d.art_group_id, d.description FROM {ART_DESCRIPTIONS_TABLE} d WHERE d.shiny_in_art = 1 "
            "AND NOT EXISTS (SELECT 1 FROM card_art_subjects s WHERE s.art_group_id = d.art_group_id "
            "AND s.role = 'main' AND s.shiny = 'true')"
        )
    }
    if not flagged:
        return {}
    candidates = conn.execute(
        "SELECT art_group_id, name, dex, role FROM card_art_subjects WHERE shiny = 'true' AND role <> 'main' "
        f"AND kind = 'pokemon' AND dex IS NOT NULL AND art_group_id IN ({','.join('?' for _ in flagged)})",
        list(flagged),
    ).fetchall()
    candidates = [(str(g), str(n), int(d), str(r)) for g, n, d, r in candidates if int(d) not in SHINY_MULTICOLOR_DEX]
    names = {dex: name for _, name, dex, _ in candidates}
    usual = _species_colours(conn, names)
    scores: dict[str, float] = {}
    for group_id, name, dex, role in candidates:
        description = flagged[group_id]
        word = bool(_SHINY_WORD_RE.search(description))
        colours = _name_colours(description, name)
        if word or (colours and not _usual(colours, usual.get(dex, {}))):
            score = 0.5 + (0.3 if word else 0.0) + (0.2 if role in ("background", "cameo") else 0.0)
            scores[group_id] = max(scores.get(group_id, 0.0), round(score, 2))
    return scores


_POSE_CACHE: dict[tuple[str, str, int, int], dict[float, list[str]]] = {}


def pose_group_scores(conn: sqlite3.Connection, pose: str) -> dict[float, list[str]]:
    """{score: [art_group_id]} for groups where a Pokémon (or, other games, character) subject's pose
    matches `pose`. Score: 0.5, +0.3 reaching toward the viewer / claws
    spread, +0.2 when that subject is the main one. Cached per DB + subjects."""
    try:
        db_file = str(conn.execute("PRAGMA database_list").fetchone()[2] or "")
    except (sqlite3.Error, TypeError, IndexError):
        db_file = ""
    count, last = conn.execute("SELECT COUNT(*), MAX(rowid) FROM card_art_subjects").fetchone()
    key = (db_file, pose, int(count or 0), int(last or 0))
    if db_file and key in _POSE_CACHE:
        return _POSE_CACHE[key]
    best: dict[str, float] = {}
    rows = conn.execute(
        f"SELECT art_group_id, role, pose FROM card_art_subjects WHERE kind IN {_ACTOR_KINDS} AND ("
        + " OR ".join(f"pose LIKE '%{w}%'" for w in ("arm", "hand", "claw", "fist", "paw", "pincer", "finger"))
        + ")"
    ).fetchall()
    for group_id, role, text in rows:
        for clause in re.split(r"[,;]", str(text or "").lower()):
            if not _HANDS_RAISED_RE.search(clause) or _HANDS_RAISED_NOT_RE.search(clause):
                continue
            score = 0.5 + (0.3 if _HANDS_TOWARD_VIEWER_RE.search(clause) else 0.0) + (0.2 if role == "main" else 0.0)
            best[str(group_id)] = max(best.get(str(group_id), 0.0), round(score, 2))
    buckets: dict[float, list[str]] = {}
    for group_id, score in best.items():
        buckets.setdefault(score, []).append(group_id)
    if db_file:
        _POSE_CACHE.clear()
        _POSE_CACHE[key] = buckets
    return buckets


def _pose_clause(conn: sqlite3.Connection, q: _Query, values: list[Any]) -> None:
    poses = [_norm_text(v) for v in values if _norm_text(v)]
    bad = [p for p in poses if p not in ART_POSES]
    if bad:
        raise ArtFilterError(f"unknown pose {bad[0]!r}; valid values: {', '.join(ART_POSES)}")
    if not poses:
        return
    if not _has_table(conn, "card_art_subjects"):
        q.where.append("0")
        return
    for pose in dict.fromkeys(poses):
        buckets = sorted(pose_group_scores(conn, pose).items(), reverse=True)
        everything = [g for _, groups in buckets for g in groups]
        q.where.append("m.art_group_id IN (SELECT value FROM json_each(?))")
        q.params.append(json.dumps(everything))
        cases = " ".join(f"WHEN m.art_group_id IN (SELECT value FROM json_each(?)) THEN {score}" for score, _ in buckets)
        q.score_terms.append(f"(CASE {cases} ELSE 0 END)" if buckets else "0")
        q.score_params.extend(json.dumps(groups) for _, groups in buckets)


def _eating_tier(q: _Query) -> None:
    """activity=eating: rank groups where a Pokémon (other games: character)
    subject is the one eating above the rest (a trainer holding food stays in, lower)."""
    text = "(' ' || LOWER(COALESCE(s.holding_doing, '') || ' ' || COALESCE(s.pose, '')))"
    likes = " OR ".join(f"{text} LIKE '%{w}%'" for w in _EATING_WORDS)
    q.tier_terms.append(
        "EXISTS (SELECT 1 FROM card_art_subjects s WHERE s.art_group_id = m.art_group_id "
        f"AND s.kind IN {_ACTOR_KINDS} AND ({likes}))"
    )


def _description_flag_clause(conn: sqlite3.Connection, q: _Query, column: str, fallback_word: str) -> None:
    """Described groups answer from the p2 flag (tier 1, ranked by
    _FLAG_RELEVANCE_SQL); a group with NO p2 row falls back to a word in its
    p1 alt_text and ranks below every confirmed match (tier 0). The fallback
    matches nothing once every group is described."""
    like = f"%{fallback_word}%"
    if not _has_table(conn, ART_DESCRIPTIONS_TABLE):
        q.where.append("g.alt_text LIKE ?")
        q.params.append(like)
        return
    join = f"LEFT JOIN {ART_DESCRIPTIONS_TABLE} d ON d.art_group_id = m.art_group_id"
    if join not in q.joins:
        q.joins.append(join)
    confirmed = f"d.{column} = 1"
    relevance = _FLAG_RELEVANCE_SQL.get(column)
    if column == "shiny_in_art":
        # The p2 flag alone is noisy: keep only groups whose subjects and text back it.
        scores = shiny_in_art_group_scores(conn)
        confirmed += " AND m.art_group_id IN (SELECT value FROM json_each(?))"
        q.params.append(json.dumps(sorted(scores)))
        buckets: dict[float, list[str]] = {}
        for group_id, score in scores.items():
            buckets.setdefault(score, []).append(group_id)
        relevance = "(CASE " + " ".join(
            f"WHEN m.art_group_id IN (SELECT value FROM json_each(?)) THEN {score}" for score in sorted(buckets)
        ) + " ELSE 0 END)" if buckets else "0"
        q.score_params.extend(json.dumps(buckets[score]) for score in sorted(buckets))
    q.where.append(f"(({confirmed}) OR (d.art_group_id IS NULL AND g.alt_text LIKE ?))")
    q.params.append(like)
    q.tier_terms.append(f"(d.{column} = 1)")
    q.score_terms.append(f"(CASE WHEN d.{column} = 1 THEN COALESCE({relevance}, 0) ELSE 0 END)")


def _rarity_labels(conn: sqlite3.Connection, buckets: list[str], game: str) -> dict[str, list[str]]:
    """{game: [rarity labels in those buckets]}; each game maps labels its own way."""
    if game == GAME_ALL:
        rows = conn.execute("SELECT DISTINCT game, rarity FROM cards").fetchall()
    else:
        rows = conn.execute("SELECT DISTINCT game, rarity FROM cards WHERE game = ?", (game,)).fetchall()
    out: dict[str, list[str]] = {}
    for row_game, rarity in rows:
        row_game = str(row_game or GAME_POKEMON)
        if rarity is not None and rarity_bucket(rarity, row_game) in buckets:
            out.setdefault(row_game, []).append(str(rarity))
    return out


def scope_game(card_filter: dict) -> str:
    """The filter's game scope: a catalog game key or GAME_ALL."""
    raw = _norm_text(card_filter.get("game"))
    if not raw:
        # Character tags exist only outside Pokémon: a bare character search spans every game.
        return GAME_ALL if _as_list(card_filter.get("character")) else GAME_POKEMON
    if raw in (GAME_ALL, "any"):
        return GAME_ALL
    if raw not in SUPPORTED_GAMES:
        raise ArtFilterError(f"unknown game {raw!r}; valid values: {', '.join((*SUPPORTED_GAMES, GAME_ALL))}")
    return raw


def _character_clause(conn: sqlite3.Connection, q: _Query, values: list[Any], role_filter: str, game: str) -> None:
    """Each name must be in the picture (AND); a name matches any catalog
    character it resolves to. Unresolved names match nothing."""
    games = [g for g in CHARACTER_SUPERTYPES if game in (g, GAME_ALL)]
    indexes = [character_index(conn, g) for g in games]
    roles = {"main": ("main",), "background_or_cameo": ("background", "cameo")}.get(role_filter)
    # A main subject outranks a cameo of the same character.
    weight = "(CASE t.role WHEN 'main' THEN 1.0 WHEN 'secondary' THEN 0.7 ELSE 0.4 END)"
    for raw in values:
        resolved = list(dict.fromkeys(v for index in indexes for v in resolve_character_values(raw, index)))
        if not resolved:
            q.where.append("0")
            continue
        params: list[Any] = [*resolved]
        role_sql = ""
        if roles:
            role_sql = f" AND t.role IN ({','.join('?' for _ in roles)})"
            params.extend(roles)
        sql = (
            f"SELECT MAX(t.confidence * {weight}) FROM card_art_tags t WHERE t.art_group_id = m.art_group_id "
            f"AND t.facet = 'character' AND t.confidence >= {q.min_confidence} "
            f"AND t.value IN ({','.join('?' for _ in resolved)}){role_sql}"
        )
        q.where.append(f"({sql}) IS NOT NULL")
        q.params.extend(params)
        q.score_terms.append(f"COALESCE(({sql}), 0)")
        q.score_params.extend(params)


def _build_query(
    conn: sqlite3.Connection, card_filter: dict, owned_card_ids: set[str] | None, owned_mode: str,
    min_confidence: float = MIN_CONFIDENCE,
) -> _Query:
    q = _Query(min_confidence)
    unknown = set(card_filter) - {
        "text", "art_text", "pokemon", "pokemon_role", "artist", "scene", "weather_time", "activity",
        "objects", "mood", "art_style", "palette", "theme", "set", "rarity_bucket", "language",
        "price_min_usd", "price_max_usd", "generation", "pose", "game", "character", "character_role",
        *DESCRIPTION_FLAG_FILTERS,
    }
    if unknown:
        raise ArtFilterError(f"unknown filter keys: {', '.join(sorted(unknown))}")
    game = scope_game(card_filter)
    if game != GAME_ALL:
        q.where.append("c.game = ?")
        q.params.append(game)
    if game not in (GAME_POKEMON, GAME_ALL):
        card_filter = {k: v for k, v in card_filter.items() if k not in POKEMON_ONLY_FILTERS}

    text = str(card_filter.get("text") or "").strip()
    if text:
        _text_clause(conn, q, text, game=game)

    art_text = str(card_filter.get("art_text") or "").strip()
    if art_text:
        _art_text_clause(conn, q, art_text)

    for key, fallback_word in DESCRIPTION_FLAG_FILTERS.items():
        if key in card_filter and parse_flag(card_filter[key], key):
            _description_flag_clause(conn, q, key, fallback_word)

    _pose_clause(conn, q, _as_list(card_filter.get("pose")))

    role_filter = _norm_text(card_filter.get("pokemon_role") or "any")
    if role_filter not in POKEMON_ROLE_FILTERS:
        raise ArtFilterError(f"unknown pokemon_role {role_filter!r}; valid values: {', '.join(POKEMON_ROLE_FILTERS)}")
    pokemon_values = _as_list(card_filter.get("pokemon"))
    if pokemon_values:
        dexes = _resolve_pokemon_filter(conn, pokemon_values)
        # Several Pokémon = all of them in the picture.
        for dex in dexes:
            _pokemon_clause(q, dex, role_filter)

    character_role = _norm_text(card_filter.get("character_role") or "any")
    if character_role not in POKEMON_ROLE_FILTERS:
        raise ArtFilterError(
            f"unknown character_role {character_role!r}; valid values: {', '.join(POKEMON_ROLE_FILTERS)}"
        )
    characters = [v for v in _as_list(card_filter.get("character")) if str(v).strip()]
    if characters:
        _character_clause(conn, q, characters, character_role, game)

    generations: list[int] = []
    for raw in _as_list(card_filter.get("generation")):
        gen = parse_generation(raw)
        if gen is None:
            raise ArtFilterError(f"unknown generation {raw!r}; valid values: 1-9 or {', '.join(GENERATION_REGIONS)}")
        generations.append(gen)
    if generations:
        ranges = [GENERATION_DEX_RANGES[g] for g in dict.fromkeys(generations)]
        q.where.append(
            "EXISTS (SELECT 1 FROM card_art_tags t WHERE t.art_group_id = m.art_group_id "
            f"AND t.facet = 'pokemon' AND t.role = 'main' AND t.confidence >= {q.min_confidence} AND ("
            + " OR ".join("CAST(t.value AS INTEGER) BETWEEN ? AND ?" for _ in ranges) + "))"
        )
        q.params.extend(x for pair in ranges for x in pair)

    for facet in LIST_FILTER_FACETS:
        values = validate_facet_values(facet, _as_list(card_filter.get(facet)))
        if values:
            q.add_tag_filter([(facet, v) for v in values])
            if facet == "activity" and "eating" in values and _has_table(conn, "card_art_subjects"):
                _eating_tier(q)

    theme = _norm_text(card_filter.get("theme"))
    if theme:
        pairs = [
            (str(r[0]), str(r[1]))
            for r in conn.execute("SELECT facet, value FROM art_themes WHERE theme = ?", (theme,)).fetchall()
        ]
        if not pairs:
            valid = [str(r[0]) for r in conn.execute("SELECT DISTINCT theme FROM art_themes ORDER BY theme")]
            raise ArtFilterError(f"unknown theme {theme!r}; valid values: {', '.join(valid)}")
        q.add_tag_filter(pairs)

    artist = str(card_filter.get("artist") or "").strip()
    if artist:
        q.where.append("c.artist LIKE ?")
        q.params.append(f"%{artist}%")

    set_value = str(card_filter.get("set") or "").strip()
    if set_value:
        q.where.append("(c.set_id = ? OR c.set_name = ? COLLATE NOCASE)")
        q.params.extend([set_value, set_value])

    buckets = [_norm_text(b) for b in _as_list(card_filter.get("rarity_bucket")) if _norm_text(b)]
    if buckets:
        bad = [b for b in buckets if b not in RARITY_BUCKET_KEYS]
        if bad:
            raise ArtFilterError(f"unknown rarity_bucket {bad[0]!r}; valid values: {', '.join(RARITY_BUCKET_KEYS)}")
        by_game = _rarity_labels(conn, buckets, game)
        clauses = [
            f"(c.game = ? AND c.rarity IN ({','.join('?' for _ in labels)}))" for labels in by_game.values()
        ]
        q.where.append(f"({' OR '.join(clauses)})" if clauses else "0")
        q.params.extend(x for row_game, labels in by_game.items() for x in (row_game, *labels))

    language_key = _norm_text(card_filter.get("language") or "any")
    if language_key not in LANGUAGES:
        raise ArtFilterError(f"unknown language {language_key!r}; valid values: English, Japanese, any")
    if LANGUAGES[language_key]:
        q.where.append("c.language = ?")
        q.params.append(LANGUAGES[language_key])

    for key, op in (("price_min_usd", ">="), ("price_max_usd", "<=")):
        raw = card_filter.get(key)
        if raw is None or raw == "":
            continue
        try:
            bound = float(raw)
        except (TypeError, ValueError) as error:
            raise ArtFilterError(f"{key} must be a number") from error
        q.where.append(f"{_PRICE_USD_SQL} {op} ?")
        q.params.append(bound)

    if owned_mode not in OWNED_MODES:
        raise ArtFilterError(f"unknown owned_mode {owned_mode!r}; valid values: {', '.join(OWNED_MODES)}")
    if owned_mode != "any":
        owned_json = json.dumps(sorted(owned_card_ids or ()))
        negate = "NOT " if owned_mode == "not_owned" else ""
        q.where.append(f"c.id {negate}IN (SELECT value FROM json_each(?))")
        q.params.append(owned_json)
    return q


# Relevance: tier, then score, then one printing per artwork before repeat
# printings of an equally-scored artwork, then price (a stable "notable card"
# signal), then id.
_ORDER_BY = {
    "relevance": "tier DESC, score DESC, group_pos ASC, group_price IS NULL, group_price DESC, id ASC",
    "price_asc": "price_usd IS NULL, price_usd ASC, id ASC",
    "price_desc": "price_usd IS NULL, price_usd DESC, id ASC",
    "newest": "released IS NULL, released DESC, id ASC",
}
# Above this many matching printings the artwork dedupe stays group-level in
# SQL (no Python pass over every hit).
DEDUPE_MAX_ROWS = 20000


class _UnionFind:
    def __init__(self) -> None:
        self.parent: dict[str, str] = {}

    def find(self, item: str) -> str:
        self.parent.setdefault(item, item)
        while self.parent[item] != item:
            self.parent[item] = self.parent[self.parent[item]]
            item = self.parent[item]
        return item

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[max(ra, rb)] = min(ra, rb)


_SIMILAR_STOPWORDS = frozenset(
    "a an the and of with in on at its it is are to from by as or for into over under behind beside near "
    "while that this one two three left right side top bottom upper lower background foreground front card "
    "picture scene shown small large big".split()
)
# Same name + artist + tagged Pokémon is not enough (one artist draws a species
# many times); the two p2 descriptions must also share this many content words
# (Jaccard). Spot-checked 2026-12-04: >= 0.4 is mostly true twins, below that
# mostly different pictures.
TWIN_DESCRIPTION_MIN_JACCARD = 0.4


def _content_words(text: Any) -> frozenset[str]:
    return frozenset(
        w for w in re.findall(r"[a-z]+", str(text or "").lower()) if len(w) > 2 and w not in _SIMILAR_STOPWORDS
    )


def _twin_evidence(conn: sqlite3.Connection, group_ids: list[str]) -> dict[str, tuple[frozenset, frozenset]]:
    """Per group: (pokemon dex / character tags at match confidence, p2 description words)."""
    dexes: dict[str, set[str]] = {g: set() for g in group_ids}
    words: dict[str, frozenset[str]] = {}
    has_descriptions = _has_table(conn, ART_DESCRIPTIONS_TABLE)
    for start in range(0, len(group_ids), 500):
        chunk = group_ids[start:start + 500]
        marks = ",".join("?" for _ in chunk)
        for group_id, value in conn.execute(
            "SELECT art_group_id, facet || ':' || value FROM card_art_tags WHERE facet IN ('pokemon', 'character') "
            f"AND confidence >= {MIN_CONFIDENCE} "
            f"AND art_group_id IN ({marks})",
            chunk,
        ):
            dexes[str(group_id)].add(str(value))
        if has_descriptions:
            for group_id, description in conn.execute(
                f"SELECT art_group_id, description FROM {ART_DESCRIPTIONS_TABLE} WHERE art_group_id IN ({marks})", chunk
            ):
                words[str(group_id)] = _content_words(description)
    return {g: (frozenset(dexes[g]), words.get(g, frozenset())) for g in group_ids}


def _artwork_keys(conn: sqlite3.Connection, rows: list[dict[str, Any]]) -> dict[str, str]:
    """card id -> artwork key. Same artwork = same art group, an EN<->JP
    card_language_links pair (embedding-checked offline), or, for groups the
    offline grouping has not merged: same name + artist + tagged Pokémon with
    near-identical descriptions, or a Rainbow Rare recolour of a same-set card."""
    uf = _UnionFind()
    by_id = {row["id"]: row for row in rows}
    for row in rows:
        uf.union(row["id"], "g:" + row["group_id"])
    if _has_table(conn, "card_language_links"):
        ids = list(by_id)
        for start in range(0, len(ids), 500):
            chunk = ids[start:start + 500]
            for card_id, other in conn.execute(
                "SELECT card_id, counterpart_card_id FROM card_language_links "
                f"WHERE card_id IN ({','.join('?' for _ in chunk)})",
                chunk,
            ):
                if str(other) in by_id:
                    uf.union(str(card_id), str(other))
    by_name: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for row in rows:
        artist = _norm_text(row["artist"])
        if artist:
            by_name.setdefault((_norm_text(row["name"]), artist), []).append(row)
    clusters = [members for members in by_name.values() if len(members) > 1]
    evidence = _twin_evidence(conn, sorted({m["group_id"] for members in clusters for m in members}))
    for members in clusters:
        for i, a in enumerate(members):
            for b in members[i + 1:]:
                if a["group_id"] == b["group_id"]:
                    continue
                if a["set_id"] and a["set_id"] == b["set_id"] and "rainbow" in f"{a['rarity']} {b['rarity']}".lower():
                    uf.union(a["id"], b["id"])
                    continue
                (dex_a, words_a), (dex_b, words_b) = evidence[a["group_id"]], evidence[b["group_id"]]
                if dex_a != dex_b or not (words_a and words_b):
                    continue
                if len(words_a & words_b) / len(words_a | words_b) >= TWIN_DESCRIPTION_MIN_JACCARD:
                    uf.union(a["id"], b["id"])
    return {card_id: uf.find(card_id) for card_id in by_id}


def _dedupe_sort_key(sort: str):
    def price(value: Any, descending: bool) -> tuple:
        return (value is None, -(value or 0) if descending else (value or 0))

    if sort == "relevance":
        return lambda a: (-a["tier"], -a["score"], *price(a["group_price"], True), a["id"])
    if sort == "price_asc":
        return lambda a: (*price(a["price_usd"], False), a["id"])
    if sort == "price_desc":
        return lambda a: (*price(a["price_usd"], True), a["id"])
    return lambda a: (a["released"] is None, _neg_text(a["released"]), a["id"])


def _neg_text(value: Any) -> tuple:
    return tuple(-ord(ch) for ch in str(value or ""))


def _dedupe_artworks(conn: sqlite3.Connection, rows: list[dict[str, Any]], sort: str) -> list[str]:
    """One card per artwork: its English printing, else the priciest. The
    artwork ranks by its best printing's tier/score and highest price."""
    row_ids = {str(row["id"]) for row in rows}
    canonical = canonical_ids(conn, row_ids)
    rows = [row for row in rows if canonical.get(str(row["id"])) not in row_ids]
    for row in rows:
        row["tier"], row["score"] = float(row["tier"] or 0), float(row["score"] or 0)
    keys = _artwork_keys(conn, rows)
    artworks: dict[str, dict[str, Any]] = {}
    rep_order = lambda r: (r["language"] != "English", r["price_usd"] is None, -(r["price_usd"] or 0), r["id"])  # noqa: E731
    for row in rows:
        key = keys[row["id"]]
        art = artworks.get(key)
        if art is None:
            artworks[key] = {**row, "group_price": row["price_usd"], "rep": row}
            continue
        art["tier"] = max(art["tier"], row["tier"])
        art["score"] = max(art["score"], row["score"])
        if row["price_usd"] is not None and (art["group_price"] is None or row["price_usd"] > art["group_price"]):
            art["group_price"] = row["price_usd"]
        if rep_order(row) < rep_order(art["rep"]):
            art["rep"] = row
    for art in artworks.values():
        rep = art.pop("rep")
        art.update(id=rep["id"], price_usd=rep["price_usd"], released=rep["released"])
    return [art["id"] for art in sorted(artworks.values(), key=_dedupe_sort_key(sort))]


# Optional covering index for the USD price read (_PRICE_USD_SQL). Built
# OFFLINE, never at startup; without it every candidate reads its whole
# snapshot row (JSON payloads spill to overflow pages). Named explicitly
# because the planner skips it until ANALYZE has run.
PRICE_COVER_INDEX = "idx_card_price_snapshots_price_cover"


def _price_index_hint(conn: sqlite3.Connection) -> str:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ? AND tbl_name = 'card_price_snapshots'",
        (PRICE_COVER_INDEX,),
    ).fetchone()
    return f" INDEXED BY {PRICE_COVER_INDEX}" if row else ""


def _lead_with_tag(conn: sqlite3.Connection, q: _Query) -> None:
    """Drive the join from the rarest required tag's art groups (idx_art_tags_facet_value)
    instead of scanning every card with a correlated tag lookup per row: "sleeping"
    is ~1k groups, the catalog ~50k cards, and each scanned card also paid a
    price-snapshot read. The lead also carries that tag's confidence, so its
    own per-row lookup (a tag-table read per candidate) is dropped."""

    def size(lead: tuple[list[tuple[str, str]], int, int, int, int]) -> int:
        clause = " OR ".join("(facet = ? AND value = ?)" for _ in lead[0])
        params = [x for pair in lead[0] for x in pair]
        return int(conn.execute(f"SELECT COUNT(*) FROM card_art_tags WHERE {clause}", params).fetchone()[0])

    pairs, where_at, params_at, score_at, score_params_at = (
        min(q.tag_leads, key=size) if len(q.tag_leads) > 1 else q.tag_leads[0]
    )
    width = 2 * len(pairs)
    q.where[where_at] = "1"
    del q.params[params_at:params_at + width]
    q.score_terms[score_at] = "ft.lead_score"
    del q.score_params[score_params_at:score_params_at + width]
    clause = " OR ".join("(facet = ? AND value = ?)" for _ in pairs)
    q.lead_sql = (
        "(SELECT art_group_id AS fts_group_id, MAX(confidence) AS lead_score FROM card_art_tags "
        f"WHERE ({clause}) AND confidence >= {q.min_confidence} GROUP BY art_group_id) ft"
    )
    q.lead_params.extend(x for pair in pairs for x in pair)


def search_card_ids(
    conn: sqlite3.Connection,
    card_filter: dict,
    *,
    owned_card_ids: set[str] | None = None,
    owned_mode: str = "any",
    sort: str = "relevance",
    limit: int = 20,
    cursor: str | None = None,
    dedupe_art: bool | None = None,
    min_confidence: float | None = None,
) -> dict:
    """{"card_ids", "next_cursor", "total_estimate"}; see module doc.

    dedupe_art (default: on unless owned_mode is "owned"): one card per artwork
    (_artwork_keys), the English printing else the priciest, so EN/JP twins and
    reprints do not fill a page; total_estimate then counts artworks. Off
    returns every matching printing (owned lists, set-completion counts).

    min_confidence (default MIN_CONFIDENCE): the tag floor for pokemon /
    character / facet / theme / generation clauses. The art_text index and
    artwork dedupe keep MIN_CONFIDENCE."""
    card_filter = dict(card_filter or {})
    if sort not in SORTS:
        raise ArtFilterError(f"unknown sort {sort!r}; valid values: {', '.join(SORTS)}")
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = 20
    limit = max(1, min(MAX_LIMIT, limit))
    dedupe = owned_mode != "owned" if dedupe_art is None else bool(dedupe_art)
    try:
        floor = MIN_CONFIDENCE if min_confidence is None else float(min_confidence)
    except (TypeError, ValueError):
        floor = -1.0
    if isinstance(min_confidence, bool) or not 0.0 <= floor <= 1.0:
        raise ArtFilterError("min_confidence must be 0..1")
    marker = {"_dedupe": dedupe, **({"_min_conf": floor} if floor != MIN_CONFIDENCE else {})}
    fingerprint = _filter_fingerprint({**card_filter, **marker}, owned_mode, sort)
    offset = _decode_cursor(cursor, fingerprint) if cursor else 0

    q = _build_query(conn, card_filter, owned_card_ids, owned_mode, floor)
    if not q.lead_sql and q.tag_leads:
        _lead_with_tag(conn, q)
    score_sql = " + ".join(q.score_terms) if q.score_terms else "0"
    tier_sql = " + ".join(q.tier_terms) if q.tier_terms else "0"
    if q.lead_sql:
        # CROSS JOIN pins the FTS hits as the outer loop; left to the planner it
        # re-ran the MATCH once per catalog card (minutes, not milliseconds).
        head = (
            f"FROM {q.lead_sql} CROSS JOIN card_art_group_members m ON m.art_group_id = ft.fts_group_id "
            "JOIN cards c ON c.id = m.card_id "
        )
    else:
        head = "FROM cards c JOIN card_art_group_members m ON m.card_id = c.id "
    from_sql = (
        f"{head}"
        "JOIN card_art_groups g ON g.art_group_id = m.art_group_id "
        f"LEFT JOIN card_price_snapshots p{_price_index_hint(conn)} ON p.card_id = c.id "
        + "".join(f"{join} " for join in q.joins)
        + f"WHERE {' AND '.join(q.where)}"
    )
    from_params = [*q.lead_params, *q.params]
    total = int(conn.execute(f"SELECT COUNT(*) {from_sql}", from_params).fetchone()[0])
    hits = (
        f"SELECT c.id AS id, m.art_group_id AS group_id, ({tier_sql}) AS tier, ({score_sql}) AS score, "
        f"{_PRICE_USD_SQL} AS price_usd, c.set_release_date AS released, c.language AS language, "
        f"c.name AS name, c.artist AS artist, c.set_id AS set_id, c.rarity AS rarity {from_sql}"
    )
    hit_params = [*q.score_params, *from_params]
    if dedupe and total <= DEDUPE_MAX_ROWS:
        cursor_rows = conn.execute(hits, hit_params)
        columns = [d[0] for d in cursor_rows.description]
        ordered = _dedupe_artworks(conn, [dict(zip(columns, row)) for row in cursor_rows], sort)
        total = len(ordered)
        card_ids = ordered[offset:offset + limit]
    else:
        if dedupe:
            # Too many hits for the Python pass: one printing per art group.
            total = int(conn.execute(f"SELECT COUNT(DISTINCT m.art_group_id) {from_sql}", from_params).fetchone()[0])
            ranked = (
                "SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY group_id ORDER BY language = 'English' DESC, "
                "price_usd IS NULL, price_usd DESC, id) AS group_pos, MAX(price_usd) OVER (PARTITION BY group_id) "
                f"AS group_price FROM ({hits})) WHERE group_pos = 1"
            )
        elif sort == "relevance":
            ranked = (
                "SELECT *, ROW_NUMBER() OVER (PARTITION BY group_id ORDER BY price_usd IS NULL, price_usd DESC, id) "
                f"AS group_pos, MAX(price_usd) OVER (PARTITION BY group_id) AS group_price FROM ({hits})"
            )
        else:
            ranked = hits
        rows = conn.execute(
            f"SELECT id FROM ({ranked}) ORDER BY {_ORDER_BY[sort]} LIMIT ? OFFSET ?", [*hit_params, limit, offset]
        ).fetchall()
        card_ids = [str(row[0]) for row in rows]
    next_offset = offset + len(card_ids)
    next_cursor = _encode_cursor(next_offset, fingerprint) if next_offset < total and card_ids else None
    return {"card_ids": card_ids, "next_cursor": next_cursor, "total_estimate": total}


_FACETS_CACHE: dict[tuple[str, str, int], tuple[float, tuple[Any, ...], dict]] = {}
# Tags change only when the offline tagger runs; the fingerprint catches most writes, the TTL the rest.
FACETS_CACHE_TTL_SECONDS = 3600.0


def _facets_fingerprint(conn: sqlite3.Connection) -> tuple[Any, ...]:
    """Cheap (rowid-max, index-walk) change marker for the art tag tables."""
    return tuple(
        conn.execute(f"SELECT MAX(rowid) FROM {table}").fetchone()[0]
        for table in ("card_art_tags", "card_art_groups", "art_themes")
    )


def list_facets(conn: sqlite3.Connection, *, game: str = GAME_POKEMON, max_characters: int = 50) -> dict:
    """{"facets": {facet: [{"value", "count"}]}, "themes": [{"id", "label", "count"}]}
    for one game (or "all"); other games add "characters" (most-tagged first).
    Counts are art groups with a confident tag; zero-count values are omitted.
    Cached per (database file, game, max_characters) until the tag tables change."""
    game_key = _norm_text(game) or GAME_POKEMON
    if game_key == "any":
        game_key = GAME_ALL
    if game_key != GAME_ALL and game_key not in SUPPORTED_GAMES:
        return {"facets": {facet: [] for facet in ART_FACETS}, "themes": []}
    try:
        db_file = str(conn.execute("PRAGMA database_list").fetchone()[2] or "")
    except (sqlite3.Error, TypeError, IndexError):
        db_file = ""
    key = (db_file, game_key, int(max_characters))
    fingerprint = _facets_fingerprint(conn)
    cached = _FACETS_CACHE.get(key) if db_file else None
    if cached and cached[1] == fingerprint and time.monotonic() - cached[0] < FACETS_CACHE_TTL_SECONDS:
        return copy.deepcopy(cached[2])
    out = _compute_facets(conn, game_key, max_characters)
    if db_file:
        _FACETS_CACHE[key] = (time.monotonic(), fingerprint, out)
    return copy.deepcopy(out)


def _compute_facets(conn: sqlite3.Connection, game_key: str, max_characters: int) -> dict:
    # One sequential pass over the tag table. The old GROUP BY walked the (facet, value)
    # index and did a row + group + card lookup per tag, twice (facets, then themes):
    # 15-20s+ cold on the staging box, past the chat's tool budget.
    scope_sql = "" if game_key == GAME_ALL else "WHERE c.game = ?"
    scope_params: tuple[Any, ...] = () if game_key == GAME_ALL else (game_key,)
    in_scope = {
        str(row[0])
        for row in conn.execute(
            "SELECT g.art_group_id FROM card_art_groups g JOIN cards c ON c.id = g.representative_card_id "
            f"{scope_sql}",
            scope_params,
        )
    }
    theme_pairs: dict[str, list[tuple[str, str]]] = {}
    for theme, facet, value in conn.execute("SELECT theme, facet, value FROM art_themes ORDER BY theme"):
        theme_pairs.setdefault(str(theme), []).append((str(facet), str(value)))
    wanted_pairs = {pair for pairs in theme_pairs.values() for pair in pairs}
    counts: dict[tuple[str, str], int] = {}
    pair_groups: dict[tuple[str, str], set[str]] = {pair: set() for pair in wanted_pairs}
    # (art_group_id, facet, value) is the primary key, so each row is one distinct group.
    for group_id, facet, value in conn.execute(
        f"SELECT art_group_id, facet, value FROM card_art_tags NOT INDEXED WHERE confidence >= {MIN_CONFIDENCE}"
    ):
        if group_id not in in_scope:
            continue
        pair = (facet, value)
        counts[pair] = counts.get(pair, 0) + 1
        if pair in pair_groups:
            pair_groups[pair].add(group_id)
    facets: dict[str, list[dict[str, Any]]] = {facet: [] for facet in ART_FACETS}
    characters: list[dict[str, Any]] = []
    for (facet, value), count in counts.items():
        if facet in ART_FACETS and value in ART_FACETS[facet]:
            facets[facet].append({"value": value, "count": count})
        elif facet == "character":
            characters.append({"value": value, "count": count})
    for facet in facets:
        order = {v: i for i, v in enumerate(ART_FACETS[facet])}
        facets[facet].sort(key=lambda item: (-item["count"], order[item["value"]]))
    themes: list[dict[str, Any]] = []
    for theme, pairs in theme_pairs.items():
        count = len(set().union(*(pair_groups[pair] for pair in pairs)))
        if game_key != GAME_POKEMON and not count:
            continue
        themes.append({"id": theme, "label": THEME_LABELS.get(theme, theme.replace("_", " ").capitalize()), "count": count})
    themes.sort(key=lambda item: (-item["count"], item["id"]))
    out: dict[str, Any] = {"facets": facets, "themes": themes}
    if game_key != GAME_POKEMON:
        characters.sort(key=lambda item: (-item["count"], item["value"]))
        out["characters"] = characters[:max_characters]
    return out


def get_card_art(conn: sqlite3.Connection, card_id: str) -> dict | None:
    row = conn.execute(
        "SELECT g.art_group_id, g.tags_json, g.alt_text FROM card_art_group_members m "
        "JOIN card_art_groups g ON g.art_group_id = m.art_group_id WHERE m.card_id = ?",
        (card_id,),
    ).fetchone()
    if row is None:
        return None
    try:
        tags = json.loads(row[1] or "{}")
    except (TypeError, ValueError):
        tags = {}
    art = {"tags": tags if isinstance(tags, dict) else {}, "alt_text": row[2], "art_group_id": str(row[0])}
    if _has_table(conn, ART_DESCRIPTIONS_TABLE):
        described = conn.execute(
            f"SELECT description, subjects_json, multiple_forms, shiny_in_art FROM {ART_DESCRIPTIONS_TABLE} "
            "WHERE art_group_id = ?",
            (row[0],),
        ).fetchone()
        if described is not None:
            try:
                subjects = json.loads(described[1] or "[]")
            except (TypeError, ValueError):
                subjects = []
            art["description"] = described[0]
            art["subjects"] = subjects if isinstance(subjects, list) else []
            art["multiple_forms"] = bool(described[2])
            art["shiny_in_art"] = bool(described[3])
    return art
