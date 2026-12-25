"""One card, two catalog rows: TCGplayer-only copies and their Scrydex card.

TCGplayer-only ingest adds a card Scrydex does not list yet as
`tcgplayer-<productId>` (`<game>~tcgplayer-<productId>` outside Pokémon). When
Scrydex adds the card later, it gets a second row with the same
`cards.tcgplayer_id`. Lists show one of them: the Scrydex row, which also has
graded prices.

Read-time only. Rows are never deleted, merged or rewritten, a copy's own card
page still opens, and a copy someone owns stays in their collection.

The TCGplayer product id decides identity, backed by game, language and
collector number. Names are not compared: the two catalogs style them
differently ("Umbreon Star" / "Umbreon ☆", "Mr.1" / "Mr.1(Daz.Bonez)").

Imports nothing from catalog_tools, which imports this module.
"""

from __future__ import annotations

import re
import sqlite3
from typing import Any, Callable, Iterable, Mapping, TypeVar

COPY_ID_MARKER = "tcgplayer-"
_SQL_CHUNK = 500
_T = TypeVar("_T")

# CROSS JOIN keeps the few copies as the outer table, and the unary + keeps
# SQLite off idx_cards_game (it selects the whole game), so each copy is one
# lookup in idx_cards_tcgplayer_id. Without both, this is a catalog-wide join.
TWINS_SQL = """
    SELECT copy.id, copy.number, twin.id, twin.number
    FROM cards AS copy
    CROSS JOIN cards AS twin
    WHERE copy.id IN ({marks})
      AND +copy.source_provider = 'tcgplayer'
      AND +copy.tcgplayer_id != ''
      AND twin.tcgplayer_id = copy.tcgplayer_id
      AND +twin.game = +copy.game
      AND LOWER(TRIM(COALESCE(twin.language, ''))) = LOWER(TRIM(COALESCE(copy.language, '')))
      AND COALESCE(+twin.source_provider, '') != 'tcgplayer'
"""

_COPIES_OF_SQL = """
    SELECT copy.id
    FROM cards AS card
    CROSS JOIN cards AS copy
    WHERE card.id IN ({marks})
      AND +card.tcgplayer_id != ''
      AND copy.tcgplayer_id = card.tcgplayer_id
      AND +copy.source_provider = 'tcgplayer'
"""


def _chunks(values: list[str]) -> Iterable[list[str]]:
    for start in range(0, len(values), _SQL_CHUNK):
        yield values[start : start + _SQL_CHUNK]


def _marks(values: list[str]) -> str:
    return ",".join("?" for _ in values)


def collector_number_key(number: Any) -> tuple[str, ...]:
    """The part before "/", as lowercase letter and digit runs without leading
    zeros: "OP01-001/120" -> ("op", "1", "1"). Empty when there is no number."""
    head = str(number or "").split("/", 1)[0].lower()
    return tuple(run.lstrip("0") or "0" for run in re.findall(r"\d+|[^\W\d_]+", head))


def canonical_ids(connection: sqlite3.Connection, card_ids: Iterable[Any]) -> dict[str, str]:
    """{copy id: Scrydex card id} for the TCGplayer-only copies in `card_ids`.
    A copy with no match, or with more than one, is left out."""
    copies = list(dict.fromkeys(card_id for card_id in map(str, card_ids) if COPY_ID_MARKER in card_id))
    twins: dict[str, list[str]] = {}
    for chunk in _chunks(copies):
        for copy_id, copy_number, twin_id, twin_number in connection.execute(
            TWINS_SQL.format(marks=_marks(chunk)), chunk
        ):
            if collector_number_key(copy_number) == collector_number_key(twin_number):
                twins.setdefault(str(copy_id), []).append(str(twin_id))
    return {copy_id: found[0] for copy_id, found in twins.items() if len(found) == 1}


def with_twin_ids(connection: sqlite3.Connection, card_ids: Iterable[Any]) -> set[str]:
    """`card_ids` plus the other row of every pair one of them belongs to, so
    owning either row counts as owning the card."""
    ids = set(map(str, card_ids))
    copies = {card_id for card_id in ids if COPY_ID_MARKER in card_id}
    for chunk in _chunks(sorted(ids - copies)):
        copies.update(str(row[0]) for row in connection.execute(_COPIES_OF_SQL.format(marks=_marks(chunk)), chunk))
    out = set(ids)
    for copy_id, card_id in canonical_ids(connection, copies).items():
        if copy_id in ids or card_id in ids:
            out.update((copy_id, card_id))
    return out


def collapse_card_ids(connection: sqlite3.Connection, card_ids: Iterable[Any]) -> list[str]:
    """Ordered ids with every copy replaced by its Scrydex card, each card once,
    at the better of its two positions."""
    ids = list(map(str, card_ids))
    canonical = canonical_ids(connection, ids)
    return list(dict.fromkeys(canonical.get(card_id, card_id) for card_id in ids))


def drop_copies(connection: sqlite3.Connection, by_id: Mapping[str, _T]) -> dict[str, _T]:
    """`by_id` without the copies whose Scrydex card is in it too."""
    canonical = canonical_ids(connection, by_id)
    return {card_id: value for card_id, value in by_id.items() if canonical.get(card_id) not in by_id}


def collapse_duplicate_cards(
    connection: sqlite3.Connection,
    cards: list[dict[str, Any]],
    load_cards: Callable[[list[str]], Mapping[str, dict[str, Any]]],
) -> list[dict[str, Any]]:
    """collapse_card_ids for card dicts. A Scrydex card missing from the list is
    fetched with `load_cards(ids)`: sometimes only the copy matches the typed
    name, and dropping it would make the card unfindable."""
    canonical = canonical_ids(connection, (card.get("id") for card in cards))
    if not canonical:
        return cards
    by_id = {str(card.get("id")): card for card in cards}
    missing = [card_id for card_id in dict.fromkeys(canonical.values()) if card_id not in by_id]
    if missing:
        by_id.update(load_cards(missing))
    # The copy's name becomes an alias, so later name checks (the all-games
    # relevance gate) still see the words that found the card.
    for copy_id, card_id in canonical.items():
        card, name = by_id.get(card_id), by_id[copy_id].get("name")
        if card is not None and name and name != card.get("name") and "titleAliases" in card:
            by_id[card_id] = {**card, "titleAliases": [*card["titleAliases"], name]}
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for card in cards:
        card_id = str(card.get("id"))
        target = canonical.get(card_id, card_id)
        if target not in by_id:
            target = card_id
        if target not in seen:
            seen.add(target)
            out.append(by_id[target])
    return out
