"""Meta pulse: which GROUPS of cards are rising or cooling in price.

Plan: docs/meta-trends-news-feed-plan-2026-09-23.md ("How Meta pulse works").
Contract: the ``MetaPulse`` type in docs/meta-feed-api-contracts-2026-09-23.md.

Two halves, deliberately split so the request path never touches the price
history tables (the 27M-row cells table lesson):

- ``compute_meta_pulse`` — the nightly job. Pairs each card's price "then" vs
  "now" per window, tags it into groups (era, rarity bucket, language, grader +
  grade), aggregates per group, and stores small result rows in
  ``meta_pulse_groups`` / ``meta_pulse_cards`` / ``meta_pulse_runs``.
- ``build_meta_pulse_payload`` — reads those tables and fills the headline
  template. No LLM.

Lanes:
- raw    = TCGCSV main-lane price (``card_price_history_daily.main_raw_*``),
           same printing at both ends (the ``market_movers`` pairing rule).
           Scrydex default-raw is NOT used: its flat JP anchors that jump once
           would read as group moves.
- graded = Scrydex graded cells (``card_price_history_cell`` lane 'graded'),
           paired per (card, grader, grade, printing); signed/perfect/error
           cells are excluded. Staging writes no graded cells, so the graded
           lane is simply empty there (summary fields come back null).

Group medians use only cards whose price moved in the window: slabs sell
rarely, so unchanged cards would pin the median at 0.
"""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
import statistics
import sys
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable, Iterable

from catalog_tools import (
    SEALED_SUPERTYPE,
    SUPPORTED_GAMES,
    _pick_graded_item,
    _table_columns,
    _table_exists,
    normalize_game,
    rarity_bucket,
    runtime_setting,
    upsert_runtime_setting,
    utc_now,
)
from duplicate_cards import canonical_ids, drop_copies
from fx_rates import convert_price
from market_movers import (
    NOW_TOLERANCE_DAYS,
    THEN_TOLERANCE_DAYS,
    SOURCE_MAIN_RAW,
    _jpy_usd_rate,
    _latest_rows_per_card,
    outlier_step_card_ids,
)

LANE_RAW = "raw"
LANE_GRADED = "graded"
LANES = (LANE_RAW, LANE_GRADED)
LANE_FILTERS = ("all", LANE_RAW, LANE_GRADED)

DEFAULT_WINDOWS = (7, 30, 90)
DEFAULT_GAME = "pokemon"
MIN_GROUP_CARDS = 8  # cards priced at both ends
MIN_MOVED_CARDS = 3  # a median of one or two sales is an anecdote
# Penny cards produce absurd percentages; applied to BOTH ends.
MIN_PRICE_USD = 2.0
# Outside this band a single pair is treated as a data glitch, not a move.
MAX_CHANGE_PCT = 1000.0
MIN_CHANGE_PCT = -90.0
# A big raw move must show at least this many distinct TCGplayer market prices
# across the window. Thin cards hold one last-sale value and then jump when a
# single sale lands (Pikachu ☆ ex13-104, 2026-09-23: flat $1,899.99 → flat $900
# read as −52.6%). Same idea as Top Trends' MIN_DISTINCT_PRICES.
STEP_MOVE_PCT = 25.0
MIN_DISTINCT_RAW_PRICES = 3
# Medians inside +/- this band count as flat (neither rising nor cooling).
FLAT_BAND_PCT = 0.5
SPARK_POINTS = 30
TOP_CARDS = 20  # stored per group; the group page lists them all
FEED_TOP_CARDS = 5  # the public /market/meta payload only needs the lead card
EXPOSURE_OWNED_CARDS = 50
EXPOSURE_CALLOUT_IMAGES = 2
RETENTION_DAYS = 14
RUN_SETTING_KEY = "meta_pulse_last_run"
# Payload kinds: card-type groups (Vintage, SIRs…) or individual sets.
KIND_GROUPS = "groups"
KIND_SETS = "sets"
KIND_FILTERS = (KIND_GROUPS, KIND_SETS)
SQL_CHUNK = 900  # under SQLite's default variable limit


# --- tagging ------------------------------------------------------------------


@dataclass(frozen=True)
class CardInfo:
    card_id: str
    game: str
    name: str
    number: str | None = None
    set_name: str | None = None
    image_url: str | None = None
    rarity: str | None = None
    language: str | None = None
    release_date: str | None = None
    set_id: str | None = None
    supertype: str | None = None


@dataclass(frozen=True)
class CardTags:
    game: str
    era: str | None
    rarity_bucket: str
    rarity: str  # lowercased raw label, for one-off rules
    language: str  # 'en' | 'jp' | other lowercase
    gold_star: bool


# (key, start inclusive, end exclusive) on ISO release dates.
ERA_RULES: tuple[tuple[str, str | None, str | None], ...] = (
    ("vintage", None, "2003-01-01"),
    ("ex_era", "2003-01-01", "2008-01-01"),
)

_GOLD_STAR_RARITY_RE = re.compile(r"\b(holo star|gold star)\b|^star$")


def normalize_release_date(value: Any) -> str | None:
    """'1999/01/09', '1999-01-09T..', '1999' → ISO 'YYYY-MM-DD' (None if unparseable)."""
    text = str(value or "").strip().replace("/", "-")
    match = re.match(r"^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?", text)
    if not match:
        return None
    year, month, day = match.group(1), match.group(2) or "1", match.group(3) or "1"
    try:
        return date(int(year), int(month), int(day)).isoformat()
    except ValueError:
        return None


def era_for_release_date(value: Any) -> str | None:
    iso = normalize_release_date(value)
    if iso is None:
        return None
    for key, start, end in ERA_RULES:
        if (start is None or iso >= start) and (end is None or iso < end):
            return key
    return None


def language_key(language: Any) -> str:
    text = str(language or "").strip().lower()
    if text.startswith("ja") or text in {"jp", "jpn"}:
        return "jp"
    if text.startswith("en") or not text:
        return "en"
    return text


def is_gold_star(name: Any, rarity: Any) -> bool:
    if "☆" in str(name or ""):
        return True
    return bool(_GOLD_STAR_RARITY_RE.search(re.sub(r"\s+", " ", str(rarity or "").strip().lower())))


def tag_card(info: CardInfo) -> CardTags:
    return CardTags(
        game=info.game,
        era=era_for_release_date(info.release_date),
        rarity_bucket=rarity_bucket(info.rarity, info.game),
        rarity=re.sub(r"\s+", " ", str(info.rarity or "").strip().lower()),
        language=language_key(info.language),
        gold_star=is_gold_star(info.name, info.rarity),
    )


def normalize_grader(value: Any) -> str:
    text = str(value or "").strip().upper()
    return "BGS" if text in {"BECKETT", "BGS"} else text


def normalize_grade(value: Any) -> str:
    text = str(value or "").strip()
    try:
        number = float(text)
    except ValueError:
        return text.upper()
    return str(int(number)) if number.is_integer() else f"{number:g}"


@dataclass(frozen=True)
class Segment:
    """A card-level group rule. Adding a group = adding one of these."""

    key: str
    label: str
    description: str
    predicate: Callable[[CardTags], bool]
    games: tuple[str, ...] | None = None
    lanes: tuple[str, ...] = LANES


@dataclass(frozen=True)
class SlabTier:
    """A graded-lane split applied under every segment that allows graded."""

    key: str
    label: str
    grader: str
    grade: str
    games: tuple[str, ...] | None = None


SEGMENTS: tuple[Segment, ...] = (
    Segment("vintage", "Vintage", "pre-2003", lambda t: t.era == "vintage"),
    Segment("ex_era", "EX era", "2003–2007", lambda t: t.era == "ex_era", games=("pokemon",)),
    Segment("gold_star", "Gold Star ☆", "Gold Stars", lambda t: t.gold_star, games=("pokemon",)),
    Segment("sir", "Special Illustration Rare", "SIRs", lambda t: t.rarity_bucket == "sir"),
    Segment("illustration", "Illustration Rare", "illustration rares", lambda t: t.rarity_bucket == "illustration"),
    Segment("ultra", "Ultra rares", "ex / GX / V tier", lambda t: t.rarity_bucket == "ultra"),
    Segment("secret", "Secret rares", "secret / hyper rares", lambda t: t.rarity_bucket == "secret"),
    Segment("promo", "Promos", "promo cards", lambda t: t.rarity_bucket == "promo"),
    Segment(
        "jp_promo", "Japanese promos", "Japanese promo cards",
        lambda t: t.language == "jp" and t.rarity_bucket == "promo",
    ),
    Segment("japanese", "Japanese", "Japanese-language cards", lambda t: t.language == "jp"),
)

SLAB_TIERS: tuple[SlabTier, ...] = (
    SlabTier("psa10", "PSA 10", "PSA", "10"),
    SlabTier("psa9", "PSA 9", "PSA", "9"),
    SlabTier("cgc10", "CGC 10", "CGC", "10"),
    SlabTier("bgs9_5", "BGS 9.5", "BGS", "9.5"),
)


@dataclass(frozen=True)
class LadderRule:
    title: str
    rungs: tuple[tuple[str, str], ...]  # (rung label, group_key)


LADDERS: tuple[LadderRule, ...] = (
    LadderRule("Vintage: raw vs graded", (
        ("Raw NM", "vintage:raw"),
        ("PSA 9", "vintage:graded:psa9"),
        ("PSA 10", "vintage:graded:psa10"),
    )),
    LadderRule("Gold Star: raw vs graded", (
        ("Raw NM", "gold_star:raw"),
        ("PSA 9", "gold_star:graded:psa9"),
        ("PSA 10", "gold_star:graded:psa10"),
    )),
    LadderRule("SIRs: raw vs graded", (
        ("Raw NM", "sir:raw"),
        ("PSA 10", "sir:graded:psa10"),
    )),
)


def raw_group_key(segment: Segment) -> str:
    return f"{segment.key}:{LANE_RAW}"


def graded_group_key(segment: Segment, tier: SlabTier) -> str:
    return f"{segment.key}:{LANE_GRADED}:{tier.key}"


def _applies(games: tuple[str, ...] | None, game: str) -> bool:
    return games is None or game in games


def tier_matches(tier: SlabTier, *, game: str, grader: str, grade: str) -> bool:
    if not _applies(tier.games, game):
        return False
    return normalize_grader(grader) == tier.grader and normalize_grade(grade) == tier.grade


@dataclass(frozen=True)
class GroupDef:
    key: str
    lane: str
    label: str
    segment: Segment
    tier: SlabTier | None = None


def group_defs_for(
    tags: CardTags, *, lane: str, grader: str | None = None, grade: str | None = None,
) -> list[GroupDef]:
    """Every group one priced item belongs to."""
    out: list[GroupDef] = []
    for segment in SEGMENTS:
        if lane not in segment.lanes or not _applies(segment.games, tags.game):
            continue
        if not segment.predicate(tags):
            continue
        if lane == LANE_RAW:
            out.append(GroupDef(raw_group_key(segment), LANE_RAW, segment.label, segment))
            continue
        for tier in SLAB_TIERS:
            if tier_matches(tier, game=tags.game, grader=grader or "", grade=grade or ""):
                out.append(
                    GroupDef(graded_group_key(segment, tier), LANE_GRADED, f"{segment.label} {tier.label}", segment, tier)
                )
    return out


# --- pairing ------------------------------------------------------------------


@dataclass(frozen=True)
class PricePair:
    card_id: str
    game: str
    lane: str
    price_then: float  # USD
    price_now: float  # USD
    variant: str | None = None
    grader: str | None = None
    grade: str | None = None
    currency: str = "USD"  # source currency of both ends

    @property
    def delta(self) -> float:
        return self.price_now - self.price_then

    @property
    def change_pct(self) -> float:
        return (self.price_now - self.price_then) / self.price_then * 100.0

    @property
    def moved(self) -> bool:
        return round(self.price_now, 2) != round(self.price_then, 2)

    @property
    def item_key(self) -> tuple[str, str | None, str | None, str | None]:
        return (self.card_id, self.grader, self.grade, self.variant)


def pair_is_eligible(pair: PricePair) -> bool:
    if pair.price_then < MIN_PRICE_USD or pair.price_now < MIN_PRICE_USD:
        return False
    return MIN_CHANGE_PCT <= pair.change_pct <= MAX_CHANGE_PCT


def raw_pairs(now_rows: dict, then_rows: dict, cards: dict[str, CardInfo]) -> list[PricePair]:
    """TCGCSV main-lane pairs: same printing at both ends, always USD."""
    out: list[PricePair] = []
    for card_id, now_row in now_rows.items():
        info = cards.get(card_id)
        then_row = then_rows.get(card_id)
        if info is None or then_row is None:
            continue
        if now_row.main_raw is None or then_row.main_raw is None:
            continue
        if now_row.main_variant != then_row.main_variant:
            continue
        pair = PricePair(
            card_id=card_id, game=info.game, lane=LANE_RAW,
            price_then=then_row.main_raw, price_now=now_row.main_raw, variant=now_row.main_variant,
        )
        if pair_is_eligible(pair):
            out.append(pair)
    return out


GradedKey = tuple[str, str, str, str]  # (card_id, grader, grade, variant_key)


def graded_pairs(
    now_items: dict[GradedKey, tuple[float, str]],
    then_items: dict[GradedKey, tuple[float, str]],
    cards: dict[str, CardInfo],
) -> list[PricePair]:
    out: list[PricePair] = []
    for key, (now_usd, now_currency) in now_items.items():
        then = then_items.get(key)
        info = cards.get(key[0])
        if then is None or info is None or then[1] != now_currency:
            continue
        card_id, grader, grade, variant = key
        pair = PricePair(
            card_id=card_id, game=info.game, lane=LANE_GRADED,
            price_then=then[0], price_now=now_usd, variant=variant, grader=grader, grade=grade,
            currency=now_currency,
        )
        if pair_is_eligible(pair):
            out.append(pair)
    return out


# --- aggregation --------------------------------------------------------------


@dataclass
class GroupResult:
    game: str
    lane: str
    group_key: str
    segment_key: str
    label: str
    description: str
    median_change_pct: float
    value_now: float
    value_then: float
    card_count: int
    moved_card_count: int
    pairs: list[PricePair] = field(default_factory=list, repr=False)
    top_pairs: list[PricePair] = field(default_factory=list)
    spark_points: list[float] = field(default_factory=list)
    # Sets only: the ranking score (basket change without its biggest mover).
    sort_score: float | None = None
    # Set index only: what search matches against, and the oldest-first sort key.
    search_text: str | None = None
    release_date: str | None = None

    @property
    def value_change_usd(self) -> float:
        return self.value_now - self.value_then


@dataclass
class LaneTotals:
    paired: int = 0
    moved: int = 0
    value_now: float = 0.0
    value_then: float = 0.0


def top_contributors(pairs: Iterable[PricePair], *, rising: bool, limit: int = TOP_CARDS) -> list[PricePair]:
    """Every card that moved, biggest $ move first: the group's own direction
    first (so the feed's lead card still matches the group), then the cards that
    moved against it. A small group like Gold Stars used to list only its 3
    same-direction movers (user, 2026-11-16)."""
    def key(p: PricePair) -> tuple:
        return (-abs(p.delta), p.card_id, p.grader or "", p.grade or "")

    moved = [p for p in pairs if p.moved and p.delta != 0]
    with_group = sorted((p for p in moved if (p.delta > 0) == rising), key=key)
    against = sorted((p for p in moved if (p.delta > 0) != rising), key=key)
    return (with_group + against)[:limit]


def aggregate_groups(
    pairs: Iterable[PricePair],
    tags_by_card: dict[str, CardTags],
    *,
    min_group_cards: int = MIN_GROUP_CARDS,
    min_moved_cards: int = MIN_MOVED_CARDS,
) -> tuple[list[GroupResult], dict[tuple[str, str], LaneTotals]]:
    """Per-group median-of-moved, value sums and top cards, plus per
    (game, lane) totals over every eligible pair (the payload summary)."""
    members: dict[tuple[str, str], list[PricePair]] = {}
    defs: dict[tuple[str, str], GroupDef] = {}
    totals: dict[tuple[str, str], LaneTotals] = {}
    for pair in pairs:
        tags = tags_by_card.get(pair.card_id)
        if tags is None:
            continue
        lane_total = totals.setdefault((pair.game, pair.lane), LaneTotals())
        lane_total.paired += 1
        lane_total.moved += 1 if pair.moved else 0
        lane_total.value_now += pair.price_now
        lane_total.value_then += pair.price_then
        for group in group_defs_for(
            tags, lane=pair.lane, grader=pair.grader, grade=pair.grade
        ):
            members.setdefault((pair.game, group.key), []).append(pair)
            defs[(pair.game, group.key)] = group

    results: list[GroupResult] = []
    for (game, key), group_pairs in members.items():
        if len(group_pairs) < min_group_cards:
            continue
        moved = [p for p in group_pairs if p.moved]
        if len(moved) < min_moved_cards:
            continue
        group = defs[(game, key)]
        median = float(statistics.median(p.change_pct for p in moved))
        results.append(
            GroupResult(
                game=game, lane=group.lane, group_key=key, segment_key=group.segment.key,
                label=group.label,
                description=f"{group.segment.description} · {len(group_pairs):,} cards",
                median_change_pct=median,
                value_now=sum(p.price_now for p in group_pairs),
                value_then=sum(p.price_then for p in group_pairs),
                card_count=len(group_pairs), moved_card_count=len(moved),
                pairs=group_pairs,
                top_pairs=top_contributors(group_pairs, rising=median >= 0),
            )
        )
    results.sort(key=lambda g: (g.game, -g.median_change_pct, g.group_key))
    return results, totals


# --- set trends ---------------------------------------------------------------
#
# Market Watch's "top 3 sets up / down". A set is scored by its 10 most
# valuable cards at the START of the window (PokeViews-style basket: the cards
# people watch, fixed so a card can't buy its way in by rising). English main
# sets only: promos, tokens, starter decks and boxed products are not "sets
# people track", and Japanese sets are out for now (user call, 2026-11-10).

SET_SEGMENT_KEY = "set"
SET_BASKET_SIZE = 10
SET_MIN_CARDS = 10
SET_MIN_MOVED_IN_BASKET = 6
# Share of the basket's moved cards that must agree with the set's direction.
SET_BREADTH_SHARE = 0.6
# Basket moves inside this band are flat, not a trend.
SET_MIN_CHANGE_PCT = 3.0
# The tap-through list: a $2 → $6 card is not a headline mover.
SET_TAP_MIN_PRICE_USD = 5.0
_NON_SET_NAME_RE = re.compile(
    r"promo|token|release event|prerelease|championship|trainer kit|jumbo|oversize|starter|"
    r"theme deck|tcg classic|pop series|rumble|mcdonald|trick or trade|burger king|\bdecks?\b",
    re.I,
)
_NON_SET_TYPES = {"promo", "starter deck", "starter"}


def set_is_trackable(set_name: Any, set_type: Any = None) -> bool:
    name = str(set_name or "").strip()
    if not name or _NON_SET_NAME_RE.search(name):
        return False
    return str(set_type or "").strip().lower() not in _NON_SET_TYPES


def set_group_key(set_key: str) -> str:
    # The group route rejects "/" in keys.
    return f"{SET_SEGMENT_KEY}:{set_key.replace('/', '_')}:{LANE_RAW}"


def aggregate_sets(
    pairs: Iterable[PricePair],
    cards: dict[str, CardInfo],
    set_types: dict[str, str] | None = None,
) -> list[GroupResult]:
    """Rising and cooling sets that clear every gate (see the constants above).

    ``median_change_pct`` holds the basket's % change (what the row shows);
    ``sort_score`` is the same change with the basket's biggest $ mover
    removed, so one chase card can't carry a set (Delta Species, 2026-11-08:
    +49% basket, +4% without Groudon ☆)."""
    by_set: dict[tuple[str, str], list[PricePair]] = {}
    for pair in pairs:
        if pair.lane != LANE_RAW:
            continue
        info = cards.get(pair.card_id)
        if info is None or info.supertype == SEALED_SUPERTYPE or language_key(info.language) != "en":
            continue
        set_key = info.set_id or info.set_name
        if not set_key or not set_is_trackable(info.set_name, (set_types or {}).get(info.set_id or "")):
            continue
        by_set.setdefault((pair.game, str(set_key)), []).append(pair)

    out: list[GroupResult] = []
    for (game, set_key), members in by_set.items():
        if len(members) < SET_MIN_CARDS:
            continue
        basket = sorted(members, key=lambda p: (-p.price_then, p.card_id))[:SET_BASKET_SIZE]
        moved = [p for p in basket if p.moved]
        if len(moved) < SET_MIN_MOVED_IN_BASKET:
            continue
        value_then = sum(p.price_then for p in basket)
        value_now = sum(p.price_now for p in basket)
        change = (value_now - value_then) / value_then * 100.0
        if abs(change) < SET_MIN_CHANGE_PCT:
            continue
        rising = change > 0
        agree = sum(1 for p in moved if (p.delta > 0) == rising)
        if agree < SET_BREADTH_SHARE * len(moved):
            continue
        biggest = max(basket, key=lambda p: (abs(p.delta), p.card_id))
        rest_then = value_then - biggest.price_then
        rest_now = value_now - biggest.price_now
        if rest_then <= 0:
            continue
        score = (rest_now - rest_then) / rest_then * 100.0
        if score == 0 or (score > 0) != rising:
            continue
        movers = [
            p for p in members
            if p.moved and p.price_now >= SET_TAP_MIN_PRICE_USD and (p.delta > 0) == rising
        ]
        movers.sort(key=lambda p: (-abs(p.change_pct), p.card_id))
        lead = cards[basket[0].card_id]
        label = lead.set_name or set_key
        out.append(
            GroupResult(
                game=game, lane=LANE_RAW, group_key=set_group_key(set_key), segment_key=SET_SEGMENT_KEY,
                label=label,
                # Market Watch shows the release year under each set (Figma 6322:7903).
                release_date=normalize_release_date(lead.release_date),
                # Card count only: "7 of top 10 cards up" read as noise (user, 2026-11-16).
                description=f"{len(members):,} cards",
                median_change_pct=change, value_now=value_now, value_then=value_then,
                card_count=len(members), moved_card_count=len(moved),
                pairs=basket, top_pairs=movers[:TOP_CARDS], sort_score=score,
            )
        )
    out.sort(key=lambda g: (g.game, -(g.sort_score or 0.0), g.group_key))
    return out


# --- searchable set index -------------------------------------------------------
#
# Market Watch search ("vintage", "fossil") needs EVERY trackable set's trend,
# including flat ones the top-3 gates drop. Stored under their own segment so
# the top 3, the feed groups and the exposure copy never see them.

SET_INDEX_SEGMENT_KEY = "set_index"
_SET_SEGMENTS = (SET_SEGMENT_KEY, SET_INDEX_SEGMENT_KEY)
SEARCH_MAX_RESULTS = 25
SEARCH_MAX_QUERY_CHARS = 60


def set_index_group_key(set_key: str) -> str:
    return f"{SET_INDEX_SEGMENT_KEY}:{set_key.replace('/', '_')}:{LANE_RAW}"


_ERA_SEARCH_WORDS = {"vintage": "vintage wotc", "ex_era": "ex era"}


def aggregate_set_index(
    pairs: Iterable[PricePair],
    cards: dict[str, CardInfo],
    set_types: dict[str, str] | None = None,
    set_series: dict[str, str] | None = None,
) -> list[GroupResult]:
    """Every trackable English set's basket change, gate-free (see above)."""
    by_set: dict[tuple[str, str], list[PricePair]] = {}
    for pair in pairs:
        if pair.lane != LANE_RAW:
            continue
        info = cards.get(pair.card_id)
        if info is None or info.supertype == SEALED_SUPERTYPE or language_key(info.language) != "en":
            continue
        set_key = info.set_id or info.set_name
        if not set_key or not set_is_trackable(info.set_name, (set_types or {}).get(info.set_id or "")):
            continue
        by_set.setdefault((pair.game, str(set_key)), []).append(pair)

    out: list[GroupResult] = []
    for (game, set_key), members in by_set.items():
        if len(members) < SET_MIN_CARDS:
            continue
        basket = sorted(members, key=lambda p: (-p.price_then, p.card_id))[:SET_BASKET_SIZE]
        value_then = sum(p.price_then for p in basket)
        if value_then <= 0:
            continue
        value_now = sum(p.price_now for p in basket)
        change = (value_now - value_then) / value_then * 100.0
        moved = [p for p in basket if p.moved]
        movers = [p for p in members if p.moved and p.price_now >= SET_TAP_MIN_PRICE_USD]
        movers.sort(key=lambda p: (-abs(p.change_pct), p.card_id))
        lead = cards[basket[0].card_id]
        label = lead.set_name or set_key
        release = normalize_release_date(lead.release_date)
        era_words = _ERA_SEARCH_WORDS.get(era_for_release_date(release) or "", "")
        series = (set_series or {}).get(lead.set_id or "", "")
        out.append(
            GroupResult(
                game=game, lane=LANE_RAW, group_key=set_index_group_key(set_key),
                segment_key=SET_INDEX_SEGMENT_KEY,
                label=label,
                search_text=" ".join(x for x in (label, series, (release or "")[:4], era_words) if x),
                release_date=release,
                description=f"{len(members):,} cards",
                median_change_pct=change, value_now=value_now, value_then=value_then,
                card_count=len(members), moved_card_count=len(moved),
                pairs=basket, top_pairs=movers[:TOP_CARDS],
            )
        )
    out.sort(key=lambda g: (g.game, g.group_key))
    return out


def _set_types(connection: sqlite3.Connection) -> dict[str, str]:
    """{set_id: Scrydex set type} where the payload names one ("Promo", "Starter Deck"…)."""
    if not _table_exists(connection, "expansions") or "source_payload_json" not in _table_columns(connection, "expansions"):
        return {}
    out: dict[str, str] = {}
    for set_id, payload in connection.execute("SELECT id, source_payload_json FROM expansions"):
        try:
            kind = (json.loads(payload or "{}") or {}).get("type")
        except (TypeError, ValueError):
            continue
        if kind:
            out[str(set_id)] = str(kind)
    return out


def _set_series(connection: sqlite3.Connection) -> dict[str, str]:
    """{set_id: series} ("Base", "Neo", "EX") for set search."""
    if not _table_exists(connection, "expansions") or "series" not in _table_columns(connection, "expansions"):
        return {}
    return {str(r[0]): str(r[1]) for r in connection.execute("SELECT id, series FROM expansions WHERE series IS NOT NULL")}


def downsample_indices(count: int, target: int = SPARK_POINTS) -> list[int]:
    """Evenly spaced indices that always keep the first and last element."""
    if count <= target:
        return list(range(count))
    return sorted({round(i * (count - 1) / (target - 1)) for i in range(target)})


def spark_dates(then_end: date, ref_date: date, target: int = SPARK_POINTS) -> list[str]:
    days = [then_end + timedelta(days=i) for i in range((ref_date - then_end).days + 1)]
    return [days[i].isoformat() for i in downsample_indices(len(days), target)]


class _SparkTracker:
    """Group value index (then = 100) over sampled dates, carrying each item's
    last known price forward. Group sums move by per-item deltas, so each
    sampled date costs one pass over the paired items."""

    def __init__(self, groups: list[GroupResult]) -> None:
        self.groups = groups
        self.sums = [g.value_then for g in groups]
        self.points: list[list[float]] = [[100.0] for _ in groups]
        # item_key -> [current price, source currency, [group indexes]]
        self.items: dict[tuple, list[Any]] = {}
        for index, group in enumerate(groups):
            for pair in group.pairs:
                entry = self.items.setdefault(
                    (pair.lane, *pair.item_key), [pair.price_then, pair.currency, []]
                )
                entry[2].append(index)

    def apply(self, raw_rows: dict[str, tuple[float, str | None]], graded_rows: dict) -> None:
        for (lane, card_id, grader, grade, variant), entry in self.items.items():
            if lane == LANE_RAW:
                row = raw_rows.get(card_id)
                if row is None or row[1] != variant:
                    continue
                price = row[0]
            else:
                row = graded_rows.get((card_id, grader, grade, variant))
                if row is None or row[1] != entry[1]:
                    continue
                price = row[0]
            delta = price - entry[0]
            if delta == 0:
                continue
            entry[0] = price
            for index in entry[2]:
                self.sums[index] += delta
        for index, group in enumerate(self.groups):
            self.points[index].append(self.sums[index] / group.value_then * 100.0 if group.value_then else 100.0)

    def finish(self) -> None:
        for index, group in enumerate(self.groups):
            points = self.points[index]
            # The last point is exactly the paired "now" (the carried series can
            # differ when a card's newest row predates the reference date).
            points[-1] = group.value_now / group.value_then * 100.0 if group.value_then else 100.0
            group.spark_points = [round(p, 2) for p in points]


# --- reads --------------------------------------------------------------------


def _reference_date(connection: sqlite3.Connection, as_of: date | None) -> date | None:
    if as_of is None:
        row = connection.execute("SELECT MAX(price_date) FROM card_price_history_daily").fetchone()
    else:
        row = connection.execute(
            "SELECT MAX(price_date) FROM card_price_history_daily WHERE price_date <= ?",
            (as_of.isoformat(),),
        ).fetchone()
    value = row[0] if row is not None else None
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _load_cards(connection: sqlite3.Connection, games: tuple[str, ...]) -> dict[str, CardInfo]:
    card_columns = _table_columns(connection, "cards")
    has_game = "game" in card_columns
    game_col = "c.game" if has_game else "'pokemon'"
    sql = (
        f"SELECT c.id, {game_col}, c.name, c.number, c.set_name, c.image_small_url, c.rarity, "
        "c.language, COALESCE(NULLIF(c.set_release_date, ''), e.release_date), c.set_id, c.supertype "
        "FROM cards c LEFT JOIN expansions e ON e.id = c.set_id"
    )
    params: tuple[Any, ...] = ()
    if has_game:
        sql += f" WHERE c.game IN ({','.join('?' for _ in games)})"
        params = tuple(games)
    out: dict[str, CardInfo] = {}
    for row in connection.execute(sql, params):
        game = str(row[1] or "pokemon")
        if game not in games:
            continue
        out[str(row[0])] = CardInfo(
            card_id=str(row[0]), game=game, name=str(row[2] or ""), number=row[3], set_name=row[4],
            image_url=row[5], rarity=row[6], language=row[7], release_date=row[8],
            set_id=row[9], supertype=row[10],
        )
    return out


def raw_distinct_price_counts(
    connection: sqlite3.Connection, card_ids: Iterable[str], *, start: date, end: date
) -> dict[str, int]:
    """Distinct main-lane prices per card over [start, end]."""
    ids = sorted(set(card_ids))
    seen: dict[str, set[float]] = {}
    for offset in range(0, len(ids), 500):
        chunk = ids[offset:offset + 500]
        rows = connection.execute(
            f"SELECT card_id, main_raw_market_price FROM card_price_history_daily "
            f"WHERE card_id IN ({','.join('?' * len(chunk))}) AND price_date BETWEEN ? AND ? "
            "AND main_raw_market_price > 0",
            (*chunk, start.isoformat(), end.isoformat()),
        ).fetchall()
        for card_id, price in rows:
            seen.setdefault(str(card_id), set()).add(round(float(price), 2))
    return {card_id: len(prices) for card_id, prices in seen.items()}


def drop_step_moves(
    connection: sqlite3.Connection, pairs: list[PricePair], *, start: date, end: date
) -> list[PricePair]:
    """Drops big raw moves that are a single price step (see STEP_MOVE_PCT) or
    whose series jumps >MAX_STEP_MULTIPLE in one step (Lucario ru1-12)."""
    suspects = [p for p in pairs if p.lane == LANE_RAW and abs(p.change_pct) >= STEP_MOVE_PCT]
    if not suspects:
        return pairs
    counts = raw_distinct_price_counts(connection, (p.card_id for p in suspects), start=start, end=end)
    dropped = {
        p.card_id for p in suspects if counts.get(p.card_id, 0) < MIN_DISTINCT_RAW_PRICES
    }
    dropped |= outlier_step_card_ids(
        connection, {p.card_id: (SOURCE_MAIN_RAW, p.variant) for p in suspects},
        start=start.isoformat(), end=end.isoformat(),
    )
    return [p for p in pairs if not (p.lane == LANE_RAW and p.card_id in dropped)]


def _raw_rows_for_date(
    connection: sqlite3.Connection, price_date: str, *, has_variant: bool = True
) -> dict[str, tuple[float, str | None]]:
    variant_col = "main_raw_variant" if has_variant else "NULL"
    rows = connection.execute(
        f"SELECT card_id, main_raw_market_price, {variant_col} FROM card_price_history_daily "
        "WHERE price_date = ? AND main_raw_market_price > 0",
        (price_date,),
    ).fetchall()
    return {str(r[0]): (float(r[1]), r[2]) for r in rows}


def _graded_rows_for_date(
    connection: sqlite3.Connection, price_date: str, *, jpy_usd: Decimal | None
) -> dict[GradedKey, tuple[float, str]]:
    """One day's plain graded cells → {(card, grader, grade, variant): (usd, currency)}.

    ``+lane`` keeps the planner on ``idx_cell_date`` instead of scanning the
    graded partial index (which leads with card_id)."""
    rows = connection.execute(
        "SELECT card_id, grader, grade, variant_key, currency_code, market "
        "FROM card_price_history_cell "
        "WHERE price_date = ? AND +lane = 'graded' "
        "AND is_perfect = 0 AND is_signed = 0 AND is_error = 0 AND market > 0",
        (price_date,),
    ).fetchall()
    out: dict[GradedKey, tuple[float, str]] = {}
    for card_id, grader, grade, variant, currency, market in rows:
        converted = _graded_cell_value(card_id, grader, grade, variant, currency, market, jpy_usd=jpy_usd)
        if converted is not None:
            out[converted[0]] = converted[1]
    return out


def _graded_cell_value(
    card_id: Any, grader: Any, grade: Any, variant: Any, currency: Any, market: Any, *, jpy_usd: Decimal | None
) -> tuple[GradedKey, tuple[float, str]] | None:
    """One plain graded cell → (item key, (usd, source currency)); None when it
    can't be expressed in USD."""
    currency = str(currency or "USD").upper()
    if currency == "USD":
        usd = float(market)
    elif currency == "JPY" and jpy_usd is not None:
        converted = convert_price(float(market), rate=jpy_usd)
        if converted is None:
            return None
        usd = float(converted)
    else:
        return None
    key = (str(card_id), normalize_grader(grader), normalize_grade(grade), str(variant or ""))
    return key, (usd, currency)


def _latest_graded_items(
    connection: sqlite3.Connection,
    *,
    start: date,
    end: date,
    jpy_usd: Decimal | None,
    card_ids: set[str],
    wanted: set[GradedKey] | None = None,
) -> dict[GradedKey, tuple[float, str]]:
    """Newest graded price per item in [start, end], one date at a time
    newest-first; stops once every ``wanted`` item is resolved."""
    out: dict[GradedKey, tuple[float, str]] = {}
    day = end
    while day >= start:
        for key, value in _graded_rows_for_date(connection, day.isoformat(), jpy_usd=jpy_usd).items():
            if key[0] not in card_ids or key in out:
                continue
            if wanted is not None and key not in wanted:
                continue
            out[key] = value
        if wanted is not None and len(out) >= len(wanted):
            break
        day -= timedelta(days=1)
    return out


# --- schema -------------------------------------------------------------------


def ensure_schema(connection: sqlite3.Connection) -> None:
    """Small precomputed-result tables; cheap to create on a live DB."""
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS meta_pulse_groups (
            game TEXT NOT NULL,
            as_of_date TEXT NOT NULL,
            window_days INTEGER NOT NULL,
            lane TEXT NOT NULL,
            group_key TEXT NOT NULL,
            segment_key TEXT NOT NULL,
            label TEXT NOT NULL,
            description TEXT NOT NULL,
            median_change_percent REAL NOT NULL,
            value_now REAL NOT NULL,
            value_then REAL NOT NULL,
            value_change_usd REAL NOT NULL,
            card_count INTEGER NOT NULL,
            moved_card_count INTEGER NOT NULL,
            spark_points_json TEXT NOT NULL DEFAULT '[]',
            computed_at TEXT NOT NULL,
            PRIMARY KEY (game, as_of_date, window_days, lane, group_key)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS meta_pulse_cards (
            game TEXT NOT NULL,
            as_of_date TEXT NOT NULL,
            window_days INTEGER NOT NULL,
            lane TEXT NOT NULL,
            group_key TEXT NOT NULL,
            rank INTEGER NOT NULL,
            card_id TEXT NOT NULL,
            name TEXT NOT NULL,
            number TEXT,
            set_name TEXT,
            image_url TEXT,
            grader TEXT,
            grade TEXT,
            population INTEGER,  -- unused (pop tiers removed); kept for existing DBs
            price_now REAL NOT NULL,
            price_then REAL NOT NULL,
            change_percent REAL NOT NULL,
            PRIMARY KEY (game, as_of_date, window_days, lane, group_key, rank)
        )
        """
    )
    # One row per (game, date, window, lane): lane totals for the summary and
    # the evidence for availableWindows.
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS meta_pulse_runs (
            game TEXT NOT NULL,
            as_of_date TEXT NOT NULL,
            window_days INTEGER NOT NULL,
            lane TEXT NOT NULL,
            paired_card_count INTEGER NOT NULL,
            moved_card_count INTEGER NOT NULL,
            value_now REAL NOT NULL,
            value_then REAL NOT NULL,
            group_count INTEGER NOT NULL,
            computed_at TEXT NOT NULL,
            PRIMARY KEY (game, as_of_date, window_days, lane)
        )
        """
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_meta_pulse_runs_as_of ON meta_pulse_runs (as_of_date)")
    group_columns = _table_columns(connection, "meta_pulse_groups")
    if "sort_score" not in group_columns:
        connection.execute("ALTER TABLE meta_pulse_groups ADD COLUMN sort_score REAL")
    if "search_text" not in group_columns:
        connection.execute("ALTER TABLE meta_pulse_groups ADD COLUMN search_text TEXT")
    if "release_date" not in group_columns:
        connection.execute("ALTER TABLE meta_pulse_groups ADD COLUMN release_date TEXT")


# --- compute ------------------------------------------------------------------


def _normalize_games(games: Iterable[str] | None) -> tuple[str, ...]:
    if not games:
        return tuple(SUPPORTED_GAMES)
    out: list[str] = []
    for game in games:
        normalized = normalize_game(game)
        if normalized in SUPPORTED_GAMES and normalized not in out:
            out.append(normalized)
    return tuple(out)


def compute_meta_pulse(
    connection: sqlite3.Connection,
    *,
    games: Iterable[str] | None = None,
    windows: Iterable[int] = DEFAULT_WINDOWS,
    as_of: date | None = None,
    today: date | None = None,
    min_group_cards: int = MIN_GROUP_CARDS,
    min_moved_cards: int = MIN_MOVED_CARDS,
) -> dict[str, Any]:
    """The nightly job. Returns a small run summary (also logged by the CLI)."""
    started = time.monotonic()
    ensure_schema(connection)
    game_list = _normalize_games(games)
    window_list = tuple(sorted({int(w) for w in windows if int(w) > 0}))
    summary: dict[str, Any] = {"games": list(game_list), "windows": list(window_list), "asOfDate": None}

    ref_date = _reference_date(connection, as_of)
    if ref_date is None:
        return {**summary, "status": "no_history"}
    summary["asOfDate"] = ref_date.isoformat()
    anchor = as_of or today or datetime.now(timezone.utc).date()
    if (anchor - ref_date).days > NOW_TOLERANCE_DAYS:
        # A stale sync is not a trend; keep the last good result instead.
        return {**summary, "status": "stale"}

    cards = _load_cards(connection, game_list)
    tags = {card_id: tag_card(info) for card_id, info in cards.items()}
    card_ids = set(cards)
    jpy_usd = _jpy_usd_rate(connection)
    history_columns = _table_columns(connection, "card_price_history_daily")
    has_main = "main_raw_market_price" in history_columns
    has_main_variant = "main_raw_variant" in history_columns
    has_cells = _table_exists(connection, "card_price_history_cell")
    set_types = _set_types(connection)
    set_series = _set_series(connection)

    raw_now: dict = {}
    if has_main:
        total_cards = int(connection.execute("SELECT COUNT(*) FROM cards").fetchone()[0] or 0)
        # Main-lane rows only: a newer Scrydex-only row must not hide the card.
        _, raw_now = _latest_rows_per_card(
            connection,
            start=(ref_date - timedelta(days=NOW_TOLERANCE_DAYS)).isoformat(), end=ref_date.isoformat(),
            has_main_column=True, has_main_variant_column=has_main_variant,
            expected_cards=total_cards or None,
        )
    graded_now: dict[GradedKey, tuple[float, str]] = {}
    if has_cells:
        graded_now = _latest_graded_items(
            connection, start=ref_date - timedelta(days=NOW_TOLERANCE_DAYS), end=ref_date,
            jpy_usd=jpy_usd, card_ids=card_ids,
        )

    per_window: dict[int, tuple[list[GroupResult], dict[tuple[str, str], LaneTotals]]] = {}
    trackers: dict[int, tuple[_SparkTracker, set[str]]] = {}
    for window in window_list:
        then_end = ref_date - timedelta(days=window)
        pairs: list[PricePair] = []
        if raw_now:
            _, raw_then = _latest_rows_per_card(
                connection,
                start=(then_end - timedelta(days=THEN_TOLERANCE_DAYS)).isoformat(), end=then_end.isoformat(),
                has_main_column=True, has_main_variant_column=has_main_variant,
                expected_cards=len(raw_now),
            )
            moves = drop_step_moves(
                connection, raw_pairs(raw_now, raw_then, cards),
                start=then_end - timedelta(days=THEN_TOLERANCE_DAYS), end=ref_date,
            )
            pairs.extend(drop_copies(connection, {pair.card_id: pair for pair in moves}).values())
        if graded_now:
            graded_then = _latest_graded_items(
                connection, start=then_end - timedelta(days=THEN_TOLERANCE_DAYS), end=then_end,
                jpy_usd=jpy_usd, card_ids=card_ids, wanted=set(graded_now),
            )
            pairs.extend(graded_pairs(graded_now, graded_then, cards))
        groups, totals = aggregate_groups(
            pairs, tags, min_group_cards=min_group_cards, min_moved_cards=min_moved_cards
        )
        groups.extend(aggregate_sets(pairs, cards, set_types))
        groups.extend(aggregate_set_index(pairs, cards, set_types, set_series))
        per_window[window] = (groups, totals)
        if groups:
            dates = spark_dates(then_end, ref_date)
            trackers[window] = (_SparkTracker(groups), set(dates[1:]))

    # One read per sampled date, shared by every window that samples it.
    needed = sorted({d for _, dates in trackers.values() for d in dates})
    need_raw = any(g.lane == LANE_RAW for groups, _ in per_window.values() for g in groups)
    need_graded = any(g.lane == LANE_GRADED for groups, _ in per_window.values() for g in groups)
    for price_date in needed:
        raw_rows = _raw_rows_for_date(connection, price_date, has_variant=has_main_variant) if need_raw else {}
        graded_rows = _graded_rows_for_date(connection, price_date, jpy_usd=jpy_usd) if need_graded else {}
        for tracker, dates in trackers.values():
            if price_date in dates:
                tracker.apply(raw_rows, graded_rows)
    for tracker, _ in trackers.values():
        tracker.finish()

    computed_at = utc_now()
    _write_results(connection, game_list, ref_date, per_window, cards, computed_at=computed_at)
    duration_ms = int((time.monotonic() - started) * 1000)
    try:
        upsert_runtime_setting(
            connection, key=RUN_SETTING_KEY,
            value={"asOfDate": ref_date.isoformat(), "computedAt": computed_at, "durationMs": duration_ms,
                   "games": list(game_list), "windows": list(window_list)},
        )
    except sqlite3.Error:
        pass
    connection.commit()
    return {
        **summary,
        "status": "ok",
        "computedAt": computed_at,
        "durationMs": duration_ms,
        "groupCounts": {
            str(window): len(groups) for window, (groups, _) in per_window.items()
        },
        "rawPairs": {str(w): sum(t.paired for (g, l), t in totals.items() if l == LANE_RAW)
                     for w, (_, totals) in per_window.items()},
        "gradedPairs": {str(w): sum(t.paired for (g, l), t in totals.items() if l == LANE_GRADED)
                        for w, (_, totals) in per_window.items()},
    }


def _write_results(
    connection: sqlite3.Connection,
    games: tuple[str, ...],
    ref_date: date,
    per_window: dict[int, tuple[list[GroupResult], dict[tuple[str, str], LaneTotals]]],
    cards: dict[str, CardInfo],
    *,
    computed_at: str,
) -> None:
    as_of = ref_date.isoformat()
    cutoff = (ref_date - timedelta(days=RETENTION_DAYS)).isoformat()
    game_marks = ",".join("?" for _ in games)
    for table in ("meta_pulse_groups", "meta_pulse_cards", "meta_pulse_runs"):
        connection.execute(
            f"DELETE FROM {table} WHERE game IN ({game_marks}) AND (as_of_date = ? OR as_of_date < ?)",
            (*games, as_of, cutoff),
        )
    for window, (groups, totals) in per_window.items():
        group_counts: dict[tuple[str, str], int] = {}
        for group in groups:
            if group.game not in games:
                continue
            if group.segment_key not in _SET_SEGMENTS:
                group_counts[(group.game, group.lane)] = group_counts.get((group.game, group.lane), 0) + 1
            connection.execute(
                "INSERT INTO meta_pulse_groups (game, as_of_date, window_days, lane, group_key, segment_key, "
                "label, description, median_change_percent, value_now, value_then, value_change_usd, "
                "card_count, moved_card_count, spark_points_json, computed_at, sort_score, "
                "search_text, release_date) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    group.game, as_of, window, group.lane, group.group_key, group.segment_key,
                    group.label, group.description, round(group.median_change_pct, 2),
                    round(group.value_now, 2), round(group.value_then, 2), round(group.value_change_usd, 2),
                    group.card_count, group.moved_card_count, json.dumps(group.spark_points), computed_at,
                    None if group.sort_score is None else round(group.sort_score, 2),
                    group.search_text, group.release_date,
                ),
            )
            for rank, pair in enumerate(group.top_pairs, start=1):
                info = cards[pair.card_id]
                connection.execute(
                    "INSERT INTO meta_pulse_cards (game, as_of_date, window_days, lane, group_key, rank, "
                    "card_id, name, number, set_name, image_url, grader, grade, "
                    "price_now, price_then, change_percent) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        group.game, as_of, window, group.lane, group.group_key, rank,
                        pair.card_id, info.name, info.number, info.set_name, info.image_url,
                        pair.grader, pair.grade,
                        round(pair.price_now, 2), round(pair.price_then, 2), round(pair.change_pct, 1),
                    ),
                )
        for (game, lane), lane_total in totals.items():
            if game not in games:
                continue
            connection.execute(
                "INSERT INTO meta_pulse_runs (game, as_of_date, window_days, lane, paired_card_count, "
                "moved_card_count, value_now, value_then, group_count, computed_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    game, as_of, window, lane, lane_total.paired, lane_total.moved,
                    round(lane_total.value_now, 2), round(lane_total.value_then, 2),
                    group_counts.get((game, lane), 0), computed_at,
                ),
            )


# --- payload ------------------------------------------------------------------


def meta_pulse_version_token(connection: sqlite3.Connection) -> str | None:
    """Changes whenever the job writes a new result (cache key for the route)."""
    try:
        setting = runtime_setting(connection, RUN_SETTING_KEY)
    except sqlite3.Error:
        return None
    value = (setting or {}).get("value") or {}
    if not value.get("computedAt"):
        return None
    return f"{value.get('asOfDate')}|{value['computedAt']}"


def _window_phrase(window_days: int) -> str:
    return {7: "this week", 30: "this month"}.get(window_days, f"over {window_days} days")


def _pct_text(value: float) -> str:
    return f"{abs(value):.1f}".rstrip("0").rstrip(".") + "%"


def _direction_verb(value: float, *, up: str = "is up", down: str = "is down") -> str:
    return up if value >= 0 else down


def build_headline(groups: list[dict[str, Any]], summary: dict[str, Any], window_days: int) -> dict[str, str]:
    """Fill-in-the-blanks headline from payload-shaped groups + summary."""
    phrase = _window_phrase(window_days)
    risers = sorted(
        (g for g in groups if g["medianChangePercent"] >= FLAT_BAND_PCT),
        key=lambda g: -g["medianChangePercent"],
    )
    coolers = sorted(
        (g for g in groups if g["medianChangePercent"] <= -FLAT_BAND_PCT),
        key=lambda g: g["medianChangePercent"],
    )
    raw_pct = summary.get("rawValueChangePercent")
    graded_pct = summary.get("gradedValueChangePercent")

    if not groups:
        return {
            "title": "Not enough price history yet.",
            "body": "Group trends appear once there are enough priced cards at both ends of the window.",
        }
    if risers and coolers:
        title = f"{risers[0]['label']} is running. {coolers[0]['label']} is cooling."
    elif risers:
        title = f"{risers[0]['label']} is running."
    elif coolers:
        title = f"{coolers[0]['label']} is cooling."
    else:
        title = "Prices are holding steady."

    sentences: list[str] = []
    if risers:
        lead = risers[0]
        sentences.append(f"{lead['label']} gained {_pct_text(lead['medianChangePercent'])} {phrase}.")
    elif coolers:
        lead = coolers[0]
        sentences.append(f"{lead['label']} slipped {_pct_text(lead['medianChangePercent'])} {phrase}.")
    else:
        sentences.append(f"No group moved more than {_pct_text(FLAT_BAND_PCT)} {phrase}.")
    if raw_pct is not None and graded_pct is not None:
        sentences.append(
            f"Graded value {_direction_verb(graded_pct)} {_pct_text(graded_pct)} "
            f"while raw {_direction_verb(raw_pct)} {_pct_text(raw_pct)}."
        )
    elif raw_pct is not None:
        sentences.append(f"Raw value {_direction_verb(raw_pct)} {_pct_text(raw_pct)}.")
    elif graded_pct is not None:
        sentences.append(f"Graded value {_direction_verb(graded_pct)} {_pct_text(graded_pct)}.")
    return {"title": title, "body": " ".join(sentences)}


def build_ladders(groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_key = {g["groupKey"]: g for g in groups}
    ladders: list[dict[str, Any]] = []
    for rule in LADDERS:
        rungs = [
            {"label": label, "lane": by_key[key]["lane"], "medianChangePercent": by_key[key]["medianChangePercent"]}
            for label, key in rule.rungs
            if key in by_key
        ]
        if len(rungs) >= 2:
            ladders.append({"title": rule.title, "rungs": rungs})
    return ladders


def _pct_change(now: float, then: float) -> float | None:
    return round((now - then) / then * 100.0, 1) if then else None


def _latest_as_of(connection: sqlite3.Connection, game: str) -> str | None:
    row = connection.execute("SELECT MAX(as_of_date) FROM meta_pulse_runs WHERE game = ?", (game,)).fetchone()
    return str(row[0]) if row is not None and row[0] else None


def _meta_card_dict(game: str, c: Any) -> dict[str, Any]:
    return {
        "cardId": c[2], "game": game, "name": c[3], "number": c[4], "setName": c[5],
        "imageUrl": c[6], "lane": c[0], "grader": c[7], "grade": c[8],
        "priceNow": c[9], "priceThen": c[10], "changePercent": c[11], "currencyCode": "USD",
    }


def _load_group_dicts(
    connection: sqlite3.Connection,
    *,
    game: str,
    as_of: str,
    window_days: int,
    lane: str = "all",
    group_key: str | None = None,
    top_cards_limit: int | None = FEED_TOP_CARDS,
    kind: str | None = KIND_GROUPS,
) -> list[dict[str, Any]]:
    """Payload-shaped ``MetaGroup`` dicts for one run (topCards in stored $ rank).
    ``kind`` None = both kinds (a group key already names one). Sets come back
    in ranking order (``sort_score``); card groups unordered."""
    where = "game = ? AND as_of_date = ? AND window_days = ?"
    params: list[Any] = [game, as_of, window_days]
    if lane != "all":
        where += " AND lane = ?"
        params.append(lane)
    if group_key is not None:
        where += " AND group_key = ?"
        params.append(group_key)
    group_where = where
    if kind == KIND_SETS:
        group_where += f" AND segment_key = '{SET_SEGMENT_KEY}'"
    elif kind == KIND_GROUPS:
        group_where += f" AND segment_key NOT IN ('{SET_SEGMENT_KEY}', '{SET_INDEX_SEGMENT_KEY}')"
    group_rows = connection.execute(
        "SELECT lane, group_key, label, description, median_change_percent, value_now, value_then, "
        "value_change_usd, card_count, moved_card_count, spark_points_json, release_date "
        f"FROM meta_pulse_groups WHERE {group_where} ORDER BY COALESCE(sort_score, 0) DESC, group_key",
        tuple(params),
    ).fetchall()
    if not group_rows:
        return []
    card_where, card_params = where, list(params)
    if top_cards_limit is not None:
        # Twice the limit: rows stored before a Scrydex row existed may hold both.
        card_where += " AND rank <= ?"
        card_params.append(max(0, int(top_cards_limit)) * 2)
    card_rows = connection.execute(
        "SELECT lane, group_key, card_id, name, number, set_name, image_url, grader, grade, "
        f"price_now, price_then, change_percent FROM meta_pulse_cards WHERE {card_where} ORDER BY rank",
        tuple(card_params),
    ).fetchall()
    canonical = canonical_ids(connection, (c[2] for c in card_rows))
    in_group = {(str(c[0]), str(c[1]), str(c[2])) for c in card_rows}
    cards_by_group: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for c in card_rows:
        group = (str(c[0]), str(c[1]))
        if (*group, canonical.get(str(c[2]))) in in_group:
            continue
        group_cards = cards_by_group.setdefault(group, [])
        if top_cards_limit is None or len(group_cards) < top_cards_limit:
            group_cards.append(_meta_card_dict(game, c))
    groups: list[dict[str, Any]] = []
    for g in group_rows:
        try:
            spark = [float(p) for p in json.loads(g[10] or "[]")]
        except (TypeError, ValueError):
            spark = []
        groups.append(
            {
                "groupKey": g[1],
                "label": g[2],
                "lane": g[0],
                "description": g[3],
                "medianChangePercent": round(float(g[4]), 1),
                "valueNow": round(float(g[5]), 2),
                "valueThen": round(float(g[6]), 2),
                "valueChangeUsd": round(float(g[7]), 2),
                "cardCount": int(g[8]),
                "movedCardCount": int(g[9]),
                "sparkPoints": spark,
                "topCards": cards_by_group.get((str(g[0]), str(g[1])), []),
                "releaseDate": g[11] or None,
            }
        )
    return groups


def build_meta_pulse_payload(
    connection: sqlite3.Connection,
    *,
    game: str = DEFAULT_GAME,
    window_days: int = 7,
    lane: str = "all",
    max_groups_per_direction: int | None = 10,
    top_cards_limit: int | None = FEED_TOP_CARDS,
    kind: str = KIND_GROUPS,
) -> dict[str, Any]:
    """``MetaPulse`` for one (game, window, lane) from the precomputed tables.

    ``groups`` keeps the top ``max_groups_per_direction`` risers (>= 0%) and
    coolers (< 0%); counts, headline and ladders use every group. Each group's
    ``topCards`` keeps the first ``top_cards_limit`` stored cards (by $ rank;
    None = all stored); the group page reads the full list."""
    if not _table_exists(connection, "meta_pulse_runs"):
        ensure_schema(connection)
    game = normalize_game(game)
    lane = lane if lane in LANE_FILTERS else "all"
    kind = kind if kind in KIND_FILTERS else KIND_GROUPS
    window_days = int(window_days)
    if kind == KIND_SETS and max_groups_per_direction is not None:
        # Market Watch shows a top 3; the backend picks them by sort_score.
        max_groups_per_direction = min(max_groups_per_direction, 3)

    rows = connection.execute(
        "SELECT DISTINCT game FROM meta_pulse_runs WHERE paired_card_count >= ?", (MIN_GROUP_CARDS,)
    ).fetchall()
    present = {str(r[0]) for r in rows}
    available_games = [g for g in SUPPORTED_GAMES if g in present]

    as_of = _latest_as_of(connection, game)
    runs = (
        connection.execute(
            "SELECT window_days, lane, paired_card_count, value_now, value_then, computed_at "
            "FROM meta_pulse_runs WHERE game = ? AND as_of_date = ?",
            (game, as_of),
        ).fetchall()
        if as_of
        else []
    )
    available_windows = sorted({int(r[0]) for r in runs if int(r[2]) >= MIN_GROUP_CARDS})
    lane_runs = {
        str(r[1]): r for r in runs if int(r[0]) == window_days and int(r[2]) >= MIN_GROUP_CARDS
    }
    computed_at = max((str(r[5]) for r in runs), default=None) or utc_now()

    def lane_summary(name: str) -> tuple[float | None, float | None]:
        run = lane_runs.get(name)
        if run is None:
            return None, None
        return _pct_change(float(run[3]), float(run[4])), round(float(run[3]) - float(run[4]), 2)

    raw_pct, raw_usd = lane_summary(LANE_RAW)
    graded_pct, graded_usd = lane_summary(LANE_GRADED)

    groups: list[dict[str, Any]] = []
    if as_of:
        groups = _load_group_dicts(
            connection, game=game, as_of=as_of, window_days=window_days, lane=lane,
            top_cards_limit=top_cards_limit, kind=kind,
        )
        if kind != KIND_SETS:
            groups.sort(key=lambda g: (-g["medianChangePercent"], g["groupKey"]))

    summary = {
        "rawValueChangePercent": raw_pct,
        "rawValueChangeUsd": raw_usd,
        "gradedValueChangePercent": graded_pct,
        "gradedValueChangeUsd": graded_usd,
        "risingCount": sum(1 for g in groups if g["medianChangePercent"] >= FLAT_BAND_PCT),
        "coolingCount": sum(1 for g in groups if g["medianChangePercent"] <= -FLAT_BAND_PCT),
    }
    shown = groups
    if max_groups_per_direction is not None:
        cap = max(0, int(max_groups_per_direction))
        risers = [g for g in groups if g["medianChangePercent"] >= 0]
        coolers = [g for g in groups if g["medianChangePercent"] < 0]
        # groups is sorted desc, so the strongest coolers are at the tail.
        shown = risers[:cap] + (coolers[-cap:] if cap else [])
    return {
        "game": game,
        "windowDays": window_days,
        "lane": lane,
        "availableWindows": available_windows,
        "availableGames": available_games,
        "computedAt": computed_at,
        "asOfDate": as_of,
        "headline": build_headline(groups, summary, window_days),
        "summary": summary,
        "groups": shown,
        "ladders": build_ladders(groups),
    }


# --- group detail -------------------------------------------------------------


def build_meta_group_detail_payload(
    connection: sqlite3.Connection,
    *,
    game: str = DEFAULT_GAME,
    window_days: int = 7,
    lane: str = "all",
    group_key: str,
) -> dict[str, Any] | None:
    """``MetaGroupDetail`` for one group of the newest run; None when the key is
    not in it. ``group_key`` already names the lane, so ``lane`` (the list the
    user tapped from) never hides a group."""
    if not _table_exists(connection, "meta_pulse_runs"):
        ensure_schema(connection)
    game = normalize_game(game)
    window_days = int(window_days)
    as_of = _latest_as_of(connection, game)
    if not as_of or not group_key:
        return None
    groups = _load_group_dicts(
        connection, game=game, as_of=as_of, window_days=window_days, group_key=group_key,
        top_cards_limit=TOP_CARDS, kind=None,
    )
    if not groups:
        return None
    group = groups[0]
    rising = group["medianChangePercent"] >= 0
    group["topCards"].sort(
        key=lambda c: ((-c["changePercent"]) if rising else c["changePercent"], str(c["cardId"]))
    )
    return {"game": game, "windowDays": window_days, "group": group, "asOfDate": as_of}


# --- search ---------------------------------------------------------------------


def _search_tokens(query: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9]+", query.lower()) if t]


def build_meta_search_payload(
    connection: sqlite3.Connection,
    *,
    game: str = DEFAULT_GAME,
    window_days: int = 30,
    query: str,
) -> dict[str, Any]:
    """Price trends matching a search: card groups ("Vintage", "Gold Star") first,
    then sets oldest-first. A set matches on its name, series, release year and
    era words ("vintage", "ex era"); every query word must match."""
    if not _table_exists(connection, "meta_pulse_runs"):
        ensure_schema(connection)
    game = normalize_game(game)
    window_days = int(window_days)
    text = str(query or "").strip()[:SEARCH_MAX_QUERY_CHARS]
    tokens = _search_tokens(text)
    as_of = _latest_as_of(connection, game)
    empty = {"game": game, "windowDays": window_days, "query": text, "asOfDate": as_of, "groups": []}
    if not tokens or not as_of:
        return empty

    groups = _load_group_dicts(
        connection, game=game, as_of=as_of, window_days=window_days, top_cards_limit=1, kind=None,
    )
    index_meta = {
        str(r[0]): (str(r[1] or ""), r[2])
        for r in connection.execute(
            "SELECT group_key, search_text, release_date FROM meta_pulse_groups "
            "WHERE game = ? AND as_of_date = ? AND window_days = ? AND segment_key = ?",
            (game, as_of, window_days, SET_INDEX_SEGMENT_KEY),
        )
    }

    def matches(haystack: str) -> bool:
        # Word-prefix match: "foss" finds Fossil, "ex" does not find "Next".
        words = _search_tokens(haystack)
        return all(any(w.startswith(t) for w in words) for t in tokens)

    matched_groups: list[dict[str, Any]] = []
    matched_sets: list[tuple[str, dict[str, Any]]] = []
    for g in groups:
        key = g["groupKey"]
        if key in index_meta:
            haystack, release = index_meta[key]
            if matches(haystack or g["label"]):
                matched_sets.append((release or "9999", g))
        elif not key.startswith(f"{SET_SEGMENT_KEY}:") and matches(g["label"]):
            matched_groups.append(g)
    matched_groups.sort(key=lambda g: (g["lane"] != LANE_RAW, g["label"]))
    matched_sets.sort(key=lambda item: (item[0], item[1]["label"]))
    results = matched_groups + [g for _, g in matched_sets]
    return {**empty, "groups": results[:SEARCH_MAX_RESULTS]}


# --- per-user exposure --------------------------------------------------------

# "Your {short} is up +$312 this week": (short label, plural?) per segment.
SHORT_LABELS: dict[str, tuple[str, bool]] = {
    "vintage": ("vintage", False),
    "ex_era": ("EX era cards", True),
    "gold_star": ("Gold Stars", True),
    "sir": ("SIRs", True),
    "illustration": ("illustration rares", True),
    "ultra": ("ultra rares", True),
    "secret": ("secret rares", True),
    "promo": ("promos", True),
    "jp_promo": ("Japanese promos", True),
    "japanese": ("Japanese cards", True),
}


@dataclass
class _Holding:
    card_id: str
    grader: str | None  # normalized; None for raw
    grade: str | None
    variant: str | None
    quantity: int = 0
    pair: PricePair | None = None

    @property
    def is_slab(self) -> bool:
        return bool(self.grader and self.grade)

    @property
    def value_change(self) -> float:
        return self.pair.delta * self.quantity if self.pair is not None else 0.0


def _owner_holdings(connection: sqlite3.Connection, owner_user_id: str) -> list[_Holding]:
    """The owner's active holdings (hidden collections excluded, like every
    un-scoped portfolio read), merged across collections."""
    if not _table_exists(connection, "deck_entries"):
        return []
    columns = _table_columns(connection, "deck_entries")
    where = ["owner_user_id = ?", "quantity > 0"]
    params: list[Any] = [owner_user_id]
    if (
        "collection_id" in columns
        and _table_exists(connection, "collections")
        and "hidden" in _table_columns(connection, "collections")
    ):
        where.append(
            "(collection_id IS NULL OR collection_id NOT IN "
            "(SELECT id FROM collections WHERE owner_user_id = ? AND hidden = 1))"
        )
        params.append(owner_user_id)
    variant_col = "variant_name" if "variant_name" in columns else "NULL"
    rows = connection.execute(
        f"SELECT card_id, grader, grade, {variant_col}, quantity FROM deck_entries WHERE {' AND '.join(where)}",
        tuple(params),
    ).fetchall()
    merged: dict[tuple[str, str | None, str | None, str | None], _Holding] = {}
    for card_id, grader, grade, variant, quantity in rows:
        grader_key = normalize_grader(grader) or None
        grade_key = normalize_grade(grade) or None
        if not (grader_key and grade_key):
            grader_key = grade_key = None
        variant_key = str(variant or "").strip() or None
        key = (str(card_id), grader_key, grade_key, variant_key)
        holding = merged.setdefault(key, _Holding(str(card_id), grader_key, grade_key, variant_key))
        holding.quantity += int(quantity or 0)
    return [h for h in merged.values() if h.quantity > 0]


def _cards_by_ids(connection: sqlite3.Connection, card_ids: Iterable[str], game: str) -> dict[str, CardInfo]:
    ids = sorted(set(card_ids))
    if not ids:
        return {}
    game_col = "c.game" if "game" in _table_columns(connection, "cards") else "'pokemon'"
    out: dict[str, CardInfo] = {}
    for offset in range(0, len(ids), SQL_CHUNK):
        chunk = ids[offset : offset + SQL_CHUNK]
        rows = connection.execute(
            f"SELECT c.id, {game_col}, c.name, c.number, c.set_name, c.image_small_url, c.rarity, "
            "c.language, COALESCE(NULLIF(c.set_release_date, ''), e.release_date) "
            "FROM cards c LEFT JOIN expansions e ON e.id = c.set_id "
            f"WHERE c.id IN ({','.join('?' for _ in chunk)})",
            tuple(chunk),
        ).fetchall()
        for row in rows:
            if str(row[1] or "pokemon") != game:
                continue
            out[str(row[0])] = CardInfo(
                card_id=str(row[0]), game=game, name=str(row[2] or ""), number=row[3], set_name=row[4],
                image_url=row[5], rarity=row[6], language=row[7], release_date=row[8],
            )
    return out


def _raw_latest_for_cards(
    connection: sqlite3.Connection, card_ids: list[str], *, start: date, end: date, has_variant: bool
) -> dict[str, tuple[float | None, str | None]]:
    """Newest daily row WITH a main-lane price per card in [start, end] (the
    job's rule, index-probed by card id): {card_id: (main raw usd, variant)}."""
    variant_col = "main_raw_variant" if has_variant else "NULL"
    newest: dict[str, tuple[str, float | None, str | None]] = {}
    for offset in range(0, len(card_ids), SQL_CHUNK):
        chunk = card_ids[offset : offset + SQL_CHUNK]
        rows = connection.execute(
            f"SELECT card_id, price_date, main_raw_market_price, {variant_col} FROM card_price_history_daily "
            f"WHERE card_id IN ({','.join('?' for _ in chunk)}) AND price_date >= ? AND price_date <= ?",
            (*chunk, start.isoformat(), end.isoformat()),
        ).fetchall()
        for card_id, price_date, price, variant in rows:
            price_value = float(price) if price is not None and float(price) > 0 else None
            if price_value is None:
                continue
            current = newest.get(str(card_id))
            day = str(price_date)[:10]
            if current is None or day > current[0]:
                newest[str(card_id)] = (day, price_value, variant)
    return {card_id: (price, variant) for card_id, (_, price, variant) in newest.items()}


def _graded_latest_for_cards(
    connection: sqlite3.Connection, card_ids: list[str], *, start: date, end: date, jpy_usd: Decimal | None
) -> dict[GradedKey, tuple[float, str]]:
    """Newest plain graded cell per item in [start, end] for these cards
    (``idx_cell_identity`` serves the card_id + date range)."""
    newest: dict[GradedKey, tuple[str, tuple[float, str]]] = {}
    for offset in range(0, len(card_ids), SQL_CHUNK):
        chunk = card_ids[offset : offset + SQL_CHUNK]
        rows = connection.execute(
            "SELECT card_id, price_date, grader, grade, variant_key, currency_code, market "
            "FROM card_price_history_cell "
            f"WHERE card_id IN ({','.join('?' for _ in chunk)}) AND price_date >= ? AND price_date <= ? "
            "AND lane = 'graded' AND is_perfect = 0 AND is_signed = 0 AND is_error = 0 AND market > 0",
            (*chunk, start.isoformat(), end.isoformat()),
        ).fetchall()
        for card_id, price_date, grader, grade, variant, currency, market in rows:
            converted = _graded_cell_value(card_id, grader, grade, variant, currency, market, jpy_usd=jpy_usd)
            if converted is None:
                continue
            key, value = converted
            day = str(price_date)[:10]
            current = newest.get(key)
            if current is None or day > current[0]:
                newest[key] = (day, value)
    return {key: value for key, (_, value) in newest.items()}


def _usd_text(value: float) -> str:
    amount = abs(value)
    return f"${amount:,.0f}" if amount >= 10 else f"${amount:,.2f}"


def _count_phrase(count: int, singular: str, plural: str) -> str:
    return f"{count:,} {singular if count == 1 else plural}"


def _exposure_callout(
    groups: dict[str, dict[str, Any]],
    run_groups: dict[str, tuple[str, str, float]],
    members: dict[str, list[_Holding]],
    window_days: int,
) -> dict[str, Any] | None:
    """The owned group whose holdings moved most in $ (in the group's own
    direction), plus holding counts across every group moving that way."""
    candidates = []
    for key, entry in groups.items():
        median = run_groups[key][2]
        change = entry["valueChangeUsd"]
        if abs(median) < FLAT_BAND_PCT or change == 0 or (change > 0) != (median > 0):
            continue
        candidates.append((abs(change), key))
    if not candidates:
        return None
    _, lead_key = max(candidates, key=lambda c: (c[0], c[1]))
    lead = groups[lead_key]
    change = lead["valueChangeUsd"]
    rising = change > 0
    segment_key = run_groups[lead_key][1]
    short, plural = SHORT_LABELS.get(segment_key, (run_groups[lead_key][0], False))
    verb = ("are" if plural else "is") + (" up +" if rising else " down ")
    title = f"Your {short} {verb}{_usd_text(change)} {_window_phrase(window_days)}"

    same_way: dict[int, _Holding] = {}
    for key, holdings in members.items():
        median = run_groups[key][2]
        if (median >= FLAT_BAND_PCT) if rising else (median <= -FLAT_BAND_PCT):
            for holding in holdings:
                same_way[id(holding)] = holding
    slab_tiers: dict[str, int] = {}
    raw_count = 0
    for holding in same_way.values():
        if holding.is_slab:
            label = f"{holding.grader} {holding.grade}"
            slab_tiers[label] = slab_tiers.get(label, 0) + holding.quantity
        else:
            raw_count += holding.quantity
    parts: list[str] = []
    if len(slab_tiers) == 1:
        label, count = next(iter(slab_tiers.items()))
        parts.append(_count_phrase(count, label, f"{label}s"))
    elif slab_tiers:
        parts.append(_count_phrase(sum(slab_tiers.values()), "graded card", "graded cards"))
    if raw_count:
        parts.append(_count_phrase(raw_count, "raw card", "raw cards"))
    body = f"{' and '.join(parts)} in {'rising' if rising else 'cooling'} groups"
    images: list[str] = []
    for card in lead["ownedCards"]:
        url = card.get("imageUrl")
        if url and url not in images:
            images.append(url)
        if len(images) >= EXPOSURE_CALLOUT_IMAGES:
            break
    return {"title": title, "body": body, "valueChangeUsd": change, "imageUrls": images, "groupKey": lead_key}


def build_meta_exposure_payload(
    connection: sqlite3.Connection,
    *,
    owner_user_id: str,
    game: str = DEFAULT_GAME,
    window_days: int = 7,
) -> dict[str, Any]:
    """``MetaExposure``: the caller's holdings (``deck_entries`` of THIS owner
    only) tagged into the newest run's groups, each priced with the job's
    pairing rules (TCGCSV main lane for raw, plain graded cells for slabs)."""
    owner = str(owner_user_id or "").strip()
    if not owner:
        raise ValueError("owner_user_id is required")
    if not _table_exists(connection, "meta_pulse_runs"):
        ensure_schema(connection)
    game = normalize_game(game)
    window_days = int(window_days)
    payload: dict[str, Any] = {"game": game, "windowDays": window_days, "callout": None, "groups": {}}

    as_of = _latest_as_of(connection, game)
    if not as_of:
        return payload
    run_groups = {
        str(r[1]): (str(r[2]), str(r[3]), float(r[4]))
        for r in connection.execute(
            "SELECT lane, group_key, label, segment_key, median_change_percent FROM meta_pulse_groups "
            "WHERE game = ? AND as_of_date = ? AND window_days = ? AND segment_key NOT IN (?, ?)",
            (game, as_of, window_days, SET_SEGMENT_KEY, SET_INDEX_SEGMENT_KEY),
        ).fetchall()
    }
    if not run_groups:
        return payload
    holdings = _owner_holdings(connection, owner)
    cards = _cards_by_ids(connection, (h.card_id for h in holdings), game)
    holdings = [h for h in holdings if h.card_id in cards]
    if not holdings:
        return payload

    ref_date = date.fromisoformat(as_of[:10])
    now_start, now_end = ref_date - timedelta(days=NOW_TOLERANCE_DAYS), ref_date
    then_end = ref_date - timedelta(days=window_days)
    then_start = then_end - timedelta(days=THEN_TOLERANCE_DAYS)

    raw_ids = sorted({h.card_id for h in holdings if not h.is_slab})
    if raw_ids and "main_raw_market_price" in _table_columns(connection, "card_price_history_daily"):
        has_variant = "main_raw_variant" in _table_columns(connection, "card_price_history_daily")
        now_rows = _raw_latest_for_cards(connection, raw_ids, start=now_start, end=now_end, has_variant=has_variant)
        then_rows = _raw_latest_for_cards(
            connection, raw_ids, start=then_start, end=then_end, has_variant=has_variant
        )
        for holding in holdings:
            if holding.is_slab:
                continue
            now_row, then_row = now_rows.get(holding.card_id), then_rows.get(holding.card_id)
            if now_row is None or then_row is None or now_row[0] is None or then_row[0] is None:
                continue
            if now_row[1] != then_row[1]:
                continue
            pair = PricePair(
                card_id=holding.card_id, game=game, lane=LANE_RAW,
                price_then=then_row[0], price_now=now_row[0], variant=now_row[1],
            )
            holding.pair = pair if pair_is_eligible(pair) else None
        # The same single-step filter the nightly groups use, so "your cards"
        # never shows a move the group page left out.
        priced = [h.pair for h in holdings if not h.is_slab and h.pair is not None]
        kept = {id(p) for p in drop_step_moves(connection, priced, start=then_start, end=now_end)}
        for holding in holdings:
            if not holding.is_slab and holding.pair is not None and id(holding.pair) not in kept:
                holding.pair = None

    slab_ids = sorted({h.card_id for h in holdings if h.is_slab})
    if slab_ids and _table_exists(connection, "card_price_history_cell"):
        jpy_usd = _jpy_usd_rate(connection)
        graded_now = _graded_latest_for_cards(connection, slab_ids, start=now_start, end=now_end, jpy_usd=jpy_usd)
        graded_then = _graded_latest_for_cards(
            connection, slab_ids, start=then_start, end=then_end, jpy_usd=jpy_usd
        )
        by_tier: dict[tuple[str, str, str], list[tuple[GradedKey, tuple[float, str]]]] = {}
        for key, value in graded_now.items():
            by_tier.setdefault(key[:3], []).append((key, value))
        for holding in holdings:
            if not holding.is_slab:
                continue
            options = by_tier.get((holding.card_id, holding.grader or "", holding.grade or ""))
            if not options:
                continue
            chosen = _pick_graded_item(
                options, variant=holding.variant,
                get_variant=lambda item: item[0][3], get_market=lambda item: item[1][0],
                is_special=lambda item: False,
            )
            if chosen is None:
                continue
            key, (now_usd, now_currency) = chosen
            then = graded_then.get(key)
            if then is None or then[1] != now_currency:
                continue
            pair = PricePair(
                card_id=holding.card_id, game=game, lane=LANE_GRADED, price_then=then[0], price_now=now_usd,
                variant=key[3], grader=key[1], grade=key[2], currency=now_currency,
            )
            holding.pair = pair if pair_is_eligible(pair) else None

    members: dict[str, list[_Holding]] = {}
    for holding in holdings:
        tags = tag_card(cards[holding.card_id])
        for group in group_defs_for(
            tags, lane=LANE_GRADED if holding.is_slab else LANE_RAW,
            grader=holding.grader, grade=holding.grade,
        ):
            if group.key in run_groups:
                members.setdefault(group.key, []).append(holding)

    groups: dict[str, dict[str, Any]] = {}
    for key, owned in members.items():
        priced = sorted(
            (h for h in owned if h.pair is not None),
            key=lambda h: (-abs(h.value_change), h.card_id, h.grader or "", h.grade or ""),
        )
        owned_cards = []
        for holding in priced[:EXPOSURE_OWNED_CARDS]:
            info, pair = cards[holding.card_id], holding.pair
            assert pair is not None
            owned_cards.append({
                "cardId": holding.card_id, "game": game, "name": info.name, "number": info.number,
                "setName": info.set_name, "imageUrl": info.image_url, "lane": pair.lane,
                "grader": pair.grader, "grade": pair.grade,
                "priceNow": round(pair.price_now, 2), "priceThen": round(pair.price_then, 2),
                "changePercent": round(pair.change_pct, 1), "currencyCode": "USD",
            })
        groups[key] = {
            # Distinct priced cards, so "You own N" matches the group page's list
            # (copies and unpriced holdings made it read 14 over a list of 10).
            "ownedCount": len(priced),
            "valueChangeUsd": round(sum(h.value_change for h in owned), 2),
            "ownedCards": owned_cards,
        }
    payload["groups"] = groups
    payload["callout"] = _exposure_callout(groups, run_groups, members, window_days)
    return payload


# --- CLI ----------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    from catalog_tools import connect

    parser = argparse.ArgumentParser(description="Compute / inspect the Meta pulse group trends")
    parser.add_argument("--database-path", default=str(Path(__file__).resolve().parent / "data" / "spotlight_scanner.sqlite"))
    parser.add_argument("--compute", action="store_true", help="run the nightly compute (default action)")
    parser.add_argument("--games", help="comma-separated games (default: all)")
    parser.add_argument("--windows", default=",".join(str(w) for w in DEFAULT_WINDOWS))
    parser.add_argument("--as-of", help="YYYY-MM-DD; compute as of this price date")
    parser.add_argument("--print-payload", action="store_true", help="print the stored payload instead of computing")
    parser.add_argument("--game", default=DEFAULT_GAME)
    parser.add_argument("--window", type=int, default=7)
    parser.add_argument("--lane", default="all", choices=LANE_FILTERS)
    args = parser.parse_args(argv)

    connection = connect(args.database_path, timeout_seconds=30.0)
    try:
        if args.print_payload:
            payload = build_meta_pulse_payload(connection, game=args.game, window_days=args.window, lane=args.lane)
            print(json.dumps(payload, indent=2, ensure_ascii=False))
            return 0
        result = compute_meta_pulse(
            connection,
            games=[g.strip() for g in args.games.split(",") if g.strip()] if args.games else None,
            windows=[int(w) for w in args.windows.split(",") if w.strip()],
            as_of=date.fromisoformat(args.as_of) if args.as_of else None,
        )
        print(json.dumps({"event": "meta_pulse_compute", **result}, ensure_ascii=False))
        return 0 if result.get("status") in {"ok", "stale", "no_history"} else 1
    finally:
        connection.close()


if __name__ == "__main__":
    sys.exit(main())
