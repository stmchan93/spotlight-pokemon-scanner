"""Bulk writes by chat (owner 2026-12-07): adds just happen, removals ask once in text.

- `add_to_collection` / `add_to_watchlist` take every card the user meant in ONE call and
  write them server-side in the turn: one compact `add_batch` action (state done) with a
  single Undo for the whole batch. No Confirm cards.
- `remove_from_collection` / `remove_from_watchlist` write nothing. They store ONE pending
  removal for the thread (owner-scoped, short-lived) and the reply asks in plain text:
  "Are you sure you want to remove these 12 cards from your Collection? Type okay to
  continue." The next message runs it when it is a confirmation ("okay", "yes do it",
  "confirm all"); any other message cancels it. The batch lives server-side, so the model
  never has to remember card ids.

Only for apps that send the `bulk_actions` capability. Older builds keep the proposal flow
(one Confirm card per card; the tools fall back to it), because they can't render a batch.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

BULK_CAPABILITY = "bulk_actions"

ADD_COLLECTION_TOOL = "add_to_collection"
ADD_WATCHLIST_TOOL = "add_to_watchlist"
REMOVE_COLLECTION_TOOL = "remove_from_collection"
REMOVE_WATCHLIST_TOOL = "remove_from_watchlist"
ADD_TOOLS = (ADD_COLLECTION_TOOL, ADD_WATCHLIST_TOOL)
REMOVE_TOOLS = (REMOVE_COLLECTION_TOOL, REMOVE_WATCHLIST_TOOL)
BULK_TOOLS = (*ADD_TOOLS, *REMOVE_TOOLS)

# One call writes at most this many cards; a longer list goes as several calls in one round.
MAX_BULK_CARDS = 50
PENDING_TTL = timedelta(minutes=10)
TARGET_NAMES = {"collection": "Collection", "watchlist": "Watchlist"}

ADD_BATCH = "add_batch"
# Context for the turn after an ask the user didn't confirm: the batch was dropped.
CANCELLED_NOTE = (
    "Your last answer asked the user to confirm removing cards. This message is not a yes, so nothing was removed "
    "and that removal is cancelled. If the message declines it, say nothing was removed; otherwise just answer it."
)
# The follow-up chip under a removal ask: one tap confirms.
CONFIRM_SUGGESTION = "Okay"
REMOVE_BATCH = "remove_batch"

PENDING_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS assistant_pending_removals (
    owner_user_id TEXT NOT NULL, thread_id TEXT NOT NULL, payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, thread_id)
);
"""

_ADD_CARD_SCHEMA = {
    "type": "object",
    "properties": {
        "card_id": {"type": "string"},
        "quantity": {"type": ["integer", "null"], "description": "Copies ('add 2' -> 2); null = 1."},
        "condition": {"type": ["string", "null"], "description": "NM, LP, MP, HP or DMG as the user named it; null = NM."},
        "variant_name": {"type": ["string", "null"], "description": "Printing the user named, e.g. 'Reverse Holofoil'."},
        "grader": {"type": ["string", "null"]},
        "grade": {"type": ["string", "null"]},
    },
    "required": ["card_id"],
    "additionalProperties": False,
}
_WATCH_CARD_SCHEMA = {
    "type": "object",
    "properties": {
        "card_id": {"type": "string"},
        "variant": {"type": ["string", "null"], "description": "Printing to watch; null = the card's main printing."},
        "target_price_usd": {"type": ["number", "null"], "description": "Alert price the user named ('under $40')."},
    },
    "required": ["card_id"],
    "additionalProperties": False,
}

# Non-strict (strict tools share one grammar with a hard size cap); the server validates every value.
BULK_TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": ADD_COLLECTION_TOOL,
        "description": (
            "Add cards to the user's collection: every card the user asked for in ONE call (\"add all of them\", "
            f"\"add these 3\"), up to {MAX_BULK_CARDS} per call (more: several calls in the same message). "
            "Pass the quantity, condition (raw) or grader + grade (slab) and printing the user named; unnamed = "
            "1 copy, Near Mint. Result added=true: it's saved (the app shows Undo); say it's added. "
            "Result proposed=true (older app): say it's ready to confirm. Never ask the user to confirm an add. "
            "Scan tray cards go through tray_propose_add instead. Never one call per card."
        ),
        "input_schema": {
            "type": "object",
            "properties": {"cards": {"type": "array", "items": {"anyOf": [{"type": "string"}, _ADD_CARD_SCHEMA]},
                                     "description": "A plain card_id string = 1 copy, Near Mint, main printing."}},
            "required": ["cards"],
            "additionalProperties": False,
        },
    },
    {
        "name": ADD_WATCHLIST_TOOL,
        "description": (
            "Add cards to the user's Watchlist (\"watch/track these\", \"add all of them to my Watchlist\"), "
            f"optionally with a price alert each: every card in ONE call, up to {MAX_BULK_CARDS} per call (more: "
            "several calls in the same message). Result added=true: it's saved (the app shows Undo); say it's added. "
            "Result proposed=true (older app): say it's ready to confirm. Never ask the user to confirm an add. "
            "Never one call per card."
        ),
        "input_schema": {
            "type": "object",
            "properties": {"cards": {"type": "array", "items": {"anyOf": [{"type": "string"}, _WATCH_CARD_SCHEMA]},
                                     "description": "A plain card_id string = watch its main printing, no alert."}},
            "required": ["cards"],
            "additionalProperties": False,
        },
    },
    {
        "name": REMOVE_COLLECTION_TOOL,
        "description": (
            "Remove holdings from the user's collection (holding_id from get_my_collection or get_card my_holdings): "
            f"every holding the user meant in ONE call, up to {MAX_BULK_CARDS}. quantity = copies to remove; null = "
            "all copies. Nothing is removed yet: the result's ask is the question to send the user, word for word "
            "(they reply okay to go ahead). Never say it's removed."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "holdings": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "holding_id": {"type": "string"},
                            "quantity": {"type": ["integer", "null"], "description": "Copies to remove; null = all."},
                        },
                        "required": ["holding_id"],
                        "additionalProperties": False,
                    },
                },
            },
            "required": ["holdings"],
            "additionalProperties": False,
        },
    },
    {
        "name": REMOVE_WATCHLIST_TOOL,
        "description": (
            "Remove cards from the user's Watchlist (card ids from get_my_watchlist): every card the user meant in "
            f"ONE call, up to {MAX_BULK_CARDS}. Nothing is removed yet: the result's ask is the question to send the "
            "user, word for word (they reply okay to go ahead). Never say it's removed."
        ),
        "input_schema": {
            "type": "object",
            "properties": {"card_ids": {"type": "array", "items": {"type": "string"}}},
            "required": ["card_ids"],
            "additionalProperties": False,
        },
    },
]

# --- confirming a pending removal --------------------------------------------------

# A confirmation is a short message made only of these words, with at least one yes-word.
_YES_WORDS = frozenset({
    "ok", "okay", "okey", "k", "kk", "yes", "yeah", "yep", "yup", "ya", "y", "sure", "confirm", "confirmed",
    "proceed", "continue", "correct", "absolutely", "definitely", "affirmative", "go", "remove", "delete",
})
_YES_PHRASES = re.compile(r"\b(?:do it|go ahead|go for it|sounds good|of course|that'?s right)\b")
_FILLER_WORDS = frozenset({
    "please", "pls", "plz", "do", "it", "ahead", "for", "them", "they", "those", "these", "the", "all", "of", "both",
    "everything", "every", "one", "cards", "card", "from", "my", "collection", "watchlist", "now", "just", "and",
    "sounds", "good", "course", "that's", "thats", "right", "i'm", "im", "am", "sure", "thanks", "thank", "you",
    "yes,",
})
_NEGATION = re.compile(r"\b(?:no|not|don'?t|do not|cancel|stop|wait|keep|never|nope|nah|hold|undo)\b|\?", re.IGNORECASE)
MAX_CONFIRM_WORDS = 10


def is_confirmation(text: str) -> bool:
    """A short yes ("okay", "yes do it", "confirm all", "yes remove them"); never a question or a no."""
    cleaned = " ".join(str(text or "").replace("\u2019", "'").lower().split())
    if not cleaned or _NEGATION.search(cleaned):
        return False
    words = [word for word in re.split(r"[\s,.!]+", cleaned) if word]
    if not words or len(words) > MAX_CONFIRM_WORDS:
        return False
    if not all(word in _YES_WORDS or word in _FILLER_WORDS or word.isdigit() for word in words):
        return False
    return any(word in _YES_WORDS for word in words) or bool(_YES_PHRASES.search(cleaned))


# --- wording -------------------------------------------------------------------------


def _count_words(count: int) -> str:
    return f"{count} card{'s' if count != 1 else ''}"


def batch_noun(names: list[str], count: int) -> str:
    """"29 Stunfisk" when every card shares a name, else "29 cards"."""
    distinct = {name.strip() for name in names if name and name.strip()}
    if len(distinct) == 1 and count > 1:
        return f"{count} {next(iter(distinct))}"
    return _count_words(count)


def removal_ask(pending: dict[str, Any]) -> str:
    groups = [(target, len(pending.get(target) or [])) for target in ("collection", "watchlist")]
    groups = [(target, count) for target, count in groups if count]
    if len(groups) == 2:
        (_, a), (_, b) = groups
        what = f"these {_count_words(a)} from your Collection and {_count_words(b)} from your Watchlist"
    else:
        target, count = groups[0]
        what = (
            f"this card from your {TARGET_NAMES[target]}" if count == 1
            else f"these {_count_words(count)} from your {TARGET_NAMES[target]}"
        )
    return f"Are you sure you want to remove {what}? Type okay to continue."


def removal_done_text(removed: dict[str, int]) -> str:
    parts = [f"{_count_words(count)} from your {TARGET_NAMES[target]}" for target, count in removed.items() if count]
    if not parts:
        return "Those cards were already gone, so nothing changed."
    return f"Removed {' and '.join(parts)}."


def batch_key(client_message_id: str, kind: str, payload: Any) -> str:
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:24]
    return f"assistant:{client_message_id}:{kind}:{digest}"


def action_id_for(key: str) -> str:
    return "act_" + hashlib.sha256(key.encode()).hexdigest()[:24]


# --- pending removals (one per thread) -------------------------------------------------


def _iso(moment: datetime) -> str:
    return moment.isoformat(timespec="seconds").replace("+00:00", "Z")


def ensure_schema(connection: sqlite3.Connection) -> None:
    connection.executescript(PENDING_SCHEMA_SQL)


def merge_pending(pending: dict[str, Any] | None, target: str, items: list[dict[str, Any]]) -> dict[str, Any]:
    """Several removal calls in one turn make ONE batch (same holding/card counted once)."""
    merged = dict(pending or {})
    existing = list(merged.get(target) or [])
    key = "holding_id" if target == "collection" else "card_id"
    seen = {str(item.get(key)) for item in existing}
    existing.extend(item for item in items if str(item.get(key)) not in seen)
    merged[target] = existing[: MAX_BULK_CARDS * 2]
    return merged


def save_pending(
    connection: sqlite3.Connection, owner_user_id: str, thread_id: str, pending: dict[str, Any],
    now: datetime | None = None,
) -> None:
    moment = now or datetime.now(timezone.utc)
    connection.execute(
        """
        INSERT INTO assistant_pending_removals (owner_user_id, thread_id, payload_json, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(owner_user_id, thread_id) DO UPDATE SET
            payload_json = excluded.payload_json, created_at = excluded.created_at, expires_at = excluded.expires_at
        """,
        (owner_user_id, thread_id, json.dumps(pending), _iso(moment), _iso(moment + PENDING_TTL)),
    )
    connection.commit()


def load_pending(
    connection: sqlite3.Connection, owner_user_id: str, thread_id: str, now: datetime | None = None
) -> dict[str, Any] | None:
    """This owner's live pending removal on this thread; an expired one is dropped."""
    row = connection.execute(
        "SELECT payload_json, expires_at FROM assistant_pending_removals WHERE owner_user_id = ? AND thread_id = ?",
        (owner_user_id, thread_id),
    ).fetchone()
    if row is None:
        return None
    try:
        expires = datetime.fromisoformat(str(row["expires_at"]).replace("Z", "+00:00"))
        payload = json.loads(row["payload_json"])
    except (TypeError, ValueError):
        expires, payload = None, None
    if expires is None or (now or datetime.now(timezone.utc)) >= expires or not isinstance(payload, dict):
        clear_pending(connection, owner_user_id, thread_id)
        return None
    return payload


def clear_pending(connection: sqlite3.Connection, owner_user_id: str, thread_id: str) -> None:
    connection.execute(
        "DELETE FROM assistant_pending_removals WHERE owner_user_id = ? AND thread_id = ?", (owner_user_id, thread_id)
    )
    connection.commit()


def execute_removal(service: Any, owner_user_id: str, pending: dict[str, Any]) -> tuple[dict[str, int], list[str]]:
    """Runs a confirmed batch. Idempotent: a holding goes down to the quantity it was meant to
    end at (never below), a watch row is deleted if still there. Caller holds the owner's
    request identity. Returns ({target: count removed}, card ids touched)."""
    conn = service.connection
    removed = {"collection": 0, "watchlist": 0}
    card_ids: list[str] = []
    for item in pending.get("collection") or []:
        row = conn.execute(
            "SELECT quantity FROM deck_entries WHERE id = ? AND owner_user_id = ? AND quantity > 0",
            (str(item.get("holding_id") or ""), owner_user_id),
        ).fetchone()
        if row is None:
            continue
        target = max(0, int(item.get("remaining_quantity") or 0))
        if int(row["quantity"] or 0) <= target:
            continue
        service.set_deck_entry_quantity({"deckEntryID": str(item["holding_id"]), "quantity": target})
        removed["collection"] += 1
        card_ids.append(str(item.get("card_id") or ""))
    for item in pending.get("watchlist") or []:
        cursor = conn.execute(
            "DELETE FROM card_favorites WHERE owner_user_id = ? AND card_id = ? AND COALESCE(variant_key, '') = ?",
            (owner_user_id, str(item.get("card_id") or ""), str(item.get("variant_key") or "")),
        )
        if cursor.rowcount:
            removed["watchlist"] += 1
            card_ids.append(str(item.get("card_id") or ""))
    conn.commit()
    return {target: count for target, count in removed.items() if count}, list(dict.fromkeys(filter(None, card_ids)))
