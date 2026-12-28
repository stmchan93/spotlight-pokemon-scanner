"""Short typed lookups the model misread, settled against the catalog (prod threads 2026-12-24 to 12-27).

1. "35/102" got "I'm not sure what you're after". It is a card number: the note names the cards that have it.
2. "zorua", then "30th", was searched as "30th" alone and led with a Mew. Words that only name a set narrow the
   card just asked about; with no card before them they are about the set.
3. "mega green ninja ex choas rising" was read as a question about rising prices. The note says which words are
   the set's name and which card in it is meant.

One turn note or None. It replaces the followups.py note, which can't see the catalog.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

from mcp_server.assistant import followups, mover_pages
from mcp_server.assistant.printings import (
    _FILLER, _JAPANESE_WORDS, _TCGPLAYER_ROW, DIGITAL_ID_PREFIX, _bare_id, _fold, _number_key, _one_row_per_card,
)
from mcp_server.tools import is_japanese_card, is_sealed_card

MAX_WORDS = 10
MAX_CANDIDATES = 6
MAX_NAME_WORDS = 6
MAX_LOOKBACK = 4
MAX_PARTIAL_SETS = 3
NAME_RATIO = 0.85

_COLUMNS = ("id", "name", "number", "set_name", "language", "game", "supertype", "tcgplayer_id", "set_release_date")
# Around a set name these still leave only the set: "the 30th one", "from evolving skies".
_SET_FILLER = frozenset("the a from in of set one ones version card what whats about and please pls".split())
_FILL = _FILLER | _SET_FILLER
_MOVER_WORDS = frozenset(
    "rising rise rises riser risers rose up down falling fall falls faller fallers dropping drop drops gain gains gainer "
    "gainers gaining loser losers losing mover movers moving trend trends trending climbing jumping spiking hot top "
    "biggest best worst most".split()
)
# One word of a set name that people also type for other reasons ("perfect", "next").
_WEAK_WORDS = _MOVER_WORDS | _FILL | frozenset(
    "perfect great double power black white star stars promo promos classic collection series first gallery trainer "
    "energy legend legends shiny crown dragon dragons pokemon mega team".split()
)
_VERSION_WORDS = frozenset("ex gx v vmax vstar mega break star prime".split())
_QUALIFIERS = followups._FRAGMENT_WORDS - _VERSION_WORDS
_GRADERS = frozenset("psa bgs cgc sgc tag".split())
_GRADES = frozenset({"7", "8", "9", "10"})

_NUMBER = re.compile(
    r"(?<![\w/.$-])#?\s?(?:(?P<left>[a-z]{0,4}\d{1,4}[a-z]?)\s?/\s?(?P<right>[a-z]{0,4}\d{1,4}|[a-z]{1,5}-p)"
    r"|(?P<code>[a-z]{1,5}\d{1,4}(?:-\d{1,4})?))(?![\w/%-])",
    re.IGNORECASE,
)
_PLAIN_NUMBER = re.compile(r"\s*(?:(?:number|no\.?)\s*)?(#?)\s?(\d{1,4})\s*[?.!]*\s*", re.IGNORECASE)


def note(conn: Any, history: list[dict[str, Any]], question: str, *, game: str | None = None) -> str | None:
    """The turn note for a typed number, set name, or card + set; None when the message is none of these.
    game: the turn's game (game_scope); None looks in every game."""
    words = _fold(question)
    if not words or len(words) > MAX_WORDS or followups.is_nudge(question) or mover_pages.more_note(history, question):
        return None
    number = _number_note(conn, history, question, game)
    if number:
        return number
    catalog = _Catalog(conn, game)
    if followups.is_fragment(question):
        # "zorua", "30th", "ex": the fragment narrows the set lookup, not the word "30th".
        asked = followups._asked(history)
        if not asked or not catalog.only_set(_fold(asked[-1])):
            return None
        words = [*_fold(asked[-1]), *words]
    if catalog.is_card_name(words):
        return None
    found = catalog.find_set(words)
    if found is None:
        return None
    rest = [word for word in found.rest if word not in _SET_FILLER]
    if not rest or all(word in followups._FRAGMENT_WORDS for word in rest):
        return _set_note(catalog, history, found, rest)
    return None if found.partial else _card_in_set_note(catalog, found)


# --- the catalog -------------------------------------------------------------


@dataclass(frozen=True)
class SetMatch:
    typed: str
    names: list[str]
    rest: list[str]
    partial: bool = False  # only some of the set's words ("30th")

    @property
    def label(self) -> str:
        return " / ".join(self.names)


class _Catalog:
    def __init__(self, conn: Any, game: str | None) -> None:
        self.conn, self.game = conn, game
        self._names: list[tuple[str, list[str]]] | None = None
        self._sets: list[tuple[str, list[str]]] | None = None

    def rows(self, where: str, params: list[str]) -> list[dict[str, Any]]:
        """Single cards only: no sealed, no TCG Pocket. The turn's game when it has any, else every game."""
        found = [
            dict(zip(_COLUMNS, row))
            for row in self.conn.execute(f"SELECT {', '.join(_COLUMNS)} FROM cards WHERE {where}", params).fetchall()
        ]
        cards = [
            row for row in found
            if not is_sealed_card(row) and not _bare_id(row["id"]).startswith((DIGITAL_ID_PREFIX, "sealed"))
        ]
        return [row for row in cards if row["game"] == self.game] or cards

    def in_sets(self, names: list[str]) -> list[dict[str, Any]]:
        return self.rows(f"set_name IN ({','.join('?' for _ in names)})", names)

    @property
    def names(self) -> list[tuple[str, list[str]]]:
        if self._names is None:  # a covering-index scan, about 3 ms
            self._names = [(row[0], _fold(row[0])) for row in self.conn.execute("SELECT DISTINCT name FROM cards")]
        return self._names

    @property
    def sets(self) -> list[tuple[str, list[str]]]:
        if self._sets is None:
            self._sets = [
                (row[0], _no_and(_fold(row[0]))) for row in self.conn.execute("SELECT DISTINCT set_name FROM cards")
            ]
        return self._sets

    def _real(self, names: list[str]) -> bool:
        """One of these names is a single card (a sealed product is named after its set)."""
        return bool(names) and bool(self.rows(f"name IN ({','.join('?' for _ in names[:50])})", names[:50]))

    def is_card_name(self, words: list[str]) -> bool:
        return self._real([name for name, folded in self.names if folded == words])

    def starts_card_name(self, words: list[str]) -> bool:
        """ "team rocket" also opens "Team Rocket's Mewtwo", so there it isn't surely the set."""
        size = len(words)
        plural = [*words[:-1], f"{words[-1]}s"]
        return self._real([name for name, folded in self.names if folded[:size] in (words, plural)])

    def known_name(self, words: list[str]) -> bool:
        return bool(words) and self._real([name for name, folded in self.names if _has_run(folded, words)])

    def only_set(self, words: list[str]) -> bool:
        found = None if self.is_card_name(words) else self.find_set(words)
        return found is not None and all(word in _SET_FILLER for word in found.rest)

    def find_set(self, words: list[str]) -> SetMatch | None:
        """The set these words name: in full first, then with a typo, then by part of its name."""
        spans = [(start, end) for size in range(len(words), 0, -1) for start in range(len(words) - size + 1)
                 for end in (start + size,)]
        for fuzzy in (False, True):
            for start, end in spans:
                span = _no_and(words[start:end])
                names = [name for name, folded in self.sets if _same_set(span, folded, fuzzy=fuzzy)]
                names = self._playable(names)
                if names:
                    family = [name for name, _ in self.sets if any(name.startswith(f"{main}:") for main in names)]
                    return SetMatch(" ".join(words[start:end]), [*names, *family], words[:start] + words[end:])
        for start, end in spans:
            span = words[start:end]
            if all(word in _WEAK_WORDS or word in _GRADES or len(word) < 4 for word in span):
                continue
            if span[0] in _SET_FILLER or span[-1] in _SET_FILLER:
                continue
            names = self._playable([name for name, folded in self.sets if _has_run(folded, span)], any_game=False)
            if not _JAPANESE_WORDS & set(words):
                names = self._english_first(names)  # production has seven "30th" sets, four of them Japanese
            if names and len(names) <= MAX_PARTIAL_SETS and not self.starts_card_name(span):
                return SetMatch(" ".join(span), names, words[:start] + words[end:], partial=True)
        return None

    def _playable(self, names: list[str], *, any_game: bool = True) -> list[str]:
        """Drops sets with only digital or sealed rows, and another game's when this game has one."""
        if not names or len(names) > 12:
            return []
        rows = self.in_sets(names)
        if not any_game and self.game:
            rows = [row for row in rows if row["game"] == self.game]
        kept = {row["set_name"] for row in rows}
        return [name for name in names if name in kept]

    def _english_first(self, names: list[str]) -> list[str]:
        english = {row["set_name"] for row in self.in_sets(names)
                   if not is_japanese_card(row["id"], row["language"])} if names else set()
        return [name for name in names if name in english] or names


def _no_and(words: list[str]) -> list[str]:
    return [word for word in words if word != "and"]


def _has_run(words: list[str], run: list[str]) -> bool:
    return any(words[start : start + len(run)] == run for start in range(len(words) - len(run) + 1))


def _ratio(left: str, right: str) -> float:
    return SequenceMatcher(None, left, right).ratio()


def _same_set(span: list[str], folded: list[str], *, fuzzy: bool) -> bool:
    if not span or not folded:
        return False
    typed, name = "".join(span), "".join(folded)
    if not fuzzy:
        return typed == name or (len(span) > 1 and span[-1] == "set" and "".join(span[:-1]) == name)
    if len(span) != len(folded) or abs(len(typed) - len(name)) > 2:
        return False
    if len(span) == 1:  # one word is easily another word, so only a long one with a slip in it
        return len(typed) >= 8 and typed[0] == name[0] and _ratio(typed, name) >= 0.88
    return all(a[0] == b[0] and _ratio(a, b) >= 0.75 for a, b in zip(span, folded)) and _ratio(typed, name) >= 0.85


# --- the card they were asking about -----------------------------------------


def _card_before(catalog: _Catalog, history: list[dict[str, Any]]) -> str | None:
    """The card name of the lookup right before this message ("zorua"), past set names and fragments that
    narrowed it. None when the last question was something else, or hours old."""
    if followups.age_note(history) is not None:
        return None
    versions: list[str] = []
    seen = 0
    for index in range(len(history) - 1, -1, -1):
        item = history[index]
        text = str(item.get("text") or "").strip()
        if item.get("role") != "user" or not text:
            continue
        seen += 1
        if seen > MAX_LOOKBACK:
            return None
        words = _fold(text)
        if followups.is_fragment(text):
            versions = [*(word for word in words if word in _VERSION_WORDS), *versions]
            continue
        if not catalog.is_card_name(words):
            found = catalog.find_set(words) if len(words) <= MAX_WORDS else None
            if found:
                words = found.rest
                if all(word in _SET_FILLER for word in words):
                    continue
        name = _name_words(words)
        if not name:
            return None
        if catalog.known_name([*name, *versions]):
            return " ".join([*name, *versions])
        # A misspelled name: the reply right after it shows which card it was.
        reply = next((later for later in history[index + 1 :] if later.get("role") == "assistant"), None)
        shown = [_fold(card.get("name")) for card in (reply or {}).get("cards") or []]
        close = next((folded for folded in shown if _name_score(folded, name) >= NAME_RATIO), None)
        return " ".join(close) if close else None
    return None


def _name_words(words: list[str]) -> list[str] | None:
    """The words that can be a card's name, without filler and grades; None for any other kind of question."""
    left = [word for word in words if word not in _FILL]
    # Movers are checked before the filler goes: "going up" is filler to printings.py.
    if any(word in _MOVER_WORDS for word in words) or any(word in followups._NOT_A_NAME for word in left):
        return None
    name = [word for word in left if word not in _QUALIFIERS and not word.isdigit()]
    return name if name and len(name) <= MAX_NAME_WORDS and any(word not in _VERSION_WORDS for word in name) else None


def _name_score(folded: list[str], name: list[str]) -> float:
    """1 when the name holds these words, else how close the spelling is ("mega green ninja ex")."""
    if _has_run(folded, name):
        return 1.0
    if set(name) & _VERSION_WORDS - {"mega"} != set(folded) & _VERSION_WORDS - {"mega"}:
        return 0.0  # "gengar ex" is not a misspelled Gengar
    typed = "".join(name)
    plain = folded[1:] if folded[:1] == ["mega"] else folded
    return max(_ratio(typed, "".join(folded)), _ratio(typed, "".join(plain)))


def _named(rows: list[dict[str, Any]], name: list[str]) -> list[dict[str, Any]]:
    """The rows with the closest name, English first, one per card, in number order."""
    scored = [(_name_score(_fold(row["name"]), name), row) for row in rows]
    best = max((score for score, _ in scored), default=0.0)
    if best < NAME_RATIO:
        return []
    return _tidy([row for score, row in scored if score == best], lambda row: (
        _fold(row["name"]) != name, _number_key(row["number"]).zfill(12)))


def _tidy(rows: list[dict[str, Any]], order: Any, *, japanese: bool = False) -> list[dict[str, Any]]:
    asked = [row for row in rows if is_japanese_card(row["id"], row["language"]) == japanese] or rows
    kept = _one_row_per_card(asked)
    own = {(tuple(_fold(row["name"])), _number_key(row["number"])) for row in kept
           if not _bare_id(row["id"]).startswith(_TCGPLAYER_ROW)}
    kept = [
        row for row in kept
        if not _bare_id(row["id"]).startswith(_TCGPLAYER_ROW)
        or (tuple(_fold(row["name"])), _number_key(row["number"])) not in own
    ]
    return sorted(kept, key=order)


# --- 1. a card number ---------------------------------------------------------


def _spellings(part: str) -> list[str]:
    """ "35" is stored as 35 or 035, "TG5" as TG05."""
    match = re.fullmatch(r"([a-z]*)0*(\d+)([a-z]?)", part, re.IGNORECASE)
    if match is None:
        return [part]
    head, digits, tail = match.groups()
    return list(dict.fromkeys(f"{head}{digits.zfill(size)}{tail}" for size in (1, 2, 3)))


def _number_note(conn: Any, history: list[dict[str, Any]], question: str, game: str | None) -> str | None:
    match, plain = _NUMBER.search(question), _PLAIN_NUMBER.fullmatch(question)
    if match is None and plain is None:
        return None
    catalog = _Catalog(conn, game)
    japanese = False
    if match:
        around = _fold(f"{question[: match.start()]} {question[match.end() :]}")
        if not all(word in _FILL or word in _JAPANESE_WORDS or word in ("number", "no") for word in around):
            return None  # a name or set came with it: search handles that
        japanese = bool(_JAPANESE_WORDS & set(around))
        typed = match.group().strip()
        if match["code"]:
            numbers = [match["code"], *_spellings(match["code"])]
        else:
            numbers = [f"{left}/{right}" for left in _spellings(match["left"]) for right in _spellings(match["right"])]
    else:
        typed, left = f"{plain[1]}{plain[2]}", plain[2].lstrip("0")
        # "10" is a grade or a count, and "2" may be a pick from a list.
        if not left or (not plain[1] and (len(plain[2]) < 2 or left in _GRADES)):
            return None
        if not plain[1] and any(folded == [plain[2]] for _, folded in catalog.sets):
            return None  # "pikachu", then "151": the set
        numbers = _spellings(left)
    marks = ",".join("?" for _ in numbers)
    where, params = f"number COLLATE NOCASE IN ({marks})", list(numbers)
    if plain and not match:  # "35/" up to "350": every total, still on the index
        for spelling in numbers:
            where += " OR (number COLLATE NOCASE >= ? AND number COLLATE NOCASE < ?)"
            params += [f"{spelling}/", f"{spelling}0"]
    rows = catalog.rows(where, params)
    if not rows:
        return None
    before = _card_before(catalog, history)
    same_name = [row for row in rows if before and _has_run(_fold(row["name"]), before.split())]
    if plain and not match and not same_name:
        return None  # a number with no total and no card before it could be anything
    last = next((item for item in reversed(history) if item.get("role") == "assistant"), None)
    shown = {str(card.get("card_id")) for card in (last or {}).get("cards") or []}
    just_shown = [row for row in rows if str(row["id"]) in shown]
    cards = _tidy(same_name or just_shown or rows, lambda row: (
        -int(re.sub(r"\D", "", str(row["set_release_date"] or ""))[:8] or 0), str(row["id"])), japanese=japanese)
    lead = f"{followups._quote(typed)} is a card number."
    if same_name:
        lead += f" It narrows the card they just asked about ({followups._quote(before or '')})."
    elif just_shown:
        lead += " It is on a card you just showed."
    if len(cards) == 1:
        return f"{lead} The card is {_label(cards[0])}. Give its current price (get_card has it)."
    return (
        f"{lead} These cards have it: {_labels(cards)}. Look each one up with get_card, give each one's price in a short "
        "list, show them with show_cards, and ask which one they mean. Don't say you aren't sure what they want."
    )


# --- 2. only a set name --------------------------------------------------------


def _set_note(catalog: _Catalog, history: list[dict[str, Any]], found: SetMatch, extra: list[str]) -> str | None:
    before = _card_before(catalog, history)
    # Part of a name with no digits ("obsidian") is taken for a set only when it finds the card.
    sure = not found.partial or any(ch.isdigit() for ch in found.typed)
    if not before:
        if not sure or extra:
            return None
        # "what's rising in Chaos Rising", then "evolving skies": the same question for another set.
        asked = followups._asked(history) if followups.age_note(history) is None else []
        goes_on = (
            f" If it continues their last question ({followups._quote(asked[-1])}), answer that question for this set."
            " Otherwise answer about the set." if asked else " Answer about that set."
        )
        return f"All of {followups._quote(found.typed)} is the name of a set ({found.label}), not a card.{goes_on}"
    rows = catalog.in_sets(found.names)
    before = " ".join([before, *(word for word in extra if word in _VERSION_WORDS)])
    cards = [row for row in _named(rows, before.split()) if _has_run(_fold(row["name"]), before.split())]
    asked = [word for word in extra if word not in _VERSION_WORDS]
    together = followups._quote(" ".join([before, *asked, "from", found.label]))
    lead = f"{followups._quote(found.typed)} names a set ({found.label}) and narrows the card they just asked about."
    if cards:
        return f"{lead} Read the two together as {together}: {_answer_for(cards)} Don't lead with any other card of that set."
    if not sure:
        return None
    return (
        f"{lead} Read the two together as {together}. The catalog has no {before} in that set: say so in one short "
        "clause, then answer about the set."
    )


# --- 3. a card and its set -----------------------------------------------------


def _card_in_set_note(catalog: _Catalog, found: SetMatch) -> str | None:
    if _JAPANESE_WORDS & set(found.rest) or catalog.starts_card_name(found.typed.split()):
        return None
    name = _name_words(found.rest)
    if not name:
        return None
    cards = _named(catalog.in_sets(found.names), name)
    lead = (
        f"In this message {followups._quote(found.typed)} is the name of a set ({found.label}), not a question about price "
        "movement."
    )
    if not cards:
        if not catalog.known_name(name):
            return None
        return (
            f"{lead} The catalog has no {' '.join(name)} in that set: say so in one short clause, then give the price of "
            "the closest version you find."
        )
    graded = bool(_GRADERS & set(found.rest))
    digits = [word.lstrip("0") for word in found.rest if word.isdigit() and not (graded and word in _GRADES)]
    if digits:
        cards = [row for row in cards if _number_key(row["number"]).split("/")[0] == digits[0]] or cards
    asked = [word for word in found.rest if word in _QUALIFIERS]
    version = f" They asked for the {followups._quote(' '.join(asked))} version." if asked else ""
    return f"{lead} The card they want: {_answer_for(cards)}{version} Don't open with a trend."


# --- wording --------------------------------------------------------------------


def _label(row: dict[str, Any]) -> str:
    return f"{row['name']} · {row['set_name']} · #{row['number'] or '?'} (card_id: {row['id']})"


def _labels(cards: list[dict[str, Any]]) -> str:
    more = len(cards) - MAX_CANDIDATES
    return "; ".join(_label(card) for card in cards[:MAX_CANDIDATES]) + (f"; and {more} more" if more > 0 else "")


def _answer_for(cards: list[dict[str, Any]]) -> str:
    if len(cards) == 1:
        return f"{_label(cards[0])}. Give its current price first (get_card has it)."
    return (
        f"{_labels(cards)}. Give the current price of each (get_card has them), show them with show_cards, and ask which "
        "one they mean."
    )
