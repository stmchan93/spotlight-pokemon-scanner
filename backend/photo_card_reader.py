"""Reads every card in a chat photo with one Claude vision call. OFF by default.

PHOTO_AI_READER=off|sonnet|opus     (off)
PHOTO_AI_TIMEOUT_SECONDS            (12, also the most: the app gives up at 20 s, upload included)
PHOTO_AI_DAILY_CAP_USD              (1, everyone together, UTC day)
PHOTO_AI_USER_DAILY_LIMIT           (3 photos per user, UTC day)
A photo is read when it is attached but counts for its owner only when it is sent with a
question (mark_sent). Attaching has its own, looser limit (attach_limit_for).
While the Ekalight Pro paywall applies: PRO_FREE_PHOTOS_PER_DAY (1) for free users,
PRO_PHOTOS_PER_MONTH (50) for Pro, who spend from PHOTO_AI_PRO_DAILY_CAP_USD (5), not the shared cap.
PHOTO_AI_EFFORT=low|medium|high|xhigh|max  (low)

One streaming request, never retried. Cards are parsed as they finish, so the ones
already read survive the time limit. With no usable card the caller uses the OpenCV
finder (photo_card_detector.py); after a cut-off read it adds that finder's boxes for
the cards that are missing (missed_boxes).

PRIVACY: never log or store the photo, the request, the names read, or the key.
Errors carry a type and a status code only.
"""

from __future__ import annotations

import base64
import copy
import io
import json
import math
import os
import re
import sqlite3
import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from time import monotonic
from typing import Any, Callable, Mapping

import numpy as np

import pro_entitlements
from anthropic_adapter import anthropic_api_key
from catalog_tools import connect
from photo_printing import parse_finish

MODELS = {"sonnet": "claude-sonnet-5-6", "opus": "claude-opus-5-6"}
# USD per million tokens, (input, output). Checked against the docs 2026-12-25.
PRICES = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-sonnet-5-6": (2.0, 10.0),
    "claude-opus-5-6": (4.0, 20.0),
}
EFFORTS = ("low", "medium", "high", "xhigh", "max")
MAX_TIMEOUT_SECONDS = 12.0
# Time for the reader to close the stream and add up the cost after the limit.
FINISH_GRACE_SECONDS = 0.25
MAX_CARDS = 30
# A photo is sent soon after it is read; an older limit says nothing about it.
LIMIT_NOTE_MINUTES = 30
# Photos a day someone may attach, sent or not: this many times their daily reads, at least MIN.
ATTACH_MULTIPLE = 3
MIN_ATTACH_LIMIT = 6
# The same photo attached again within this time is not read (or paid for) twice.
REUSE_SECONDS = 30 * 60
REUSE_MAX_PHOTOS = 200
MIN_BOX_PX = 8

# High-resolution tier limits (Claude 4.7 and later). Larger images are shrunk by the
# API, which would shift the box coordinates, so we shrink them to the same size first.
MAX_EDGE = 2576
MAX_IMAGE_TOKENS = 4784
MAX_OUTPUT_TOKENS = 8000  # thinking counts toward this too
# For the amount reserved before the call; the real usage replaces it.
PROMPT_TOKENS_GUESS = 1500
OUTPUT_TOKENS_GUESS = 3000
CHARS_PER_TOKEN_LOW = 2.0  # a cut-off answer has no final count: assume short tokens

_TURNS = {"up": 0, "right": 1, "down": 2, "left": 3}


def _nullable(schema: dict[str, Any], description: str) -> dict[str, Any]:
    return {"anyOf": [schema, {"type": "null"}], "description": description}


# Nearly all the waiting time is output, so one card is as few tokens as is safe. Every key
# stays required: the docs warn that an optional one may be skipped even when it has a value.
_CARD_PROPERTIES: dict[str, Any] = {
    "name": _nullable(
        {"type": "string"},
        "Name as printed on the card. When that is not English, add the official English name: リザードン | Charizard",
    ),
    "number": _nullable({"type": "string"}, "Collector number as printed, e.g. 063/193 or OP05-074"),
    "lang": _nullable({"type": "string", "enum": ["en", "ja", "other"]}, "Language of the card"),
    "top": _nullable(
        {"type": "string", "enum": list(_TURNS)}, "Side of the photo the card's top edge faces; up = upright"
    ),
    "box": {"type": "array", "items": {"type": "integer"}, "description": "[x0, y0, x1, y1] in pixels"},
    "finish": _nullable(
        {"type": "string"}, "reverse, holo, regular, 1st, or stamp: which one. ? after it when not certain"
    ),
    "sure": {"type": "integer", "description": "0 to 100, that name and number are right"},
}
RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "cards": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": _CARD_PROPERTIES,
                "required": list(_CARD_PROPERTIES),
                "additionalProperties": False,
            },
        }
    },
    "required": ["cards"],
    "additionalProperties": False,
}


def reader_prompt(width: int, height: int) -> str:
    # Pixels, not 0..1: the docs say Claude does poorly with normalized coordinates.
    return (
        "List every trading card in this photo. It may be a phone screenshot, a marketplace "
        "listing, a binder page or a pile of cards.\n"
        "- List each separate physical card once, including sideways, upside-down, small and partly "
        "hidden ones. Two copies of a card are two entries.\n"
        "- A card's artwork window, a grading label or a button on the screen is part of something "
        "else, never a card of its own.\n"
        "- Do not list a card that is only named in text, such as a listing title or description, or one "
        "lying face down with only its back showing.\n"
        "- Copy the name and collector number as printed. Give null for anything you cannot read. "
        "Never guess, and never work a number out from memory.\n"
        "- The collector number is usually in a bottom corner. An old Japanese card may have only a "
        "Pokédex number: copy that with its No., as in No.013.\n"
        "- top is the side of the photo the card's top edge faces: up for an upright card, down for an "
        "upside-down one, left or right for one lying on its side. Null if you cannot tell.\n"
        "- finish is the printing you can see. reverse: the foil pattern is outside the picture box. holo: "
        "the picture, or all of a full-art card, is foil. regular: no foil. 1st: a 1st Edition stamp. stamp: any "
        "other stamp added on the card, with a few words for which, as in stamp: Pokemon Center, stamp: "
        "Prerelease or stamp: set logo. A stamp comes before the foil. The usual set symbol, rarity mark and "
        "regulation letter are not stamps. Say only what shows on this card in this photo, never what the card "
        "usually is. Null if you cannot tell. Add ? if you see it but are not certain, as in reverse?\n"
        f"- The image is {width}x{height} pixels. Give each box as the card's outer edge in pixel "
        "coordinates, [x0, y0, x1, y1], top left then bottom right.\n"
        f"- With more than {MAX_CARDS} cards, list the {MAX_CARDS} easiest to read.\n"
        "- If there are no cards, return an empty list.\n"
        "- Write compact JSON, with no spaces or line breaks between values."
    )


# --- settings ----------------------------------------------------------------------


@dataclass(frozen=True)
class ReaderSettings:
    model: str | None  # None = off
    timeout_seconds: float = MAX_TIMEOUT_SECONDS
    daily_cap_usd: float = 1.0
    user_daily_limit: int = 3
    effort: str = "low"
    pro_monthly_limit: int = 50
    pro_daily_cap_usd: float = 5.0

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> "ReaderSettings":
        env = os.environ if environ is None else environ

        def number(name: str, default: float) -> float:
            try:
                value = float(str(env.get(name) or "").strip() or default)
            except ValueError:
                return default
            return value if math.isfinite(value) else default

        effort = str(env.get("PHOTO_AI_EFFORT") or "").strip().lower()
        return cls(
            model=MODELS.get(str(env.get("PHOTO_AI_READER") or "").strip().lower()),
            timeout_seconds=min(MAX_TIMEOUT_SECONDS, max(1.0, number("PHOTO_AI_TIMEOUT_SECONDS", MAX_TIMEOUT_SECONDS))),
            daily_cap_usd=number("PHOTO_AI_DAILY_CAP_USD", 1.0),
            user_daily_limit=int(number("PHOTO_AI_USER_DAILY_LIMIT", 3)),
            effort=effort if effort in EFFORTS else "low",
            pro_monthly_limit=int(number("PRO_PHOTOS_PER_MONTH", 50)),
            pro_daily_cap_usd=number("PHOTO_AI_PRO_DAILY_CAP_USD", 5.0),
        )


# --- image size and cost -------------------------------------------------------------


def image_tokens(width: int, height: int) -> int:
    return math.ceil(width / 28) * math.ceil(height / 28)


def fitted_size(width: int, height: int) -> tuple[int, int]:
    """The size the API would shrink this image to (the docs' reference algorithm)."""

    def fits(w: int, h: int) -> bool:
        return (
            math.ceil(w / 28) * 28 <= MAX_EDGE
            and math.ceil(h / 28) * 28 <= MAX_EDGE
            and image_tokens(w, h) <= MAX_IMAGE_TOKENS
        )

    if fits(width, height):
        return width, height
    if height > width:
        fitted_h, fitted_w = fitted_size(height, width)
        return fitted_w, fitted_h
    low, high = 1, width
    while low + 1 < high:
        middle = (low + high) // 2
        if fits(middle, max(round(middle * height / width), 1)):
            low = middle
        else:
            high = middle
    return low, max(round(low * height / width), 1)


def cost_usd(model: str, input_tokens: float, output_tokens: float) -> float:
    price_in, price_out = PRICES[model]
    return (input_tokens * price_in + output_tokens * price_out) / 1_000_000


def estimate_usd(model: str, width: int, height: int) -> float:
    return cost_usd(model, image_tokens(*fitted_size(width, height)) + PROMPT_TOKENS_GUESS, OUTPUT_TOKENS_GUESS)


def worst_case_usd(model: str, width: int, height: int) -> float:
    tokens = image_tokens(*fitted_size(width, height)) + 2 * PROMPT_TOKENS_GUESS
    return cost_usd(model, tokens, MAX_OUTPUT_TOKENS)


# --- the ledger (assistant_photo_reads in schema.sql) -------------------------------------


@dataclass(frozen=True)
class Reservation:
    day: str
    model: str
    owner_user_id: str
    usd: float
    photo_hash: str | None = None


def _user_limit(settings: ReaderSettings, tier: str | None) -> int:
    """Photos a day for someone who isn't Pro."""
    if tier != "free":
        return settings.user_daily_limit
    return min(settings.user_daily_limit, pro_entitlements.free_limits()["photosPerDay"])


def attach_limit_for(settings: ReaderSettings, tier: str | None) -> int:
    reads = settings.pro_monthly_limit if tier == "pro" else ATTACH_MULTIPLE * _user_limit(settings, tier)
    return max(MIN_ATTACH_LIMIT, reads)


def reserve(
    database_path: Path | str, owner_user_id: str, settings: ReaderSettings, usd: float, *,
    now: datetime | None = None, photo_hash: str | None = None,
) -> tuple[Reservation | None, str | None]:
    """Count the estimated cost before the call is made, or (None, why not). With a
    ``photo_hash`` the photo itself counts later, when it is sent (mark_sent).
    BEGIN IMMEDIATE: of two requests at once, the second sees the first one's money."""
    day = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%d")
    connection = None
    try:
        # Short lock wait: this time comes out of the reader's.
        connection = connect(database_path, timeout_seconds=1.0)
        tier = pro_entitlements.tier(connection, owner_user_id)
        pro_owners = pro_entitlements.pro_owner_ids(connection)
        if not pro_entitlements.paywall_enabled(connection):
            pro_owners &= pro_entitlements.paywall_testers(connection)
        connection.execute("BEGIN IMMEDIATE")
        calls, spent, pro_spent = 0, 0.0, 0.0
        for row_owner, row_calls, row_usd in connection.execute(
            "SELECT owner_user_id, SUM(calls), SUM(usd) FROM assistant_photo_reads WHERE day = ? GROUP BY owner_user_id",
            (day,),
        ):
            calls = int(row_calls or 0) if row_owner == owner_user_id else calls
            if row_owner in pro_owners:
                pro_spent += float(row_usd or 0)
            else:
                spent += float(row_usd or 0)
        if tier == "pro":
            month_calls = connection.execute(
                "SELECT COALESCE(SUM(calls), 0) FROM assistant_photo_reads WHERE owner_user_id = ? AND day >= ? AND day <= ?",
                (owner_user_id, f"{day[:7]}-01", day),
            ).fetchone()[0]
            refused = (
                "month_limit" if month_calls >= settings.pro_monthly_limit
                else "daily_cap" if pro_spent + usd > settings.pro_daily_cap_usd else None
            )
        else:
            user_limit = _user_limit(settings, tier)
            refused = (
                "user_limit" if calls >= user_limit
                else "daily_cap" if spent + usd > settings.daily_cap_usd else None
            )
        if refused is None and photo_hash is not None:
            attached = connection.execute(
                "SELECT COUNT(*) FROM assistant_photo_attachments WHERE owner_user_id = ? AND day = ? AND photo_hash != ?",
                (owner_user_id, day, photo_hash),
            ).fetchone()[0]
            if attached >= attach_limit_for(settings, tier):
                refused = "attach_limit"
        if refused:
            connection.execute(
                "INSERT OR REPLACE INTO assistant_photo_limits (owner_user_id, reason, created_at) VALUES (?, ?, ?)",
                (owner_user_id, refused, (now or datetime.now(timezone.utc)).isoformat()),
            )
            connection.commit()
            return None, refused
        connection.execute("DELETE FROM assistant_photo_limits WHERE owner_user_id = ?", (owner_user_id,))
        connection.execute(
            "INSERT INTO assistant_photo_reads (day, model, owner_user_id, calls, usd) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (day, model, owner_user_id) DO UPDATE SET calls = calls + excluded.calls, usd = usd + excluded.usd",
            (day, settings.model, owner_user_id, 0 if photo_hash else 1, usd),
        )
        if photo_hash is not None:
            moment = now or datetime.now(timezone.utc)
            connection.execute(
                "DELETE FROM assistant_photo_attachments WHERE day < ?",
                ((moment - timedelta(days=2)).strftime("%Y-%m-%d"),),
            )
            connection.execute(
                "INSERT OR REPLACE INTO assistant_photo_attachments "
                "(owner_user_id, photo_hash, day, model, card_count, attached_at, sent_at) VALUES (?, ?, ?, ?, 0, ?, NULL)",
                (owner_user_id, photo_hash, day, settings.model, moment.isoformat()),
            )
        connection.commit()
        return Reservation(day, str(settings.model), owner_user_id, usd, photo_hash), None
    except sqlite3.Error:
        return None, "ledger_unavailable"  # never spend what can't be counted
    finally:
        if connection is not None:
            connection.close()  # rolls back an open transaction


def settle(
    database_path: Path | str, reservation: Reservation, usd: float, *, count: bool = True, card_count: int = 0
) -> bool:
    """Replace the reserved estimate with the real cost. `count` False gives the call back
    too (the API turned it down). ``card_count``: cards a finished read found; 0 never counts
    against the user. An UPDATE only: a deleted account gets no new row."""
    connection = None
    try:
        connection = connect(database_path, timeout_seconds=15.0)
        connection.execute(
            "UPDATE assistant_photo_reads SET usd = MAX(0, usd + ?), calls = MAX(0, calls - ?) "
            "WHERE day = ? AND model = ? AND owner_user_id = ?",
            (
                usd - reservation.usd, 0 if count or reservation.photo_hash else 1,
                reservation.day, reservation.model, reservation.owner_user_id,
            ),
        )
        if reservation.photo_hash is not None:
            connection.execute(
                "UPDATE assistant_photo_attachments SET card_count = ? WHERE owner_user_id = ? AND photo_hash = ?",
                (card_count if count else 0, reservation.owner_user_id, reservation.photo_hash),
            )
        connection.commit()
        return True
    except sqlite3.Error:
        return False  # the estimate stays counted
    finally:
        if connection is not None:
            connection.close()


def reattached(
    database_path: Path | str, owner_user_id: str, photo_hash: str, *, now: datetime | None = None
) -> bool:
    """The same photo attached again: it is the one in the composer now. False when it has no row."""
    connection = None
    try:
        connection = connect(database_path, timeout_seconds=1.0)
        found = connection.execute(
            "UPDATE assistant_photo_attachments SET attached_at = ? WHERE owner_user_id = ? AND photo_hash = ?",
            ((now or datetime.now(timezone.utc)).isoformat(), owner_user_id, photo_hash),
        ).rowcount
        if found:
            connection.execute("DELETE FROM assistant_photo_limits WHERE owner_user_id = ?", (owner_user_id,))
        connection.commit()
        return bool(found)
    except sqlite3.Error:
        return False
    finally:
        if connection is not None:
            connection.close()


def mark_sent(connection: sqlite3.Connection, owner_user_id: str, *, now: datetime | None = None) -> bool:
    """Count the photo that was just sent with a question; True when it used one of the user's
    reads. The app holds one photo at a time, so it is the last one attached. Nothing counts
    when that one was turned down by a limit, found no card, or was already counted."""
    now = now or datetime.now(timezone.utc)
    if connection.execute(
        "SELECT 1 FROM assistant_photo_limits WHERE owner_user_id = ?", (owner_user_id,)
    ).fetchone():
        return False
    row = connection.execute(
        "SELECT photo_hash, day, model, card_count, sent_at FROM assistant_photo_attachments "
        "WHERE owner_user_id = ? AND attached_at >= ? ORDER BY attached_at DESC LIMIT 1",
        (owner_user_id, (now - timedelta(days=1)).isoformat()),
    ).fetchone()
    if row is None or not row[3] or row[4] is not None:
        return False
    marked = connection.execute(
        "UPDATE assistant_photo_attachments SET sent_at = ? WHERE owner_user_id = ? AND photo_hash = ? AND sent_at IS NULL",
        (now.isoformat(), owner_user_id, row[0]),
    ).rowcount
    if marked:
        connection.execute(
            "UPDATE assistant_photo_reads SET calls = calls + 1 WHERE day = ? AND model = ? AND owner_user_id = ?",
            (row[1], row[2], owner_user_id),
        )
    connection.commit()
    return bool(marked)


def usd_today(database_path: Path | str, *, now: datetime | None = None) -> float | None:
    connection = None
    try:
        connection = connect(database_path, timeout_seconds=1.0)
        return round(float(connection.execute(
            "SELECT COALESCE(SUM(usd), 0) FROM assistant_photo_reads WHERE day = ?",
            ((now or datetime.now(timezone.utc)).strftime("%Y-%m-%d"),),
        ).fetchone()[0]), 6)
    except sqlite3.Error:
        return None
    finally:
        if connection is not None:
            connection.close()


def limit_message(connection: sqlite3.Connection, owner_user_id: str, *, now: datetime | None = None) -> str | None:
    """What to tell someone whose photo just now went past a limit; None when it didn't."""
    now = now or datetime.now(timezone.utc)
    try:
        row = connection.execute(
            "SELECT reason FROM assistant_photo_limits WHERE owner_user_id = ? AND created_at >= ?",
            (owner_user_id, (now - timedelta(minutes=LIMIT_NOTE_MINUTES)).isoformat()),
        ).fetchone()
    except sqlite3.Error:
        return None
    if row is None:
        return None
    settings = ReaderSettings.from_env()
    if row[0] == "attach_limit":
        return (
            "**You've added a lot of photos today**, so this one got a simpler check and cards may be missing or wrong."
        )
    if row[0] == "month_limit":
        return (
            f"**You've used your {settings.pro_monthly_limit} detailed photo reads for this month.** This photo got a "
            "simpler check, so cards may be missing or wrong. They reset on the 1st."
        )
    if row[0] == "user_limit":
        limit = _user_limit(settings, pro_entitlements.tier(connection, owner_user_id))
        what = f"You've used your {limit} detailed photo {'read' if limit == 1 else 'reads'} for today"
    else:
        what = "Ekalight has reached today's limit for detailed photo reads"
    hours = 24 - now.astimezone(timezone.utc).hour
    return (
        f"**{what}.** This photo got a simpler check, so cards may be missing or wrong. "
        f"The limit resets in about {hours} {'hour' if hours == 1 else 'hours'}."
    )


# --- the answer ----------------------------------------------------------------------------


class CardStream:
    """Finished objects of the "cards" list, taken from the JSON text as it arrives."""

    def __init__(self) -> None:
        self._text = ""
        self._started = False
        self._decoder = json.JSONDecoder()

    def feed(self, text: str) -> list[Any]:
        self._text += text
        if not self._started:
            start = re.search(r'"cards"\s*:\s*\[', self._text)
            if start is None:
                return []
            self._started = True
            self._text = self._text[start.end():]
        out = []
        while True:
            rest = self._text.lstrip(" \t\r\n,")
            if not rest or rest[0] == "]" or (rest[0] == "{" and "}" not in rest):
                return out
            try:
                item, end = self._decoder.raw_decode(rest)
            except ValueError:
                return out
            out.append(item)
            self._text = rest[end:]


def _text(value: Any, limit: int) -> str | None:
    text = " ".join(value.split()) if isinstance(value, str) else ""
    return text[:limit] or None


# What a reader calls a card lying face down, e.g. "Pokémon (card back)" or "Trainer Deck A".
_CARD_BACK_NAME = re.compile(
    r"\bcard ?back\b|^pok[eé]mon(?: card| tcg| trading card game)?$|^(?:pok[eé]mon )?trainer deck(?: [ab])?$", re.IGNORECASE
)


def _names(value: Any) -> tuple[str | None, str | None]:
    """(printed name, English name when it is another one) of "リザードン | Charizard"."""
    printed, _, english = (value if isinstance(value, str) else "").replace("｜", "|").partition("|")
    name, other = _text(printed, 80), _text(english, 80)
    return name, None if other and name and other.casefold() == name.casefold() else other


def parse_card(item: Any, width: int, height: int) -> dict[str, Any] | None:
    """One card with its box in 0..1 of the image, or None for an unusable box or a card back."""
    box = item.get("box") if isinstance(item, dict) else None
    if not isinstance(box, list) or len(box) != 4:
        return None
    if not all(isinstance(value, (int, float)) and not isinstance(value, bool) for value in box):
        return None
    x0, x1 = (min(max(float(value), 0.0), width) for value in (box[0], box[2]))
    y0, y1 = (min(max(float(value), 0.0), height) for value in (box[1], box[3]))
    if x1 - x0 < MIN_BOX_PX or y1 - y0 < MIN_BOX_PX:
        return None
    name, english = _names(item.get("name"))
    if any(text and _CARD_BACK_NAME.search(text) for text in (name, english)):
        return None
    number = _text(item.get("number"), 24)
    sure = item.get("sure")
    finish, finish_unsure = parse_finish(item.get("finish"))
    return {
        "name": name,
        "english": english,
        "number": number if number and any(char.isdigit() for char in number) else None,
        "language": item.get("lang") if item.get("lang") in ("en", "ja", "other") else None,
        "top": item.get("top") if item.get("top") in _TURNS else None,
        "box": [round(x0 / width, 4), round(y0 / height, 4), round(x1 / width, 4), round(y1 / height, 4)],
        "finish": finish,
        "finishUnsure": finish_unsure,
        "confidence": min(1.0, max(0.0, sure / 100)) if isinstance(sure, (int, float)) else 0.0,
    }


# --- the call ------------------------------------------------------------------------------


def build_request(settings: ReaderSettings, jpeg: bytes, width: int, height: int) -> dict[str, Any]:
    return {
        "model": settings.model,
        "max_tokens": MAX_OUTPUT_TOKENS,
        # Thinking can't be turned off on these models; low effort keeps it short.
        "output_config": {
            "effort": settings.effort,
            "format": {"type": "json_schema", "schema": RESPONSE_SCHEMA},
        },
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": "image/jpeg",
                            "data": base64.b64encode(jpeg).decode("ascii"),
                        },
                    },
                    {"type": "text", "text": reader_prompt(width, height)},
                ],
            }
        ],
    }


def default_client() -> Any:
    import anthropic  # noqa: PLC0415 - slow import, only when the reader is on

    # One attempt: a retry could not finish inside the limit and might be billed twice.
    return anthropic.Anthropic(api_key=anthropic_api_key(), max_retries=0)


@dataclass
class ReadResult:
    """outcome: ok, partial (cut off, finished cards kept), timeout (none finished), error."""

    outcome: str
    usd: float
    cards: list[dict[str, Any]] = field(default_factory=list)
    exact_cost: bool = False
    seconds: float = 0.0
    error: str | None = None
    rejected: bool = False  # turned down before any work, so not billed


class RecentReads:
    """Finished reads by (owner, photo hash), in memory only: what a photo shows is never stored."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._reads: dict[tuple[str, str], tuple[float, list[dict[str, Any]]]] = {}

    def add(self, owner_user_id: str, photo_hash: str, cards: list[dict[str, Any]]) -> None:
        with self._lock:
            self._reads.pop((owner_user_id, photo_hash), None)
            self._reads[(owner_user_id, photo_hash)] = (monotonic(), copy.deepcopy(cards))
            while len(self._reads) > REUSE_MAX_PHOTOS:
                self._reads.pop(next(iter(self._reads)))

    def get(self, owner_user_id: str, photo_hash: str) -> list[dict[str, Any]] | None:
        with self._lock:
            read_at, cards = self._reads.get((owner_user_id, photo_hash), (0.0, None))
            if cards is None or monotonic() - read_at > REUSE_SECONDS:
                self._reads.pop((owner_user_id, photo_hash), None)
                return None
            return copy.deepcopy(cards)


class ReusedRead:
    """A RecentReads hit in PhotoRead's shape: free and already finished."""

    def __init__(self, cards: list[dict[str, Any]]) -> None:
        self._cards = cards

    def result(self) -> ReadResult:
        return ReadResult("ok", 0.0, self._cards, exact_cost=True)


class PhotoRead:
    """One call in its own thread. The request thread waits at most until the deadline
    and takes the cards finished by then; a stuck connection can't hold it up."""

    def __init__(
        self,
        rgb: np.ndarray,
        settings: ReaderSettings,
        *,
        deadline: float,
        client_factory: Callable[[], Any] = default_client,
        on_finish: Callable[[ReadResult], None] | None = None,
        on_card: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        assert settings.model is not None
        self._rgb = rgb
        self._settings = settings
        self._deadline = deadline
        self._client_factory = client_factory
        self._on_finish = on_finish
        self._on_card = on_card  # called in this read's thread as each card arrives; must not wait
        self._started = monotonic()
        self._lock = threading.Lock()
        self._cards: list[dict[str, Any]] = []
        self._result: ReadResult | None = None
        self._done = threading.Event()
        self.reserved_usd = estimate_usd(settings.model, rgb.shape[1], rgb.shape[0])

    def start(self) -> "PhotoRead":
        threading.Thread(target=self._run, name="photo-ai-read", daemon=True).start()
        return self

    def result(self) -> ReadResult:
        self._done.wait(max(0.0, self._deadline + FINISH_GRACE_SECONDS - monotonic()))
        with self._lock:
            if self._result is not None:
                return self._result
            cards = list(self._cards)
        return ReadResult(
            "partial" if cards else "timeout", self.reserved_usd, cards, seconds=round(monotonic() - self._started, 2)
        )

    def _run(self) -> None:
        try:
            result = self._read()
        except BaseException as error:  # noqa: BLE001 - the waiting request must always hear back
            result = ReadResult("error", self.reserved_usd, error=type(error).__name__)
        result.seconds = round(monotonic() - self._started, 2)
        with self._lock:
            self._result = result
        self._done.set()
        self._rgb = None  # type: ignore[assignment] - free the photo while the ledger waits
        if self._on_finish is not None:
            self._on_finish(result)

    def _read(self) -> ReadResult:
        from PIL import Image  # noqa: PLC0415

        model = str(self._settings.model)
        try:
            height, width = self._rgb.shape[:2]
            sent_width, sent_height = fitted_size(width, height)
            image = Image.fromarray(self._rgb)
            if (sent_width, sent_height) != (width, height):
                image = image.resize((sent_width, sent_height), Image.LANCZOS)
            buffer = io.BytesIO()
            image.save(buffer, format="JPEG", quality=92)
            request = build_request(self._settings, buffer.getvalue(), sent_width, sent_height)
            client = self._client_factory()
        except Exception as error:  # noqa: BLE001 - nothing was sent
            return ReadResult("error", 0.0, exact_cost=True, error=type(error).__name__, rejected=True)

        remaining = self._deadline - monotonic()
        if remaining <= 0:
            return ReadResult("timeout", 0.0, exact_cost=True, rejected=True)
        stream_cards = CardStream()
        tokens_in: int | None = None
        tokens_out: int | None = None
        characters = 0
        stop_reason: str | None = None
        failure: Exception | None = None
        timed_out = False
        try:
            with client.messages.stream(**request, timeout=remaining) as stream:
                for event in stream:
                    if event.type == "message_start":
                        usage = event.message.usage
                        tokens_in = sum(
                            int(getattr(usage, key, None) or 0)
                            for key in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
                        )
                    elif event.type == "content_block_delta" and event.delta.type == "text_delta":
                        characters += len(event.delta.text)
                        for item in stream_cards.feed(event.delta.text):
                            card = parse_card(item, sent_width, sent_height)
                            if card is not None:
                                with self._lock:
                                    self._cards.append(card)
                                if self._on_card is not None:
                                    self._on_card(card)
                    elif event.type == "message_delta":
                        stop_reason = event.delta.stop_reason
                        tokens_out = int(event.usage.output_tokens or 0)
                    if stop_reason is None and monotonic() >= self._deadline:
                        timed_out = True
                        break
        except Exception as error:  # noqa: BLE001 - typed below without importing the SDK
            failure = error

        if tokens_in is not None and tokens_out is not None:
            usd, exact_cost = cost_usd(model, tokens_in, tokens_out), True
        else:
            seen = cost_usd(model, tokens_in or 0, characters / CHARS_PER_TOKEN_LOW)
            usd, exact_cost = max(self.reserved_usd, seen), False
        with self._lock:
            cards = list(self._cards)
        if stop_reason == "end_turn":
            return ReadResult("ok", usd, cards, exact_cost)
        if stop_reason not in (None, "max_tokens"):
            # refusal, schema_enforcement_failed: the docs say to discard the answer.
            with self._lock:
                self._cards.clear()
            return ReadResult("error", usd, [], exact_cost, error=str(stop_reason))
        error_name = None
        if failure is not None:
            status = getattr(failure, "status_code", None)
            error_name = type(failure).__name__ + (f":{status}" if status else "")
            if status and tokens_in is None:
                return ReadResult("error", 0.0, [], True, error=error_name, rejected=True)
            timed_out = "Timeout" in error_name
        elif stop_reason == "max_tokens":
            error_name = "max_tokens"
        elif not timed_out:
            error_name = "stream_ended_early"
        if cards:
            return ReadResult("partial", usd, cards, exact_cost, error=error_name)
        return ReadResult("timeout" if timed_out else "error", usd, [], exact_cost, error=error_name)


# --- crops -----------------------------------------------------------------------------------


def box_quad(box: list[float], width: int, height: int, margin: float) -> np.ndarray:
    x0, y0, x1, y1 = box[0] * width, box[1] * height, box[2] * width, box[3] * height
    pad_x, pad_y = (x1 - x0) * margin, (y1 - y0) * margin
    x0, y0 = max(x0 - pad_x, 0), max(y0 - pad_y, 0)
    x1, y1 = min(x1 + pad_x, width - 1), min(y1 + pad_y, height - 1)
    return np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dtype=np.float32)


def cut(rgb: np.ndarray, quad: np.ndarray, turns: int) -> np.ndarray:
    """630x880; turns = how many quarter turns the card's top edge is along tl, tr, br, bl."""
    import cv2  # noqa: PLC0415

    target = np.array([[0, 0], [629, 0], [629, 879], [0, 879]], dtype=np.float32)
    source = np.roll(quad, -turns, axis=0)
    return cv2.warpPerspective(rgb, cv2.getPerspectiveTransform(source, target), (630, 880))


def card_turns(card: dict[str, Any], width: int, height: int) -> tuple[int, ...]:
    """One turn when the reader said which way is up, else both that fit the box's shape."""
    box = card["box"]
    aspect = (box[2] - box[0]) * width / max((box[3] - box[1]) * height, 1e-6)
    turn = _TURNS.get(card.get("top") or "")
    # An "upright" card in a clearly landscape box (or the reverse) is a misread.
    if turn is not None and not (aspect > 1.18 and turn in (0, 2)) and not (aspect < 0.85 and turn in (1, 3)):
        return (turn,)
    return (0, 2) if aspect <= 1.0 else (1, 3)


def card_width_px(card: dict[str, Any], width: int, height: int) -> int:
    box = card["box"]
    return round(min((box[2] - box[0]) * width, (box[3] - box[1]) * height))


def pick_cards(cards: list[dict[str, Any]], width: int, height: int) -> list[dict[str, Any]]:
    """At most MAX_CARDS, the most readable ones, in reading order."""
    ranked = sorted(
        cards,
        key=lambda card: (bool(card["name"] or card.get("english")), card["confidence"], card_width_px(card, width, height)),
        reverse=True,
    )[:MAX_CARDS]
    return [ranked[index] for index in reading_order([card["box"] for card in ranked])]


def reading_order(boxes: list[list[float]]) -> list[int]:
    """Indexes of the boxes, top to bottom, then left to right."""
    if not boxes:
        return []
    row = float(np.median([box[3] - box[1] for box in boxes])) * 0.5
    return sorted(range(len(boxes)), key=lambda i: (round((boxes[i][1] + boxes[i][3]) / 2 / row), boxes[i][0]))


# --- a read that was cut off -------------------------------------------------------------------

# Share of the smaller box. Neighbours in a binder touch a little; more is the same card.
MAX_OVERLAP = 0.25
# Both sides against the median AI box: an artwork window is about half as tall as its card.
SIZE_RANGE = (0.7, 1.4)


def _overlap(a: list[float], b: list[float]) -> float:
    shared = max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    smaller = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return shared / smaller if smaller > 0 else 1.0


def missed_boxes(
    read: list[list[float]], found: list[tuple[list[float], bool]], width: int, height: int
) -> list[int]:
    """Which of the OpenCV finder's (box, inferred) can be cards the reader had no time for:
    card-sized, on none of its boxes, at most MAX_CARDS in all. Seen edges come before
    cells guessed from the grid, and those below the last card read before the rest, in its columns first."""

    def sides(box: list[float]) -> list[float]:
        return sorted(((box[2] - box[0]) * width, (box[3] - box[1]) * height))

    if not read:
        return []
    usual = np.median([sides(box) for box in read], axis=0)
    # Cards are read from the top down, so the missing ones are level with the lowest or below it.
    lowest = max(box[1] for box in read)
    left, right = min(box[0] for box in read), max(box[2] for box in read)

    def rank(index: int) -> tuple[bool, bool, bool]:
        box, inferred = found[index]
        return inferred, (box[1] + box[3]) / 2 < lowest, not left < (box[0] + box[2]) / 2 < right

    taken, picked = list(read), []
    for index in sorted(range(len(found)), key=rank):
        box = found[index][0]
        if len(taken) >= MAX_CARDS:
            break
        if not all(SIZE_RANGE[0] <= side / typical <= SIZE_RANGE[1] for side, typical in zip(sides(box), usual)):
            continue
        if any(_overlap(box, other) > MAX_OVERLAP for other in taken):
            continue
        taken.append(box)
        picked.append(index)
    return sorted(picked)
