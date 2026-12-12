"""Sealed product (booster boxes, ETBs, tins, …) catalog from TCGCSV.

Sealed products live as rows in `cards` (`supertype='Sealed'`) rather than a
table of their own: every price, history and ownership table keys off
`cards(id)`, so a row shaped like a card with a TCGplayer product id is priced
by the daily TCGCSV sync with no changes there. The cost is that card-only
features must skip these rows — see `is_sealed_card` and its callers.

They come from TCGCSV (TCGplayer), not Scrydex: Scrydex documents no sealed
price history, and TCGCSV already sets every card's main raw price.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable, Mapping

from catalog_tools import (
    GAME_GUNDAM,
    GAME_LORCANA,
    GAME_ONE_PIECE,
    GAME_POKEMON,
    GAME_RIFTBOUND,
    SEALED_CARD_ID_PREFIX,
    SEALED_SUPERTYPE,
    _table_exists,
    cards_by_ids,
    normalize_game,
    upsert_card,
)
from tcgcsv_adapter import TCGPLAYER_GROUP_ID_BY_SET_ID

SEALED_VARIANT = "Sealed"
TCGCSV_SEALED_SOURCE = "tcgcsv"

# TCGplayer category -> (game, language). Mirrors tcgcsv_adapter.TCGCSV_CATEGORY_IDS.
TCGCSV_CATEGORY_GAME: dict[int, tuple[str, str]] = {
    3: (GAME_POKEMON, "English"),
    85: (GAME_POKEMON, "Japanese"),
    68: (GAME_ONE_PIECE, "English"),
    71: (GAME_LORCANA, "English"),
    86: (GAME_GUNDAM, "English"),
    89: (GAME_RIFTBOUND, "English"),
}

# extendedData fields only CARDS carry. "No Number" alone is not sealed: whole
# vintage Japanese sets are cards without one (TCGCSV group 24207).
_CARD_FIELDS = frozenset({"Number", "Rarity", "CardType", "HP", "Card Type", "Stage"})

# First match wins, so the containers come before what they contain
# ("Booster Bundle Display Case" is a Case, not a Bundle).
_PRODUCT_TYPE_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("Case", re.compile(r"\bcase\b", re.I)),
    ("Display", re.compile(r"\bdisplay\b", re.I)),
    ("Elite Trainer Box", re.compile(r"\belite trainer box\b|\betb\b", re.I)),
    ("Booster Box", re.compile(r"\bbooster box\b", re.I)),
    ("Booster Bundle", re.compile(r"\bbooster bundle\b", re.I)),
    ("Build & Battle", re.compile(r"\bbuild\s*(&|and)\s*battle\b", re.I)),
    ("Tin", re.compile(r"\btin\b", re.I)),
    ("Blister", re.compile(r"\bblister\b", re.I)),
    ("Collection", re.compile(r"\bcollection\b", re.I)),
    ("Booster Pack", re.compile(r"\bbooster pack\b|\bsleeved booster\b", re.I)),
    ("Bundle", re.compile(r"\bbundle\b", re.I)),
    ("Starter Deck", re.compile(r"\bstarter deck\b|\btheme deck\b|\bbattle deck\b", re.I)),
)
SEALED_PRODUCT_TYPES = tuple(label for label, _ in _PRODUCT_TYPE_RULES) + ("Other",)


def _extended_names(product_row: dict[str, Any]) -> set[str]:
    return {
        str(entry.get("name") or "").strip()
        for entry in product_row.get("extendedData") or []
        if isinstance(entry, dict)
    }


def is_sealed_product(product_row: dict[str, Any]) -> bool:
    """A TCGCSV product that is sealed product rather than a card or a code card."""
    name = str(product_row.get("name") or "").strip()
    if not name or not str(product_row.get("productId") or "").strip():
        return False
    if name.lower().startswith("code card"):
        return False
    return not (_extended_names(product_row) & _CARD_FIELDS)


def sealed_product_type(name: str) -> str:
    for label, pattern in _PRODUCT_TYPE_RULES:
        if pattern.search(name or ""):
            return label
    return "Other"


def sealed_card_id(product_id: Any) -> str:
    return f"{SEALED_CARD_ID_PREFIX}{str(product_id).strip()}"


def is_sealed_card(card: dict[str, Any] | sqlite3.Row | None) -> bool:
    """True for a sealed-product row, whether a card dict (`supertype`) or a raw
    `cards` row (`supertype` column)."""
    if card is None:
        return False
    try:
        supertype = card["supertype"]
    except (KeyError, IndexError, TypeError):
        supertype = None
    return str(supertype or "").strip() == SEALED_SUPERTYPE


def _image_url(product_row: dict[str, Any], size: str) -> str | None:
    """TCGplayer CDN art. `_in_1000x1000` / `_400w` / `_200w` all resolve, but
    only once TCGplayer has a photo: presale product (e.g. OP19 boxes, Dec 2026)
    carries `imageCount: 0` and its CDN URL 403s, so it gets no URL and the app
    draws its PRE-ORDER tile. The daily sync fills the URL in once a photo lands."""
    product_id = str(product_row.get("productId") or "").strip()
    if not product_id or product_row.get("imageCount") == 0:
        return None
    if size == "large":
        return f"https://tcgplayer-cdn.tcgplayer.com/product/{product_id}_in_1000x1000.jpg"
    return f"https://tcgplayer-cdn.tcgplayer.com/product/{product_id}_400w.jpg"


def upsert_sealed_products(
    connection: sqlite3.Connection,
    rows: Iterable[tuple[int, dict[str, Any], dict[str, Any]]],
    *,
    pacer: Any = None,
) -> dict[str, int]:
    """Upsert `(category_id, group_row, product_row)` triples that are sealed.

    The payload carries the product id in the same `variants[].marketplaces[]`
    shape as a Scrydex card, which is what the TCGCSV price sync reads — so the
    next price sync prices these rows, snapshot and history included. `set_id`
    stays NULL on purpose: set browse lists cards by `set_id`, and sealed
    product must never appear in a set's card grid or completion. Which set a
    product belongs to rides in the payload instead (`matchedSetIds`, voted
    from the group's own card products — see `group_set_votes`)."""
    rows = list(rows)
    set_ids_by_group = group_set_votes(connection, rows)
    stats = {"seen": 0, "upserted": 0, "skipped_not_sealed": 0, "skipped_unknown_category": 0}
    for category_id, group_row, product_row in rows:
        stats["seen"] += 1
        game_language = TCGCSV_CATEGORY_GAME.get(int(category_id))
        if game_language is None:
            stats["skipped_unknown_category"] += 1
            continue
        if not is_sealed_product(product_row):
            stats["skipped_not_sealed"] += 1
            continue
        game, language = game_language
        if pacer is not None:
            pacer.maybe_commit()
            pacer.mark_write()
        product_id = str(product_row["productId"]).strip()
        name = re.sub(r"\s+", " ", str(product_row.get("name") or "")).strip()
        group_name = str((group_row or {}).get("name") or "").strip()
        released_on = str(((product_row.get("presaleInfo") or {}).get("releasedOn")) or "").strip()
        release_date = released_on[:10] or str((group_row or {}).get("publishedOn") or "")[:10] or None
        upsert_card(
            connection,
            card_id=sealed_card_id(product_id),
            name=name,
            set_name=group_name,
            number="",
            rarity="",
            variant=SEALED_VARIANT,
            language=language,
            game=game,
            source_provider=TCGCSV_SEALED_SOURCE,
            source_record_id=product_id,
            set_id=None,
            set_ptcgo_code=str((group_row or {}).get("abbreviation") or "").strip() or None,
            set_release_date=release_date,
            supertype=SEALED_SUPERTYPE,
            subtypes=[sealed_product_type(name)],
            image_url=_image_url(product_row, "large"),
            image_small_url=_image_url(product_row, "small"),
            tcgplayer_id=product_id,
            source_payload={
                "provider": TCGCSV_SEALED_SOURCE,
                "tcgplayerCategoryId": int(category_id),
                "tcgplayerGroupId": (group_row or {}).get("groupId"),
                "matchedSetIds": set_ids_by_group.get(_group_key(category_id, group_row), []),
                "tcgplayerUrl": product_row.get("url"),
                "variants": [
                    {
                        "name": "normal",
                        "marketplaces": [{"name": "tcgplayer", "product_id": int(product_id)}],
                    }
                ],
            },
        )
        stats["upserted"] += 1
    return stats


def _group_key(category_id: Any, group_row: dict[str, Any] | None) -> tuple[int, int]:
    return int(category_id), _int_or_none((group_row or {}).get("groupId")) or 0


def group_set_votes(
    connection: sqlite3.Connection,
    rows: Iterable[tuple[int, dict[str, Any], dict[str, Any]]],
) -> dict[tuple[int, int], list[str]]:
    """{(category, group): [set_id]} — which catalog set a TCGplayer group is.

    A group holds a set's cards AND its sealed product. Every card product in
    the group that one of our cards claims (`card_tcgplayer_products`, or the
    `cards.tcgplayer_id` column) votes for that card's `set_id`; a set with at
    least half the votes wins. No majority (a mixed promo group) or no claimed
    cards (a sealed-only group) maps to nothing, and `sealed_set_index` falls
    back to the group id / group name."""
    product_group: dict[str, tuple[int, int]] = {}
    for category_id, group_row, product_row in rows:
        if is_sealed_product(product_row):
            continue
        product_id = str(product_row.get("productId") or "").strip()
        if product_id:
            product_group[product_id] = _group_key(category_id, group_row)
    if not product_group:
        return {}
    product_ids = list(product_group)
    sets_by_product: dict[str, set[str]] = defaultdict(set)
    for start in range(0, len(product_ids), 400):
        chunk = product_ids[start : start + 400]
        placeholders = ",".join("?" for _ in chunk)
        for product_id, set_id in connection.execute(
            f"""
            SELECT p.product_id, c.set_id FROM card_tcgplayer_products p
            JOIN cards c ON c.id = p.card_id
            WHERE p.product_id IN ({placeholders})
              AND c.set_id IS NOT NULL AND c.set_id != '' AND c.supertype IS NOT ?
            UNION
            SELECT c.tcgplayer_id, c.set_id FROM cards c
            WHERE c.tcgplayer_id IN ({placeholders})
              AND c.set_id IS NOT NULL AND c.set_id != '' AND c.supertype IS NOT ?
            """,
            (*chunk, SEALED_SUPERTYPE, *chunk, SEALED_SUPERTYPE),
        ):
            sets_by_product[str(product_id)].add(str(set_id))
    votes: dict[tuple[int, int], Counter] = defaultdict(Counter)
    for product_id, set_ids in sets_by_product.items():
        for set_id in set_ids:
            votes[product_group[product_id]][set_id] += 1
    mapping: dict[tuple[int, int], list[str]] = {}
    for key, counter in votes.items():
        (top, top_votes), = counter.most_common(1)
        if top_votes * 2 >= sum(counter.values()):
            mapping[key] = [top]
    return mapping


def normalize_group_name(value: Any) -> str:
    """A TCGplayer group name and a catalog set name folded to compare equal:
    "SV08: Surging Sparks" / "Surging Sparks", "SWSH01: Sword & Shield Base
    Set" / "Sword & Shield", "Base Set" / "Base"."""
    text = re.sub(r"^\s*[A-Za-z0-9+.\-]{1,8}:\s*", "", str(value or ""))
    text = re.sub(r"^\s*(SM|XY|BW|DP|HGSS|EX|SWSH|SV|ME)\s+-\s+", "", text)
    text = unicodedata.normalize("NFD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch)).casefold()
    text = text.replace("&", " and ")
    text = re.sub(r"[^a-z0-9]+", " ", text).strip()
    text = re.sub(r"^pokemon ", "", text)
    text = re.sub(r"\bbase set$", "base", text)
    return re.sub(r" base$", "", text) or text


def _parse_payload(raw: Any) -> dict[str, Any]:
    try:
        payload = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _int_or_none(value: Any) -> int | None:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    return number or None


# Every sealed id starts with SEALED_CARD_ID_PREFIX ("tcgp-sealed-"); "." sorts
# right after "-", so [prefix, upper) is exactly them, on the primary key.
_SEALED_ID_UPPER = SEALED_CARD_ID_PREFIX[:-1] + chr(ord(SEALED_CARD_ID_PREFIX[-1]) + 1)


def sealed_set_index(
    connection: sqlite3.Connection,
    *,
    game: str,
    set_aliases: Mapping[str, str] | None = None,
) -> dict[str, list[str]]:
    """{expansion_id: [sealed card id…]} for one game, newest products first.

    Per sealed product, the first rule that names a set wins:
      1. `matchedSetIds` stamped at ingest (the group's own cards voted);
      2. the product's TCGplayer group IS the set's group (a TCGplayer-only
         set's payload `tcgplayerGroupId`, or a hand-verified alias);
      3. the group name equals exactly one set's name, same language.
    No match = the product belongs to no set (that set shows no SEALED).

    `set_aliases` ({TCGplayer-only group set id: Scrydex set id},
    expansion_dedupe.py) folds a paired group set into its Scrydex twin: its
    sealed lands there, and the twins count as one name match."""
    normalized_game = normalize_game(game)
    aliases = dict(set_aliases or {})
    expansions = connection.execute(
        "SELECT id, name, language, source_payload_json FROM expansions WHERE +game = ?",
        (normalized_game,),
    ).fetchall()
    if not expansions:
        return {}
    known_ids = {str(row["id"]) for row in expansions}
    by_group: dict[int, str] = {}
    by_name: dict[tuple[str, str], list[str]] = defaultdict(list)
    for row in expansions:
        expansion_id = str(row["id"])
        group_id = _int_or_none(_parse_payload(row["source_payload_json"]).get("tcgplayerGroupId"))
        if group_id is None:
            group_id = TCGPLAYER_GROUP_ID_BY_SET_ID.get(expansion_id)
        if group_id is not None:
            by_group.setdefault(group_id, expansion_id)
        name_key = normalize_group_name(row["name"])
        if name_key:
            by_name[(str(row["language"] or "").casefold(), name_key)].append(expansion_id)

    index: dict[str, list[str]] = defaultdict(list)
    rows = connection.execute(
        "SELECT id, set_name, language, source_payload_json FROM cards "
        "WHERE id >= ? AND id < ? AND supertype = ? AND +game = ? "
        "ORDER BY set_release_date DESC, name ASC, id ASC",
        (SEALED_CARD_ID_PREFIX, _SEALED_ID_UPPER, SEALED_SUPERTYPE, normalized_game),
    ).fetchall()
    for row in rows:
        payload = _parse_payload(row["source_payload_json"])
        targets = [
            str(set_id) for set_id in (payload.get("matchedSetIds") or [])
            if str(set_id) in known_ids
        ]
        if not targets:
            group_id = _int_or_none(payload.get("tcgplayerGroupId"))
            if group_id is not None and group_id in by_group:
                targets = [by_group[group_id]]
            else:
                named = by_name.get(
                    (str(row["language"] or "").casefold(), normalize_group_name(row["set_name"])), []
                )
                named = list(dict.fromkeys(aliases.get(set_id, set_id) for set_id in named))
                targets = named if len(named) == 1 else []
        for expansion_id in dict.fromkeys(aliases.get(set_id, set_id) for set_id in targets):
            index[expansion_id].append(str(row["id"]))
    return dict(index)


def _sealed_where(query: str, *, games: tuple[str, ...] | None) -> tuple[list[str], list[Any]]:
    """WHERE clauses shared by the sealed search, its filtered form and its count."""
    tokens = [token for token in re.split(r"\s+", str(query or "").strip().lower()) if token]
    # A product with no photo yet (presale) IS listed: the app draws a
    # PRE-ORDER tile from its set code, type and release date (owner, 2026-12-06).
    where = ["supertype = ?"]
    params: list[Any] = [SEALED_SUPERTYPE]
    if games is not None:
        where.append(f"+game IN ({','.join('?' for _ in games)})")
        params.extend(games)
    for token in tokens:
        where.append("(LOWER(name) LIKE ? OR LOWER(set_name) LIKE ?)")
        params.extend([f"%{token}%", f"%{token}%"])
    return where, params


def count_sealed_products(connection: sqlite3.Connection, query: str, *, games: tuple[str, ...] | None) -> int:
    """How many sealed products `search_sealed_products` would match (all pages)."""
    where, params = _sealed_where(query, games=games)
    row = connection.execute(f"SELECT COUNT(*) FROM cards WHERE {' AND '.join(where)}", params).fetchone()
    return int(row[0] or 0) if row else 0


def search_sealed_products(
    connection: sqlite3.Connection,
    query: str,
    *,
    game: str | None,
    limit: int = 20,
    offset: int = 0,
) -> list[dict[str, Any]]:
    """Sealed products whose name or set contains every query token.

    A plain LIKE scan is enough: there are ~7k sealed rows, a small slice of
    the catalog, and `supertype` narrows to them first. `game=None` searches
    every game (typed queries do, like card search)."""
    where, params = _sealed_where(query, games=None if game is None else (normalize_game(game),))
    if not str(query or "").strip():
        # The landing's SEALED (no query): trending first, never a no-photo box first.
        games = (normalize_game(game),) if game is not None else tuple(
            dict.fromkeys(g for g, _ in TCGCSV_CATEGORY_GAME.values())
        )
        ids = landing_sealed_ids(connection, where, list(params), games=games)
        page_ids = ids[max(0, int(offset)) : max(0, int(offset)) + max(1, min(int(limit), 100))]
        by_id = cards_by_ids(connection, page_ids)
        return [by_id[card_id] for card_id in page_ids if card_id in by_id]
    params.extend([max(1, min(int(limit), 100)), max(0, int(offset))])
    rows = connection.execute(
        f"SELECT id FROM cards WHERE {' AND '.join(where)} "
        # Newest sets first, then by name, so "prismatic" leads with the set's
        # own boxes rather than an alphabetical mix.
        "ORDER BY set_release_date DESC, name ASC, id ASC LIMIT ? OFFSET ?",
        params,
    ).fetchall()
    ids = [str(row[0]) for row in rows]
    by_id = cards_by_ids(connection, ids)
    return [by_id[card_id] for card_id in ids if card_id in by_id]


_SEALED_PRICE_COLUMNS = (
    "card_id, main_raw_market_price, main_raw_low_price, main_raw_mid_price, main_raw_high_price, "
    "main_raw_direct_low_price, main_raw_variant, main_raw_updated_at"
)


# Landing SEALED (owner, 2026-12-07: "trending sealed sets", no photo-less boxes first).
TRENDING_SEALED_WINDOW_DAYS = 30
TRENDING_SEALED_MIN_PRICE_USD = 40.0
# Trending = current product people follow, not a 2017 blister that ticked up.
TRENDING_SEALED_RECENT_DAYS = 730
TRENDING_SEALED_MAX_CHANGE = 3.0  # +300%: past this it is a data glitch, not a trend
TRENDING_SEALED_COUNT = 12
LANDING_SEALED_PER_SET = 2


def _per_set(rows: list[tuple[str, str]], per_set: int) -> list[str]:
    counts: dict[str, int] = defaultdict(int)
    out: list[str] = []
    for card_id, set_name in rows:
        if counts[set_name] < per_set:
            counts[set_name] += 1
            out.append(card_id)
    return out


_LANDING_CACHE_TTL_SECONDS = 600.0
_landing_cache: dict[tuple[Any, ...], tuple[float, list[str]]] = {}


def landing_sealed_ids(
    connection: sqlite3.Connection, where: list[str], params: list[Any], *, games: tuple[str, ...]
) -> list[str]:
    """`_landing_sealed_ids`, remembered 10 minutes per filter (every Search open asks)."""
    key = (tuple(where), tuple(params), games)
    hit = _landing_cache.get(key)
    now = time.monotonic()
    if hit and now - hit[0] < _LANDING_CACHE_TTL_SECONDS:
        return hit[1]
    ids = _landing_sealed_ids(connection, where, params, games=games)
    if len(_landing_cache) > 32:
        _landing_cache.clear()
    _landing_cache[key] = (now, ids)
    return ids


def _recent_set_sealed_ids(connection: sqlite3.Connection, games: tuple[str, ...]) -> set[str]:
    """Sealed products matched to a real set (sealed_set_index) released in the
    last TRENDING_SEALED_RECENT_DAYS. Product release dates alone are unreliable
    (POP Series packs and "Miscellaneous" groups carry new dates)."""
    today = datetime.now(timezone.utc).date()
    cutoff = (today - timedelta(days=TRENDING_SEALED_RECENT_DAYS)).isoformat()
    out: set[str] = set()
    for game in games:
        recent_sets = {
            str(row[0])
            for row in connection.execute(
                "SELECT id FROM expansions WHERE +game = ? AND release_date >= ? AND release_date <= ?",
                (game, cutoff, today.isoformat()),
            )
        }
        if not recent_sets:
            continue
        for expansion_id, ids in sealed_set_index(connection, game=game).items():
            if expansion_id in recent_sets:
                out.update(ids)
    return out


def _landing_sealed_ids(
    connection: sqlite3.Connection, where: list[str], params: list[Any], *, games: tuple[str, ...]
) -> list[str]:
    """Every sealed id the filter matches, in landing order:
      1. trending: biggest 30-day main-price risers (>= $40, photo, released in the
         last 2 years), 2 per set;
      2. the rest of those current sets' products, priciest first, 2 per set;
      3. every other product with a photo, newest first;
      4. products with no photo yet (presale), last."""
    rows = connection.execute(
        f"SELECT id, set_name, set_release_date, image_url FROM cards WHERE {' AND '.join(where)} "
        "ORDER BY set_release_date DESC, name ASC, id ASC",
        params,
    ).fetchall()
    today = datetime.now(timezone.utc).date().isoformat()
    with_photo = [row for row in rows if row["image_url"]]
    released = [row for row in with_photo if str(row["set_release_date"] or "") <= today]
    set_of = {str(row["id"]): str(row["set_name"] or "") for row in rows}
    prices = sealed_market_prices_usd(connection, [str(row["id"]) for row in released])

    trending: list[tuple[str, str]] = []
    current = _recent_set_sealed_ids(connection, games)
    priced = [
        card_id for card_id, price in prices.items()
        if price >= TRENDING_SEALED_MIN_PRICE_USD and card_id in current
    ]
    if priced and _table_exists(connection, "card_price_history_daily"):
        since = (datetime.now(timezone.utc).date() - timedelta(days=TRENDING_SEALED_WINDOW_DAYS)).isoformat()
        then: dict[str, float] = {}
        for start in range(0, len(priced), 500):
            chunk = priced[start : start + 500]
            marks = ",".join("?" for _ in chunk)
            # The last daily price on or before the window start, per product.
            for row in connection.execute(
                f"SELECT card_id, main_raw_market_price FROM card_price_history_daily h "
                f"WHERE card_id IN ({marks}) AND price_date <= ? AND main_raw_market_price > 0 "
                "AND price_date = (SELECT MAX(price_date) FROM card_price_history_daily "
                "WHERE card_id = h.card_id AND price_date <= ? AND main_raw_market_price > 0)",
                (*chunk, since, since),
            ):
                then[str(row[0])] = float(row[1])
        changes = [
            (prices[card_id] / then[card_id] - 1.0, card_id)
            for card_id in priced
            if card_id in then and 0 < prices[card_id] / then[card_id] - 1.0 <= TRENDING_SEALED_MAX_CHANGE
        ]
        changes.sort(reverse=True)
        trending = [(card_id, set_of[card_id]) for _, card_id in changes]
    first = _per_set(trending, LANDING_SEALED_PER_SET)[:TRENDING_SEALED_COUNT]

    recent = sorted(
        (row for row in released if str(row["id"]) in current and str(row["id"]) in prices),
        key=lambda row: -prices[str(row["id"])],
    )
    taken = set(first)
    second = [card_id for card_id in _per_set([(str(row["id"]), set_of[str(row["id"])]) for row in recent],
                                              LANDING_SEALED_PER_SET) if card_id not in taken]
    taken.update(second)
    remaining = [(str(row["id"]), set_of[str(row["id"])]) for row in with_photo if str(row["id"]) not in taken]
    # Two per set first (newest sets lead), so one big set can't fill the rail; then the rest.
    spread = _per_set(remaining, LANDING_SEALED_PER_SET)
    spread_set = set(spread)
    rest = spread + [card_id for card_id, _ in remaining if card_id not in spread_set]
    no_photo = [str(row["id"]) for row in rows if not row["image_url"]]
    return first + second + rest + no_photo


def sealed_market_prices_usd(connection: sqlite3.Connection, card_ids: list[str]) -> dict[str, float]:
    """USD market price per sealed product: the TCGCSV main lane, gated exactly
    like the tile's pricing summary (flag + freshness). Absent = unpriced."""
    from catalog_tools import _table_exists, resolve_main_raw_summary_from_row

    prices: dict[str, float] = {}
    if not card_ids or not _table_exists(connection, "card_price_snapshots"):
        return prices
    for start in range(0, len(card_ids), 500):
        chunk = card_ids[start : start + 500]
        placeholders = ",".join("?" for _ in chunk)
        for row in connection.execute(
            f"SELECT {_SEALED_PRICE_COLUMNS} FROM card_price_snapshots WHERE card_id IN ({placeholders})",
            chunk,
        ):
            summary = resolve_main_raw_summary_from_row(row)
            market = summary.get("market") if summary else None
            if isinstance(market, (int, float)) and not isinstance(market, bool) and market > 0:
                prices[str(row["card_id"])] = float(market)
    return prices


def search_sealed_products_filtered(
    connection: sqlite3.Connection,
    query: str,
    *,
    games: tuple[str, ...] | None,
    price_min: float | None,
    price_max: float | None,
    sort: str,
    limit: int,
    offset: int,
) -> tuple[list[dict[str, Any]], dict[str, float]]:
    """`search_sealed_products` with a market-price range and sort
    (price_asc / price_desc / newest; anything else keeps its order). The
    sealed catalog is small (~7k rows), so the whole match set is priced and
    ordered in Python. Returns (page cards, {card_id: USD market})."""
    cards, prices, _total = search_sealed_products_filtered_with_total(
        connection, query, games=games, price_min=price_min, price_max=price_max,
        sort=sort, limit=limit, offset=offset,
    )
    return cards, prices


def search_sealed_products_filtered_with_total(
    connection: sqlite3.Connection,
    query: str,
    *,
    games: tuple[str, ...] | None,
    price_min: float | None,
    price_max: float | None,
    sort: str,
    limit: int,
    offset: int,
) -> tuple[list[dict[str, Any]], dict[str, float], int]:
    """`search_sealed_products_filtered` plus the match count after the price range."""
    where, params = _sealed_where(query, games=games)
    ids = [
        str(row[0])
        for row in connection.execute(
            f"SELECT id FROM cards WHERE {' AND '.join(where)} "
            "ORDER BY set_release_date DESC, name ASC, id ASC",
            params,
        )
    ]
    prices = sealed_market_prices_usd(connection, ids)
    if price_min is not None or price_max is not None:
        ids = [
            card_id for card_id in ids
            if card_id in prices
            and (price_min is None or prices[card_id] >= price_min - 1e-9)
            and (price_max is None or prices[card_id] <= price_max + 1e-9)
        ]
    order = {card_id: index for index, card_id in enumerate(ids)}
    if sort == "price_asc":
        ids.sort(key=lambda card_id: (card_id not in prices, prices.get(card_id, 0.0), order[card_id]))
    elif sort == "price_desc":
        ids.sort(key=lambda card_id: (card_id not in prices, -prices.get(card_id, 0.0), order[card_id]))
    # newest / relevance: the base order already is release date desc, name, id.
    page_ids = ids[max(0, int(offset)) : max(0, int(offset)) + max(1, min(int(limit), 101))]
    by_id = cards_by_ids(connection, page_ids)
    return [by_id[card_id] for card_id in page_ids if card_id in by_id], prices, len(ids)
