"""Which catalog card a chat-photo crop is, from two readers: the AI's name (plus
language and collector number) and our scanner's picture match. Used by
SpotlightScanService.visual_match_scan for crops of photo_card_reader.py only.

Measured on 19 real photos (2026-12-25): the scanner limited to cards with the AI's
name found 132 of 150 cards, against 48 for the finder plus scanner alone.
"""

from __future__ import annotations

import re
import threading
import unicodedata
import weakref
from dataclasses import dataclass
from typing import Any, Callable, Iterable

CONFIRMED, ASK, UNREADABLE = "confirmed", "ask", "unreadable"
MIN_SCORE = 0.55  # the scanner's own first choice must look at least this much like the crop
MIN_LEAD = 0.08  # and beat the next printing with that name by this much
MIN_CARD_WIDTH_PX = 110  # smaller cards look alike to the scanner whatever the score
NUMBER_MIN_CONFIDENCE = 0.6  # an unsure read's number must not pick the printing
# A misread number can be another card's. On 1,557 labelled scans shrunk to 130 px and up, the
# right printing was within this of the best one with its name 96% of the time.
NUMBER_MAX_BEHIND = 0.12
# A related name (Meowth for "Alolan Meowth") goes first only when it wins by this much: on the
# 19 photos a smaller lead put more wrong names first than right ones.
RELATED_MIN_LEAD = 0.08
RELATED_SHOWN, RELATED_AT = 2, 5  # else the best two are still among the ten shown
CARD_BACK_MIN_SCORE = 0.5  # real backs scored 0.57 to 0.67, card faces 0.42 at most
# The app shows ten matches: keep room for the scanner's own, in case the name is wrong.
NAMED_FIRST = 7

# --- names -------------------------------------------------------------------------

_FORM_WORDS = {
    "ex", "gx", "v", "vmax", "vstar", "vunion", "m", "mega", "break", "lv", "x", "star", "prime",
    "legend", "radiant", "shining", "dark", "light", "alolan", "galarian", "hisuian", "paldean",
    "delta", "species", "sp", "g", "gl", "c", "fb", "tag", "team",
}


def normalize_name(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).casefold()
    return "".join(char for char in text if char.isalnum())


def species_key(value: Any) -> str:
    """The bare name: "Mega Charizard X ex", "Dark Charizard" and "Charizard V" are all charizard."""
    text = unicodedata.normalize("NFKC", str(value or "")).casefold().replace(chr(0x2019), "'")
    text = re.sub(r"\(.*?\)", " ", text)
    words = [word for word in re.split(r"[\s\-]+", text) if word and not word.endswith("'s")]
    kept = [word for word in words if word != "δ" and normalize_name(word) not in _FORM_WORDS]
    return normalize_name("".join(kept or words))


def is_digital(entry: dict[str, Any]) -> bool:
    """A TCG Pocket card exists only in the app: a photo of real cards never shows one."""
    return str(entry.get("providerCardId") or "").rpartition("~")[2].startswith("tcgp-")


def _entry_names(entry: dict[str, Any]) -> set[str]:
    return {str(name) for name in [entry.get("name"), *(entry.get("titleAliases") or [])] if name}


@dataclass
class NameLookup:
    """Rows of the visual index by exact name and by species, English and Japanese."""

    exact: dict[str, list[int]]
    species: dict[str, list[int]]

    @classmethod
    def build(cls, entries: Iterable[dict[str, Any]]) -> "NameLookup":
        exact: dict[str, list[int]] = {}
        species: dict[str, list[int]] = {}
        for row, entry in enumerate(entries):
            if is_digital(entry):
                continue
            names = _entry_names(entry)
            for key in {normalize_name(name) for name in names} - {""}:
                exact.setdefault(key, []).append(row)
            for key in {species_key(name) for name in names} - {""}:
                species.setdefault(key, []).append(row)
        return cls(exact, species)

    def rows(self, names: Iterable[str]) -> tuple[list[int], list[int]]:
        names = list(names)
        exact = {row for name in names for row in self.exact.get(normalize_name(name), [])}
        species = {row for name in names for row in self.species.get(species_key(name), [])}
        return sorted(exact), sorted(species | exact)


_lookups: "weakref.WeakKeyDictionary[Any, tuple[Any, NameLookup]]" = weakref.WeakKeyDictionary()
_lookups_lock = threading.Lock()


def lookup_for(index: Any) -> NameLookup:
    """Built once per loaded index; a reload bumps index.generation."""
    entries = index.entries
    generation = getattr(index, "generation", 0)
    with _lookups_lock:
        cached = _lookups.get(index)
        if cached is None or cached[0] != generation:
            cached = (generation, NameLookup.build(entries))
            _lookups[index] = cached
        return cached[1]


def _without_owner(name: str) -> str:
    return re.sub(r"^.*['’]s\s+", "", name)


def named_rows(
    lookup: NameLookup, entries: list[dict[str, Any]], names: list[str]
) -> tuple[str, list[int], list[int]]:
    """("exact" | "species" | "none", rows to score, rows carrying the exact name). The AI
    may drop an owner, so "Crobat ex" also scores "Team Rocket's Crobat ex" (never confirmed
    as such). With no exact name, the species' cards whose full name contains the one read,
    else the whole species."""
    exact, species = lookup.rows(names)
    if not species:
        return "none", [], []
    read = [key for key in map(normalize_name, names) if key]
    if exact:
        owned = [
            row for row in species
            if any(normalize_name(_without_owner(name)) in read for name in _entry_names(entries[row]))
        ]
        return "exact", sorted({*exact, *owned}), exact
    longer = [
        row for row in species
        if any(key in normalize_name(name) for key in read for name in _entry_names(entries[row]))
    ]
    return "species", longer or species, []


def related_rows(lookup: NameLookup, names: list[str], rows: list[int]) -> list[int]:
    """The species' other cards. The AI drops or adds a form: "Emolga" for Emolga-EX."""
    return sorted(set(lookup.rows(names)[1]) - set(rows))


def looks_like_card_back(index: Any, embedding: Any, top_score: float) -> bool:
    """Catalog cards without a picture are indexed with a picture of a card back (the
    denylist, never shown as matches). A crop closest to those is a card lying face down."""
    denied = getattr(index, "denylist_ids", None)
    if not denied:
        return False
    rows = [row for row, entry in enumerate(index.entries) if str(entry.get("providerCardId") or "") in denied]
    score = float((index.matrix[rows] @ embedding).max()) if rows else 0.0
    return score >= CARD_BACK_MIN_SCORE and score > top_score


# --- collector numbers -----------------------------------------------------------------


def normalize_number(value: Any) -> str:
    """"063/193" and "63/193" are equal; so are "OP05-074" and "op05-074"."""
    text = re.sub(r"\s+", "", str(value or "")).casefold().lstrip("#")
    return "/".join(re.sub(r"^0+(?=\d)", "", part) for part in text.split("/"))


def same_number(first: Any, second: Any) -> bool:
    a, b = normalize_number(first), normalize_number(second)
    if not a or not b:
        return False
    if "/" in a and "/" in b:
        return a == b
    # One side was written without the set total.
    return a.split("/")[0] == b.split("/")[0]


# "No.013", "#13", "NO. 0013". Old Japanese sets have no collector number, so the catalog holds
# this one for them. Every printing of the Pokémon in those sets shares it.
_POKEDEX_NUMBER = re.compile(r"(?:no\.?|#)\s*(\d{1,4})", re.IGNORECASE)


def pokedex_number(value: Any) -> str | None:
    """Its digits. Three on old cards; the four on modern ones never match the catalog's."""
    found = _POKEDEX_NUMBER.fullmatch(unicodedata.normalize("NFKC", str(value or "")).strip())
    return found.group(1).zfill(3) if found else None


def number_settles(read: Any, catalog: Any) -> bool:
    """Stricter than same_number: a set total that was read must be the catalog's too, and a
    Pokédex number names no printing."""
    if pokedex_number(read) or pokedex_number(catalog):
        return False
    a, b = normalize_number(read), normalize_number(catalog)
    return bool(a and b) and (a == b if "/" in a else a == b.split("/")[0])


def _by_number(printings: list[Any], number: Any) -> tuple[list[Any], bool]:
    """(the printings with the read number's first, whether it settled which one)."""
    near = [m for m in printings if printings[0].similarity - m.similarity <= NUMBER_MAX_BEHIND]
    catalog = {id(m): m.entry.get("collectorNumber") for m in printings}
    pokedex = pokedex_number(number)
    if pokedex:
        first = [m for m in near if pokedex_number(catalog[id(m)]) == pokedex]
        settled = False
    else:
        first = [m for m in printings if number_settles(number, catalog[id(m)])]
        # A bare "013" can be the Pokédex number read without its No.
        bare = normalize_number(number)
        unclear = bare.isdigit() and any(pokedex_number(value) == bare.zfill(3) for value in catalog.values())
        settled = len(first) == 1 and any(m is first[0] for m in near) and not unclear
        if not settled:
            first = []
    taken = {id(m) for m in first}
    return [*first, *(m for m in printings if id(m) not in taken)], settled


# --- choosing ------------------------------------------------------------------------------


@dataclass(frozen=True)
class Choice:
    matches: list[Any]  # final order, best first
    outcome: str
    reason: str
    number_used: bool = False
    lead: float | None = None


def match_id(match: Any) -> str:
    return str(match.entry.get("providerCardId") or "")


def choose(
    scanner: list[Any],
    named: list[Any],
    *,
    name_match: str,
    known_ids: set[str],
    read: dict[str, Any],
    is_japanese: Callable[[dict[str, Any]], bool],
    limit: int,
    related: Iterable[Any] = (),
    card_back: bool = False,
) -> Choice:
    """`scanner`: its own matches. `named`: the cards of named_rows(), scored by the
    scanner, best first. `known_ids`: ids of the cards carrying that exact name.
    `related`: the cards of related_rows(), looked at when `named` scored badly; a card
    that needed them is never confirmed."""
    top = scanner[0] if scanner else None
    related = list(related)
    if not named:
        named, related = related, []
        name_match = "species"
    if not named:
        if card_back:
            return Choice(scanner[:limit], UNREADABLE, "card_back")
        weak = top is None or top.similarity < MIN_SCORE
        return Choice(scanner[:limit], UNREADABLE if weak else ASK, "no_usable_name")

    language = read.get("language")

    def in_language(matches: list[Any]) -> list[Any]:
        return [m for m in matches if is_japanese(m.entry) == (language == "ja")] if language in ("en", "ja") else []

    same_language = in_language(named)
    printings, number_used = same_language or named, False
    related = in_language(related) or related
    best_named = printings[0].similarity
    if read.get("number") and float(read.get("confidence") or 0.0) >= NUMBER_MIN_CONFIDENCE:
        printings, number_used = _by_number(printings, read["number"])
    pick, others = printings[0], printings[1:]
    lead = pick.similarity - max(match.similarity for match in others) if others else 1.0

    ordered = list(printings)
    in_tier = {match_id(match) for match in ordered}
    ordered += [match for match in named if match_id(match) not in in_tier]
    related_first = bool(related) and not number_used and related[0].similarity - best_named >= RELATED_MIN_LEAD
    if related_first:
        pick = related[0]
        ordered.insert(0, pick)
    ordered[RELATED_AT:RELATED_AT] = related[related_first:RELATED_SHOWN]
    # The scanner's own row for a card also says which art version it saw.
    own = {match_id(match): match for match in reversed(scanner)}
    final: dict[str, Any] = {}
    for match in [*ordered[:NAMED_FIRST], *scanner, *ordered[NAMED_FIRST:]]:
        final.setdefault(match_id(match), own.get(match_id(match), match))

    if related_first:
        reason = "related_name"
    elif name_match != "exact":
        reason = "species_only"
    elif language not in ("en", "ja"):
        reason = "language_unknown"
    elif not same_language:
        reason = "language_not_in_catalog"
    elif top is None or match_id(top) not in known_ids:
        reason = "disagree"
    elif top.similarity < MIN_SCORE:
        reason = "low_score"
    elif float(read.get("cardWidth") or 0.0) < MIN_CARD_WIDTH_PX:
        reason = "small_card"
    elif match_id(top) != match_id(pick) or lead < MIN_LEAD:
        reason = "printing_close"
    elif related:
        reason = "related_name"
    else:
        reason = "agree"
    outcome = CONFIRMED if reason == "agree" else ASK
    return Choice(list(final.values())[:limit], outcome, reason, number_used, round(lead, 4))
