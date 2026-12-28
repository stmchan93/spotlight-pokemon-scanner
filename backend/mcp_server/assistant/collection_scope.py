"""Which collection lookup an answer is about, when one turn made several.

"How much is my One Piece collection worth?" can run both get_portfolio_summary (everything) and
get_my_collection(game=onepiece). The tiles must come from the lookup the text reports.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from mcp_server.assistant.game_scope import named_games
from mcp_server.assistant.tools import _same_tile, card_refs, named_refs

_NO_SCOPE = (None, "", "any", [], {})
_MONEY = re.compile(r"\$\s?[\d,]+(?:\.\d+)?")


def _words(value: Any) -> str:
    return " " + " ".join(re.findall(r"\w+", str(value or "").casefold())) + " "


@dataclass
class CollectionRead:
    """One get_my_collection / get_portfolio_summary result."""

    total: float | None
    label: str | None
    scope: dict[str, Any] = field(default_factory=dict)  # {} = the whole collection
    refs: list[dict[str, Any]] = field(default_factory=list)  # every card in the result
    holdings: list[dict[str, Any]] = field(default_factory=list)  # the ones that can be "top holdings"

    @classmethod
    def from_result(cls, tool: str, arguments: dict[str, Any], content: dict[str, Any], refs: list[dict[str, Any]]):
        whole = tool == "get_portfolio_summary"
        total = content.get("value_usd" if whole else "total_value_usd")
        flt = arguments.get("filter") if isinstance(arguments.get("filter"), dict) else {}
        scope = {} if whole else {
            key: value
            for key, value in {**flt, **{k: arguments.get(k) for k in ("collection_id", "holding_type")}}.items()
            if value not in _NO_SCOPE and (key, value) != ("product", "single")
        }
        return cls(
            total=float(total) if isinstance(total, (int, float)) and not isinstance(total, bool) else None,
            label=content.get("scope_label"), scope=scope, refs=list(refs),
            holdings=card_refs(content.get("top_holdings") or []) if whole else list(refs),
        )

    def asked_in(self, question: str) -> bool:
        """The question names this scope ("my One Piece cards", "my Evolving Skies cards")."""
        for key, value in self.scope.items():
            if key == "game":
                if value in named_games(question):
                    return True
            elif any(_words(item).strip() and _words(item) in _words(question)
                     for item in (value if isinstance(value, list) else [value])):
                return True
        return False


def reads_answered(
    reads: list[CollectionRead], text: str, question: str, mentions: Callable[[str, float], bool]
) -> list[CollectionRead]:
    """The scoped lookups the answer reports; [] when it is about everything looked up. The scope the
    question names decides, else the total the text states first."""
    if len(reads) < 2:
        return []
    stated = [read for read in reads if read.total is not None and mentions(text, read.total)]
    asked = [read for read in reads if read.asked_in(question)]
    if asked:
        return [read for read in asked if read in stated] or asked
    for amount in _MONEY.findall(text or ""):
        first = [read for read in stated if mentions(amount, read.total)]
        if first:
            # A whole-collection total first: the scoped one is an aside.
            return [read for read in stated if read.scope] if all(read.scope for read in first) else []
    return []


def without_other_scopes(
    refs: list[dict[str, Any]], reads: list[CollectionRead], answered: list[CollectionRead], text: str,
    keep_ids: set[str] | frozenset[str] = frozenset(),
) -> list[dict[str, Any]]:
    """refs minus the cards only an unreported collection lookup returned; a card the text names stays."""
    inside = [ref for read in answered for ref in read.refs]
    outside = [ref for read in reads if read not in answered for ref in read.refs]
    named = named_refs(refs, text)
    return [
        ref for ref in refs
        if str(ref["card_id"]) in keep_ids or ref in named
        or any(_same_tile(ref, other) for other in inside)
        or not any(_same_tile(ref, other) for other in outside)
    ]
