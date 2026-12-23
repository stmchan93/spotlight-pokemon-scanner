"""One ranked page of the user's own movers (get_portfolio_summary's movers_* arguments).

The ranking is a fixed total order (ties broken by card id), so page N+1 starts exactly
where page N ended: nothing repeats and nothing is skipped while prices stand still.
"""

from __future__ import annotations

from typing import Any

DIRECTIONS = ("up", "down", "both", "split")  # both = biggest moves either way; split = gainers and losers
RANKS = ("usd", "pct")
PAGE_SIZE = 10
SPLIT_BLOCK = PAGE_SIZE // 2
ITEM_KEYS = (
    "card_id", "name", "set", "number", "language", "app_url", "holding_id", "quantity", "condition", "grader",
    "grade", "variant", "baseline_date", "from_usd", "to_usd", "change_usd", "change_pct",
)


def merge_copies(movers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One entry per card (+ slab grade): the same card held in two collections or conditions is
    one line. Dollars and copies add up; the per-copy prices are the biggest mover's."""
    groups: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for mover in movers:
        key = (str(mover["card_id"]), str(mover.get("grader") or ""), str(mover.get("grade") or ""))
        groups.setdefault(key, []).append(mover)
    out = []
    for group in groups.values():
        lead = max(group, key=lambda m: (abs(m["change_usd"]), str(m.get("holding_id") or "")))
        entry = {key: lead.get(key) for key in ITEM_KEYS}
        if len(group) > 1:
            start = sum(m["from_usd"] * m["quantity"] for m in group)
            entry["quantity"] = sum(m["quantity"] for m in group)
            entry["change_usd"] = round(sum(m["change_usd"] for m in group), 2)
            entry["change_pct"] = round(entry["change_usd"] / start * 100, 2) if start > 0 else None
        out.append(entry)
    return out


def rank(movers: list[dict[str, Any]], *, direction: str, by: str = "usd", min_price_usd: float = 0.0) -> list[dict[str, Any]]:
    """Every card that moved the asked way, biggest first. min_price_usd (start and now) applies to
    the percent ranking only: a $0.30 card up 60% leads nothing."""
    moved = [m for m in merge_copies(movers) if round(m["change_usd"], 2) != 0]
    if by == "pct":
        moved = [
            m for m in moved
            if m["change_pct"] is not None and m["from_usd"] >= min_price_usd and m["to_usd"] >= min_price_usd
        ]
    field = "change_pct" if by == "pct" else "change_usd"
    moved.sort(key=lambda m: (-abs(m[field]), str(m["card_id"]), str(m["grader"] or ""), str(m["grade"] or "")))
    up = [m for m in moved if m["change_usd"] > 0]
    down = [m for m in moved if m["change_usd"] < 0]
    if direction == "up":
        return up
    if direction == "down":
        return down
    if direction == "both":
        return moved
    out: list[dict[str, Any]] = []
    for start in range(0, max(len(up), len(down)), SPLIT_BLOCK):
        out += up[start : start + SPLIT_BLOCK] + down[start : start + SPLIT_BLOCK]
    return out


def page(ranked: list[dict[str, Any]], *, direction: str, by: str, offset: int = 0, count: int = PAGE_SIZE) -> dict[str, Any]:
    offset, count = max(0, offset), max(1, min(count, PAGE_SIZE))
    items = ranked[offset : offset + count]
    if direction == "split":
        items = sorted(items, key=lambda m: m["change_usd"] < 0)  # gainers first, each side still in order
    return {
        "movers": items,
        "movers_page": {
            "direction": direction,
            "ranked_by": by,
            "first": offset + 1 if items else None,
            "last": offset + len(items),
            "total": len(ranked),
            "has_more": offset + len(items) < len(ranked),
        },
    }
