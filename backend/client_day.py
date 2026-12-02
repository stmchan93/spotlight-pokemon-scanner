"""The caller's "usage day" for per-user daily caps (owner, 2026-12-01): caps reset at
midnight in the user's own timezone, not UTC.

The app sends its IANA zone on every request (``X-Client-Timezone: America/Los_Angeles``).
Anything missing or not a known IANA zone is UTC, so callers without the header (the MCP
connector, evals, older apps) keep the old UTC day. A user can move the phone's zone and
get an early reset; that's accepted (owner). Server-wide budgets stay on UTC.

Request handlers bind the zone for the request with ``client_timezone_scope`` so deep code
(the chat's tools, a collection plan start) reads ``usage_day()`` without threading it.
"""

from __future__ import annotations

import contextlib
import contextvars
import functools
import re
import zoneinfo
from datetime import datetime, timedelta, timezone, tzinfo
from typing import Iterator

HEADER = "X-Client-Timezone"
UTC_NAME = "UTC"
_MAX_CHARS = 64
_SHAPE = re.compile(r"^[A-Za-z][A-Za-z0-9_+\-]*(/[A-Za-z0-9_+\-]+)*$")

_current: contextvars.ContextVar[str | None] = contextvars.ContextVar("client_timezone", default=None)


@functools.lru_cache(maxsize=1)
def _known_zones() -> frozenset[str]:
    try:
        return frozenset(zoneinfo.available_timezones())
    except Exception:  # noqa: BLE001 - no tz database: everything is UTC
        return frozenset()


@functools.lru_cache(maxsize=512)
def _zone(name: str) -> tzinfo:
    return zoneinfo.ZoneInfo(name)


def normalize_timezone(raw: object) -> str:
    """A known IANA zone name, else "UTC"."""
    name = str(raw or "").strip()
    if not name or len(name) > _MAX_CHARS or not _SHAPE.match(name) or name not in _known_zones():
        return UTC_NAME
    try:
        _zone(name)
    except Exception:  # noqa: BLE001
        return UTC_NAME
    return name


def _tz(name: str | None) -> tzinfo:
    zone_name = normalize_timezone(name)
    return timezone.utc if zone_name == UTC_NAME else _zone(zone_name)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _now(now: datetime | None) -> datetime:
    moment = now or _utcnow()
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)


def local_day(time_zone: str | None, now: datetime | None = None) -> str:
    """YYYY-MM-DD in ``time_zone`` (UTC when missing/invalid)."""
    return _now(now).astimezone(_tz(time_zone)).date().isoformat()


def next_local_midnight(time_zone: str | None, now: datetime | None = None) -> str:
    """When the caller's day ends: ISO-8601 with the zone's offset ("…T00:00:00-08:00");
    UTC keeps the old "…T00:00:00Z" shape."""
    zone = _tz(time_zone)
    tomorrow = _now(now).astimezone(zone).date() + timedelta(days=1)
    if zone is timezone.utc:
        return f"{tomorrow.isoformat()}T00:00:00Z"
    midnight = datetime(tomorrow.year, tomorrow.month, tomorrow.day, tzinfo=zone)
    # Round-trip through UTC so a skipped midnight (DST at 00:00) gets the real offset.
    return midnight.astimezone(timezone.utc).astimezone(zone).isoformat()


def utc_day(now: datetime | None = None) -> str:
    """Server-wide budgets (the global spend cap) stay on the UTC day."""
    return _now(now).astimezone(timezone.utc).date().isoformat()


# --- the request's zone ------------------------------------------------------------


def client_timezone() -> str:
    """The zone bound for this request (``client_timezone_scope``), else UTC."""
    return normalize_timezone(_current.get())


@contextlib.contextmanager
def client_timezone_scope(raw: object) -> Iterator[str]:
    token = _current.set(normalize_timezone(raw))
    try:
        yield client_timezone()
    finally:
        _current.reset(token)


def usage_day(now: datetime | None = None, time_zone: str | None = None) -> str:
    """The per-user cap's day: ``time_zone`` when given, else the request's bound zone."""
    return local_day(time_zone if time_zone is not None else client_timezone(), now)


def usage_resets_at(now: datetime | None = None, time_zone: str | None = None) -> str:
    return next_local_midnight(time_zone if time_zone is not None else client_timezone(), now)


def header_timezone(headers: object) -> str:
    """The zone from request headers (http.server Message, Starlette Headers or a dict)."""
    getter = getattr(headers, "get", None)
    if getter is None:
        return UTC_NAME
    raw = getter(HEADER)
    if raw is None:
        raw = getter(HEADER.lower())
    return normalize_timezone(raw)
