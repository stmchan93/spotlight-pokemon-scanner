"""Which of a card's own printings a chat photo shows, from the finish the AI reader saw.

Pure functions; prices come from card_price_snapshots.main_raw_printings_json. Anything unclear
keeps the card's main printing: a wrong printing is a wrong price.
"""

from __future__ import annotations

import json
import re
import unicodedata
from typing import Any, Iterable

from printing_images import is_art_version_label
from watch_printings import canonical_printing, printing_label

REVERSE, HOLO, REGULAR, FIRST_EDITION, STAMP = "reverse", "holo", "regular", "1st edition", "stamp"
# Below this the reader's own sureness about the card is too low to call its finish certain.
SURE_CONFIDENCE = 0.8
BIG_RATIO, BIG_USD = 2.0, 5.0

_MAX_FINISH_CHARS = 48
_FOIL_WORDS = {"holofoil", "holo", "foil"}
_PLAIN_WORDS = {"normal", "unlimited", "shadowless"}
# Words that say nothing about WHICH stamp it is.
_STAMP_FILLER = {
    "stamp", "stamped", "logo", "promo", "the", "holofoil", "holo", "foil", "reverse", "normal", "cosmos", "symbol",
}
_EXPANSION = re.compile(r"\b(?:set|expansion)\s*(?:name|logo|symbol|stamp)?\b")


def _words(value: Any) -> list[str]:
    text = unicodedata.normalize("NFKD", str(value or "")).casefold()
    text = "".join(char for char in text if not unicodedata.combining(char)).replace("'", "").replace("’", "")
    return re.findall(r"[a-z0-9]+", text)


def parse_finish(value: Any) -> tuple[str | None, bool]:
    """(finish, whether the reader marked it uncertain) of "reverse?" or "stamp: Pokemon Center"."""
    text = " ".join(value.split())[:_MAX_FINISH_CHARS] if isinstance(value, str) else ""
    unsure = "?" in text
    words = _words(text)
    if not words:
        return None, False
    if {"1st", "first"} & set(words) and "place" not in words:
        return FIRST_EDITION, unsure
    if any(word.startswith("stamp") for word in words):
        which = " ".join(word for word in words if not word.startswith("stamp"))
        return (f"{STAMP}: {which}" if which else STAMP), unsure
    if "reverse" in words:
        return REVERSE, unsure
    if words[0] in ("regular", "normal", "non", "nonholo"):
        return REGULAR, unsure
    if words[0] in ("holo", "holofoil"):
        return HOLO, unsure
    return None, False


def _stamp_name(value: Any) -> list[str]:
    return [word for word in _words(value) if word not in _STAMP_FILLER]


def _stamp_matches(said: str, labels: list[str]) -> list[str]:
    """Labels naming the stamp that was read; with several, only the most specific name counts."""
    said = _EXPANSION.sub(" expansion ", " ".join(_words(said)))
    words = set(_stamp_name(said))
    joined = "".join(_stamp_name(said))
    best: list[str] = []
    best_length = 0
    for label in labels:
        name = _stamp_name(label)
        squashed = "".join(name)
        # "Build Abear" and "Gamestop" are spelled "Build-A-Bear" and "Game Stop" on the card.
        if not name or not (set(name) <= words or squashed == joined.replace("7", "seven") or squashed == joined):
            continue
        if len(squashed) > best_length:
            best, best_length = [label], len(squashed)
        elif len(squashed) == best_length:
            best.append(label)
    return best


def matching_printings(finish: str | None, labels: Iterable[str]) -> list[str]:
    kinds: dict[str, list[str]] = {REVERSE: [], HOLO: [], REGULAR: [], FIRST_EDITION: [], STAMP: []}
    unlimited: list[str] = []
    for label in labels:
        words = set(_words(label))
        if is_art_version_label(label):
            continue
        if any(word.startswith("stamp") for word in words):
            kinds[STAMP].append(label)
        elif {"first", "edition"} <= words or "1st" in words:
            kinds[FIRST_EDITION].append(label)
        elif "reverse" in words:
            kinds[REVERSE].append(label)
        elif words & _FOIL_WORDS:
            kinds[HOLO].append(label)
        elif words and words <= _PLAIN_WORDS:
            kinds[REGULAR].append(label)
            if "unlimited" in words:
                unlimited.append(label)
    if finish is None:
        return []
    if finish.startswith(STAMP):
        return _stamp_matches(finish[len(STAMP):], kinds[STAMP])
    if finish == HOLO and not kinds[HOLO]:
        return unlimited  # older sets list a holo card as plain "Unlimited"
    return kinds.get(finish, [])


def printing_entries(printings_json: Any) -> dict[str, dict[str, Any]]:
    """The priced printings, by label."""
    try:
        parsed = json.loads(printings_json or "{}") if not isinstance(printings_json, dict) else printings_json
    except (TypeError, ValueError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {
        str(label): entry for label, entry in parsed.items()
        if isinstance(entry, dict) and isinstance(entry.get("market"), (int, float))
        and not isinstance(entry.get("market"), bool) and entry["market"] > 0
    }


def visible_printing(finish: str | None, entries: dict[str, Any], main: str | None) -> str | None:
    """The priced printing the photo shows, or None to keep the main one. `main`: the printing the
    card's headline price is for, in either spelling."""
    if not entries or not main:
        return None
    main_label = canonical_printing(main, entries) or canonical_printing(printing_label(main), entries)
    labels = list(entries) if main_label else [*entries, main]
    if len(labels) == 1:
        return None
    matches = matching_printings(finish, labels)
    if len(matches) != 1 or matches[0] == (main_label or main):
        return None
    return matches[0]


def big_difference(price: float, main_price: Any) -> bool:
    if not isinstance(main_price, (int, float)) or main_price <= 0:
        return price >= BIG_USD
    high, low = max(price, main_price), min(price, main_price)
    return high > BIG_RATIO * low and high - low >= BIG_USD


def spoken_printing(label: str) -> str:
    """"Reverse Holofoil" -> "reverse holo", "First Edition Holofoil" -> "1st Edition holo"."""
    text = re.sub(r"^first edition\b", "1st Edition", " ".join(label.split()), flags=re.IGNORECASE)
    text = re.sub(r"\breverse holofoil\b", "reverse holo", text, flags=re.IGNORECASE)
    return re.sub(r"\bholofoil\b", "holo", text, flags=re.IGNORECASE)
