"""The last chat photo stays the subject for a few messages (prod thread 2026-12-24).

A photo's card ids ride only the message it was sent with, so "all the cards" typed next was answered with
12 cards from older turns. The ids are on the question row (context_cards_json); they come back as a turn note.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from photo_printing import spoken_printing

from mcp_server.assistant.tools import named_refs

RECENT_USER_MESSAGES = 3
_PHOTO_WORDS = frozenset("photo photos picture pictures pic pics image".split())
_WHOLE_WORDS = frozenset("all every each both everything them these those".split()) | _PHOTO_WORDS
_FILLER_WORDS = frozenset(
    "the a of in on from for with and card cards price prices value values worth cost costs total how much what whats is "
    "are do does they it get give show tell list name names me i you can could want need please pls just sent ok okay".split()
)


@dataclass(frozen=True)
class PhotoFollowup:
    card_ids: list[str]
    whole: bool  # the message asks for all of the photo's cards and nothing else
    moved_on: bool  # a later answer showed other cards
    printings: dict[str, list[str]] = field(default_factory=dict)  # photo_scan.photo_printings
    unsure_ids: list[str] = field(default_factory=list)  # read, but not certain which card


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9$]+", str(text or "").casefold().replace("'", "").replace("’", ""))


def _asks_for_all(question: str) -> bool:
    words = _words(question)
    return bool(_WHOLE_WORDS & set(words)) and all(word in _WHOLE_WORDS or word in _FILLER_WORDS for word in words)


def find(history: list[dict[str, Any]], question: str) -> PhotoFollowup | None:
    """The newest photo in the last few user messages; None when its one card was never settled."""
    seen = 0
    for index in range(len(history) - 1, -1, -1):
        item = history[index]
        if item.get("role") != "user":
            continue
        seen += 1
        if seen > RECENT_USER_MESSAGES:
            return None
        ids = [str(card_id) for card_id in item.get("attached") or []]
        if not ids:
            continue
        replies = [later for later in history[index + 1 :] if later.get("role") == "assistant"]
        if len(ids) == 1 and replies and replies[0].get("choice"):
            return None  # we asked which card it is; the stored id is only the scanner's guess
        moved_on = any(
            str(card.get("card_id")) not in ids for reply in replies[1:] for card in reply.get("cards") or []
        )
        names_photo = bool(_PHOTO_WORDS & set(_words(question)))
        return PhotoFollowup(
            ids, _asks_for_all(question) and (names_photo or not moved_on), moved_on, item.get("attached_printings") or {},
            item.get("attached_unsure") or [],
        )
    return None


# --- "Add all 12 to my collection" ------------------------------------------------------------

_ADD_COUNT = re.compile(r"add all (\d+) to my collection")
_ADD_THESE = re.compile(r"add (?:(?:all )?(?:of )?(?:them|these|the)(?: all)?(?: cards)?|all(?: cards)?) to my collection")


def copies(card_ids: list[str], printings: dict[str, list[str]]) -> list[dict[str, Any]]:
    """One add per card the photo shows; a card seen in two printings is two."""
    return [
        {"card_id": card_id, **({"variant_name": printing} if printing else {})}
        for card_id in card_ids for printing in printings.get(card_id) or [""]
    ]


def add_suggestion(count: int) -> str:
    return "Add it to my collection" if count == 1 else f"Add all {count} to my collection"


def wants_all_added(followup: PhotoFollowup, question: str) -> bool:
    """The suggestion was tapped (or typed): the server adds exactly the photo's cards, no model call."""
    text = " ".join(_words(question))
    count = len(copies(followup.card_ids, followup.printings))
    counted = _ADD_COUNT.fullmatch(text)
    if counted:
        return int(counted.group(1)) == count
    if followup.moved_on:
        return False
    return text == "add it to my collection" if count == 1 else _ADD_THESE.fullmatch(text) is not None


def added_text(summary: str, unsure_names: list[str], not_added: int) -> str:
    parts = [f"{summary}, as Near Mint."]
    if not_added:
        parts.append(f"{not_added} couldn't be added.")
    if unsure_names:
        names = [f"**{name}**" for name in unsure_names[:5]]
        more = len(unsure_names) - len(names)
        listed = ", ".join(names) + (f" and {more} more" if more else "")
        parts.append(f"I wasn't certain about {listed}, so please check {'it' if len(unsure_names) == 1 else 'those'}.")
    return " ".join(parts)


def note(followup: PhotoFollowup, card_lines: str | None) -> str | None:
    """Turn note. card_lines: the toolbox's card block (its header line is dropped)."""
    lines = (card_lines or "").partition("\n")[2].strip()
    if not lines:
        return None
    count = lines.count("\n") + 1
    these = "this 1 card" if count == 1 else f"these {count} cards"
    if followup.moved_on:
        meaning = (
            "You have shown other cards since, so this is what they mean only if they point back to the photo; then "
            f"it is ALL of {these}."
        )
    else:
        meaning = (
            f'Words like "all the cards", "them", "these", "the prices" or "the photo" mean ALL of {these} and no older '
            "cards. If the message is clearly about something else, ignore this note."
        )
    shape = (
        ' Answer with one "- " bullet for every card (name, set and number, price), then show_cards with all of them.'
        if followup.whole and count > 1 else ""
    )
    return (
        f"The last photo they sent (with an earlier message, not this one) showed exactly {these}:\n{lines}\n{meaning}{shape} "
        f"If they seem to say the photo has more cards, say you could only read {these} and suggest a closer or "
        "straighter photo, or sending fewer cards at a time."
    )


def names_other_cards(text: str, photo_cards: list[dict[str, Any]], refs: list[dict[str, Any]]) -> bool:
    """The answer names a card that isn't in the photo."""
    names = {str(card.get("name") or "").casefold() for card in photo_cards}
    pool = [ref for ref in [*photo_cards, *refs] if ref.get("name")]
    return any(str(ref["name"]).casefold() not in names for ref in named_refs(pool, text))


def listing(cards: list[dict[str, Any]]) -> str:
    """The server's own answer for the photo's cards."""
    def price(card: dict[str, Any]) -> str:
        return f"**${card['price_usd']:,.2f}**" if card.get("price_usd") is not None else "no price right now"

    def label(card: dict[str, Any]) -> str:
        where = " ".join(str(card[key]) for key in ("set", "number") if card.get(key))
        printing = f", {spoken_printing(card['variant'])}" if card.get("variant") else ""
        return f"**{card['name']}**{f' ({where})' if where else ''}{printing}: {price(card)}"

    if len(cards) == 1:
        return f"I could read 1 card in your photo: {label(cards[0])}."
    ranked = sorted(cards, key=lambda card: -float(card.get("price_usd") or 0))
    total = sum(float(card.get("price_usd") or 0) for card in cards)
    intro = f"The {len(cards)} cards in your photo" + (f" are worth about **${total:,.2f}**:" if total else ":")
    return intro + "\n\n" + "\n".join(f"- {label(card)}" for card in ranked)
