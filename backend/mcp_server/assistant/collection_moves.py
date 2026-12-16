"""Collection moves / creates / holding edits straight from chat (owner 2026-12-15).

No Confirm card ever. In prod, "Create a collection called extras" then "Move a card into
extras" ended with "I can't access your collection" (false). Now:

- move_to_collection(holding_ids, collection): the collection is matched by name (case and
  plural forgiving) or id. Found: the holdings move server-side in the turn and the reply
  carries one `move_holding` action per holding with state "done". Not found: nothing moves;
  the reply asks "You don't have an “extras” collection. Want me to create it and add
  Pikachu ex?" and ONE pending create+move is stored for the thread (bulk_actions'
  pending table, kind "create_move"). The user's next message decides: a yes creates the
  collection and moves the cards (no model call, not counted); a no drops it; anything
  else drops it and goes to the model.
- create_collection(name, holding_ids): created right away (an existing name is reused),
  then any holdings move into it.
- update_holding(holding_id, quantity, condition): written right away.

Writes go through CollectionWriteTools with the mcp_write_requests idempotency ledger keyed
by the turn's client_message_id, so a retried turn never writes twice. Only apps that send a
client_message_id-carrying capability (direct_add / bulk_actions) get direct writes; older
builds render every action as a Confirm card, so they keep the proposal flow.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from mcp_server.assistant import bulk_actions
from mcp_server.write_tools import CollectionWriteTools

MOVE_TOOL = "move_to_collection"
CREATE_TOOL = "create_collection"
UPDATE_TOOL = "update_holding"
TOOLS = (MOVE_TOOL, CREATE_TOOL, UPDATE_TOOL)
# Names older threads / eval cases may still call: same handlers.
LEGACY_NAMES = {
    "propose_move_holding": MOVE_TOOL,
    "propose_create_collection": CREATE_TOOL,
    "propose_update_holding": UPDATE_TOOL,
}

PENDING_KIND = "create_move"
MAX_MOVE_HOLDINGS = 20
NAME_LIMIT = 60
YES_NO_SUGGESTIONS = ["Yes", "No"]
DECLINED_TEXT = "Okay, I didn't create it. Nothing changed."
# Context for the turn after a create ask the user answered with something else.
CANCELLED_NOTE = (
    "Your last answer asked the user whether to create a collection and move cards into it. This message is not a "
    "yes, so nothing was created or moved. Answer this message."
)

TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": MOVE_TOOL,
        "description": (
            "Move holdings into another of the user's collections, right now (no confirmation). holding_ids from "
            "get_card my_holdings or get_my_collection; collection = the collection's name as the user said it "
            "('extras', 'my binder') or its collection_id. quantity = copies to move (one holding only); null = all. "
            "Result moved=true: it's done; say so in one short sentence (\"Moved Pikachu ex to extras.\"). Result "
            "pending_confirmation=true: that collection doesn't exist; your whole answer is the result's ask, word "
            "for word (the user's yes creates it and moves the cards)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "holding_ids": {"type": "array", "items": {"type": "string"}},
                "collection": {"type": "string", "description": "Collection name (as the user said it) or id."},
                "quantity": {"type": ["integer", "null"], "description": "Copies to move; null = all."},
            },
            "required": ["holding_ids", "collection", "quantity"],
            "additionalProperties": False,
        },
        "strict": True,
    },
    {
        "name": CREATE_TOOL,
        "description": (
            "Create a named collection right now (no confirmation), optionally moving whole holdings (holding_ids) "
            "into it. A name the user already has is reused, not duplicated. Result created=true or "
            "already_existed=true: say it's done in one short sentence."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "The collection name the user gave."},
                "holding_ids": {"type": "array", "items": {"type": "string"}, "description": "[] = just create it."},
            },
            "required": ["name", "holding_ids"],
            "additionalProperties": False,
        },
        "strict": True,
    },
    {
        "name": UPDATE_TOOL,
        "description": (
            "Change the quantity (at least 1) and/or condition of one holding (holding_id from get_my_collection or "
            "get_card my_holdings), right now. quantity is the NEW TOTAL copies: 'I have 3 now' -> 3; 'add 2 more' "
            "to a holding of 1 -> 3. To remove copies use remove_from_collection. Result updated=true: say it's done."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "holding_id": {"type": "string"},
                "quantity": {"type": ["integer", "null"], "description": "New total number of copies (at least 1)."},
                "condition": {"anyOf": [{"type": "string", "enum": ["NM", "LP", "MP", "HP", "DMG"]}, {"type": "null"}],
                              "description": "New condition; null = unchanged."},
            },
            "required": ["holding_id", "quantity", "condition"],
            "additionalProperties": False,
        },
        "strict": True,
    },
]


# --- collection names -------------------------------------------------------------------

_NAME_NOISE = re.compile(r"\b(?:my|the|collection|collections|folder|binder\s+called|called|named)\b")


def name_key(name: str) -> str:
    """'My Extras collection' -> 'extras'; '' when only noise is left."""
    text = str(name or "").replace("’", "'").lower()
    text = re.sub(r"[^a-z0-9' ]+", " ", text)
    stripped = " ".join(_NAME_NOISE.sub(" ", text).split())
    return stripped or " ".join(text.split())


def _singular(key: str) -> str:
    if key.endswith("ies") and len(key) > 4:
        return key[:-3] + "y"
    if key.endswith("es") and len(key) > 4 and key[-3] in "sxz":
        return key[:-2]
    if key.endswith("s") and not key.endswith("ss") and len(key) > 3:
        return key[:-1]
    return key


def match_collection(collections: list[dict[str, Any]], wanted: str) -> dict[str, Any] | None:
    """The user's collection named `wanted`: exact id, exact name (any case), the same name minus
    'my'/'collection' noise, singular/plural, then one unique prefix match. None = no such collection."""
    wanted = str(wanted or "").strip()
    if not wanted:
        return None
    for collection in collections:
        if str(collection.get("collection_id")) == wanted:
            return collection
    lowered = wanted.lower()
    for collection in collections:
        if str(collection.get("name") or "").strip().lower() == lowered:
            return collection
    key = name_key(wanted)
    keyed = [(name_key(str(collection.get("name") or "")), collection) for collection in collections]
    for name, collection in keyed:
        if name == key:
            return collection
    for name, collection in keyed:
        if _singular(name) == _singular(key):
            return collection
    if len(key) >= 3:
        prefixed = [collection for name, collection in keyed if name.startswith(key) or key.startswith(name) and name]
        if len(prefixed) == 1:
            return prefixed[0]
    return None


def clean_name(name: str) -> str:
    return " ".join(str(name or "").split())[:NAME_LIMIT]


# --- keys / wording -----------------------------------------------------------------------


def request_key(client_message_id: str, kind: str, payload: Any) -> str:
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()[:24]
    return f"assistant:{client_message_id}:{kind}:{digest}"


def action_id_for(key: str) -> str:
    return "act_" + hashlib.sha256(key.encode()).hexdigest()[:24]


def cards_phrase(names: list[str]) -> str:
    names = [name for name in names if name]
    if len(names) == 1:
        return names[0]
    if len(names) == 2:
        return f"{names[0]} and {names[1]}"
    return f"these {len(names)} cards" if names else "the card"


def create_ask(name: str, card_names: list[str]) -> str:
    article = "an" if name[:1].lower() in "aeiou" else "a"
    return f"You don't have {article} “{name}” collection. Want me to create it and add {cards_phrase(card_names)}?"


def created_text(name: str, card_names: list[str], moved: int, *, existed: bool) -> str:
    if not moved:
        return f"Your “{name}” collection is ready." if existed else f"Created your “{name}” collection."
    what = cards_phrase(card_names) if moved == len(card_names) else f"{moved} card{'s' if moved != 1 else ''}"
    if existed:
        return f"Moved {what} to {name}."
    return f"Created your “{name}” collection and moved {what} into it."


# --- the user's answer to a create ask ---------------------------------------------------

_EXTRA_YES = frozenset({"create", "make", "add", "move", "put", "it", "into", "in", "to", "new", "that", "go",
                        "ahead", "yea", "yah", "yess", "yesss", "please"})
_DECLINE = re.compile(
    r"^(?:no|nope|nah|nevermind|never mind|cancel|don'?t|do not|not now|no thanks|no thank you|skip|stop|leave it)"
    r"(?:[\s,.!]+(?:thanks|thank you|thx|that'?s ok(?:ay)?|it'?s fine|i'?m good|don'?t|it|that|create it|"
    r"do it|need it|bother|please))*[\s.!]*$",
    re.IGNORECASE,
)


def _words(text: str) -> list[str]:
    cleaned = " ".join(str(text or "").replace("’", "'").lower().split())
    return [word for word in re.split(r"[\s,.!]+", cleaned) if word]


def is_yes(text: str, pending: dict[str, Any]) -> bool:
    """A short yes to the create ask ("yes", "sure create it", "yes add pikachu to extras")."""
    if bulk_actions.is_confirmation(text):
        return True
    cleaned = " ".join(str(text or "").replace("’", "'").lower().split())
    if not cleaned or bulk_actions._NEGATION.search(cleaned):
        return False
    words = _words(cleaned)
    if not words or len(words) > bulk_actions.MAX_CONFIRM_WORDS:
        return False
    named = set(_words(name_key(str(pending.get("name") or ""))))
    for card_name in pending.get("card_names") or []:
        named.update(_words(card_name))
    allowed = bulk_actions._YES_WORDS | bulk_actions._FILLER_WORDS | _EXTRA_YES | named
    if not all(word in allowed or word.isdigit() for word in words):
        return False
    return any(word in bulk_actions._YES_WORDS or word in {"create", "make", "add", "move"} for word in words)


def is_no(text: str) -> bool:
    return bool(_DECLINE.match(" ".join(str(text or "").replace("’", "'").split())))


# --- writes (caller holds the owner's request identity) -------------------------------------


def done_move_action(key: str, row: Any, card: dict[str, Any], target: dict[str, Any], moved: dict[str, Any],
                     label: str) -> dict[str, Any]:
    quantity = int(moved.get("moved_quantity") or 0)
    held = int(row["quantity"] or 0)
    return {
        "id": action_id_for(key),
        "type": "move_holding",
        "summary": f"Moved {label} to {target['name']}",
        "params": {
            "holding_id": str(moved.get("holding_id") or row["id"]),
            "card_id": str(card["id"]),
            "collection_id": str(target["collection_id"]),
            "collection_name": str(target["name"]),
            "quantity": quantity,
            "move_all": quantity >= held,
        },
        "state": "done",
    }


def done_create_action(key: str, collection: dict[str, Any], holding_ids: list[str]) -> dict[str, Any]:
    return {
        "id": action_id_for(key),
        "type": "create_collection",
        "summary": f"Created collection “{collection['name']}”",
        "params": {"name": str(collection["name"]), "collection_id": str(collection["collection_id"]),
                   "holding_ids": holding_ids},
        "state": "done",
    }


def execute_create_move(
    box: Any, owner_user_id: str, pending: dict[str, Any], client_message_id: str
) -> tuple[str, list[dict[str, Any]], list[str]]:
    """Runs a confirmed create+move: (reply text, done actions, moved card ids). Idempotent per
    client_message_id; a name that exists by now is reused; a holding already gone is skipped."""
    writer = CollectionWriteTools(box.tools.service)
    name = clean_name(str(pending.get("name") or ""))
    key = request_key(client_message_id, "create", {"name": name, "holdings": pending.get("holdings")})
    existing = match_collection(box.list_my_collections(owner_user_id)["collections"], name)
    actions: list[dict[str, Any]] = []
    if existing is None:
        created = writer.create_collection(owner_user_id, name=name, request_id=key)
        target = {"collection_id": str(created["collection_id"]), "name": str(created["name"])}
    else:
        target = {"collection_id": str(existing["collection_id"]), "name": str(existing["name"])}
    moved_ids: list[str] = []
    move_actions: list[dict[str, Any]] = []
    for item in pending.get("holdings") or []:
        holding_id = str(item.get("holding_id") or "")
        row = box.conn.execute(
            "SELECT id, card_id, quantity, collection_id FROM deck_entries WHERE id = ? AND owner_user_id = ? "
            "AND quantity > 0",
            (holding_id, owner_user_id),
        ).fetchone()
        if row is None or str(row["collection_id"] or "") == target["collection_id"]:
            continue
        quantity = item.get("quantity")
        if isinstance(quantity, int):
            quantity = min(quantity, int(row["quantity"]))
        move_key = f"{key}:move:{holding_id}"
        try:
            moved = writer.move_holding(owner_user_id, holding_id=holding_id, collection_id=target["collection_id"],
                                        quantity=quantity, request_id=move_key)
        except (ValueError, FileNotFoundError):
            continue
        card = {"id": str(row["card_id"])}
        move_actions.append(done_move_action(move_key, row, card, target, moved, str(item.get("label") or "card")))
        moved_ids.append(str(row["card_id"]))
    if existing is None:
        actions.append(done_create_action(key, target, [str(item.get("holding_id")) for item in pending.get("holdings") or []]))
    actions.extend(move_actions)
    text = created_text(target["name"], list(pending.get("card_names") or []), len(move_actions),
                        existed=existing is not None)
    return text, actions, moved_ids


# --- tool runs (AssistantToolbox.run, inside the owner's request identity) ---------------


def _direct(turn: Any) -> bool:
    return bool(turn is not None and getattr(turn, "client_message_id", None))


def _label(box: Any, row: Any, card: dict[str, Any]) -> str:
    """'Pikachu ex' plus the printing/grade only when it tells copies apart."""
    parts = box._holding_label(row, card)
    return str(card.get("name") or parts[0])


def run(box: Any, name: str, args: dict[str, Any], owner_user_id: str, turn: Any, outcome: Any, input_error: Any) -> Any:
    name = LEGACY_NAMES.get(name, name)
    if name == MOVE_TOOL:
        return _move(box, args, owner_user_id, turn, outcome, input_error)
    if name == CREATE_TOOL:
        return _create(box, args, owner_user_id, turn, outcome, input_error)
    return _update(box, args, owner_user_id, turn, outcome, input_error)


def _holding_ids(args: dict[str, Any]) -> list[str]:
    raw = args.get("holding_ids")
    if raw is None and args.get("holding_id"):
        raw = [args.get("holding_id")]  # the old propose_move_holding shape
    ids = [str(value).strip() for value in raw or [] if str(value or "").strip()]
    return list(dict.fromkeys(ids))[:MAX_MOVE_HOLDINGS]


def _move(box: Any, args: dict[str, Any], owner_user_id: str, turn: Any, outcome: Any, input_error: Any) -> Any:
    holding_ids = _holding_ids(args)
    if not holding_ids:
        raise input_error(
            "Pass holding_ids (from get_card my_holdings or get_my_collection). No card named? Ask which card, "
            "showing their most recent cards (get_my_collection sort=added_desc)."
        )
    wanted = str(args.get("collection") or args.get("collection_id") or args.get("collection_name") or "").strip()
    if not wanted:
        raise input_error("Pass collection: the collection's name as the user said it.")
    rows = [box._holding_row(holding_id, owner_user_id) for holding_id in holding_ids]
    quantity = box._quantity(args.get("quantity"), default=None) if len(rows) == 1 else None
    collections = box.list_my_collections(owner_user_id)["collections"]
    target = match_collection(collections, wanted)
    cards = {str(row["card_id"]): box._card(row["card_id"]) for row in rows}
    labels = [_label(box, row, cards[str(row["card_id"])]) for row in rows]

    if target is None:
        new_name = clean_name(wanted)
        if not _direct(turn):
            # Older apps: the Confirm-card proposal they already render.
            return box._propose_create_collection({"name": new_name, "holding_ids": holding_ids}, owner_user_id)
        turn.pending_create = {
            "kind": PENDING_KIND,
            "name": new_name,
            "holdings": [
                {"holding_id": str(row["id"]), "card_id": str(row["card_id"]), "quantity": quantity, "label": label}
                for row, label in zip(rows, labels)
            ],
            "card_names": labels,
        }
        ask = create_ask(new_name, labels)
        return outcome(
            {
                "moved": False,
                "pending_confirmation": True,
                "ask": ask,
                "collections": [collection["name"] for collection in collections],
                "note": "Nothing moved yet. Your whole answer is the ask, word for word; the user's yes creates it "
                        "and moves the cards, no cancels.",
            },
            cards=box._card_tiles([str(row["card_id"]) for row in rows]),
        )

    already = [row for row in rows if str(row["collection_id"] or "") == str(target["collection_id"])]
    movable = [row for row in rows if row not in already]
    if not movable:
        raise input_error(f"{cards_phrase(labels)} {'is' if len(rows) == 1 else 'are'} already in {target['name']}.")
    if not _direct(turn):
        if len(movable) == 1:
            return box._propose_move({"holding_id": str(movable[0]["id"]), "collection_id": target["collection_id"],
                                      "quantity": quantity}, owner_user_id)
        return box._proposals(*box._each(
            [str(row["id"]) for row in movable],
            lambda holding_id: box._propose_move(
                {"holding_id": holding_id, "collection_id": target["collection_id"], "quantity": None}, owner_user_id
            ),
        ))
    writer = CollectionWriteTools(box.tools.service)
    actions: list[dict[str, Any]] = []
    moved_labels: list[str] = []
    errors: list[str] = []
    for row in movable:
        card = cards[str(row["card_id"])]
        label = labels[rows.index(row)]
        key = request_key(turn.client_message_id, "move",
                          {"holding_id": str(row["id"]), "to": target["collection_id"], "quantity": quantity})
        try:
            moved = writer.move_holding(owner_user_id, holding_id=str(row["id"]),
                                        collection_id=str(target["collection_id"]), quantity=quantity, request_id=key)
        except (ValueError, FileNotFoundError) as error:
            errors.append(f"{label}: {error}")
            continue
        actions.append(done_move_action(key, row, card, target, moved, label))
        moved_labels.append(label)
    if not actions:
        return outcome({"moved": False, "errors": errors}, is_error=True)
    content: dict[str, Any] = {
        "moved": True,
        "collection": target["name"],
        "summary": f"Moved {cards_phrase(moved_labels)} to {target['name']}.",
        "note": "Done. Say it in one short sentence, e.g. the summary.",
    }
    if target.get("hidden"):
        content["hidden_note"] = f"{target['name']} is hidden: its cards don't count in collection totals."
    if already:
        content["already_there"] = [labels[rows.index(row)] for row in already]
    if errors:
        content["not_moved"] = errors
    return outcome(content, cards=box._card_tiles([action["params"]["card_id"] for action in actions]),
                   action=actions[0], more_actions=actions[1:])


def _create(box: Any, args: dict[str, Any], owner_user_id: str, turn: Any, outcome: Any, input_error: Any) -> Any:
    name = clean_name(str(args.get("name") or ""))
    if not name:
        raise input_error("Give the new collection's name.")
    holding_ids = _holding_ids(args)
    rows = [box._holding_row(holding_id, owner_user_id) for holding_id in holding_ids]
    if not _direct(turn):
        existing = match_collection(box.list_my_collections(owner_user_id)["collections"], name)
        if existing is not None and rows:
            return _move(box, {"holding_ids": holding_ids, "collection": existing["collection_id"]}, owner_user_id,
                         turn, outcome, input_error)
        if existing is not None:
            raise input_error(f"The user already has a collection named {existing['name']}.")
        return box._propose_create_collection({"name": name, "holding_ids": holding_ids}, owner_user_id)
    labels = [_label(box, row, box._card(row["card_id"])) for row in rows]
    pending = {
        "name": name,
        "holdings": [{"holding_id": str(row["id"]), "card_id": str(row["card_id"]), "quantity": None, "label": label}
                     for row, label in zip(rows, labels)],
        "card_names": labels,
    }
    existed = match_collection(box.list_my_collections(owner_user_id)["collections"], name) is not None
    text, actions, moved_ids = execute_create_move(box, owner_user_id, pending, turn.client_message_id)
    content = {
        "created": not existed,
        "already_existed": existed,
        "summary": text,
        "note": "Done. Say it in one short sentence, e.g. the summary.",
    }
    if not actions:
        return outcome(content)
    return outcome(content, cards=box._card_tiles(moved_ids), action=actions[0], more_actions=actions[1:])


def _update(box: Any, args: dict[str, Any], owner_user_id: str, turn: Any, outcome: Any, input_error: Any) -> Any:
    proposal = box._propose_update(dict(args), owner_user_id)  # validates holding, quantity and condition
    if not _direct(turn):
        return proposal
    params = proposal.action["params"]
    key = request_key(turn.client_message_id, "update", params)
    writer = CollectionWriteTools(box.tools.service)
    try:
        updated = writer.update_holding(owner_user_id, holding_id=params["holding_id"], quantity=params["quantity"],
                                        condition=params["condition"], request_id=key)
    except (ValueError, FileNotFoundError) as error:
        return outcome({"updated": False, "error": f"Not updated: {error}"}, is_error=True)
    summary = re.sub(r"^Update ", "Updated ", proposal.action["summary"])
    action = {
        "id": action_id_for(key),
        "type": "update_holding",
        "summary": summary,
        "params": {**params, "holding_id": str(updated.get("holding_id") or params["holding_id"]),
                   "previous_holding_id": params["holding_id"]},
        "state": "done",
    }
    return outcome(
        {"updated": True, "summary": summary + ".", "quantity_now": updated.get("quantity"),
         "note": "Done. Say it in one short sentence."},
        cards=proposal.cards, action=action,
    )
