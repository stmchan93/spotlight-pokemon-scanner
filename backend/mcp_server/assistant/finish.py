"""Which printings are gold (prod thread 2026-12-23: "gold one").

The right card came back with "I don't have a separate gold printing": the model reads a coarse rarity
bucket, and nothing in it says gold. Search and card results now carry finish: "gold".
"""

from __future__ import annotations

import re
from typing import Any

from mcp_server.tools import is_japanese_card

# Rainbow cards are "Rare Rainbow" (Japanese "Hyper Rare" before Scarlet & Violet), and "Rare Secret" mixes gold
# with alt arts, so neither is marked.
_GOLD_RARITIES = frozenset({"hyper rare", "mega hyper rare", "mega ultra rare"})
_GOLD_WORDS = frozenset({"gold", "golden"})
_ASK_FILLER = frozenset(
    "a the one ones and i want mean meant that this it hyper rare version printing card please pls how much is what whats "
    "about show me price of for worth".split()
)


def gold_ids(conn: Any, card_ids: list[str]) -> set[str]:
    ids = list(dict.fromkeys(str(card_id) for card_id in card_ids if card_id))
    if not ids:
        return set()
    rows = conn.execute(
        f"SELECT id, rarity, language FROM cards WHERE id IN ({','.join('?' for _ in ids)})", ids
    ).fetchall()
    return {
        str(card_id) for card_id, rarity, language in rows
        if (key := str(rarity or "").strip().casefold()) in _GOLD_RARITIES
        and not (key == "hyper rare" and is_japanese_card(card_id, language))
    }


def with_finish(conn: Any, result: Any) -> Any:
    """Marks the gold cards of a tool result, in place."""
    found: list[dict[str, Any]] = []

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            if node.get("card_id") and node.get("name"):
                found.append(node)
            for item in node.values():
                walk(item)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(result)
    gold = gold_ids(conn, [str(card["card_id"]) for card in found])
    for card in found:
        if str(card["card_id"]) in gold:
            card["finish"] = "gold"
    return result


def gold_note(conn: Any, history: list[dict[str, Any]], question: str) -> str | None:
    """ "gold one" right after a reply that showed exactly one gold printing: that card."""
    words = re.findall(r"[a-z0-9]+", str(question or "").casefold().replace("'", "").replace("’", ""))
    if not _GOLD_WORDS & set(words) or not all(word in _GOLD_WORDS or word in _ASK_FILLER for word in words):
        return None
    last = next((item for item in reversed(history) if item.get("role") == "assistant"), None)
    cards = {str(card["card_id"]): card for card in (last or {}).get("cards") or [] if card.get("card_id")}
    gold = gold_ids(conn, list(cards))
    if len(gold) != 1:
        return None
    card = cards[gold.pop()]
    return (
        f"The gold card they mean is one you just showed: {card.get('name')} · {card.get('set') or '?'} · "
        f"#{card.get('number') or '?'} (card_id: {card['card_id']}). Answer for it (get_card has its price)."
    )
