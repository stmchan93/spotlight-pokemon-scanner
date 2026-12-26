"""Trending searches for the Search landing.

Settled searches (submit, suggestion tap, result open) are counted per day as
(query_key, game, day) aggregates. No user id, IP or device id is stored —
only the normalized text, the game and the day.
"""

from __future__ import annotations

import re
import sqlite3
import unicodedata
from datetime import datetime, timedelta, timezone
from time import monotonic
from typing import Any, Iterable

WINDOW_DAYS = 7
# A quiet week (staging, or a slow game) tops the list up from this many days.
QUIET_WINDOW_DAYS = 30
QUIET_BELOW = 4
MIN_COUNT = 2
DEFAULT_LIMIT = 8
MAX_LIMIT = 20
MAX_QUERY_CHARS = 60
MIN_QUERY_CHARS = 2
MAX_BODY_BYTES = 2048
RETENTION_DAYS = 30

_WHITESPACE_RE = re.compile(r"\s+")
_URL_RE = re.compile(
    r"(://|\bwww\.|\b[\w-]+\.(com|net|org|io|co|app|gg|me|ly|us|uk|ca|au|jp|de|info|biz|xyz|dev)\b)",
    re.IGNORECASE,
)
_PHONE_SEPARATORS_RE = re.compile(r"[\s\-().+]")
_PHONE_RE = re.compile(r"\(?\d{3}\)?[\s.\-]\d{3}[\s.\-]\d{4}")

_last_prune_day: str | None = None

_WORD_RE = re.compile(r"[^\W_]+")
MIN_WORD_CHARS = 3
# In card or set names too, but alone they name no card.
_GENERIC_WORDS = frozenset("and card cards for from pokemon tcg the with".split())
VOCABULARY_TTL_SECONDS = 6 * 3600.0
_vocabulary_cache: dict[str, tuple[float, frozenset[str]]] = {}


def _name_words(text: Any) -> set[str]:
    folded = unicodedata.normalize("NFKD", str(text or "")).casefold().replace("'", "").replace("’", "")
    folded = "".join(char for char in folded if not unicodedata.combining(char))
    return {word for word in _WORD_RE.findall(folded) if len(word) >= MIN_WORD_CHARS and word not in _GENERIC_WORDS}


def _catalog_words(connection: sqlite3.Connection) -> frozenset[str]:
    """Every word of a card or set name, kept in memory for a few hours. Empty when there is no catalog."""
    path = str(connection.execute("PRAGMA database_list").fetchone()[2] or "")
    cached = _vocabulary_cache.get(path) if path else None
    if cached is not None and monotonic() - cached[0] < VOCABULARY_TTL_SECONDS:
        return cached[1]
    words: set[str] = set()
    try:
        for column in ("name", "set_name"):
            for (text,) in connection.execute(f"SELECT DISTINCT {column} FROM cards"):
                words |= _name_words(text)
    except sqlite3.Error:
        return frozenset()
    if path and words:
        _vocabulary_cache[path] = (monotonic(), frozenset(words))
    return frozenset(words)


def ensure_schema(connection: sqlite3.Connection) -> None:
    # Small new table; game '' = no game given.
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS search_trend_daily (
            query_key TEXT NOT NULL,
            game TEXT NOT NULL DEFAULT '',
            day TEXT NOT NULL,
            display TEXT NOT NULL,
            count INTEGER NOT NULL DEFAULT 0,
            last_seen_at TEXT NOT NULL,
            PRIMARY KEY (query_key, game, day)
        )
        """
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_search_trend_daily_day ON search_trend_daily (day)")


def normalize_query(raw: Any) -> str | None:
    """Display text for a search, or None when it must not be stored."""
    if not isinstance(raw, str):
        return None
    text = _WHITESPACE_RE.sub(" ", raw).strip()
    if "@" in text or _URL_RE.search(text) or _PHONE_RE.search(text):
        return None
    bare = _PHONE_SEPARATORS_RE.sub("", text)
    if bare.isdigit() and len(bare) >= 7:
        return None
    text = text[:MAX_QUERY_CHARS].rstrip()
    if len(text) < MIN_QUERY_CHARS:
        return None
    return text


def query_key(display: str) -> str:
    return display.casefold()


def normalize_game(raw: Any, supported_games: Iterable[str]) -> str:
    """Known game slug, else '' (an unknown game never fails the event)."""
    if not isinstance(raw, str):
        return ""
    game = raw.strip().lower()
    return game if game in set(supported_games) else ""


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def record_search(
    connection: sqlite3.Connection,
    raw_query: Any,
    *,
    game: str = "",
    now: datetime | None = None,
) -> bool:
    """Count one settled search. Returns False when the query was rejected."""
    global _last_prune_day
    display = normalize_query(raw_query)
    if display is None:
        return False
    moment = now or _utc_now()
    day = moment.date().isoformat()
    seen_at = moment.isoformat()
    connection.execute(
        """
        INSERT INTO search_trend_daily (query_key, game, day, display, count, last_seen_at)
        VALUES (?, ?, ?, ?, 1, ?)
        ON CONFLICT (query_key, game, day) DO UPDATE SET
            count = count + 1,
            display = excluded.display,
            last_seen_at = excluded.last_seen_at
        """,
        (query_key(display), game or "", day, display, seen_at),
    )
    if _last_prune_day != day:
        cutoff = (moment.date() - timedelta(days=RETENTION_DAYS)).isoformat()
        connection.execute("DELETE FROM search_trend_daily WHERE day < ?", (cutoff,))
        _last_prune_day = day
    connection.commit()
    return True


def parse_limit(raw: Any) -> int:
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return DEFAULT_LIMIT
    return max(1, min(MAX_LIMIT, value))


def trending_searches(
    connection: sqlite3.Connection,
    *,
    game: str | None = None,
    limit: int = DEFAULT_LIMIT,
    now: datetime | None = None,
) -> dict[str, Any]:
    moment = now or _utc_now()
    limit = parse_limit(limit)
    ranked = _ranked(connection, moment, WINDOW_DAYS, game)
    if len(ranked) < QUIET_BELOW:
        seen = {key for key, _, _ in ranked}
        ranked += [entry for entry in _ranked(connection, moment, QUIET_WINDOW_DAYS, game) if entry[0] not in seen]
    return {
        "searches": [{"query": display, "count": count} for _, display, count in ranked[:limit]],
        "windowDays": WINDOW_DAYS,
    }


def _ranked(
    connection: sqlite3.Connection, moment: datetime, days: int, game: str | None
) -> list[tuple[str, str, int]]:
    """(key, display, count) of the searches made often enough in the last `days` days, today included."""
    since = (moment.date() - timedelta(days=days - 1)).isoformat()
    sql = "SELECT query_key, display, count, last_seen_at FROM search_trend_daily WHERE day >= ?"
    params: list[Any] = [since]
    if game:
        sql += " AND game = ?"
        params.append(game)
    totals: dict[str, list[Any]] = {}
    for key, display, count, seen_at in connection.execute(sql, params):
        entry = totals.get(key)
        if entry is None:
            totals[key] = [display, int(count), seen_at]
            continue
        entry[1] += int(count)
        if seen_at > entry[2]:  # newest spelling wins
            entry[0], entry[2] = display, seen_at
    # Count desc; ties go to the most recently searched (stable two-pass sort).
    ranked = sorted(
        ((key, *entry) for key, entry in totals.items() if entry[1] >= MIN_COUNT),
        key=lambda entry: entry[3],
        reverse=True,
    )
    ranked.sort(key=lambda entry: entry[2], reverse=True)
    # Everyone sees this list: keyboard mashing and people's handles stay out (prod 2026-12-26: "cdjoq").
    known = _catalog_words(connection) if ranked else frozenset()
    return [
        (key, display, count) for key, display, count, _ in ranked if not known or _name_words(display) & known
    ]
