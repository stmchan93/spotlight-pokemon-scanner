"""Home "For you": per-user card suggestions (docs/for-you-card-suggestions-plan-2026-12-06.md).

Plain scoring over data we already have: no LLM, no provider calls, prices
read from ``card_price_history_daily`` only. Each user gets 30-60 cards they
don't own, ranked by FIT (set gaps, same Pokémon/character, same artist, art
tags, ``card_similar`` neighbours, watchlist neighbours, price band); the
DIPPING / RISING modes re-sort the same rows by fit x price move. We never
claim a buy signal (docs/what-to-buy-plan-2026-09-24.md): moves are numbers.

- ``rebuild_user`` writes ``user_card_suggestions`` + ``user_card_suggestion_state``.
- ``build_payload`` serves GET /api/v1/me/for-you (rebuilds inline when stale,
  capped by ``FAST_CAPS`` and one-at-a-time).
- ``main`` is the nightly job (run_for_you_vm.sh) for users active in 30 days.

Every read and write is scoped to one ``owner_user_id``.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sqlite3
import sys
import threading
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterable

from catalog_tools import SEALED_SUPERTYPE, _table_columns, _table_exists, connect
from duplicate_cards import canonical_ids, drop_copies, with_twin_ids
from feed_prices import latest_price_date, round_money, round_pct
from market_movers import MAX_STEP_MULTIPLE, NOW_TOLERANCE_DAYS, THEN_TOLERANCE_DAYS, _as_float, _is_japanese
from similar_cards import _cards_by_id, base_name, base_name_key

FLAG_ENV = "FOR_YOU_ENABLED"
MODES = ("all", "dipping", "rising")
DEFAULT_LIMIT = 20
MAX_LIMIT = 60

# --- tuning defaults ---------------------------------------------------------
MAX_ROWS = 60            # rows kept per user
FIT_ROWS = 40            # best-fit rows always kept; the rest go to dipping/rising
MODE_ROWS = 10           # extra rows kept for each of dipping / rising
MIN_SET_COMPLETION = 0.5  # set gaps only from sets you're >= 50% through
MIN_SET_SIZE = 5
MIN_ARTIST_OWNED = 3
TOP_OWNED_SPECIES = 10
PRICE_WINDOW_DAYS = 30
MIN_HISTORY_DAYS = 14    # fewer points = no move shown
MIN_PRICE_USD = 0.5
MOVE_MIN_PCT = 3.0       # |move_30d| needed to appear under DIPPING / RISING
MOVE_SATURATION_PCT = 30.0
TAG_MIN_CONFIDENCE = 0.6
TAG_FACETS = ("mood", "scene", "activity")
DOMINANT_TAGS = 6
WEIGHTS = {
    "set_gap": 0.35,
    "set_finish": 0.10,
    "species": 0.25,
    "artist": 0.15,
    "art_tags": 0.15,
    "similar": 0.15,
    "watch_neighbor": 0.20,
    "price_band": 0.10,
}
# Freshness: a card shown on this many days without a card-page open sinks.
FRESHNESS_SHOWN_DAYS = 4
FRESHNESS_DECAY = 0.85
FRESHNESS_FLOOR = 0.4
DISMISS_SPECIES_DECAY = 0.85
DISMISS_FLOOR = 0.5
ROTATION_JITTER = 0.04   # daily per-card jitter so near-ties rotate
SPECIES_SOFT_CAP = 3     # beyond this many of one Pokémon/character, each extra sinks
SPECIES_DECAY = 0.75
HOME_IMPRESSION_SLOTS = 4  # first-page rows counted as "shown"
# Staleness
STALE_AFTER_HOURS = 30
INLINE_MIN_INTERVAL_SECONDS = 60
ACTIVE_DAYS = 30
_CHUNK = 900


@dataclass(frozen=True)
class Caps:
    gap_sets: int
    per_set: int
    species_seeds: int
    per_species: int
    artists: int
    per_artist: int
    similar_seeds: int
    per_similar: int
    tag_groups: int
    watch_seeds: int
    per_watch: int
    max_candidates: int


FULL_CAPS = Caps(6, 60, TOP_OWNED_SPECIES, 40, 3, 40, 30, 12, 80, 25, 20, 1200)
# Request-time rebuild: smaller pools and no artist scan (cards.artist has no index).
FAST_CAPS = Caps(4, 40, 8, 25, 0, 0, 15, 10, 40, 15, 12, 500)

_inline_lock = threading.Lock()

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS user_card_suggestions (
    owner_user_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    rank INTEGER NOT NULL,
    fit_score REAL NOT NULL,
    base_fit REAL NOT NULL,
    sources_json TEXT NOT NULL DEFAULT '[]',
    price_usd REAL NOT NULL,
    avg_30d_usd REAL,
    move_30d_pct REAL,
    move_7d_pct REAL,
    history_days INTEGER NOT NULL DEFAULT 0,
    computed_at TEXT NOT NULL,
    PRIMARY KEY (owner_user_id, card_id)
);
CREATE INDEX IF NOT EXISTS idx_user_card_suggestions_rank ON user_card_suggestions(owner_user_id, rank);
CREATE TABLE IF NOT EXISTS user_card_suggestion_state (
    owner_user_id TEXT PRIMARY KEY,
    computed_at TEXT NOT NULL,
    inputs_signature TEXT NOT NULL,
    reason TEXT,
    candidate_count INTEGER NOT NULL DEFAULT 0,
    stored_count INTEGER NOT NULL DEFAULT 0,
    elapsed_ms REAL NOT NULL DEFAULT 0,
    fast INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_card_suggestion_feedback (
    owner_user_id TEXT NOT NULL,
    card_id TEXT NOT NULL,
    shown_days INTEGER NOT NULL DEFAULT 0,
    first_shown_at TEXT,
    last_shown_on TEXT,
    dismissed_at TEXT,
    PRIMARY KEY (owner_user_id, card_id)
);
"""


def ensure_schema(connection: sqlite3.Connection) -> None:
    """Three small, empty-at-birth tables; no index on any existing table."""
    connection.executescript(SCHEMA_SQL)
    connection.commit()


def normalize_mode(value: Any) -> str | None:
    mode = str(value or "all").strip().lower()
    return mode if mode in MODES else None


def clamp_limit(value: Any) -> int:
    try:
        limit = int(value)
    except (TypeError, ValueError):
        return DEFAULT_LIMIT
    return max(1, min(limit, MAX_LIMIT))


def parse_cursor(value: Any) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return 0


def _utc(now: datetime | None) -> datetime:
    return now or datetime.now(timezone.utc)


def _chunks(values: list[str]) -> Iterable[list[str]]:
    for offset in range(0, len(values), _CHUNK):
        yield values[offset : offset + _CHUNK]


def _is_sealed(card_id: str, supertype: str | None) -> bool:
    return (supertype or "") == SEALED_SUPERTYPE or card_id.startswith("tcgp-sealed-")


def _species_eligible(game: str | None, supertype: str | None) -> bool:
    if (game or "pokemon") != "pokemon":
        return (supertype or "") != SEALED_SUPERTYPE
    return (supertype or "").lower().startswith("pok")


# --- profile -----------------------------------------------------------------


@dataclass
class _Card:
    card_id: str
    name: str
    set_id: str | None
    artist: str | None
    supertype: str | None
    game: str
    language: str | None
    value: float = 0.0

    @property
    def species(self) -> str | None:
        if not _species_eligible(self.game, self.supertype):
            return None
        return base_name_key(self.name, game=self.game, supertype=self.supertype) or None


@dataclass
class Profile:
    owner: str
    owned: dict[str, _Card]
    watched: dict[str, _Card]
    dismissed: set[str]
    shown: dict[str, tuple[int, str | None]]  # card_id -> (shown_days, first_shown_at)


def _card_rows(connection: sqlite3.Connection, sql: str, owner: str, price_col: str) -> dict[str, _Card]:
    game_col = "c.game" if "game" in _table_columns(connection, "cards") else "'pokemon'"
    out: dict[str, _Card] = {}
    for row in connection.execute(sql.format(game=game_col, price=price_col), (owner,)):
        card_id = str(row[0])
        out[card_id] = _Card(card_id, row[1] or "", row[2], row[3], row[4], row[5] or "pokemon", row[6],
                             float(row[7] or 0.0))
    return out


def load_profile(connection: sqlite3.Connection, owner: str) -> Profile:
    deck_price = "d.added_market_price" if "added_market_price" in _table_columns(connection, "deck_entries") else "0"
    owned = _card_rows(
        connection,
        """
        SELECT d.card_id, c.name, c.set_id, c.artist, c.supertype, {game}, c.language, MAX(COALESCE({price}, 0))
        FROM deck_entries d JOIN cards c ON c.id = d.card_id
        WHERE d.owner_user_id = ? AND d.quantity > 0
        GROUP BY d.card_id
        """,
        owner,
        deck_price,
    )
    watched: dict[str, _Card] = {}
    if _table_exists(connection, "card_favorites"):
        fav_price = "f.added_market_price" if "added_market_price" in _table_columns(connection, "card_favorites") else "0"
        watched = _card_rows(
            connection,
            """
            SELECT f.card_id, c.name, c.set_id, c.artist, c.supertype, {game}, c.language, MAX(COALESCE({price}, 0))
            FROM card_favorites f JOIN cards c ON c.id = f.card_id
            WHERE f.owner_user_id = ?
            GROUP BY f.card_id
            """,
            owner,
            fav_price,
        )
    dismissed: set[str] = set()
    shown: dict[str, tuple[int, str | None]] = {}
    for row in connection.execute(
        "SELECT card_id, shown_days, first_shown_at, dismissed_at FROM user_card_suggestion_feedback "
        "WHERE owner_user_id = ?",
        (owner,),
    ):
        if row[3]:
            dismissed.add(str(row[0]))
        shown[str(row[0])] = (int(row[1] or 0), row[2])
    return Profile(owner, owned, watched, dismissed, shown)


def inputs_signature(connection: sqlite3.Connection, owner: str) -> str:
    """Changes when the owner's collection or watchlist changes (indexed reads)."""
    deck = connection.execute(
        "SELECT COUNT(*), MAX(updated_at), SUM(quantity) FROM deck_entries WHERE owner_user_id = ? AND quantity > 0",
        (owner,),
    ).fetchone()
    fav = (0, None)
    if _table_exists(connection, "card_favorites"):
        fav = connection.execute(
            "SELECT COUNT(*), MAX(created_at) FROM card_favorites WHERE owner_user_id = ?", (owner,)
        ).fetchone()
    return f"d{deck[0]}:{deck[1] or ''}:{deck[2] or 0}|w{fav[0]}:{fav[1] or ''}"


# --- art tags ----------------------------------------------------------------


def _art_groups(connection: sqlite3.Connection, card_ids: list[str]) -> dict[str, str]:
    if not card_ids or not _table_exists(connection, "card_art_group_members"):
        return {}
    out: dict[str, str] = {}
    for chunk in _chunks(card_ids):
        for card_id, group in connection.execute(
            f"SELECT card_id, art_group_id FROM card_art_group_members WHERE card_id IN ({','.join('?' * len(chunk))})",
            chunk,
        ):
            out[str(card_id)] = str(group)
    return out


def _group_tags(connection: sqlite3.Connection, group_ids: Iterable[str]) -> dict[str, dict[str, set[str]]]:
    """group -> {"tags": {"mood:cute", ...}, "dex": {"6", ...}} (confident tags only)."""
    ids = sorted(set(group_ids))
    out: dict[str, dict[str, set[str]]] = {}
    if not ids or not _table_exists(connection, "card_art_tags"):
        return out
    facets = (*TAG_FACETS, "pokemon")
    for chunk in _chunks(ids):
        for group, facet, value, role in connection.execute(
            f"SELECT art_group_id, facet, value, role FROM card_art_tags "
            f"WHERE art_group_id IN ({','.join('?' * len(chunk))}) "
            f"AND facet IN ({','.join('?' * len(facets))}) AND confidence >= ?",
            (*chunk, *facets, TAG_MIN_CONFIDENCE),
        ):
            entry = out.setdefault(str(group), {"tags": set(), "dex": set()})
            if facet == "pokemon":
                if role == "main":
                    entry["dex"].add(str(value))
            elif value not in ("other", "none_visible"):
                entry["tags"].add(f"{facet}:{value}")
    return out


def _hash01(*parts: str) -> float:
    digest = hashlib.sha1("|".join(parts).encode("utf-8")).digest()
    return int.from_bytes(digest[:4], "big") / 0xFFFFFFFF


# --- candidates --------------------------------------------------------------


@dataclass
class _Candidate:
    sources: set[str] = field(default_factory=set)
    similar: float = 0.0


@dataclass
class _Taste:
    set_progress: dict[str, tuple[int, int]]  # qualifying set_id -> (owned, total)
    species: set[str]
    dex: set[str]
    artists: dict[str, int]
    dominant_tags: list[str]
    watch_species: set[str]
    price_median: float | None


def _set_progress(connection: sqlite3.Connection, owned: dict[str, _Card], caps: Caps) -> dict[str, tuple[int, int]]:
    owned_by_set: dict[str, int] = Counter(
        card.set_id for card in owned.values() if card.set_id and not _is_sealed(card.card_id, card.supertype)
    )
    if not owned_by_set:
        return {}
    totals: dict[str, int] = {}
    set_ids = list(owned_by_set)
    for chunk in _chunks(set_ids):
        for set_id, total in connection.execute(
            f"SELECT set_id, COUNT(*) FROM cards WHERE set_id IN ({','.join('?' * len(chunk))}) "
            "AND COALESCE(supertype, '') <> ? GROUP BY set_id",
            (*chunk, SEALED_SUPERTYPE),
        ):
            totals[str(set_id)] = int(total)
    qualifying = [
        (set_id, owned_by_set[set_id], totals.get(set_id, 0))
        for set_id in set_ids
        if totals.get(set_id, 0) >= MIN_SET_SIZE
        and owned_by_set[set_id] / totals[set_id] >= MIN_SET_COMPLETION
        and owned_by_set[set_id] < totals[set_id]
    ]
    qualifying.sort(key=lambda item: (-item[1] / item[2], item[2] - item[1], item[0]))
    return {set_id: (count, total) for set_id, count, total in qualifying[: caps.gap_sets]}


def _median(values: list[float]) -> float | None:
    values = sorted(v for v in values if v and v > 0)
    if not values:
        return None
    mid = len(values) // 2
    return values[mid] if len(values) % 2 else (values[mid - 1] + values[mid]) / 2


def build_taste(connection: sqlite3.Connection, profile: Profile, caps: Caps) -> _Taste:
    owned = profile.owned
    top = sorted(owned.values(), key=lambda c: (-c.value, c.card_id))
    top_species = [c for c in top if c.species][: TOP_OWNED_SPECIES]
    groups = _art_groups(connection, list(owned))
    tags_by_group = _group_tags(connection, groups.values())
    dex: set[str] = set()
    for card in top_species:
        group = groups.get(card.card_id)
        if group:
            dex |= tags_by_group.get(group, {}).get("dex", set())
    tag_counts: Counter[str] = Counter()
    for group in set(groups.values()):
        tag_counts.update(tags_by_group.get(group, {}).get("tags", set()))
    tagged = len(set(groups.values()))
    floor = max(2, math.ceil(tagged * 0.2))
    dominant = [tag for tag, count in tag_counts.most_common(DOMINANT_TAGS) if count >= floor]
    artist_counts: Counter[str] = Counter(
        c.artist.strip().casefold() for c in owned.values() if c.artist and c.artist.strip()
    )
    artists = {a: n for a, n in artist_counts.most_common() if n >= MIN_ARTIST_OWNED}
    return _Taste(
        set_progress=_set_progress(connection, owned, caps),
        species={c.species for c in top_species if c.species},
        dex=dex,
        artists=artists,
        dominant_tags=dominant,
        watch_species={c.species for c in profile.watched.values() if c.species},
        price_median=_median([c.value for c in (*owned.values(), *profile.watched.values())]),
    )


def _name_prefix_ids(connection: sqlite3.Connection, display: str, limit: int) -> list[tuple[str, str]]:
    """(id, name) for names starting with ``display``; rides idx_cards_name_set_number."""
    if not display:
        return []
    return [
        (str(r[0]), r[1] or "")
        for r in connection.execute(
            "SELECT id, name FROM cards WHERE name >= ? AND name < ? LIMIT ?",
            (display, display + "\U0010ffff", limit),
        )
    ]


def gather_candidates(
    connection: sqlite3.Connection,
    profile: Profile,
    taste: _Taste,
    caps: Caps,
    *,
    artist_lookup: Callable[[str], list[str]] | None = None,
    day: str = "",
) -> dict[str, _Candidate]:
    # Either row of a card listed twice blocks both (duplicate_cards.py).
    blocked = with_twin_ids(connection, {*profile.owned, *profile.watched, *profile.dismissed})
    out: dict[str, _Candidate] = {}

    def add(card_id: str, source: str, similar: float = 0.0) -> None:
        if card_id in blocked:
            return
        if card_id not in out and len(out) >= caps.max_candidates:
            return
        candidate = out.setdefault(card_id, _Candidate())
        candidate.sources.add(source)
        candidate.similar = max(candidate.similar, similar)

    # 1. Set gaps, closest-to-complete first.
    for set_id in taste.set_progress:
        rows = connection.execute(
            "SELECT id FROM cards WHERE set_id = ? AND COALESCE(supertype, '') <> ? ORDER BY id",
            (set_id, SEALED_SUPERTYPE),
        ).fetchall()
        missing = [str(r[0]) for r in rows if str(r[0]) not in profile.owned]
        for card_id in missing[: caps.per_set]:
            add(card_id, "set_gap")

    # 2. Watchlist neighbours: other printings / alt arts of watched cards.
    watched = sorted(profile.watched.values(), key=lambda c: c.card_id)[: caps.watch_seeds]
    for card in watched:
        key = card.species
        if not key:
            continue
        display = base_name(card.name, game=card.game, supertype=card.supertype)
        for card_id, name in _name_prefix_ids(connection, display, caps.per_watch * 3):
            if base_name_key(name, game=card.game) == key:
                add(card_id, "watch_neighbor")
    if watched and _table_exists(connection, "card_language_links"):
        ids = [c.card_id for c in watched]
        for (counterpart,) in connection.execute(
            f"SELECT counterpart_card_id FROM card_language_links WHERE card_id IN ({','.join('?' * len(ids))})", ids
        ):
            add(str(counterpart), "watch_neighbor")

    # 3. Same Pokémon / character as your top owned (by name, then by art dex).
    top = sorted(profile.owned.values(), key=lambda c: (-c.value, c.card_id))
    seen_species: set[str] = set()
    for card in top:
        key = card.species
        if not key or key in seen_species:
            continue
        seen_species.add(key)
        if len(seen_species) > caps.species_seeds:
            break
        display = base_name(card.name, game=card.game, supertype=card.supertype)
        for card_id, name in _name_prefix_ids(connection, display, caps.per_species * 3)[: caps.per_species * 3]:
            if base_name_key(name, game=card.game) == key:
                add(card_id, "species")
    if taste.dex and _table_exists(connection, "card_art_tags"):
        for dex in sorted(taste.dex)[: caps.species_seeds]:
            for (card_id,) in connection.execute(
                "SELECT m.card_id FROM card_art_tags t "
                "JOIN card_art_group_members m ON m.art_group_id = t.art_group_id "
                "WHERE t.facet = 'pokemon' AND t.value = ? AND t.role = 'main' AND t.confidence >= ? LIMIT ?",
                (dex, TAG_MIN_CONFIDENCE, caps.per_species),
            ):
                add(str(card_id), "species")

    # 4. Art-similar neighbours (card_similar, written nightly by similar_cards.py).
    if caps.similar_seeds and _table_exists(connection, "card_similar"):
        seeds = [c.card_id for c in top[: caps.similar_seeds]] + [c.card_id for c in watched]
        for chunk in _chunks(seeds):
            for neighbour, score in connection.execute(
                f"SELECT neighbour_id, score FROM card_similar WHERE card_id IN ({','.join('?' * len(chunk))}) "
                "AND rank <= ?",
                (*chunk, caps.per_similar),
            ):
                add(str(neighbour), "similar", float(score or 0.0))

    # 5. Same artist as >= 3 of your cards (nightly only: no artist index).
    if artist_lookup is not None and caps.artists:
        for artist in list(taste.artists)[: caps.artists]:
            for card_id in artist_lookup(artist)[: caps.per_artist]:
                add(card_id, "artist")

    # 6. Art-tag matches: groups carrying >= 2 of your top 3 dominant tags, rotated daily.
    top_tags = taste.dominant_tags[:3]
    if len(top_tags) >= 2 and _table_exists(connection, "card_art_tags"):
        hits: Counter[str] = Counter()
        for tag in top_tags:
            facet, value = tag.split(":", 1)
            hits.update(
                str(r[0])
                for r in connection.execute(
                    "SELECT art_group_id FROM card_art_tags WHERE facet = ? AND value = ? AND confidence >= ?",
                    (facet, value, TAG_MIN_CONFIDENCE),
                )
            )
        groups = sorted((g for g, n in hits.items() if n >= 2), key=lambda g: _hash01(profile.owner, day, g))
        picked = groups[: caps.tag_groups]
        for chunk in _chunks(picked):
            for (card_id,) in connection.execute(
                f"SELECT card_id FROM card_art_group_members WHERE art_group_id IN ({','.join('?' * len(chunk))})",
                chunk,
            ):
                add(str(card_id), "art_tags")
    return out


def build_artist_lookup(connection: sqlite3.Connection) -> Callable[[str], list[str]]:
    """One cards scan per job run, built on first use (cards.artist has no index)."""
    index: dict[str, list[str]] | None = None

    def lookup(artist: str) -> list[str]:
        nonlocal index
        if index is None:
            index = defaultdict(list)
            for card_id, name in connection.execute(
                "SELECT id, artist FROM cards WHERE artist IS NOT NULL AND artist <> '' "
                "AND COALESCE(supertype, '') <> ? ORDER BY id",
                (SEALED_SUPERTYPE,),
            ):
                index[str(name).strip().casefold()].append(str(card_id))
        return index.get(artist, [])

    return lookup


# --- prices ------------------------------------------------------------------


@dataclass(frozen=True)
class PriceSignal:
    price_usd: float
    avg_30d_usd: float | None
    move_30d_pct: float | None  # vs the 30-day average
    move_7d_pct: float | None
    history_days: int


def _pct(base: float | None, now: float) -> float | None:
    if base is None or base <= 0:
        return None
    pct = (now - base) / base * 100.0
    return None if abs(pct) > 1000.0 else pct


def read_price_signals(
    connection: sqlite3.Connection,
    card_ids: Iterable[str],
    *,
    languages: dict[str, str | None] | None = None,
    ref_date: date | None = None,
) -> dict[str, PriceSignal]:
    """USD price + moves from daily history; the main (TCGCSV) lane wins, Scrydex
    default-raw only for non-Japanese cards stored in USD. Never JPY. A card with
    no price within NOW_TOLERANCE_DAYS of the newest price date is dropped."""
    ids = list(dict.fromkeys(str(c) for c in card_ids if c))
    ref_date = ref_date or latest_price_date(connection)
    if not ids or ref_date is None:
        return {}
    languages = languages or {}
    columns = _table_columns(connection, "card_price_history_daily")
    main_col = "main_raw_market_price" if "main_raw_market_price" in columns else "NULL"
    variant_col = "main_raw_variant" if "main_raw_variant" in columns else "NULL"
    start = (ref_date - timedelta(days=PRICE_WINDOW_DAYS)).isoformat()
    end = ref_date.isoformat()
    recent = (ref_date - timedelta(days=NOW_TOLERANCE_DAYS)).isoformat()
    week_end = (ref_date - timedelta(days=7)).isoformat()
    week_start = (ref_date - timedelta(days=7 + THEN_TOLERANCE_DAYS)).isoformat()
    rows_by_card: dict[str, list[tuple]] = defaultdict(list)
    for chunk in _chunks(ids):
        for row in connection.execute(
            "SELECT card_id, price_date, display_currency_code, default_raw_market_price, "
            f"{main_col}, {variant_col} FROM card_price_history_daily "
            f"WHERE card_id IN ({','.join('?' * len(chunk))}) AND price_date BETWEEN ? AND ? "
            "ORDER BY card_id, price_date",
            (*chunk, start, end),
        ):
            rows_by_card[str(row[0])].append(
                (str(row[1])[:10], str(row[2] or "USD").upper(), _as_float(row[3]), _as_float(row[4]), row[5])
            )
    out: dict[str, PriceSignal] = {}
    for card_id, rows in rows_by_card.items():
        main_rows = [r for r in rows if r[3] is not None]
        if main_rows:
            variant = main_rows[-1][4]
            series = [(r[0], r[3]) for r in main_rows if r[4] == variant]
        elif not _is_japanese(card_id, languages.get(card_id)):
            series = [(r[0], r[2]) for r in rows if r[2] is not None and r[1] == "USD"]
        else:
            series = []
        if not series or series[-1][0] < recent:
            continue
        now_price = series[-1][1]
        glitch = any(
            max(a[1], b[1]) / min(a[1], b[1]) > MAX_STEP_MULTIPLE for a, b in zip(series, series[1:])
        )
        avg = move30 = move7 = None
        if len(series) >= MIN_HISTORY_DAYS and not glitch:
            avg = sum(v for _, v in series) / len(series)
            move30 = _pct(avg, now_price)
            week = [v for d, v in series if week_start <= d <= week_end]
            move7 = _pct(week[-1], now_price) if week else None
        out[card_id] = PriceSignal(now_price, avg, move30, move7, len(series))
    return out


# --- scoring -----------------------------------------------------------------


def _band_score(price: float, median: float | None) -> float:
    if not median or price <= 0:
        return 0.0
    return max(0.0, 1.0 - abs(math.log(price / median)) / math.log(4.0))


def mode_score(fit: float, move: float | None, mode: str) -> float | None:
    """ALL = fit. DIPPING/RISING = fit x how far below/above the 30-day average;
    None = the row doesn't belong to that mode."""
    if mode == "all":
        return fit
    if move is None:
        return None
    if mode == "dipping" and move <= -MOVE_MIN_PCT:
        return fit * min(1.0, -move / MOVE_SATURATION_PCT)
    if mode == "rising" and move >= MOVE_MIN_PCT:
        return fit * min(1.0, move / MOVE_SATURATION_PCT)
    return None


@dataclass
class ScoredRow:
    card_id: str
    fit: float
    base_fit: float
    sources: list[str]
    price: PriceSignal
    species: str | None = None


def score_candidates(
    connection: sqlite3.Connection,
    profile: Profile,
    taste: _Taste,
    candidates: dict[str, _Candidate],
    *,
    day: str,
    viewed: dict[str, str] | None = None,
    ref_date: date | None = None,
) -> list[ScoredRow]:
    ids = list(candidates)
    cards = _cards_by_id(connection, ids) if ids else {}
    artists: dict[str, str] = {}
    for chunk in _chunks([i for i in ids if i in cards]):
        for card_id, artist in connection.execute(
            f"SELECT id, artist FROM cards WHERE id IN ({','.join('?' * len(chunk))})", chunk
        ):
            if artist:
                artists[str(card_id)] = str(artist).strip().casefold()
    live = [i for i in ids if i in cards and not _is_sealed(i, cards[i].get("supertype"))]
    prices = read_price_signals(
        connection, live, languages={i: cards[i].get("language") for i in live}, ref_date=ref_date
    )
    groups = _art_groups(connection, list(prices))
    tags_by_group = _group_tags(connection, groups.values())
    dismissed_species: Counter[str] = Counter()
    for info in (_cards_by_id(connection, sorted(profile.dismissed)) if profile.dismissed else {}).values():
        key = base_name_key(info.get("name"), game=info.get("game"), supertype=info.get("supertype"))
        if key:
            dismissed_species[key] += 1
    viewed = viewed or {}
    dominant = set(taste.dominant_tags)
    rows: list[ScoredRow] = []
    for card_id, price in prices.items():
        if price.price_usd < MIN_PRICE_USD:
            continue
        info = cards[card_id]
        candidate = candidates[card_id]
        sources = set(candidate.sources)
        score = 0.0
        progress = taste.set_progress.get(info.get("setId") or "")
        if progress:
            owned_count, total = progress
            score += WEIGHTS["set_gap"] * owned_count / total
            sources.add("set_gap")
            if total - owned_count == 1:
                score += WEIGHTS["set_finish"]
                sources.add("set_finish")
        key = None
        if _species_eligible(info.get("game"), info.get("supertype")):
            key = base_name_key(info.get("name"), game=info.get("game"), supertype=info.get("supertype"))
        entry = tags_by_group.get(groups.get(card_id, ""), {"tags": set(), "dex": set()})
        if (key and key in taste.species) or (entry["dex"] & taste.dex):
            score += WEIGHTS["species"]
            sources.add("species")
        if key and key in taste.watch_species:
            score += WEIGHTS["watch_neighbor"]
            sources.add("watch_neighbor")
        elif "watch_neighbor" in sources:
            score += WEIGHTS["watch_neighbor"]
        artist_count = taste.artists.get(artists.get(card_id, ""), 0)
        if artist_count:
            score += WEIGHTS["artist"] * (0.6 + 0.4 * min(1.0, (artist_count - MIN_ARTIST_OWNED) / 5))
            sources.add("artist")
        if dominant:
            overlap = len(entry["tags"] & dominant) / min(3, len(dominant))
            if overlap > 0:
                score += WEIGHTS["art_tags"] * min(1.0, overlap)
                sources.add("art_tags")
        if candidate.similar > 0:
            score += WEIGHTS["similar"] * min(1.0, candidate.similar)
        score += WEIGHTS["price_band"] * _band_score(price.price_usd, taste.price_median)
        base_fit = min(1.0, score)
        fit = base_fit
        if key and dismissed_species.get(key):
            fit *= max(DISMISS_FLOOR, DISMISS_SPECIES_DECAY ** dismissed_species[key])
        shown_days, first_shown = profile.shown.get(card_id, (0, None))
        opened = first_shown is not None and viewed.get(card_id, "") >= (first_shown or "")
        if shown_days >= FRESHNESS_SHOWN_DAYS and not opened:
            fit *= max(FRESHNESS_FLOOR, FRESHNESS_DECAY ** (shown_days - FRESHNESS_SHOWN_DAYS + 1))
        fit += ROTATION_JITTER * _hash01(profile.owner, day, card_id)
        rows.append(ScoredRow(card_id, fit, base_fit, sorted(sources), price, key))
    return rows


def one_row_per_card(connection: sqlite3.Connection, rows: list[ScoredRow]) -> list[ScoredRow]:
    """Merge a card's two catalog rows into its Scrydex id: the better fit, both
    rows' sources, and the price row with more history."""
    canonical = canonical_ids(connection, [row.card_id for row in rows])
    if not canonical:
        return rows
    out: dict[str, ScoredRow] = {}
    for row in rows:
        row.card_id = canonical.get(row.card_id, row.card_id)
        kept = out.setdefault(row.card_id, row)
        if kept is not row:
            kept.fit, kept.base_fit = max(kept.fit, row.fit), max(kept.base_fit, row.base_fit)
            kept.sources = sorted({*kept.sources, *row.sources})
            kept.species = kept.species or row.species
            if row.price.history_days > kept.price.history_days:
                kept.price = row.price
    return list(out.values())


def select_rows(rows: list[ScoredRow]) -> list[ScoredRow]:
    """Top FIT_ROWS by fit, plus the best MODE_ROWS dipping and rising of the rest.
    A soft per-species cap keeps one Pokémon from filling the row."""
    seen: Counter[str] = Counter()
    for row in sorted(rows, key=lambda r: (-r.fit, r.card_id)):
        if row.species:
            seen[row.species] += 1
            if seen[row.species] > SPECIES_SOFT_CAP:
                row.fit *= SPECIES_DECAY ** (seen[row.species] - SPECIES_SOFT_CAP)
    by_fit = sorted(rows, key=lambda r: (-r.fit, r.card_id))
    kept = by_fit[:FIT_ROWS]
    kept_ids = {r.card_id for r in kept}
    rest = by_fit[FIT_ROWS:]
    for mode in ("dipping", "rising"):
        scored = [(mode_score(r.fit, r.price.move_30d_pct, mode), r) for r in rest if r.card_id not in kept_ids]
        extra = sorted((s for s in scored if s[0] is not None), key=lambda s: (-s[0], s[1].card_id))[:MODE_ROWS]
        for _, row in extra:
            kept.append(row)
            kept_ids.add(row.card_id)
    if len(kept) < MAX_ROWS:
        for row in rest:
            if len(kept) >= MAX_ROWS:
                break
            if row.card_id not in kept_ids:
                kept.append(row)
                kept_ids.add(row.card_id)
    return sorted(kept, key=lambda r: (-r.fit, r.card_id))[:MAX_ROWS]


def _viewed_at(connection: sqlite3.Connection, owner: str, card_ids: list[str]) -> dict[str, str]:
    if not card_ids or not _table_exists(connection, "card_views"):
        return {}
    out: dict[str, str] = {}
    for chunk in _chunks(card_ids):
        for card_id, viewed_at in connection.execute(
            f"SELECT card_id, MAX(viewed_at) FROM card_views WHERE owner_user_id = ? "
            f"AND card_id IN ({','.join('?' * len(chunk))}) GROUP BY card_id",
            (owner, *chunk),
        ):
            out[str(card_id)] = str(viewed_at or "")
    return out


def rebuild_user(
    connection: sqlite3.Connection,
    owner: str,
    *,
    fast: bool = False,
    now: datetime | None = None,
    artist_lookup: Callable[[str], list[str]] | None = None,
    ref_date: date | None = None,
) -> dict[str, Any]:
    """Recompute and replace one owner's rows in a single short transaction."""
    started = time.perf_counter()
    now_dt = _utc(now)
    day = now_dt.date().isoformat()
    caps = FAST_CAPS if fast else FULL_CAPS
    signature = inputs_signature(connection, owner)
    profile = load_profile(connection, owner)
    rows: list[ScoredRow] = []
    candidate_count = 0
    reason: str | None = None
    if not profile.owned:
        reason = "empty_collection"
    else:
        taste = build_taste(connection, profile, caps)
        candidates = gather_candidates(
            connection, profile, taste, caps, artist_lookup=None if fast else artist_lookup, day=day
        )
        candidate_count = len(candidates)
        shown_ids = [c for c in candidates if c in profile.shown]
        viewed = _viewed_at(connection, owner, shown_ids)
        rows = select_rows(one_row_per_card(connection, score_candidates(
            connection, profile, taste, candidates, day=day, viewed=viewed, ref_date=ref_date
        )))
        if not rows:
            reason = "no_suggestions"
    computed_at = now_dt.isoformat()
    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
    with connection:
        connection.execute("DELETE FROM user_card_suggestions WHERE owner_user_id = ?", (owner,))
        connection.executemany(
            "INSERT INTO user_card_suggestions (owner_user_id, card_id, rank, fit_score, base_fit, sources_json, "
            "price_usd, avg_30d_usd, move_30d_pct, move_7d_pct, history_days, computed_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    owner, r.card_id, index + 1, round(r.fit, 4), round(r.base_fit, 4), json.dumps(r.sources),
                    r.price.price_usd, r.price.avg_30d_usd, r.price.move_30d_pct, r.price.move_7d_pct,
                    r.price.history_days, computed_at,
                )
                for index, r in enumerate(rows)
            ],
        )
        connection.execute(
            "INSERT INTO user_card_suggestion_state (owner_user_id, computed_at, inputs_signature, reason, "
            "candidate_count, stored_count, elapsed_ms, fast) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(owner_user_id) DO UPDATE SET computed_at = excluded.computed_at, "
            "inputs_signature = excluded.inputs_signature, reason = excluded.reason, "
            "candidate_count = excluded.candidate_count, stored_count = excluded.stored_count, "
            "elapsed_ms = excluded.elapsed_ms, fast = excluded.fast",
            (owner, computed_at, signature, reason, candidate_count, len(rows), elapsed_ms, 1 if fast else 0),
        )
    return {"owner": owner, "stored": len(rows), "candidates": candidate_count, "reason": reason,
            "elapsedMs": elapsed_ms, "fast": fast}


# --- request path ------------------------------------------------------------


def needs_rebuild(state: sqlite3.Row | tuple | None, signature: str, now: datetime) -> bool:
    if state is None:
        return True
    try:
        computed = datetime.fromisoformat(str(state[0]))
    except ValueError:
        return True
    if computed.tzinfo is None:
        computed = computed.replace(tzinfo=timezone.utc)
    age = (now - computed).total_seconds()
    if age >= STALE_AFTER_HOURS * 3600:
        return True
    return str(state[1]) != signature and age >= INLINE_MIN_INTERVAL_SECONDS


def _empty(mode: str, limit: int, reason: str, computed_at: str | None = None) -> dict[str, Any]:
    return {"enabled": True, "mode": mode, "reason": reason, "computedAt": computed_at, "total": 0,
            "limit": limit, "items": [], "nextCursor": None}


def _record_impressions(connection: sqlite3.Connection, owner: str, card_ids: list[str], now: datetime) -> None:
    """Per-day dedupe: shown_days counts distinct days a card was on screen."""
    if not card_ids:
        return
    today = now.date().isoformat()
    try:
        with connection:
            connection.executemany(
                "INSERT INTO user_card_suggestion_feedback (owner_user_id, card_id, shown_days, first_shown_at, "
                "last_shown_on) VALUES (?, ?, 1, ?, ?) ON CONFLICT(owner_user_id, card_id) DO UPDATE SET "
                "shown_days = shown_days + (CASE WHEN COALESCE(last_shown_on, '') = excluded.last_shown_on "
                "THEN 0 ELSE 1 END), last_shown_on = excluded.last_shown_on, "
                "first_shown_at = COALESCE(first_shown_at, excluded.first_shown_at)",
                [(owner, card_id, now.isoformat(), today) for card_id in card_ids],
            )
    except sqlite3.Error:
        pass  # best-effort, never breaks the read


def build_payload(
    connection: sqlite3.Connection,
    owner: str | None,
    *,
    mode: str = "all",
    limit: Any = DEFAULT_LIMIT,
    cursor: Any = None,
    is_guest: bool = False,
    now: datetime | None = None,
    allow_rebuild: bool = True,
) -> dict[str, Any]:
    now_dt = _utc(now)
    safe_limit = clamp_limit(limit)
    offset = parse_cursor(cursor)
    owner = str(owner or "").strip()
    if not owner or is_guest:
        return _empty(mode, safe_limit, "guest")
    owned = connection.execute(
        "SELECT 1 FROM deck_entries WHERE owner_user_id = ? AND quantity > 0 LIMIT 1", (owner,)
    ).fetchone()
    if owned is None:
        return _empty(mode, safe_limit, "empty_collection")
    state = connection.execute(
        "SELECT computed_at, inputs_signature, reason FROM user_card_suggestion_state WHERE owner_user_id = ?",
        (owner,),
    ).fetchone()
    if allow_rebuild and needs_rebuild(state, inputs_signature(connection, owner), now_dt):
        # One inline rebuild at a time; a busy lock serves the stored rows.
        if _inline_lock.acquire(blocking=False):
            try:
                rebuild_user(connection, owner, fast=True, now=now_dt)
            finally:
                _inline_lock.release()
            state = connection.execute(
                "SELECT computed_at, inputs_signature, reason FROM user_card_suggestion_state WHERE owner_user_id = ?",
                (owner,),
            ).fetchone()
    stored = connection.execute(
        "SELECT card_id, rank, fit_score, sources_json, price_usd, avg_30d_usd, move_30d_pct, move_7d_pct "
        "FROM user_card_suggestions WHERE owner_user_id = ? ORDER BY rank",
        (owner,),
    ).fetchall()
    computed_at = str(state[0]) if state else None
    if not stored:
        return _empty(mode, safe_limit, (state[2] if state and state[2] else "no_suggestions"), computed_at)
    # Rows stored before a Scrydex row existed may still hold both.
    stored = list(drop_copies(connection, {str(r[0]): r for r in stored}).values())
    ids = sorted(with_twin_ids(connection, [r[0] for r in stored]))
    # Defensive: drop anything owned since the last rebuild (owner-scoped read).
    now_owned = with_twin_ids(connection, {
        str(r[0])
        for chunk in _chunks(ids)
        for r in connection.execute(
            f"SELECT card_id FROM deck_entries WHERE owner_user_id = ? AND quantity > 0 "
            f"AND card_id IN ({','.join('?' * len(chunk))})",
            (owner, *chunk),
        )
    })
    ranked: list[tuple[float, float, Any]] = []
    for row in stored:
        if str(row[0]) in now_owned:
            continue
        score = mode_score(float(row[2]), row[6], mode)
        if score is not None:
            ranked.append((score, float(row[2]), row))
    ranked.sort(key=lambda item: (-item[0], -item[1], str(item[2][0])))
    page = ranked[offset : offset + safe_limit]
    cards = _cards_by_id(connection, [str(item[2][0]) for item in page])
    items = []
    for index, (_, fit, row) in enumerate(page):
        info = cards.get(str(row[0]))
        if info is None:
            continue
        items.append({
            "rank": offset + index + 1,
            "cardId": info["cardId"],
            "name": info["name"],
            "number": info["number"],
            "setName": info["setName"],
            "setId": info["setId"],
            "language": info["language"],
            "game": info["game"],
            "imageUrl": info["imageUrl"],
            "priceNow": round_money(row[4]),
            "currencyCode": "USD",
            "averagePrice30d": round_money(row[5]),
            "changePercent30d": round_pct(row[6]),
            "changePercent7d": round_pct(row[7]),
            "fitScore": round(fit, 3),
            "sources": json.loads(row[3] or "[]"),
        })
    if offset == 0:
        _record_impressions(connection, owner, [i["cardId"] for i in items[:HOME_IMPRESSION_SLOTS]], now_dt)
    next_offset = offset + safe_limit
    return {
        "enabled": True,
        "mode": mode,
        "reason": None if ranked else "no_suggestions",
        "computedAt": computed_at,
        "total": len(ranked),
        "limit": safe_limit,
        "items": items,
        "nextCursor": str(next_offset) if next_offset < len(ranked) else None,
    }


def dismiss(connection: sqlite3.Connection, owner: str, card_id: str, *, now: datetime | None = None) -> dict[str, Any]:
    """"Not interested": excluded from every future rebuild and gone right away."""
    owner = str(owner or "").strip()
    card_id = str(card_id or "").strip()
    if not owner or not card_id:
        raise ValueError("cardId is required")
    at = _utc(now).isoformat()
    with connection:
        connection.execute(
            "INSERT INTO user_card_suggestion_feedback (owner_user_id, card_id, dismissed_at) VALUES (?, ?, ?) "
            "ON CONFLICT(owner_user_id, card_id) DO UPDATE SET dismissed_at = excluded.dismissed_at",
            (owner, card_id, at),
        )
        connection.executemany(
            "DELETE FROM user_card_suggestions WHERE owner_user_id = ? AND card_id = ?",
            [(owner, row_id) for row_id in with_twin_ids(connection, [card_id])],
        )
    return {"cardId": card_id, "dismissed": True, "dismissedAt": at}


# --- nightly job -------------------------------------------------------------


def active_owner_ids(connection: sqlite3.Connection, *, now: datetime | None = None) -> list[str]:
    """Owners with a collection who did anything in the last ACTIVE_DAYS."""
    since = (_utc(now) - timedelta(days=ACTIVE_DAYS)).isoformat()
    since_day = since[:10]
    owners: set[str] = set()
    queries = [
        ("scan_events", "SELECT DISTINCT owner_user_id FROM scan_events WHERE created_at >= ?", since),
        ("deck_entries", "SELECT DISTINCT owner_user_id FROM deck_entries WHERE added_at >= ?", since),
        ("card_favorites", "SELECT DISTINCT owner_user_id FROM card_favorites WHERE created_at >= ?", since),
        ("card_views", "SELECT DISTINCT owner_user_id FROM card_views WHERE viewed_on >= ?", since_day),
        ("user_card_suggestion_feedback",
         "SELECT DISTINCT owner_user_id FROM user_card_suggestion_feedback WHERE last_shown_on >= ?", since_day),
    ]
    for table, sql, param in queries:
        if _table_exists(connection, table):
            owners.update(str(r[0]) for r in connection.execute(sql, (param,)) if r[0])
    with_collection = []
    for owner in sorted(owners):
        if connection.execute(
            "SELECT 1 FROM deck_entries WHERE owner_user_id = ? AND quantity > 0 LIMIT 1", (owner,)
        ).fetchone():
            with_collection.append(owner)
    return with_collection


def run_nightly(connection: sqlite3.Connection, *, now: datetime | None = None,
                owners: list[str] | None = None) -> dict[str, Any]:
    started = time.perf_counter()
    ensure_schema(connection)
    targets = owners if owners is not None else active_owner_ids(connection, now=now)
    lookup = build_artist_lookup(connection)
    built = failed = stored = 0
    for owner in targets:
        try:
            result = rebuild_user(connection, owner, now=now, artist_lookup=lookup)
            built += 1
            stored += result["stored"]
        except sqlite3.Error as error:
            failed += 1
            print(f"[for-you] rebuild failed owner_hash={_hash01(owner):.6f}: {error}", file=sys.stderr)
    return {"owners": len(targets), "built": built, "failed": failed, "storedRows": stored,
            "elapsedMs": round((time.perf_counter() - started) * 1000.0, 1)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Rebuild Home 'For you' suggestions for active users.")
    parser.add_argument("--database-path", required=True)
    parser.add_argument("--owner", action="append", help="Rebuild only these owner ids (repeatable).")
    args = parser.parse_args(argv)
    connection = connect(Path(args.database_path), timeout_seconds=30.0)
    try:
        summary = run_nightly(connection, owners=args.owner)
    finally:
        connection.close()
    print(f"[for-you] {json.dumps(summary)}")
    return 0 if summary["failed"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
