"""Which of the user's collections each owned chat tile is in ("Own ×2 · Main, Test").

Only filled when the owner has more than one collection; a single collection needs no name.
Owner-scoped: one deck_entries read per answer, keyed by the asker's user id.
"""

from __future__ import annotations

import logging
import sqlite3
from typing import Any

logger = logging.getLogger(__name__)


def _slab_key(card: dict[str, Any]) -> tuple[str, str]:
    return str(card.get("grader") or "").strip(), str(card.get("grade") or "").strip()


def with_collections(conn: sqlite3.Connection, owner_user_id: str, cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Tiles with quantity_owned > 0 gain `collections: [{id, name, quantity}]`, largest first.
    A raw tile counts raw copies, a slab tile its grader + grade (as quantity_owned does)."""
    owned = [card for card in cards if isinstance(card, dict) and int(card.get("quantity_owned") or 0) > 0]
    if not owner_user_id or not owned:
        return cards
    try:
        collections = conn.execute(
            "SELECT id, name FROM collections WHERE owner_user_id = ? ORDER BY sort_order, created_at, id",
            (owner_user_id,),
        ).fetchall()
        if len(collections) < 2:
            return cards
        order = {str(row[0]): index for index, row in enumerate(collections)}
        names = {str(row[0]): str(row[1] or "").strip() for row in collections}
        default_id = str(collections[0][0])
        card_ids = sorted({str(card["card_id"]) for card in owned})
        marks = ",".join("?" for _ in card_ids)
        rows = conn.execute(
            "SELECT card_id, COALESCE(grader, ''), COALESCE(grade, ''), COALESCE(collection_id, ''), SUM(quantity) "
            f"FROM deck_entries WHERE owner_user_id = ? AND card_id IN ({marks}) AND quantity > 0 "
            "GROUP BY 1, 2, 3, 4",
            (owner_user_id, *card_ids),
        ).fetchall()
    except sqlite3.Error:
        logger.exception("assistant holding collections read failed")
        return cards

    # (card_id, grader, grade) -> {collection_id: quantity}; unassigned rows belong to the default.
    counts: dict[tuple[str, str, str], dict[str, int]] = {}
    for card_id, grader, grade, collection_id, quantity in rows:
        collection_id = str(collection_id or "") or default_id
        if collection_id not in names:
            continue
        key = (str(card_id), str(grader).strip(), str(grade).strip())
        bucket = counts.setdefault(key, {})
        bucket[collection_id] = bucket.get(collection_id, 0) + int(quantity or 0)

    out: list[dict[str, Any]] = []
    for card in cards:
        if not isinstance(card, dict) or int(card.get("quantity_owned") or 0) <= 0:
            out.append(card)
            continue
        bucket = counts.get((str(card["card_id"]), *_slab_key(card)), {})
        found = sorted(bucket.items(), key=lambda item: (-item[1], order[item[0]]))
        if not found:
            out.append(card)
            continue
        out.append(
            {**card, "collections": [{"id": cid, "name": names[cid], "quantity": qty} for cid, qty in found]}
        )
    return out
