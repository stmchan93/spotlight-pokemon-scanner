"""The user's own top movers, ten at a time (owner 2026-12-22: "show the top 10 losers of the
month, then the next 10 when they ask for more").

The server owns the paging: what a question asks for (direction, window, count) is read here, and
each page's arguments are recorded with the answer's tool calls. "more" / "next 10" / "yes" then
continues the last page from those arguments, whatever the model sends. The list itself is also
written here, so its bullets, figures and tiles always agree.

Imported by followups.py: keep this module free of assistant.tools / length_guard imports.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

from mcp_server.assistant.compact import COVERED_SLACK_DAYS, NEUTRAL_WINDOW, WINDOW_DAYS, window_label
from mcp_server.portfolio_movers import DIRECTIONS, PAGE_SIZE, RANKS

TOOL = "get_portfolio_summary"
# A header, the closing offer, and one bullet per card (long names and set names included).
BASE_WORDS = 40
WORDS_PER_CARD = 26

_UP_NOUN = re.compile(r"\b(?:gainers?|winners?|risers?)\b", re.IGNORECASE)
_DOWN_NOUN = re.compile(r"\b(?:losers?|decliners?|fallers?)\b", re.IGNORECASE)
_UP_WORD = re.compile(
    r"\b(?:up|gain(?:s|ed|ing)?|rose|risen?|rising|grew|grown|climb(?:s|ed|ing)?|jump(?:s|ed|ing)?|increased?)\b",
    re.IGNORECASE,
)
_DOWN_WORD = re.compile(
    r"\b(?:down|loss(?:es)?|lost|los(?:e|ing)|drop(?:s|ped|ping)?|fell|fall(?:s|en|ing)?|declin(?:e|es|ed|ing)"
    r"|decreased?|tank(?:ed|ing)?)\b",
    re.IGNORECASE,
)
_PERCENT = re.compile(r"%|\bper\s?cent(?:age)?s?\b", re.IGNORECASE)
_CARD_WORD = re.compile(r"\bcards?\b", re.IGNORECASE)
_SEALED_WORD = re.compile(r"\b(?:sealed|box(?:es)?|packs?|etbs?|products?|items?)\b", re.IGNORECASE)
_NUMBER_WORDS = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
_NUMBER = r"\d{1,2}|" + "|".join(_NUMBER_WORDS)
_ASKED_COUNT = re.compile(
    rf"\b(?:top|my|the|next|biggest|worst|best)\s+({_NUMBER})\b(?!\s*(?:%|days?|weeks?|months?|years?))"
    rf"|\b({_NUMBER})\s+(?:more|biggest|worst|best|top|losers|gainers|movers)\b",
    re.IGNORECASE,
)
_SINGLE = re.compile(
    r"\b(?:biggest|top|worst|best|largest)\s+(?:single\s+)?(?:loser|gainer|mover|winner|drop|gain|jump|fall|loss)\b"
    r"|\bwhich\s+(?:one|(?:single\s+)?card)\b",
    re.IGNORECASE,
)

# Only plain wordings: any other word narrows the question ("Japanese", "over $12"), turns it round
# ("haven't") or asks about the future ("will"), and the whole list would be the wrong answer.
_LIST_SUBJECT = re.compile(r"\b(?:cards?|which|what|any|anything|ones|slabs)\b", re.IGNORECASE)
_LIST_WORDS = frozenset(
    "which what what's whats any anything of my mine the me show list tell see are is were was did do does have has had "
    "been gone go goes going went cards card ones that in from own i collection portfolio binder value price prices "
    "this last past week month year today day days 7 30 90 over recently lately so far pls please hey ok and "
    "up down gain gains gained gaining rose rise risen rising grew grown climb climbed climbing jump jumped jumping "
    "increase increased loss losses lost lose losing drop drops dropped dropping fell fall falls fallen falling "
    "decline declined declining decrease decreased tanked tanking most".split()
)
_WHOLE_MOVE = re.compile(r"^\W*(?:is|did|has|what'?s|whats|what is)\s+my\s+(?:collection|portfolio|binder)\b", re.IGNORECASE)

_LEAD_IN = r"^\W*(?:(?:ok(?:ay)?|yes|yeah|yep|sure|please|and|cool|great|nice)\b\W*)*"
_MORE = re.compile(
    _LEAD_IN
    + r"(?:(?:can|could)\s+(?:you|i|u)\s+)?(?:(?:show|give|list|tell|see|get|load)\s+(?:me\s+)?)?(?:the\s+|some\s+|any\s+)?"
    + rf"(?:(?:next|more|rest|remaining|others?)(?:\s+(?:{_NUMBER}))?|(?:{_NUMBER})\s+more|keep\s+going|continue|go\s+on"
    r"|what\s+else|what(?:'s|\s+is|\s+are)\s+(?:the\s+)?(?:next|rest|others?)(?:\s+(?:\d{1,2}|ten|five))?)"
    r"(?:\s+(?:of|them|those|these|ones?|page|cards?|losers?|gainers?|movers?|please|pls))*\W*$",
    re.IGNORECASE,
)
_YES = re.compile(r"^\W*(?:yes|yeah|yep|yup|sure|ok|okay|please|yes please|go ahead|do it|show me)\W*$", re.IGNORECASE)
_OFFER = re.compile(r"\bWant the (?:next|last)(?: \d+| one)?\?")
_CALL = re.compile(rf"^{TOOL}\((.*)\)$")


# --- what the question asks for ----------------------------------------------


def stated_direction(question: str) -> str | None:
    """'up' / 'down', 'split' for gainers AND losers, None when the question names neither."""
    text = question or ""
    for up, down in ((_UP_NOUN, _DOWN_NOUN), (_UP_WORD, _DOWN_WORD)):
        rises, falls = bool(up.search(text)), bool(down.search(text))
        if rises or falls:
            return "split" if rises and falls else "up" if rises else "down"
    return None


def asks_list(question: str) -> bool:
    """ "Which of my cards went up this week?", "Any go down?": asks for the cards themselves. Not the
    collection's own move ("is my collection up?") and not one named part of it ("did my Umbreon go up?")."""
    text = (question or "").replace("’", "'")
    words = re.findall(r"[\w']+", text.casefold())
    return (
        stated_direction(text) is not None and bool(_LIST_SUBJECT.search(text)) and not _WHOLE_MOVE.search(text)
        and all(word in _LIST_WORDS for word in words) and "$" not in text and "%" not in text
    )


def asked_count(question: str) -> int:
    """'top 5 losers' -> 5, 'my biggest loser' -> 1, else a full page."""
    match = _ASKED_COUNT.search(question or "")
    if match:
        word = (match.group(1) or match.group(2)).casefold()
        return max(1, min(_NUMBER_WORDS.get(word) or int(word), PAGE_SIZE))
    return 1 if _SINGLE.search(question or "") else PAGE_SIZE


def first_page(args: dict[str, Any], question: str, previous: dict[str, Any] | None = None) -> dict[str, Any]:
    """get_portfolio_summary arguments for a new movers question. The question's words win over the
    model's; "what about gainers?" keeps the window of the list just shown."""
    direction = stated_direction(question) or args.get("direction")
    singles = bool(_CARD_WORD.search(question or "")) and not _SEALED_WORD.search(question or "")
    return {
        "range": args.get("range") or (previous or {}).get("range") or "30d",
        "focus": "movers",
        "direction": direction if direction in DIRECTIONS else "both",
        "rank_by": "pct" if _PERCENT.search(question or "") else "usd",
        "singles_only": singles,
        "offset": 0,
        "count": asked_count(question),
    }


# --- continuing a list ----------------------------------------------------------


def previous_page(history: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The movers page the last answer showed, from its recorded tool call; None if it showed none."""
    last = next((item for item in reversed(history or []) if item.get("role") == "assistant"), None)
    for call in reversed((last or {}).get("tool_calls") or []):
        match = _CALL.match(str(call))
        if not match:
            continue
        pairs = dict(part.split("=", 1) for part in match.group(1).split(", ") if "=" in part)
        try:
            page = {
                "range": pairs["range"], "focus": "movers", "direction": pairs["direction"],
                "rank_by": pairs["rank_by"], "singles_only": pairs["singles_only"] == "true",
                "offset": int(pairs["offset"]), "count": int(pairs["count"]),
            }
        except (KeyError, ValueError):
            continue
        if page["range"] in WINDOW_DAYS and page["direction"] in DIRECTIONS and page["rank_by"] in RANKS:
            # The model's own list can hold fewer cards than the page: the next one starts after those.
            shown = len(re.findall(r"^- ", str((last or {}).get("text") or ""), re.MULTILINE))
            page["shown"] = min(shown or page["count"], page["count"])
            return {**page, "offered": bool(_OFFER.search(str((last or {}).get("text") or "")))}
    return None


def next_page(history: list[dict[str, Any]], question: str) -> dict[str, Any] | None:
    """Arguments for the page after the last one when the message only asks for more; else None."""
    previous = previous_page(history)
    if previous is None:
        return None
    offered, shown = previous.pop("offered"), previous.pop("shown")
    if not (_MORE.match(question or "") or (offered and _YES.match(question or ""))):
        return None
    if stated_direction(question) not in (None, previous["direction"]):
        return None  # "more gainers" after a list of losers starts a new list
    count = asked_count(question) if _ASKED_COUNT.search(question or "") else PAGE_SIZE
    return {**previous, "offset": previous["offset"] + shown, "count": count}


def more_note(history: list[dict[str, Any]], question: str) -> str | None:
    """Turn note for a "more" message after a movers list."""
    page = next_page(history, question)
    if page is None:
        return None
    return (
        "The user wants the next cards of the movers list in your last answer. Call get_portfolio_summary with "
        f'focus="movers" and range="{page["range"]}" once: it returns exactly the cards that come next. List every one '
        "it returns, one bullet each, and repeat none from the last answer."
    )


# --- the answer -----------------------------------------------------------------


def word_limit(content: dict[str, Any]) -> int:
    return BASE_WORDS + WORDS_PER_CARD * len(content.get("movers") or [])


def _window(content: dict[str, Any]) -> str:
    """'over the past 30 days', or 'recently' when a listed card's prices don't reach back that far."""
    days = WINDOW_DAYS.get(str(content.get("range") or ""), 30)
    slack = COVERED_SLACK_DAYS if days > COVERED_SLACK_DAYS else 2
    cutoff = (datetime.now(timezone.utc).date() - timedelta(days=days - slack)).isoformat()
    covered = all(str(item.get("baseline_date") or "9999")[:10] <= cutoff for item in content.get("movers") or [])
    label = window_label(content.get("range"), covered=covered)
    return label if label == NEUTRAL_WINDOW else f"over the {label}"


def bullet(item: dict[str, Any]) -> str:
    where = " ".join(str(item[key]) for key in ("set", "number") if item.get(key))
    if item.get("grader") and item.get("grade"):
        where += f"{', ' if where else ''}{item['grader']} {item['grade']}"
    change, pct, quantity = item["change_usd"], item.get("change_pct"), int(item.get("quantity") or 1)
    line = f"- **{item['name']}**" + (f" ({where})" if where else "") + f": **${item['to_usd']:,.2f}**, "
    line += f"{'up' if change > 0 else 'down'} **${abs(change):,.2f}**"
    if quantity > 1:
        line += f" across {quantity} copies"
    return line + (f" (**{abs(pct):,.1f}%**)" if pct is not None else "")


def _moved(direction: str) -> str:
    return {"up": "rose", "down": "fell"}.get(direction, "moved")


def offer(content: dict[str, Any]) -> str | None:
    """'Want the next 10?' while cards are left, else None."""
    page = content["movers_page"]
    left = page["total"] - page["last"]
    if not page["has_more"]:
        return None
    return f"Want the next {PAGE_SIZE}?" if left > PAGE_SIZE else "Want the last one?" if left == 1 else f"Want the last {left}?"


def suggestion(content: dict[str, Any]) -> str | None:
    page = content["movers_page"]
    left = min(page["total"] - page["last"], PAGE_SIZE)
    return None if not page["has_more"] else "Show me more" if left == 1 else f"Show the next {left}"


EMPTY_ANSWER = (
    "Your collection is empty, so there are no price moves to show yet. Scan a card in the Scan tab, or tell me "
    "its name, set and number and I'll add it."
)
EMPTY_SUGGESTION = "How do I add a card?"


def answer(content: dict[str, Any]) -> str | None:
    """The finished list: a takeaway, one bullet per card in ranking order, then the offer or the
    honest end. None when prices can't say whether anything moved."""
    page, items = content["movers_page"], content.get("movers") or []
    direction, total, window = page["direction"], page["total"], _window(content)
    everything = f"That's all of them: {total} of your cards {_moved(direction)} {window}."
    if not items:
        if total:
            return everything
        return None if content.get("change_note") else f"None of your cards {_moved(direction)} {window}."
    noun = {"up": "gainers", "down": "losers", "both": "movers", "split": "gainers and losers"}[direction]
    basis = "percent" if page["ranked_by"] == "pct" else "dollars"
    offered = offer(content)
    if page["first"] > 1:
        lead = f"Your next {len(items)} biggest {noun} {window} ({page['first']}–{page['last']} of {total}):"
        if len(items) == 1:
            lead = f"One more ({page['first']} of {total}):"
    elif total < PAGE_SIZE and not offered:
        lead = f"Only {total} of your cards {_moved(direction)} {window}, ranked by {basis}:"
    else:
        lead = f"Your {len(items)} biggest {noun} {window}, by {basis}:"
    parts = [lead, "\n".join(bullet(item) for item in items)]
    if offered:
        parts.append(offered)
    elif page["first"] > 1 or total >= PAGE_SIZE:
        parts.append(everything)
    return "\n\n".join(parts)
