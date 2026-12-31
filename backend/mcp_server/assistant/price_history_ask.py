""" "Show its price history" right after an answer about one card always gets the chart.

Owner 2026-12-30: after "Girafarig is $10.26" the suggested "Show its price history" was answered
with "What would you like to know? I can check prices, trends…". The lookup was the model's choice.
Now the server works out the card from the last answer, requires the lookup and pins its card.
"""

from __future__ import annotations

import re
from typing import Any

TOOL = "get_price_history"

_BASIS = r"(?:raw|graded|(?:psa|cgc|bgs|sgc|tag)(?: \d{1,2}(?:\.5)?)?|near mint|nm|lp|mp|hp)"
_WINDOW = (
    r"(?:(?:over|for|in|from|during) )?(?:the )?(?:(?:past|last|this|previous) )?"
    r"(?:(?:\d{1,3}|a|one|two|three|six) )?(?:day|week|month|year)s?"
)
_ASK = re.compile(
    r"(?:(?:please|ok|okay|yes|yeah|sure|and|can you|could you) )*"
    r"(?:(?:show|see|view|check|open|get|give|pull up|what's|whats|what is|how about|what about) )?(?:me )?"
    r"(?:(?:its|it's|the|this|that|this card's|that card's|the card's) )?"
    rf"(?:full )?(?P<basis>{_BASIS} )?price (?:history|chart|graph|trend)"
    r"(?: (?:of|for|on) (?:it|this|that|this card|that card|the card))?"
    rf"(?: {_WINDOW})?(?: please)?"
)
# Newer Sonnet and Opus models answer a forced tool call with a 400, so only Haiku is asked this way.
_FORCEABLE_MODEL = re.compile(r"claude-haiku-")


def _plain(text: str) -> str:
    text = (text or "").replace("’", "'").casefold()
    return " ".join(re.sub(r"[?!,]|\.(?!\d)", " ", text).split())


def _with_it(question: str, name: str) -> str | None:
    """The question with the card's name read as "it"; None when it doesn't name the card."""
    pattern = rf"(?<!\w){re.escape(_plain(name))}(?P<own>'s)?(?!\w)"
    if not name or not re.search(pattern, question):
        return None
    return re.sub(pattern, lambda m: "its" if m.group("own") else "it", question)


def find(
    history: list[dict[str, Any]], question: str, page_card_ids: list[str] | tuple[str, ...] = ()
) -> dict[str, Any] | None:
    """The lookup to require ({card_id, and the shown grade or printing}) when the question only asks for
    the price history of the card the last answer was about, or of the
    card page a new chat was opened from; None when that isn't one clear card."""
    if not history:
        on_page = len(page_card_ids) == 1 and _ASK.fullmatch(_plain(question))
        return {"card_id": page_card_ids[0]} if on_page else None
    last = history[-1] if history else None
    if not last or last.get("role") != "assistant" or last.get("choice"):
        return None
    cards = [card for card in last.get("cards") or [] if card.get("card_id")]
    asked = _plain(question)
    named = [(card, text) for card in cards if (text := _with_it(asked, str(card.get("name") or "")))]
    if named:
        cards, asked = [card for card, _ in named], named[0][1]
    match = _ASK.fullmatch(asked)
    if match is None or len({str(card["card_id"]) for card in cards}) != 1:
        return None
    pinned = {"card_id": str(cards[0]["card_id"])}
    if match.group("basis") or len(cards) != 1:
        return pinned  # the question says which copy, or both a raw and a graded one were shown
    card = cards[0]
    if card.get("grader") and card.get("grade"):
        pinned.update(grader=str(card["grader"]), grade=str(card["grade"]))
    if card.get("variant"):
        pinned["variant"] = str(card["variant"])
    return pinned


def note(pinned: dict[str, Any]) -> str:
    return (
        f"The user wants the price history of this card [{pinned['card_id']}]. "
        "Answer with its move and today's price; don't ask what they'd like to know."
    )


def can_force(model: str) -> bool:
    return _FORCEABLE_MODEL.search(model or "") is not None
