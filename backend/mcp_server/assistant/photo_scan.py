"""A chat photo the scanner wasn't sure about (prod thread 2026-12-22: "Lapras 7elevn", then a photo).

The app sends only the attached card id, the scanner's top match, so chat stated a LOW-confidence
match as the answer. The match itself is in the asker's own scan_events row from moments ago:
its confidence and its other candidates are read from there, so every app version gets this.
Several cards in one photo keep their list; only the unsure ones are marked.
"""

from __future__ import annotations

import json
import logging
import re
import sqlite3
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

logger = logging.getLogger("ekalight.assistant")

# The photo is matched just before it is sent; a composed question can take a while.
RECENT_SCAN_MINUTES = 30
# One photo can be 30 cards with two crops each, every crop a scan of its own.
MAX_RECENT_SCANS = 80
MAX_PHOTO_CANDIDATES = 5
MAX_CLUE_MESSAGES = 3
LOW = "low"
ASK_WHICH = "Which of these matches yours?"
# Room for "looks like X, not certain which + what a stamp is + which one?" with no tool calls.
UNSURE_WORD_LIMIT = 75
# "low" alone is nearly half of all scans, and people keep the top match on 94% of those (prod, Dec 16-22),
# so asking every time would nag. Ask only when the top two are this close, or the user named a store or stamp.
CLOSE_CALL_GAP = 0.01
# Prod 2026-12-31: asked from the 30th Celebration Charizard page, answered for Celebrations (0.666 vs 0.640).
PAGE_CARD_GAP = 0.05
_STORE_OR_STAMP = re.compile(
    r"7\W?-?\W?el\w*n\b|seven\W?eleven|mc\W?donald\w*|game\W?stop|build\W?a\W?bear|\bstamp(?:ed)?\b", re.IGNORECASE
)

_SAME_CARD = re.compile(r"\b(?:same|different|which (?:one|version))\b", re.IGNORECASE)


@dataclass(frozen=True)
class PhotoMatch:
    """What the asker's recent scans say about the attached cards."""

    candidates: list[dict[str, Any]] = field(default_factory=list)  # one unsure card: its closest matches
    resolved_id: str | None = None  # the user's own words (set or number) name one of the candidates
    unsure_ids: list[str] = field(default_factory=list)  # the cards to hedge without asking which one


def _low_scans(conn: sqlite3.Connection, owner_user_id: str, card_ids: list[str], now: datetime) -> dict[str, str]:
    """card id -> scan id, for attached cards whose latest recent scan put them first at low confidence.
    A card the user picked over the top match was never a scan's prediction, so it stays certain."""
    since = (now - timedelta(minutes=RECENT_SCAN_MINUTES)).isoformat()
    # idx_scan_events_owner_user_id (owner_user_id, created_at DESC).
    rows = conn.execute(
        "SELECT scan_id, predicted_card_id, confidence FROM scan_events "
        "WHERE owner_user_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?",
        (owner_user_id, since, MAX_RECENT_SCANS),
    ).fetchall()
    wanted, latest = set(card_ids), {}
    for scan_id, predicted, confidence in rows:
        if predicted in wanted and confidence:
            latest.setdefault(str(predicted), (str(scan_id), str(confidence).casefold()))
    return {card_id: scan_id for card_id, (scan_id, confidence) in latest.items() if confidence == LOW}


def _candidates(conn: sqlite3.Connection, owner_user_id: str, scan_id: str) -> list[dict[str, Any]]:
    row = conn.execute(
        "SELECT response_json FROM scan_events WHERE scan_id = ? AND owner_user_id = ?", (scan_id, owner_user_id)
    ).fetchone()
    response = json.loads(row[0] or "{}") if row else {}
    out: dict[str, dict[str, Any]] = {}
    for item in response.get("topCandidates") or []:
        card = item.get("candidate") if isinstance(item, dict) else None
        if not isinstance(card, dict) or not card.get("id") or item.get("crossLanguageSwitch"):
            continue
        out.setdefault(str(card["id"]), {
            "card_id": str(card["id"]), "name": str(card.get("name") or ""),
            "set": str(card.get("setName") or ""), "number": str(card.get("number") or ""),
            "score": item.get("finalScore"),
        })
    return list(out.values())


def _reader(conn: sqlite3.Connection, owner_user_id: str, scan_id: str) -> tuple[bool, str]:
    """(the AI photo reader could not confirm this card, the finish or stamp it saw); photo_card_choice.py."""
    row = conn.execute(
        "SELECT json_extract(response_json, '$.rawDecisionDebug.visualOnly.photoReader.outcome'), "
        "json_extract(response_json, '$.rawDecisionDebug.visualOnly.photoReader.finish') "
        "FROM scan_events WHERE scan_id = ? AND owner_user_id = ?", (scan_id, owner_user_id)
    ).fetchone()
    return (row[0] == "ask", str(row[1] or "")) if row else (False, "")


def _score_gap(first: dict[str, Any], other: dict[str, Any]) -> float:
    scores = first["score"], other["score"]
    return scores[0] - scores[1] if all(isinstance(score, (int, float)) for score in scores) else float("inf")


def _open_page_card(candidates: list[dict[str, Any]], page_ids: list[str], finish: str) -> str | None:
    """The card page they asked from, when the photo matches it nearly as well as the scanner's first pick."""
    first, stamp = candidates[0], _anniversary(finish)
    return next((
        card["card_id"] for card in candidates[1:]
        if card["card_id"] in page_ids and card["name"].casefold() == first["name"].casefold()
        and _score_gap(first, card) <= PAGE_CARD_GAP
        and not (stamp and _anniversary(card["set"]) and not stamp & _anniversary(card["set"]))
    ), None)


def _anniversary(text: str) -> set[str]:
    return set(re.findall(r"\b\d+th\b", text.casefold()))


def _stamped_sets(candidates: list[dict[str, Any]], finish: str) -> list[str]:
    """Candidates from the anniversary set the stamp names, when the first pick isn't one ("30th anniversary" stamp)."""
    seen = _anniversary(finish) if "stamp" in finish.casefold() else set()
    if not seen or seen & _anniversary(candidates[0]["set"]):
        return []
    return [card["card_id"] for card in candidates[1:] if seen & _anniversary(card["set"])]


def _says(phrase: str, text: str) -> bool:
    phrase = " ".join(phrase.casefold().split())
    return bool(phrase) and re.search(rf"(?<![\w/]){re.escape(phrase)}(?![\w/])", text) is not None


def _number_said(number: str, text: str) -> bool:
    """'31/142' or '031/142'; 'swsh051'. A bare '31' could be anything."""
    number = number.strip().lstrip("#").casefold()
    if "/" not in number and number.isdigit():
        return False
    return _says(number, text) or _says(number.lstrip("0"), text)


def _described(card: dict[str, Any], question: str, earlier: list[str]) -> bool:
    """The user's words name this candidate's set or number; an earlier message must name the card too."""
    def match(text: str) -> bool:
        return _number_said(card["number"], text) or _says(card["set"], text)

    return match(question) or any(_says(card["name"], text) and match(text) for text in earlier)


def _worth_asking(candidates: list[dict[str, Any]], question: str, earlier: list[str]) -> bool:
    """A near tie, or the user said it's a store / stamped version (which the scanner can't tell apart)."""
    first, second = candidates[0]["score"], candidates[1]["score"]
    if not isinstance(first, (int, float)) or not isinstance(second, (int, float)) or first - second < CLOSE_CALL_GAP:
        return True
    return any(_STORE_OR_STAMP.search(text) for text in [question, *earlier])


def photo_match(
    conn: sqlite3.Connection, owner_user_id: str, attached_ids: list[str], *, question: str, earlier: list[str],
    now: datetime | None = None, page_ids: list[str] | None = None,
) -> PhotoMatch:
    """PhotoMatch() (nothing to hedge) when every match was solid, picked by the user, or not found."""
    if not attached_ids:
        return PhotoMatch()
    try:
        low = _low_scans(conn, owner_user_id, attached_ids, now or datetime.now(timezone.utc))
        if not low:
            return PhotoMatch()
        if len(attached_ids) > 1:
            return PhotoMatch(unsure_ids=[card_id for card_id in attached_ids if card_id in low])
        candidates = _candidates(conn, owner_user_id, low[attached_ids[0]])
        unsure, finish = _reader(conn, owner_user_id, low[attached_ids[0]])
        stated = PhotoMatch(unsure_ids=attached_ids if unsure else [])
    except (sqlite3.Error, ValueError, TypeError, AttributeError):
        logger.exception("assistant photo scan lookup failed")
        return PhotoMatch()
    if len(candidates) < 2:
        return stated
    said = question.casefold()
    before = [text.casefold() for text in earlier[-MAX_CLUE_MESSAGES:]]
    described = [card for card in candidates if _described(card, said, before)]
    if len(described) == 1:
        return PhotoMatch(resolved_id=described[0]["card_id"])
    # A store, a stamp or "is it the same card as this page's?" is a real question: the page can't answer it.
    asks_version = any(_STORE_OR_STAMP.search(text) or _SAME_CARD.search(text) for text in [said, *before])
    on_page = None if asks_version else _open_page_card(candidates, page_ids or [], finish)
    if on_page:
        return PhotoMatch(resolved_id=on_page, unsure_ids=[on_page])
    stamped = _stamped_sets(candidates, finish)
    if stamped:
        candidates.sort(key=lambda card: card["card_id"] not in stamped)
        return PhotoMatch(candidates=candidates[:MAX_PHOTO_CANDIDATES])
    if not _worth_asking(candidates, said, before):
        return stated
    # A card the user named goes ahead of a lookalike with another name; else the scanner's order.
    candidates.sort(key=lambda card: not any(_says(card["name"], text) for text in [said, *before]))
    return PhotoMatch(candidates=candidates[:MAX_PHOTO_CANDIDATES])


def photo_printings(
    conn: sqlite3.Connection, owner_user_id: str, card_ids: list[str], now: datetime | None = None
) -> dict[str, list[str]]:
    """card id -> the printings the AI reader saw of it in its latest photo ("" = the main one).
    Cards seen only as their main printing are left out. The app sends each id once, so two
    copies in different printings show up here as two entries of one card."""
    if not card_ids:
        return {}
    since = ((now or datetime.now(timezone.utc)) - timedelta(minutes=RECENT_SCAN_MINUTES)).isoformat()
    try:
        rows = conn.execute(
            "SELECT predicted_card_id, json_extract(request_json, '$.binderPage.pageToken'), "
            "json_extract(response_json, '$.rawDecisionDebug.visualOnly.photoReader.printing') FROM scan_events "
            "WHERE owner_user_id = ? AND created_at >= ? "
            f"AND predicted_card_id IN ({','.join('?' for _ in card_ids)}) "
            "AND COALESCE(json_extract(response_json, '$.rawDecisionDebug.visualOnly.photoReader.outcome'), '') "
            "!= 'unreadable' ORDER BY created_at DESC LIMIT ?",
            (owner_user_id, since, *card_ids, MAX_RECENT_SCANS),
        ).fetchall()
    except sqlite3.Error:
        logger.exception("assistant photo printing lookup failed")
        return {}
    photo: dict[str, Any] = {}
    seen: dict[str, list[str]] = {}
    for card_id, token, printing in rows:
        first = card_id not in photo
        if photo.setdefault(card_id, token) != token or (token is None and not first):
            continue  # an older photo
        label = str(printing or "")
        if label not in seen.setdefault(card_id, []):
            seen[card_id].append(label)
    return {card_id: sorted(labels) for card_id, labels in seen.items() if any(labels)}


PRINTING_RULE = (
    'Where a line names a printing, that is the one in their photo and the price is for it: name it ("Drilbur, reverse '
    'holo: $0.55") and use that price (get_card and search_cards price the main printing). To add the card, pass the '
    "variant on its line. A card listed twice is two copies in different printings: give each its own bullet and count "
    "both in the total."
)


UNSURE_HEADER = (
    "The user attached a photo of one card to this message. The scanner is NOT sure which card it is. "
    "Its closest matches (the user did not review them):"
)
UNSURE_RULE = (
    "None of these is the answer yet: never say the photo IS one of them, and don't price, grade or add one as theirs. "
    'Say what it looks like and that you\'re not certain ("This looks like a Lapras, but I\'m not certain which one"), '
    "use any clue they gave in this chat, then end with \"" + ASK_WHICH + "\" and call show_cards with all of these ids. "
    "If they named a store or event (7-Eleven, McDonald's) and no match above is that version: say it's usually a stamp on "
    "a regular card and you don't have the stamped version listed separately. Any price above is the regular version's."
)


def unsure_context(card_lines: str | None, earlier: list[str]) -> str | None:
    """Replaces the attached-card note. `card_lines`: the toolbox's card block (its header line is dropped)."""
    lines = (card_lines or "").partition("\n")[2].strip()
    if not lines:
        return None
    clues = [" ".join(text.replace('"', "'").split())[:120] for text in earlier[-MAX_CLUE_MESSAGES:]]
    said = "\nThey said just before: " + "; ".join(f'"{clue}"' for clue in clues) if clues else ""
    return f"{UNSURE_HEADER}\n{lines}{said}\n{UNSURE_RULE}"


def hedge_note(unsure_ids: list[str]) -> str:
    return (
        f"The scanner was not sure about: {', '.join(unsure_ids)}. Write \"looks like\" before the name of each of those. "
        "If you give a total that includes one, call it an estimate."
    )


def unsure_text(names: list[str]) -> str:
    """The reply when the model stated a match instead of asking which one it is."""
    distinct = list(dict.fromkeys(name for name in names if name))
    if len(distinct) != 1:
        return f"I'm not certain which card this is. {ASK_WHICH}"
    article = "an" if distinct[0][:1].casefold() in "aeiou" else "a"
    return f"This looks like {article} {distinct[0]}, but I'm not certain which one. {ASK_WHICH}"
