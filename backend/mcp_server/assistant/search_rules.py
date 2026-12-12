"""Rules-first parse for the smart search box (POST /api/v1/assistant/search).

Common shapes ("cute cards under 20", "japanese sir under $50", "cheapest
one piece alt arts", "charizard") are parsed here with no model call. A query
is handled only when EVERY token is consumed by a rule, or what is left is a
phrase that appears in a real card name; anything else (questions, typos,
"my cards", "with a hat", set names, rankings) returns None and goes to the
model as before.

parse_search_query returns (intent, raw interpretation) in the model's tool
shape, so the caller runs it through the same sanitize/effective_intent path.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any, Callable

from art_search import ART_FACETS, GENERATION_REGIONS, _TEXT_SYNONYMS
from catalog_tools import _RARITY_QUERY_ALIASES

# (word tokens) -> bool: is this phrase found in some card name?
NameCheck = Callable[[tuple[str, ...]], bool]

MAX_NAME_TOKENS = 5

QUESTION_WORDS = frozenset(
    "who what whats why should is how which when where can does do are will would could am explain tell "
    "help compare recommend".split()
)
# Words only the model can turn into a filter (ownership, rankings, grading,
# sealed, composition, artists, sets, dates). Any of them left over = model.
MODEL_WORDS = frozenset(
    """
    my mine i me own owned missing need collection binder gainers gaining gainer losers losing loser rising
    rise falling fall dropping drop movers moving mover trending trend hot up down worth value valued grade graded
    grading psa bgs cgc beckett slab slabs sealed box boxes etb etbs tin tins pack packs booster boosters deal deals
    good best top with without holding wearing doing like looks looking similar by artist illustrator drawn set
    sets from year vintage modern old art arts artwork not no except than more less week weekly month monthly
    today day days and or but between
    """.split()
)
FILLER_WORDS = frozenset(
    "cards card a an the some show me find search for get all any in at on of please tcg only just price priced costing cost".split()
)
# Leading request phrases dropped as a whole.
FILLER_PREFIX_RE = re.compile(r"^(?:show me|find me|get me|search for|look for|i want|give me)\b")

GAME_PHRASES: dict[str, str] = {
    "pokemon": "pokemon", "pkmn": "pokemon", "ptcg": "pokemon",
    "one piece": "onepiece", "onepiece": "onepiece", "optcg": "onepiece",
    "disney lorcana": "lorcana", "lorcana": "lorcana",
    "riftbound": "riftbound",
    "gundam": "gundam",
}
LANGUAGE_WORDS = {"japanese": "Japanese", "jp": "Japanese", "jpn": "Japanese", "english": "English", "en": "English",
                  "eng": "English"}
SORT_PHRASES: dict[str, str] = {
    "cheapest": "price_asc", "cheap": "price_asc", "budget": "price_asc", "least expensive": "price_asc",
    "lowest price": "price_asc", "low price": "price_asc",
    "priciest": "price_desc", "most expensive": "price_desc", "expensive": "price_desc",
    "highest price": "price_desc", "pricey": "price_desc",
    "newest": "newest", "latest": "newest", "most recent": "newest",
    "affordable": "price_asc", "inexpensive": "price_asc", "low to high": "price_asc",
    "most valuable": "price_desc", "high to low": "price_desc",
}

ALT_ART = ["sir", "illustration"]
# catalog_tools' free-text rarity aliases, plus the smart-search meaning of
# "alt art" (both SIR and IR, the "Alt art" chip) and plural spellings.
RARITY_PHRASES: dict[str, list[str]] = {
    alias: [bucket] for alias, bucket in _RARITY_QUERY_ALIASES.items() if alias.isascii()
}
RARITY_PHRASES.update({
    "alt art": ALT_ART, "alternate art": ALT_ART, "alt": ALT_ART, "alts": ALT_ART,
    "illustration": ["illustration"], "promo": ["promo"],
    # Collector shorthand: SAR (JP special art rare), IR, bare "secret".
    "sar": ["sir"], "ir": ["illustration"], "secret": ["secret"],
})
for _phrase, _buckets in list(RARITY_PHRASES.items()):
    _plural = _phrase + ("es" if _phrase.endswith("sh") else "s")
    RARITY_PHRASES.setdefault(_plural, _buckets)
RARITY_PHRASES.setdefault("shinies", ["shiny"])
RARITY_PHRASES.setdefault("sirs", ["sir"])
# Sword & Shield / Sun & Moon alt arts carry no alt-art rarity: the catalog labels them
# Rare Ultra / Rare Rainbow / Rare Secret (JP SR / HR), the same as full arts and rainbows.
# "Lugia V alt art" widens to those buckets; search_cards ranks the full-scene art first.
SWSH_SUFFIXES = frozenset({"v", "vmax", "vstar", "gx"})
SWSH_ALT_ART = [*ALT_ART, "ultra", "secret"]

# A region or generation ("kanto illustration rares") = the art `generation` filter.
GENERATION_PHRASES: dict[str, int] = {
    region: gen for region, gen in GENERATION_REGIONS.items() if region != "hisui"
}
for _gen in range(1, 10):
    for _form in (f"gen {_gen}", f"gen{_gen}", f"generation {_gen}"):
        GENERATION_PHRASES[_form] = _gen
GENERATION_PHRASES["original 151"] = 1

# Sealed product types (longest first via _take_phrases) -> the words product names use.
# None = sealed with no type ("sealed under 100"). "collection" stays with the model
# ("my pikachu collection"); smart_search still lets its words find sealed.
SEALED_PHRASES: dict[str, str | None] = {
    "elite trainer box": "Elite Trainer Box", "etb": "Elite Trainer Box",
    "booster box": "Booster Box", "booster display": "Booster Box", "booster box case": "Booster Box Case",
    "booster bundle": "Booster Bundle", "booster pack": "Booster Pack", "booster": "Booster",
    "box": "Box", "bundle": "Bundle", "tin": "Tin", "case": "Case", "pack": "Pack",
    "blister": "Blister", "display": "Display", "sealed": None, "sealed product": None,
}
for _phrase, _label in list(SEALED_PHRASES.items()):
    _plural = _phrase + ("es" if _phrase.endswith("x") else "s")
    SEALED_PHRASES.setdefault(_plural, _label)

# Collector nicknames for one card: the whole query (filler aside) -> its filter.
# Only names with one well-known meaning.
NICKNAMES: dict[str, dict[str, Any]] = {
    "moonbreon": {"text": "Umbreon VMAX 215", "set": "Evolving Skies"},
    "moon breon": {"text": "Umbreon VMAX 215", "set": "Evolving Skies"},
}

# Art words with one meaning (facet, value). Ambiguous fragments ("food" =
# scene or object, "snow" = weather or scene) pick the everyday reading;
# composition / art style / palette / objects stay with the model.
ART_PHRASES: dict[str, tuple[str, str]] = {}
for _value in ART_FACETS["mood"]:
    ART_PHRASES[_value] = ("mood", _value)
for _facet in ("weather_time", "activity", "scene"):
    for _value in ART_FACETS[_facet]:
        if _value in {"other", "none_visible", "day", "abstract_background"}:
            continue
        ART_PHRASES[_value.replace("_", " ")] = (_facet, _value)
for _word, _pairs in _TEXT_SYNONYMS.items():
    if _pairs[0][0] in ("mood", "weather_time", "activity", "scene"):
        ART_PHRASES.setdefault(_word, _pairs[0])
ART_PHRASES.update({
    "rain": ("weather_time", "rain"), "snow": ("weather_time", "snow"), "night": ("weather_time", "night"),
    "nighttime": ("weather_time", "night"), "rainbow": ("weather_time", "rainbow"),
    "ocean": ("scene", "ocean_underwater"), "underwater": ("scene", "ocean_underwater"),
    "flowers": ("scene", "flowers_garden"), "sky": ("scene", "sky_clouds"), "clouds": ("scene", "sky_clouds"),
    "space": ("scene", "space_stars"), "city": ("scene", "city_street"), "town": ("scene", "town_village"),
    "village": ("scene", "town_village"), "home": ("scene", "indoor_home"), "kitchen": ("scene", "kitchen_food"),
    "restaurant": ("scene", "restaurant_cafe"), "school": ("scene", "school_library"),
    "stadium": ("scene", "stadium_arena"), "ruins": ("scene", "ruins_temple"), "meadow": ("scene", "field_meadow"),
    "adorable": ("mood", "cute"), "kawaii": ("mood", "cute"), "comfy": ("mood", "cozy"), "scary": ("mood", "spooky"),
    "creepy": ("mood", "spooky"), "sad": ("mood", "melancholy"), "happy": ("mood", "cheerful"),
    "hugging": ("activity", "hugging_group"), "hug": ("activity", "hugging_group"),
    "food": ("objects", "food"), "snacks": ("objects", "food"), "sweets": ("objects", "sweets"),
    "cake": ("objects", "sweets"), "candy": ("objects", "sweets"), "umbrella": ("objects", "umbrella"),
    "balloons": ("objects", "balloons"), "lanterns": ("objects", "lanterns"), "gifts": ("objects", "gifts"),
    "presents": ("objects", "gifts"),
})

_NUM = r"\$?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(k)?"
_CUR = r"(?:\s*(?:usd|dollars?|bucks?))?"
_MAX_WORDS = r"(?:under|below|less than|cheaper than|up to|at most|max|no more than|<=?)"
_MIN_WORDS = r"(?:over|above|more than|greater than|at least|min|>=?)"
_WORTH = r"(?:worth\s+)?"  # "worth over $500" is a price floor
_END = r"(?=[\s.,!;:]|$)"  # a price may end the sentence: "under $20."
PRICE_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(rf"\bbetween\s+{_NUM}{_CUR}\s+(?:and|to|-)\s+{_NUM}{_CUR}"), "range"),
    (re.compile(rf"(?:\bfrom\s+)?(?<![\w$]){_NUM}{_CUR}\s*(?:-|to)\s*{_NUM}{_CUR}{_END}"), "range_strict"),
    (re.compile(rf"(?<![\w$]){_NUM}{_CUR}\s+(?:or|and)\s+(?:under|less|below|cheaper)\b"), "max"),
    (re.compile(rf"(?<![\w$]){_NUM}{_CUR}\s+(?:or|and)\s+(?:over|more|above|up)\b"), "min"),
    (re.compile(rf"(?<![\w$]){_NUM}{_CUR}\s*\+{_END}"), "min"),  # "$100+"
    (re.compile(rf"(?:^|(?<=\s)){_WORTH}{_MAX_WORDS}\s*{_NUM}{_CUR}{_END}"), "max"),
    (re.compile(rf"(?:^|(?<=\s)){_WORTH}{_MIN_WORDS}\s*{_NUM}{_CUR}{_END}"), "min"),
)


def normalize_words(text: str) -> list[str]:
    """Lowercase ASCII word tokens ("Pokémon" -> pokemon, "Farfetch'd" -> farfetchd,
    "Monkey.D.Luffy" -> monkey d luffy). Card names and queries use the same split."""
    folded = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode("ascii").lower()
    folded = re.sub(r"['’]", "", folded)
    return re.findall(r"[a-z0-9]+", folded)


_NAME_SUFFIXES = {"ex": "ex", "gx": "GX", "v": "V", "vmax": "VMAX", "vstar": "VSTAR", "vunion": "V-UNION"}


def display_name(words: list[str]) -> str:
    """"umbreon vmax" -> "Umbreon VMAX" (the chip label; the name match ignores case)."""
    return " ".join(_NAME_SUFFIXES.get(word, word.capitalize()) for word in words)


def _amount(number: str, kilo: str | None) -> float:
    value = float(number.replace(",", ""))
    return value * 1000 if kilo else value


def _is_question(query: str, words: list[str]) -> bool:
    if "?" in query:
        return True
    return bool(words) and (words[0] in QUESTION_WORDS or (words[0] in {"whats", "hows"}))


def _take_phrases(words: list[str], table: dict[str, Any]) -> tuple[list[str], list[Any]]:
    """Longest-phrase-first whole-token matches; returns (left words, matched values)."""
    phrases = sorted(((tuple(k.split()), v) for k, v in table.items()), key=lambda kv: -len(kv[0]))
    left: list[str] = []
    found: list[Any] = []
    i = 0
    while i < len(words):
        for tokens, value in phrases:
            if tuple(words[i:i + len(tokens)]) == tokens:
                found.append(value)
                i += len(tokens)
                break
        else:
            left.append(words[i])
            i += 1
    return left, found


def _singular(word: str) -> str | None:
    """'pikachus' -> 'pikachu', 'boxes' -> 'box'; None when there is no plural ending."""
    if len(word) > 4 and word.endswith("es") and word[-3] in "sxz":
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return None


# Every word some phrase table (or the filler list) would consume. Numbers ("151" of
# "original 151") stay out: alone they are a set or a card number.
_TABLE_WORDS = frozenset(
    word
    for table in (GAME_PHRASES, RARITY_PHRASES, SORT_PHRASES, LANGUAGE_WORDS, ART_PHRASES, GENERATION_PHRASES,
                  SEALED_PHRASES)
    for phrase in table
    for word in phrase.split()
    if not word.isdigit()
) | FILLER_WORDS


def _protect_names(words: list[str], is_name: NameCheck) -> tuple[list[str], list[list[str]]]:
    """Multi-word card names that hold a table word ("pokemon catcher", "sir hiss",
    "under the sea") become one placeholder token, so the game / rarity / art /
    filler passes can't split them. Longest run first; a plural last word reads singular."""
    spans: list[list[str]] = []
    out = list(words)
    for size in range(min(MAX_NAME_TOKENS, len(words)), 1, -1):
        start = 0
        while start + size <= len(out):
            run = out[start:start + size]
            # Skip runs with nothing to protect, all-table runs ("cute pokemon"), and
            # runs ending in filler ("eevee on the" of "Eevee on the Ball").
            if any(w.startswith("\x00") for w in run) or not any(w in _TABLE_WORDS for w in run) or all(
                w in _TABLE_WORDS for w in run
            ) or run[0] in FILLER_WORDS or run[-1] in FILLER_WORDS:
                start += 1
                continue
            singular = _singular(run[-1])
            if singular and is_name((*run[:-1], singular)):
                name = [*run[:-1], singular]
            elif is_name(tuple(run)):
                name = run
            else:
                start += 1
                continue
            out[start:start + size] = [f"\x00{len(spans)}"]
            spans.append(name)
            start += 1
    return out, spans


def _expand(words: list[str], spans: list[list[str]]) -> list[str]:
    return [part for w in words for part in (spans[int(w[1:])] if w.startswith("\x00") else [w])]


def parse_search_query(query: str, *, is_name: NameCheck) -> tuple[str, dict[str, Any]] | None:
    """(intent, raw interpretation) when the rules cover the whole query, else None."""
    text = unicodedata.normalize("NFKC", str(query or "")).strip().lower()
    if not text:
        return None
    if _is_question(text, normalize_words(text)):
        return None
    text = FILLER_PREFIX_RE.sub(" ", text)
    nickname = NICKNAMES.get(" ".join(w for w in normalize_words(text) if w not in FILLER_WORDS))
    if nickname is not None:
        return "search", {"filter": dict(nickname), "sort": "relevance"}

    card_filter: dict[str, Any] = {}
    for pattern, kind in PRICE_PATTERNS:
        while True:
            match = pattern.search(text)
            if match is None:
                break
            groups = match.groups()
            if kind.startswith("range"):
                low, high = sorted((_amount(groups[0], groups[1]), _amount(groups[2], groups[3])))
                if kind == "range_strict" and "$" not in match.group(0) and not re.search(
                    r"usd|dollar|buck", match.group(0)
                ):
                    # "1-10" alone may be a set number; only a currency marks a price range.
                    return None
                card_filter["price_min_usd"], card_filter["price_max_usd"] = low, high
            else:
                amount = _amount(groups[0], groups[1])
                card_filter["price_max_usd" if kind == "max" else "price_min_usd"] = amount
            text = f"{text[:match.start()]} {text[match.end():]}"
    if "$" in text:
        return None  # a bare "$20" with no direction

    words = normalize_words(text)
    if not card_filter and len(words) >= 2 and is_name(tuple(words)):
        # The whole query is a card name ("pokemon catcher", "dark charizard", "beach court").
        return "plain", {"filter": {"text": display_name(words)}}
    words, spans = _protect_names(words, is_name)
    words, games = _take_phrases(words, GAME_PHRASES)
    if len(set(games)) > 1:
        return None
    if games:
        card_filter["game"] = games[0]
    words, sealed_types = _take_phrases(words, SEALED_PHRASES)
    if sealed_types:
        return _sealed_search(words, spans, card_filter, sealed_types)
    words, generations = _take_phrases(words, GENERATION_PHRASES)
    if generations:
        card_filter["generation"] = list(dict.fromkeys(generations))
    words, rarities = _take_phrases(words, RARITY_PHRASES)
    if rarities:
        card_filter["rarity_bucket"] = list(dict.fromkeys(b for buckets in rarities for b in buckets))
    words, sorts = _take_phrases(words, SORT_PHRASES)
    if len(set(sorts)) > 1:
        return None
    sort = sorts[0] if sorts else "relevance"
    words, languages = _take_phrases(words, LANGUAGE_WORDS)
    if len(set(languages)) > 1:
        return None
    if languages:
        card_filter["language"] = languages[0]
    words = [w for w in words if w not in FILLER_WORDS]

    # A multi-word leftover that is itself a card name ("beach court") stays a
    # name; a lone art word ("beach", "cute") is the art filter.
    name_words: list[str]
    flat = _expand(words, spans)
    if len(flat) >= 2 and is_name(tuple(flat)):
        name_words = flat
    else:
        name_words, art = _take_phrases(words, ART_PHRASES)
        name_words = _expand(name_words, spans)
        for facet, value in art:
            values = card_filter.setdefault(facet, [])
            if value not in values:
                values.append(value)

    if any(w in MODEL_WORDS or w in QUESTION_WORDS for w in name_words):
        return None
    if len(name_words) > MAX_NAME_TOKENS:
        return None
    has_fields = bool(card_filter) or sort != "relevance"
    if name_words:
        core = tuple(name_words)
        if not has_fields:
            # "charizard 199", "blastoise 9/102": a name plus its collector number.
            while len(core) > 1 and len(name_words) - len(core) < 2 and core[-1].isdigit():
                core = core[:-1]
        if core:
            # A plural name ("pikachus", "charizards"): the singular wins whenever it
            # is a name, even if the plural is too ("Pikachu's Summer Vacation" makes
            # "pikachus" a gram); the name match is a substring, so it finds both.
            singular = _singular(core[-1])
            if singular and is_name((*core[:-1], singular)):
                name_words = [*name_words[: len(core) - 1], singular, *name_words[len(core):]]
                core = (*core[:-1], singular)
        if not core or not is_name(core):
            return None
        card_filter["text"] = display_name(name_words)
        if card_filter.get("rarity_bucket") == ALT_ART and name_words[-1] in SWSH_SUFFIXES:
            card_filter["rarity_bucket"] = list(SWSH_ALT_ART)
    if not has_fields:
        return ("plain", {"filter": card_filter}) if name_words else None
    return "search", {"filter": card_filter, "sort": sort}


def _sealed_search(
    words: list[str], spans: list[list[str]], card_filter: dict[str, Any], sealed_types: list[str | None]
) -> tuple[str, dict[str, Any]] | None:
    """"evolving skies booster box", "pikachu tins under 50", "sealed under 100": product
    sealed, the other words (set, character) + the type as text. search_cards needs the
    non-type words in a product's name or set and ranks names holding the type first."""
    words, sorts = _take_phrases(words, SORT_PHRASES)
    if len(set(sorts)) > 1:
        return None
    words, languages = _take_phrases(words, LANGUAGE_WORDS)
    if len(set(languages)) > 1:
        return None
    if languages:
        card_filter["language"] = languages[0]
    if any(w in _TABLE_WORDS and w not in FILLER_WORDS for w in words):
        return None  # rarity / art / generation words with sealed: the model decides
    rest = [w for w in _expand(words, spans) if w not in FILLER_WORDS]
    if any(w in MODEL_WORDS or w in QUESTION_WORDS for w in rest) or len(rest) > MAX_NAME_TOKENS:
        return None
    types = list(dict.fromkeys(label for label in sealed_types if label))
    if len(types) > 1:
        return None
    text = " ".join(part for part in (display_name(rest) if rest else "", *types) if part)
    card_filter["product"] = "sealed"
    if text:
        card_filter["text"] = text
    return "search", {"filter": card_filter, "sort": sorts[0] if sorts else "relevance"}


class CardNameIndex:
    """Every 1..MAX_NAME_TOKENS-word run inside a catalog card name (singles), from one
    read of the cards table. Built lazily,
    rebuilt when the catalog's card count changes."""

    def __init__(self) -> None:
        self._key: tuple[str, int] | None = None
        self._grams: frozenset[tuple[str, ...]] = frozenset()

    def check(self, conn: Any, words: tuple[str, ...]) -> bool:
        return tuple(words) in self.grams(conn)

    def grams(self, conn: Any) -> frozenset[tuple[str, ...]]:
        try:
            db_file = str(conn.execute("PRAGMA database_list").fetchone()[2] or "")
        except Exception:  # noqa: BLE001
            db_file = ""
        count = int(conn.execute("SELECT MAX(rowid) FROM cards").fetchone()[0] or 0)
        key = (db_file, count)
        if key != self._key:
            grams: set[tuple[str, ...]] = set()
            # Singles only: a sealed product's name ("Stardust Trails Booster Box") is not a
            # card name, so the sealed rules read it.
            for (name,) in conn.execute(
                "SELECT DISTINCT name FROM cards WHERE COALESCE(supertype, '') != 'Sealed'"
            ):
                tokens = normalize_words(name)
                for size in range(1, min(MAX_NAME_TOKENS, len(tokens)) + 1):
                    for start in range(len(tokens) - size + 1):
                        grams.add(tuple(tokens[start:start + size]))
            self._grams = frozenset(grams)
            self._key = key
        return self._grams
