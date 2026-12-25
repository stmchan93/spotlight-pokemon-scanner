"""Watchlist empty state: "Suggest cards to watch" from the caller's own scans.

``build_watchlist_suggestions`` returns cards the owner scanned in the last
``WINDOW_DAYS`` that they neither own (deck_entries quantity > 0) nor already
watch (card_favorites), sealed products excluded, one row per card, newest scan
first. A card listed twice in the catalog (duplicate_cards.py) shows once, as its
Scrydex row, and owning or watching either row counts. Every read is scoped to ``owner_user_id``; no owner → empty list.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from catalog_tools import SEALED_SUPERTYPE, _table_exists
from duplicate_cards import canonical_ids, with_twin_ids
from feed_prices import raw_price_changes, round_money
from similar_cards import _cards_by_id

WINDOW_DAYS = 30
DEFAULT_LIMIT = 6
MAX_LIMIT = 12


def clamp_limit(value: Any) -> int:
    try:
        limit = int(value)
    except (TypeError, ValueError):
        return DEFAULT_LIMIT
    return max(1, min(limit, MAX_LIMIT))


def _suggested_card_rows(
    connection: sqlite3.Connection,
    owner_user_id: str,
    *,
    since: str,
) -> list[tuple[str, str]]:
    """(card_id, last_scanned_at) for every candidate, newest first; the caller
    applies the limit."""
    # A missing favorites table (fresh test DBs) just means "watches nothing".
    not_watched = (
        "AND NOT EXISTS (SELECT 1 FROM card_favorites f "
        "WHERE f.owner_user_id = ? AND f.card_id = s.card_id)"
        if _table_exists(connection, "card_favorites")
        else ""
    )
    params: list[Any] = [owner_user_id, since, SEALED_SUPERTYPE, owner_user_id]
    if not_watched:
        params.append(owner_user_id)
    rows = connection.execute(
        f"""
        SELECT s.card_id, MAX(s.created_at) AS last_scanned_at
        FROM (
            SELECT COALESCE(
                       NULLIF(confirmed_card_id, ''),
                       NULLIF(selected_card_id, ''),
                       NULLIF(predicted_card_id, '')
                   ) AS card_id,
                   created_at
            FROM scan_events
            WHERE owner_user_id = ?
              AND created_at >= ?
              -- identify_card guesses from Claude/ChatGPT aren't the user's scans
              AND scan_id NOT LIKE 'mcp-%'
        ) s
        JOIN cards c ON c.id = s.card_id
        WHERE COALESCE(c.supertype, '') <> ?
          AND NOT EXISTS (
              SELECT 1 FROM deck_entries d
              WHERE d.owner_user_id = ? AND d.card_id = s.card_id AND d.quantity > 0
          )
          {not_watched}
        GROUP BY s.card_id
        ORDER BY last_scanned_at DESC, s.card_id ASC
        """,
        params,
    ).fetchall()
    return [(str(row[0]), str(row[1])) for row in rows]


def _one_row_per_card(
    connection: sqlite3.Connection, owner_user_id: str, rows: list[tuple[str, str]]
) -> dict[str, str]:
    """{card id to show: last_scanned_at}, in `rows` order."""
    card_ids = [card_id for card_id, _ in rows]
    canonical = canonical_ids(connection, card_ids)
    # Rows here are not held themselves; their other catalog row may be.
    others = sorted(with_twin_ids(connection, card_ids) - set(card_ids))
    held: set[str] = set()
    for start in range(0, len(others), 900):
        chunk = others[start : start + 900]
        marks = ",".join("?" for _ in chunk)
        held.update(str(row[0]) for row in connection.execute(
            f"SELECT card_id FROM deck_entries WHERE owner_user_id = ? AND quantity > 0 AND card_id IN ({marks})",
            (owner_user_id, *chunk),
        ))
        if _table_exists(connection, "card_favorites"):
            held.update(str(row[0]) for row in connection.execute(
                f"SELECT card_id FROM card_favorites WHERE owner_user_id = ? AND card_id IN ({marks})",
                (owner_user_id, *chunk),
            ))
    held = with_twin_ids(connection, held)
    out: dict[str, str] = {}
    for card_id, last_scanned_at in rows:
        if card_id not in held:
            out.setdefault(canonical.get(card_id, card_id), last_scanned_at)
    return out


def build_watchlist_suggestions(
    connection: sqlite3.Connection,
    owner_user_id: str | None,
    *,
    limit: Any = DEFAULT_LIMIT,
    now: datetime | None = None,
) -> dict[str, Any]:
    owner = str(owner_user_id or "").strip()
    safe_limit = clamp_limit(limit)
    if not owner:
        return {"items": [], "limit": safe_limit}
    since = ((now or datetime.now(timezone.utc)) - timedelta(days=WINDOW_DAYS)).isoformat()
    scanned = _one_row_per_card(connection, owner, _suggested_card_rows(connection, owner, since=since))
    card_ids = list(scanned)[:safe_limit]
    cards = _cards_by_id(connection, card_ids)
    # Same cheap raw-main price read as the PDP "More like this" rows.
    prices = {cid: p.price_now for cid, p in raw_price_changes(connection, card_ids).items()}
    items = [
        {
            "cardId": card_id,
            "name": cards[card_id]["name"],
            "number": cards[card_id]["number"],
            "setName": cards[card_id]["setName"],
            "language": cards[card_id]["language"],
            "imageUrl": cards[card_id]["imageUrl"],
            "game": cards[card_id]["game"],
            "priceNow": round_money(prices.get(card_id)),
            "currencyCode": "USD",
            "lastScannedAt": scanned[card_id],
        }
        for card_id in card_ids
    ]
    return {"items": items, "limit": safe_limit}
