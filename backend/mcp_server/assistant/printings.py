"""Every printing of a card the user typed by name (prod thread 2026-12-23).

"mega charizard x ex" got 3 of its 6 English printings. When the message is only a card name and the answer
asks which one, the server looks the name up itself, writes the sentence and shows them all.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Any

from catalog_tools import DEFAULT_GAME
from mcp_server.assistant.choice import TAP_HINT
from mcp_server.assistant.followups import age_note
from mcp_server.assistant.tools import card_refs
from mcp_server.tools import distrust_japanese_anchor, is_japanese_card, is_sealed_card

MAX_LISTED = 10
# An answer giving this many printings' numbers is a partial list, not an answer for one card.
PARTIAL_LIST_MIN = 3
DIGITAL_ID_PREFIX = "tcgp-"  # TCG Pocket; TCGplayer-only rows are "tcgplayer-<product id>"
_TCGPLAYER_ROW = "tcgplayer-"
_JAPANESE_WORDS = frozenset({"japanese", "jp", "jpn"})
_FILLER = frozenset(
    "a an the of for is are was do does you have how much what whats price prices priced pricing value worth cost costs "
    "going show me see find search look up lookup get tell about card cards please pls right now today currently "
    "current pokemon english version versions printing printings hey hi".split()
)


def _fold(text: Any) -> list[str]:
    plain = unicodedata.normalize("NFKD", str(text or "")).casefold()
    plain = "".join(ch for ch in plain if not unicodedata.combining(ch)).replace("'", "").replace("’", "")
    return re.findall(r"[^\W_]+", plain)


def _is_only_name(question: list[str], name: list[str]) -> bool:
    """The question is this name plus filler ("how much is mega charizard x ex")."""
    size = len(name)
    return bool(name) and any(
        question[start : start + size] == name
        and all(word in _FILLER or word in _JAPANESE_WORDS for word in question[:start] + question[start + size :])
        for start in range(len(question) - size + 1)
    )


def _asked_names(question: str, refs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """This turn's cards whose name is all the message says, the typed spelling first. "raikou ex" is
    Raikou ex and Raikou-EX: nobody types the hyphen, and dropping one hides real printings."""
    words = _fold(question)
    matched = [ref for ref in refs if _is_only_name(words, _fold(ref.get("name")))]
    typed = " ".join(str(question or "").split()).casefold()
    return sorted(matched, key=lambda ref: " ".join(str(ref["name"]).split()).casefold() not in typed)


def _spellings(name: str) -> list[str]:
    """Both catalog spellings of an ex / GX name, in case the search page held only one."""
    match = re.fullmatch(r"(.+?)[ -](ex|gx)", name, re.IGNORECASE)
    if match is None:
        return [name]
    base, suffix = match.group(1), match.group(2)
    other = [f"{base}-GX", f"{base} GX"] if suffix.casefold() == "gx" else [f"{base} ex", f"{base}-EX"]
    return list(dict.fromkeys([name, *other]))


def _number_key(value: Any) -> str:
    return "/".join(part.strip().lstrip("0") for part in str(value or "").casefold().lstrip("#").split("/"))


def _bare_id(card_id: Any) -> str:
    return str(card_id).rpartition("~")[2]


def _one_row_per_card(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Drops a TCGplayer copy of a card that also has its own catalog row."""
    own = {
        (str(row["tcgplayer_id"]), _number_key(row["number"])) for row in rows
        if row["tcgplayer_id"] and not _bare_id(row["id"]).startswith(_TCGPLAYER_ROW)
    }

    def is_copy(row: dict[str, Any]) -> bool:
        bare = _bare_id(row["id"])
        if not bare.startswith(_TCGPLAYER_ROW):
            return False
        product = str(row["tcgplayer_id"] or bare[len(_TCGPLAYER_ROW) :])
        return (product, _number_key(row["number"])) in own

    return [row for row in rows if not is_copy(row)]


@dataclass(frozen=True)
class PrintingList:
    text: str
    cards: list[dict[str, Any]]  # tile refs, priciest first
    total: int


def _all_printings(toolbox: Any, asked: list[dict[str, Any]], *, japanese: bool) -> list[dict[str, Any]]:
    """Tile refs for every printing with the asked name in that card's game, priciest first, unpriced last."""
    conn = toolbox.conn
    row = conn.execute("SELECT game FROM cards WHERE id = ?", (str(asked[0]["card_id"]),)).fetchone()
    game = str(row[0] or DEFAULT_GAME) if row else DEFAULT_GAME
    names = list(dict.fromkeys(spelling for ref in asked for spelling in _spellings(str(ref["name"]))))
    rows = [
        dict(zip(("id", "number", "tcgplayer_id", "supertype", "language"), found))
        for found in conn.execute(
            "SELECT id, number, tcgplayer_id, supertype, language FROM cards "
            f"WHERE name IN ({','.join('?' for _ in names)}) AND COALESCE(game, ?) = ?",
            (*names, DEFAULT_GAME, game),
        ).fetchall()
    ]
    wanted = [
        row for row in rows
        if not is_sealed_card(row) and not _bare_id(row["id"]).startswith(DIGITAL_ID_PREFIX)
        and is_japanese_card(row["id"], row["language"]) == japanese
    ]
    summaries = toolbox.tools._summaries([str(row["id"]) for row in _one_row_per_card(wanted)])
    refs = card_refs(toolbox.policy.shape([distrust_japanese_anchor(item) for item in summaries.values()]))
    refs.sort(key=lambda ref: (
        ref["price_usd"] is None, -float(ref["price_usd"] or 0), str(ref.get("set") or ""), _number_key(ref.get("number")),
    ))
    return refs


def _sentence(name: str, language: str, cards: list[dict[str, Any]]) -> str:
    total = len(cards)
    prices = [float(card["price_usd"]) for card in cards if card["price_usd"] is not None]
    text = f"There are {total} {language} versions of **{name}**"
    if not prices:
        text += ", but none has a price right now."
    elif min(prices) == max(prices):
        text += f", at **${prices[0]:,.2f}**."
    else:
        text += f", from **${min(prices):,.2f}** to **${max(prices):,.2f}**."
    unpriced = total - len(prices)
    if prices and unpriced:
        text += f" {unpriced} of them {'has' if unpriced == 1 else 'have'} no price right now."
    if total > MAX_LISTED:
        text += (
            f" Here are the {MAX_LISTED} priciest of the {total}." if len(prices) >= MAX_LISTED
            else f" Here are {MAX_LISTED} of the {total}, priciest first." if prices
            else f" Here are {MAX_LISTED} of the {total}."
        )
    return f"{text} {TAP_HINT}"


RECENT_SET_QUESTIONS = 3
# Set-name words too common to point at one set.
_COMMON_SET_WORDS = _FILLER | frozenset(
    "set base promo promos star stars black ex gx v and classic collection series pack deck cards energy trainer".split()
)


def _recent_set_first(cards: list[dict[str, Any]], question: str, history: list[dict[str, Any]]) -> int:
    """Moves the printings from the set they were just asking about to the front; returns how many.
    ("30th gengar", then "gengar ex".) A chat picked up hours later starts fresh."""
    if age_note(history) is not None:
        return 0
    asked = [str(item.get("text") or "") for item in history if item.get("role") == "user"][-RECENT_SET_QUESTIONS:]
    words = {word for text in asked for word in _fold(text)} - _COMMON_SET_WORDS - set(_fold(question))

    def in_set(card: dict[str, Any]) -> bool:
        return bool(words & (set(_fold(card.get("set"))) - set(_fold(card.get("name")))))

    lead = [card for card in cards if in_set(card)]
    if not lead or len(lead) == len(cards):
        return 0
    cards[:] = lead + [card for card in cards if not in_set(card)]
    return len(lead)


def _set_sentence(cards: list[dict[str, Any]], lead: int, language: str) -> str:
    first = cards[0]
    label = f"**{first['name']}** ({first.get('set')} {first.get('number') or ''}".rstrip() + ")"
    price = f"is **${float(first['price_usd']):,.2f}**" if first["price_usd"] is not None else "has no price right now"
    more = f" That set has {lead} versions, shown first." if lead > 1 else ""
    others = len(cards) - lead
    rest = f"There {'is' if others == 1 else 'are'} {others} other {language} version{'' if others == 1 else 's'} from other sets."
    return f"{label} {price}.{more} {rest} {TAP_HINT}"


def full_list(
    toolbox: Any, question: str, refs: list[dict[str, Any]], answer: str, *, asks: bool, settled: bool,
    history: list[dict[str, Any]] | None = None,
) -> PrintingList | None:
    """The complete pick-a-printing reply, or None to leave the model's answer alone.
    asks: the answer asks which card they mean. settled: a lookup already named the printing to use (the
    owned or default one), so an answer mentioning the others is not a partial list."""
    asked = _asked_names(question, refs)
    if not asked or (settled and not asks):
        return None
    japanese = bool(_JAPANESE_WORDS & set(_fold(question)))
    cards = _all_printings(toolbox, asked, japanese=japanese)
    if len(cards) < 2:
        return None
    if not asks:
        given = {str(card["number"]) for card in cards if card.get("number") and re.search(
            rf"(?<![\w/]){re.escape(str(card['number']))}(?![\w/])", answer or ""
        )}
        if len(given) < PARTIAL_LIST_MIN:
            return None
    language = "Japanese" if japanese else "English"
    lead = _recent_set_first(cards, question, history or [])
    text = _set_sentence(cards, lead, language) if lead else _sentence(str(asked[0]["name"]), language, cards)
    return PrintingList(text, cards[:MAX_LISTED], len(cards))
