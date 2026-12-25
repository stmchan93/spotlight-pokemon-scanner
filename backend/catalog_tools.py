from __future__ import annotations

import bisect
import functools
import json
import os
import re
import shlex
import sqlite3
import threading
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping
import unicodedata

from duplicate_cards import canonical_ids, collapse_duplicate_cards
from price_insight import compute_price_insight
# TCGCSV printing (subTypeName) <-> Scrydex variant label, for the main-lane
# series merge. tcgcsv_adapter is stdlib-only, so no import cycle.
from tcgcsv_adapter import TCGCSV_PROVIDER, scrydex_variant_label_for_subtype, subtype_for_variant_label
# The canonical printing-identity normalizer (1st == First, subtype -> Scrydex
# label, label-keyed cells). Imports only tcgcsv_adapter, so no cycle.
from watch_printings import canonical_printing, normalize_variant_key, printing_label, printing_labels_by_cell_key


MATCHER_VERSION = "raw-backend-reset-v1"
RAW_PRICING_MODE = "raw"
PSA_GRADE_PRICING_MODE = "graded"
PROVIDER_SYNC_STATUS_RUNNING = "running"
PROVIDER_SYNC_STATUS_SUCCEEDED = "succeeded"
PROVIDER_SYNC_STATUS_FAILED = "failed"

RAW_ROUTE_COLLECTOR_SET_EXACT = "collector_set_exact"
RAW_ROUTE_TITLE_SET_PRIMARY = "title_set_primary"
RAW_ROUTE_TITLE_COLLECTOR = "title_collector"
RAW_ROUTE_TITLE_ONLY = "title_only"
RAW_ROUTE_COLLECTOR_ONLY = "collector_only"
RAW_ROUTE_BROAD_TEXT_FALLBACK = "broad_text_fallback"

DEFAULT_RAW_CONDITION_CODE = "NM"
DEFAULT_RAW_VARIANT_PREFERENCE = (
    "normal",
    "holofoil",
    "reverseholofoil",
)


@dataclass(frozen=True)
class IndexedCard:
    id: str
    name: str
    set_name: str
    number: str
    rarity: str
    variant: str
    language: str
    set_id: str | None
    set_ptcgo_code: str | None


@dataclass(frozen=True)
class CatalogIndex:
    cards: tuple[IndexedCard, ...]

    def __len__(self) -> int:
        return len(self.cards)


@dataclass(frozen=True)
class RawEvidence:
    title_text_primary: str
    title_text_secondary: str
    recognized_text: str
    footer_band_text: str
    bottom_left_text: str
    bottom_right_text: str
    collector_number_exact: str | None
    collector_number_partial: str | None
    collector_number_query_values: tuple[str, ...]
    collector_number_printed_total: int | None
    set_badge_hint_kind: str | None
    set_badge_hint_source: str | None
    set_badge_hint_raw_value: str | None
    set_hint_tokens: tuple[str, ...]
    trusted_set_hint_tokens: tuple[str, ...]
    promo_code_hint: str | None
    recognized_tokens: tuple[str, ...]
    crop_confidence: float
    title_confidence_score: float
    collector_confidence_score: float
    set_confidence_score: float
    used_fallback_normalization: bool
    target_quality_score: float


@dataclass(frozen=True)
class RawSignalScores:
    title_signal: int
    collector_signal: int
    set_signal: int
    footer_signal: int
    overall_signal: int


@dataclass(frozen=True)
class RawRetrievalPlan:
    routes: tuple[str, ...]
    should_query_remote: bool


@dataclass(frozen=True)
class RawCandidateScoreBreakdown:
    title_overlap_score: float
    set_overlap_score: float
    set_badge_image_score: float
    collector_exact_score: float
    collector_partial_score: float
    collector_denominator_score: float
    footer_text_support_score: float
    promo_support_score: float
    cache_presence_score: float
    contradiction_penalty: float
    retrieval_total: float
    resolution_total: float
    final_total: float


@dataclass(frozen=True)
class RawCandidateMatch:
    card: dict[str, Any]
    retrieval_score: float
    resolution_score: float
    final_total: float
    breakdown: RawCandidateScoreBreakdown
    reasons: tuple[str, ...]


@dataclass(frozen=True)
class RawDecisionResult:
    matches: tuple[RawCandidateMatch, ...]
    top_candidates: tuple[RawCandidateMatch, ...]
    confidence: str
    confidence_percent: float
    ambiguity_flags: tuple[str, ...]
    resolver_path: str
    review_disposition: str
    review_reason: str | None
    fallback_reason: str | None
    selected_card_id: str | None
    debug_payload: dict[str, Any]


def _raw_same_exact_number_ambiguity(
    matches: list[RawCandidateMatch],
    evidence: RawEvidence,
) -> dict[str, Any] | None:
    if not evidence.collector_number_exact:
        return None

    expected = canonicalize_collector_number(evidence.collector_number_exact)
    exact_matches = [
        match for match in matches
        if canonicalize_collector_number(str(match.card.get("number") or "")) == expected
    ]
    if len(exact_matches) < 2:
        return None

    disambiguated = any(
        match.breakdown.title_overlap_score > 0.0 or match.breakdown.set_overlap_score > 0.0
        for match in exact_matches
    )
    if disambiguated:
        return None

    return {
        "kind": "same_exact_number_without_disambiguator",
        "collectorNumber": evidence.collector_number_exact,
        "candidateIDs": [str(match.card.get("id") or "") for match in exact_matches[:5]],
        "candidateNames": [str(match.card.get("name") or "") for match in exact_matches[:5]],
    }


def _raw_minimal_signal_ambiguity(
    matches: list[RawCandidateMatch],
    evidence: RawEvidence,
    signals: RawSignalScores,
) -> dict[str, Any] | None:
    if not matches:
        return None

    top_match = matches[0]
    runner_up_score = matches[1].final_total if len(matches) > 1 else top_match.final_total
    has_semantic_evidence = any([
        bool(evidence.collector_number_exact),
        bool(evidence.collector_number_partial),
        bool(evidence.trusted_set_hint_tokens),
        any(match.breakdown.title_overlap_score > 0.0 for match in matches[:3]),
    ])
    if has_semantic_evidence:
        return None
    if top_match.final_total > 0.0:
        return None
    if abs(top_match.final_total - runner_up_score) > 0.001:
        return None
    if signals.overall_signal > 35:
        return None

    return {
        "kind": "arbitrary_best_guess_minimal_signal",
        "collectorNumber": evidence.collector_number_exact,
        "candidateIDs": [str(match.card.get("id") or "") for match in matches[:3]],
        "candidateNames": [str(match.card.get("name") or "") for match in matches[:3]],
    }


def _raw_has_no_readable_signal(evidence: RawEvidence, signals: RawSignalScores) -> bool:
    if any([
        bool(evidence.title_text_primary.strip()),
        bool(evidence.title_text_secondary.strip()),
        bool(evidence.footer_band_text.strip()),
        bool(evidence.bottom_left_text.strip()),
        bool(evidence.bottom_right_text.strip()),
        bool(evidence.collector_number_exact),
        bool(evidence.collector_number_partial),
        bool(evidence.trusted_set_hint_tokens),
        bool(evidence.recognized_tokens),
    ]):
        return False
    return signals.overall_signal <= 0


def _contains_japanese_text(text: str) -> bool:
    return bool(re.search(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]", text))


def _raw_looks_like_japanese_provider_gap(evidence: RawEvidence) -> bool:
    return any(
        _contains_japanese_text(text)
        for text in [
            evidence.title_text_primary,
            evidence.title_text_secondary,
            evidence.footer_band_text,
            evidence.recognized_text,
        ]
        if text
    )


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def sqlite_wal_autocheckpoint_pages() -> int:
    """SPOTLIGHT_SQLITE_WAL_AUTOCHECKPOINT (pages, default 1000). 0 disables the
    app's checkpoints so litestream owns them; only set 0 where litestream runs,
    or the WAL grows without bound."""
    raw = str(os.environ.get("SPOTLIGHT_SQLITE_WAL_AUTOCHECKPOINT") or "").strip()
    try:
        return max(0, int(raw)) if raw else 1000
    except ValueError:
        return 1000


def connect(
    database_path: Path | str,
    *,
    timeout_seconds: float = 5.0,
    busy_timeout_ms: int | None = None,
    factory: type[sqlite3.Connection] | None = None,
) -> sqlite3.Connection:
    connection = sqlite3.connect(str(database_path), timeout=timeout_seconds, factory=factory or sqlite3.Connection)
    connection.row_factory = sqlite3.Row
    connection.execute(f"PRAGMA busy_timeout = {busy_timeout_ms or int(timeout_seconds * 1000)}")
    connection.execute("PRAGMA foreign_keys = ON")
    if str(database_path) != ":memory:":
        try:
            connection.execute("PRAGMA journal_mode = WAL")
        except sqlite3.DatabaseError:
            pass
    for pragma in (
        "PRAGMA synchronous = NORMAL",
        "PRAGMA temp_store = MEMORY",
        f"PRAGMA wal_autocheckpoint = {sqlite_wal_autocheckpoint_pages()}",
    ):
        try:
            connection.execute(pragma)
        except sqlite3.DatabaseError:
            pass
    return connection


def _table_columns(connection: sqlite3.Connection, table_name: str) -> set[str]:
    rows = connection.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(row["name"]) for row in rows}


def _table_exists(connection: sqlite3.Connection, table_name: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        (table_name,),
    ).fetchone()
    return row is not None


def _card_exists(connection: sqlite3.Connection, card_id: str) -> bool:
    normalized_card_id = str(card_id or "").strip()
    if not normalized_card_id:
        return False
    row = connection.execute(
        "SELECT 1 FROM cards WHERE id = ? LIMIT 1",
        (normalized_card_id,),
    ).fetchone()
    return row is not None


def _add_column_if_missing(
    connection: sqlite3.Connection,
    table_name: str,
    column_name: str,
    column_sql: str,
) -> None:
    if not _table_exists(connection, table_name):
        return
    if column_name in _table_columns(connection, table_name):
        return
    connection.execute(f"ALTER TABLE {table_name} ADD COLUMN {column_name} {column_sql}")


def _relax_scan_artifacts_nullability(connection: sqlite3.Connection) -> None:
    """Drop the NOT NULL constraint on scan_artifacts.source_object_path /
    normalized_object_path on pre-existing DBs.

    SQLite cannot ALTER away a NOT NULL constraint, so we do the standard
    table-rebuild. This lets a scan persist only the normalized_target (when the
    optional source image is missing) or write a 'failed' observability row.
    Runs only when the live table still has notnull=1; idempotent afterward.
    """
    if not _table_exists(connection, "scan_artifacts"):
        return
    notnull_by_column = {
        str(row[1]): int(row[3])
        for row in connection.execute("PRAGMA table_info(scan_artifacts)").fetchall()
    }
    if not (notnull_by_column.get("source_object_path") or notnull_by_column.get("normalized_object_path")):
        return  # already relaxed

    # Copy only columns shared between the rebuilt table and the existing one so
    # the migration is robust to any columns added by earlier migration steps.
    new_columns = [
        "scan_id", "owner_user_id", "source_object_path", "normalized_object_path",
        "source_width", "source_height", "normalized_width", "normalized_height",
        "camera_zoom_factor", "capture_source", "upload_status", "uploaded_at",
        "artifact_version", "created_at",
    ]
    existing_columns = _table_columns(connection, "scan_artifacts")
    shared_columns = [column for column in new_columns if column in existing_columns]
    column_list = ", ".join(shared_columns)

    previous_fk_state = connection.execute("PRAGMA foreign_keys").fetchone()[0]
    connection.execute("PRAGMA foreign_keys = OFF")
    try:
        connection.execute("DROP TABLE IF EXISTS scan_artifacts_relaxed_migration")
        connection.execute(
            """
            CREATE TABLE scan_artifacts_relaxed_migration (
                scan_id TEXT PRIMARY KEY REFERENCES scan_events(scan_id) ON DELETE CASCADE,
                owner_user_id TEXT,
                source_object_path TEXT,
                normalized_object_path TEXT,
                source_width INTEGER,
                source_height INTEGER,
                normalized_width INTEGER,
                normalized_height INTEGER,
                camera_zoom_factor REAL,
                capture_source TEXT,
                upload_status TEXT NOT NULL,
                uploaded_at TEXT,
                artifact_version TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            f"INSERT INTO scan_artifacts_relaxed_migration ({column_list}) "
            f"SELECT {column_list} FROM scan_artifacts"
        )
        connection.execute("DROP TABLE scan_artifacts")
        connection.execute("ALTER TABLE scan_artifacts_relaxed_migration RENAME TO scan_artifacts")
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_scan_artifacts_owner_user_id "
            "ON scan_artifacts(owner_user_id, created_at DESC)"
        )
    finally:
        connection.execute(f"PRAGMA foreign_keys = {previous_fk_state}")
    connection.commit()


def _apply_additive_runtime_migrations(connection: sqlite3.Connection) -> None:
    # Additive scan/dataset schema changes must not trigger the destructive reset path.
    scan_event_columns = {
        "owner_user_id": "TEXT",
        "predicted_card_id": "TEXT",
        "selected_rank": "INTEGER",
        "was_top_prediction": "INTEGER",
        "selection_source": "TEXT",
        "confirmed_card_id": "TEXT",
        "confirmation_source": "TEXT",
        "deck_entry_id": "TEXT",
        "confirmed_at": "TEXT",
    }
    for column_name, column_sql in scan_event_columns.items():
        _add_column_if_missing(connection, "scan_events", column_name, column_sql)

    labeling_session_columns = {
        "labeler_user_id": "TEXT",
        "provider_card_id": "TEXT",
        "tier_assignment": "TEXT CHECK(tier_assignment IN ('tier2', 'tier3'))",
        "routed_batch_id": "TEXT",
        "first_capture_scan_id": "TEXT",
    }
    for column_name, column_sql in labeling_session_columns.items():
        _add_column_if_missing(connection, "labeling_sessions", column_name, column_sql)

    labeling_artifact_columns = {
        "scan_id": "TEXT",
        "dataset_role": "TEXT CHECK(dataset_role IN ('tier2', 'tier3'))",
    }
    for column_name, column_sql in labeling_artifact_columns.items():
        _add_column_if_missing(connection, "labeling_session_artifacts", column_name, column_sql)

    _add_column_if_missing(connection, "scan_artifacts", "owner_user_id", "TEXT")
    _relax_scan_artifacts_nullability(connection)
    _add_column_if_missing(connection, "scan_confirmations", "owner_user_id", "TEXT")
    _add_column_if_missing(connection, "deck_entries", "owner_user_id", "TEXT")
    _add_column_if_missing(connection, "deck_entries", "identity_key", "TEXT")
    _add_column_if_missing(connection, "deck_entries", "quantity", "INTEGER NOT NULL DEFAULT 1")
    _add_column_if_missing(connection, "deck_entries", "cost_basis_total", "REAL NOT NULL DEFAULT 0")
    _add_column_if_missing(connection, "deck_entries", "cost_basis_currency_code", "TEXT")
    _add_column_if_missing(connection, "deck_entries", "condition", "TEXT")
    # "Since you added it" baseline: the market price the app displayed for this
    # entry's context on the day it was added (uniform baseline; NOT cost basis).
    # Written only on the INSERT branch of upsert_deck_entry; historical rows are
    # filled once by /api/v1/ops/backfill-added-baselines.
    _add_column_if_missing(connection, "deck_entries", "added_market_price", "REAL")
    _add_column_if_missing(connection, "deck_entries", "added_market_date", "TEXT")
    # Which collection this holding lives in (multi-collection v1). NULL means
    # "not yet assigned" — every owner's NULL rows are adopted by their default
    # collection the first time they read /api/v1/collections. The backfill is
    # deliberately per-owner and lazy: rewriting every row of a live deck_entries
    # at startup is exactly the shape of work that crash-looped the VM before.
    _add_column_if_missing(connection, "deck_entries", "collection_id", "TEXT")
    _add_column_if_missing(connection, "sale_events", "owner_user_id", "TEXT")
    _add_column_if_missing(connection, "sale_events", "cost_basis_total", "REAL")
    _add_column_if_missing(connection, "sale_events", "cost_basis_unit_price", "REAL")
    _add_column_if_missing(connection, "sale_events", "paid_at", "TEXT")
    _add_column_if_missing(connection, "sale_events", "voided_at", "TEXT")
    _add_column_if_missing(connection, "deck_entry_events", "owner_user_id", "TEXT")
    _add_column_if_missing(connection, "deck_entry_events", "unit_price", "REAL")
    _add_column_if_missing(connection, "deck_entry_events", "total_price", "REAL")
    _add_column_if_missing(connection, "deck_entry_events", "currency_code", "TEXT")
    _add_column_if_missing(connection, "deck_entry_events", "payment_method", "TEXT")
    _add_column_if_missing(connection, "portfolio_import_jobs", "owner_user_id", "TEXT")
    # Unused (former population overlay); kept so old and new DBs match.
    _add_column_if_missing(
        connection, "card_price_snapshots", "population_json", "TEXT NOT NULL DEFAULT '{}'"
    )
    # TCGplayer product id, from each Scrydex card's payload
    # (variants[].marketplaces[name=tcgplayer].product_id). The TCGCSV price
    # sync joins on it.
    _add_column_if_missing(connection, "cards", "tcgplayer_id", "TEXT")
    # Multi-game routing. Existing rows are all Pokémon, which the DEFAULT
    # backfills in place — no rewrite pass needed.
    _add_column_if_missing(connection, "cards", "game", "TEXT NOT NULL DEFAULT 'pokemon'")
    if _table_exists(connection, "cards") and "game" in _table_columns(connection, "cards"):
        connection.execute("CREATE INDEX IF NOT EXISTS idx_cards_game ON cards(game)")
    # The set browser's half of the same routing. Same additive/DEFAULT shape, so
    # a live Pokémon `expansions` table backfills in place and every existing row
    # stays Pokémon. NO index on purpose — see `list_persisted_expansions`.
    _add_column_if_missing(connection, "expansions", "game", "TEXT NOT NULL DEFAULT 'pokemon'")
    if _table_exists(connection, "cards") and "tcgplayer_id" in _table_columns(connection, "cards"):
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_cards_tcgplayer_id ON cards(tcgplayer_id)"
        )
    # Main-lane raw headline price (TCGCSV / TCGplayer marketPrice), written only by
    # sync_tcgcsv_prices. NULL = no TCGCSV price -> read path falls through to the
    # Scrydex default_raw_* chain. Kept OUT of _rebuild_pricing_tables_if_needed's
    # required sets so older DBs never trigger the destructive rebuild.
    for column_name, column_sql in (
        ("main_raw_market_price", "REAL"),
        ("main_raw_low_price", "REAL"),
        ("main_raw_mid_price", "REAL"),
        ("main_raw_high_price", "REAL"),
        ("main_raw_direct_low_price", "REAL"),
        ("main_raw_variant", "TEXT"),
        ("main_raw_updated_at", "TEXT"),
        # Per-printing TCGCSV rows keyed by Scrydex variant label; see schema.sql.
        ("main_raw_printings_json", "TEXT NOT NULL DEFAULT '{}'"),
    ):
        _add_column_if_missing(connection, "card_price_snapshots", column_name, column_sql)
    _add_column_if_missing(connection, "card_price_history_daily", "main_raw_market_price", "REAL")
    _add_column_if_missing(connection, "card_price_history_daily", "main_raw_variant", "TEXT")
    if _table_exists(connection, "labeling_sessions"):
        labeling_session_table_columns = _table_columns(connection, "labeling_sessions")
        if {"provider_card_id", "created_at"}.issubset(labeling_session_table_columns):
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_labeling_sessions_provider_card
                ON labeling_sessions(provider_card_id, created_at DESC)
                """
            )
    if _table_exists(connection, "labeling_session_artifacts"):
        labeling_artifact_table_columns = _table_columns(connection, "labeling_session_artifacts")
        if "scan_id" in labeling_artifact_table_columns:
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_labeling_session_artifacts_scan_id
                ON labeling_session_artifacts(scan_id)
                """
            )
    _backfill_deck_entry_quantities(connection)
    _backfill_user_isolation_columns(connection)


def _user_isolation_backfill_owner_user_id() -> str | None:
    candidates = [
        os.environ.get("SPOTLIGHT_LEGACY_OWNER_USER_ID"),
        os.environ.get("SPOTLIGHT_AUTH_FALLBACK_USER_ID"),
    ]
    for raw_value in candidates:
        normalized = str(raw_value or "").strip()
        if normalized:
            return normalized
    return None


def _runtime_default_owner_user_id() -> str | None:
    auth_fallback_user_id = str(os.environ.get("SPOTLIGHT_AUTH_FALLBACK_USER_ID") or "").strip()
    if auth_fallback_user_id:
        return auth_fallback_user_id
    auth_required_raw = str(os.environ.get("SPOTLIGHT_AUTH_REQUIRED") or "").strip().lower()
    auth_required = auth_required_raw in {"1", "true", "yes", "on"}
    if not auth_required:
        return "local-dev-user"
    return None


def _backfill_user_isolation_columns(connection: sqlite3.Connection) -> None:
    fallback_owner_user_id = _user_isolation_backfill_owner_user_id()

    if _table_exists(connection, "deck_entries"):
        deck_entry_columns = _table_columns(connection, "deck_entries")
        if "identity_key" in deck_entry_columns:
            rows = connection.execute(
                """
                SELECT id, card_id, grader, grade, cert_number, variant_name, condition
                FROM deck_entries
                WHERE identity_key IS NULL OR TRIM(identity_key) = ''
                """
            ).fetchall()
            for row in rows:
                identity_key = deck_entry_storage_key(
                    card_id=str(row["card_id"] or "").strip(),
                    grader=str(row["grader"] or "").strip() or None,
                    grade=str(row["grade"] or "").strip() or None,
                    cert_number=str(row["cert_number"] or "").strip() or None,
                    variant_name=str(row["variant_name"] or "").strip() or None,
                    condition=str(row["condition"] or "").strip() or None,
                )
                connection.execute(
                    "UPDATE deck_entries SET identity_key = ? WHERE id = ?",
                    (identity_key, str(row["id"] or "").strip()),
                )

        if fallback_owner_user_id and "owner_user_id" in deck_entry_columns:
            connection.execute(
                """
                UPDATE deck_entries
                SET owner_user_id = ?
                WHERE owner_user_id IS NULL OR TRIM(owner_user_id) = ''
                """,
                (fallback_owner_user_id,),
            )

    owner_backfill_tables = (
        "scan_events",
        "scan_artifacts",
        "scan_confirmations",
        "sale_events",
        "deck_entry_events",
        "portfolio_import_jobs",
    )
    if fallback_owner_user_id:
        for table_name in owner_backfill_tables:
            if not _table_exists(connection, table_name):
                continue
            if "owner_user_id" not in _table_columns(connection, table_name):
                continue
            connection.execute(
                f"""
                UPDATE {table_name}
                SET owner_user_id = ?
                WHERE owner_user_id IS NULL OR TRIM(owner_user_id) = ''
                """,
                (fallback_owner_user_id,),
            )


def _rebuild_pricing_tables_if_needed(connection: sqlite3.Connection) -> None:
    required_snapshot_columns = {
        "card_id",
        "provider",
        "display_currency_code",
        "default_raw_variant",
        "default_raw_condition",
        "default_raw_low_price",
        "default_raw_market_price",
        "default_raw_mid_price",
        "default_raw_high_price",
        "default_raw_direct_low_price",
        "default_raw_trend_price",
        "raw_contexts_json",
        "graded_contexts_json",
        "source_url",
        "source_updated_at",
        "source_payload_json",
        "updated_at",
    }
    required_history_columns = {
        "card_id",
        "provider",
        "price_date",
        "display_currency_code",
        "default_raw_variant",
        "default_raw_condition",
        "default_raw_low_price",
        "default_raw_market_price",
        "default_raw_mid_price",
        "default_raw_high_price",
        "default_raw_direct_low_price",
        "default_raw_trend_price",
        # raw_contexts_json / graded_contexts_json / source_payload_json are
        # intentionally NOT required: they were dropped from card_price_history_daily
        # in the Phase-5 slim-table migration (normalized cells are the source of
        # truth). If they were still required here, the startup rebuild-guard would
        # DROP TABLE the slimmed history on the first boot after the drop. source_url
        # stays — the portfolio covering index projects it.
        "source_url",
        "updated_at",
    }

    rebuild_snapshot = _table_exists(connection, "card_price_snapshots") and not required_snapshot_columns.issubset(
        _table_columns(connection, "card_price_snapshots")
    )
    rebuild_history = _table_exists(connection, "card_price_history_daily") and not required_history_columns.issubset(
        _table_columns(connection, "card_price_history_daily")
    )

    if not rebuild_snapshot and not rebuild_history:
        return

    previous_fk_state = connection.execute("PRAGMA foreign_keys").fetchone()[0]
    connection.execute("PRAGMA foreign_keys = OFF")
    try:
        if rebuild_snapshot:
            connection.execute("DROP TABLE IF EXISTS card_price_snapshots")
        if rebuild_history:
            connection.execute("DROP TABLE IF EXISTS card_price_history_daily")
    finally:
        connection.execute(f"PRAGMA foreign_keys = {previous_fk_state}")
    connection.commit()


def _create_inventory_ledger_tables(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS sale_events (
            id TEXT PRIMARY KEY,
            deck_entry_id TEXT NOT NULL REFERENCES deck_entries(id) ON DELETE CASCADE,
            card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            quantity INTEGER NOT NULL DEFAULT 1,
            unit_price REAL,
            total_price REAL,
            currency_code TEXT,
            payment_method TEXT,
            cost_basis_total REAL,
            cost_basis_unit_price REAL,
            sale_source TEXT NOT NULL DEFAULT 'manual',
            show_session_id TEXT,
            note TEXT,
            sold_at TEXT NOT NULL,
            source_scan_id TEXT REFERENCES scan_events(scan_id),
            source_confirmation_id TEXT REFERENCES scan_confirmations(id),
            created_at TEXT NOT NULL
        )
        """
    )
    _add_column_if_missing(connection, "sale_events", "show_session_id", "TEXT")
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS deck_entry_events (
            id TEXT PRIMARY KEY,
            deck_entry_id TEXT NOT NULL REFERENCES deck_entries(id) ON DELETE CASCADE,
            card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            event_kind TEXT NOT NULL,
            quantity_delta INTEGER NOT NULL DEFAULT 0,
            unit_price REAL,
            total_price REAL,
            currency_code TEXT,
            payment_method TEXT,
            condition TEXT,
            grader TEXT,
            grade TEXT,
            cert_number TEXT,
            variant_name TEXT,
            sale_id TEXT REFERENCES sale_events(id) ON DELETE CASCADE,
            source_scan_id TEXT REFERENCES scan_events(scan_id),
            source_confirmation_id TEXT REFERENCES scan_confirmations(id),
            created_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_deck_entries_quantity
            ON deck_entries(quantity, added_at DESC, id DESC)
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_sale_events_deck_entry_id
            ON sale_events(deck_entry_id, sold_at DESC, created_at DESC)
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_sale_events_sold_at
            ON sale_events(sold_at DESC, created_at DESC)
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_deck_entry_events_deck_entry_id
            ON deck_entry_events(deck_entry_id, created_at DESC, id DESC)
        """
    )
    connection.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_deck_entry_events_created_at
            ON deck_entry_events(created_at DESC, id DESC)
        """
    )


def _seed_deck_entry_events_from_existing_rows(connection: sqlite3.Connection) -> None:
    if not _table_exists(connection, "deck_entries") or not _table_exists(connection, "deck_entry_events"):
        return

    previous_fk_state = connection.execute("PRAGMA foreign_keys").fetchone()[0]
    connection.execute("PRAGMA foreign_keys = OFF")
    try:
        rows = connection.execute(
            """
            SELECT
                id,
                owner_user_id,
                card_id,
                grader,
                grade,
                cert_number,
                variant_name,
                condition,
                quantity,
                added_at,
                source_scan_id,
                source_confirmation_id
            FROM deck_entries
            WHERE quantity IS NOT NULL AND quantity > 0
            ORDER BY added_at ASC, id ASC
            """
        ).fetchall()
        for row in rows:
            deck_entry_id = str(row["id"] or "").strip()
            if not deck_entry_id:
                continue
            existing = connection.execute(
                "SELECT 1 FROM deck_entry_events WHERE deck_entry_id = ? LIMIT 1",
                (deck_entry_id,),
            ).fetchone()
            if existing is not None:
                continue
            append_deck_entry_event(
                connection,
                owner_user_id=str(row["owner_user_id"] or "").strip() or None,
                deck_entry_id=deck_entry_id,
                card_id=str(row["card_id"] or "").strip(),
                event_kind="seed",
                quantity_delta=max(0, int(row["quantity"] or 0)),
                condition=str(row["condition"] or "").strip() or None,
                grader=str(row["grader"] or "").strip() or None,
                grade=str(row["grade"] or "").strip() or None,
                cert_number=str(row["cert_number"] or "").strip() or None,
                variant_name=str(row["variant_name"] or "").strip() or None,
                source_scan_id=str(row["source_scan_id"] or "").strip() or None,
                source_confirmation_id=str(row["source_confirmation_id"] or "").strip() or None,
                created_at=str(row["added_at"] or "").strip() or utc_now(),
                event_id=f"seed:{deck_entry_id}",
            )
    finally:
        connection.execute(f"PRAGMA foreign_keys = {'ON' if previous_fk_state else 'OFF'}")


def _backfill_deck_entry_quantities(connection: sqlite3.Connection) -> None:
    if not _table_exists(connection, "deck_entries"):
        return
    if "quantity" not in _table_columns(connection, "deck_entries"):
        return

    connection.execute(
        """
        UPDATE deck_entries
        SET quantity = 1
        WHERE quantity IS NULL
        """
    )

    if not _table_exists(connection, "scan_confirmations"):
        return

    rows = connection.execute(
        """
        SELECT
            deck_entry_id,
            COUNT(*) AS confirmation_count
        FROM scan_confirmations
        WHERE deck_entry_id IS NOT NULL
          AND TRIM(deck_entry_id) != ''
        GROUP BY deck_entry_id
        """
    ).fetchall()
    for row in rows:
        deck_entry_id = str(row["deck_entry_id"] or "").strip()
        if not deck_entry_id:
            continue
        confirmation_count = max(1, int(row["confirmation_count"] or 0))
        connection.execute(
            """
            UPDATE deck_entries
            SET quantity = CASE
                WHEN quantity IS NULL OR quantity < ? THEN ?
                ELSE quantity
            END
            WHERE id = ?
            """,
            (confirmation_count, confirmation_count, deck_entry_id),
        )


def _reconcile_deck_entry_quantities_from_events(connection: sqlite3.Connection) -> None:
    if not _table_exists(connection, "deck_entries") or not _table_exists(connection, "deck_entry_events"):
        return
    if "quantity" not in _table_columns(connection, "deck_entries"):
        return

    rows = connection.execute(
        """
        SELECT
            deck_entry_id,
            COALESCE(SUM(quantity_delta), 0) AS computed_quantity
        FROM deck_entry_events
        GROUP BY deck_entry_id
        """
    ).fetchall()

    for row in rows:
        deck_entry_id = str(row["deck_entry_id"] or "").strip()
        if not deck_entry_id:
            continue
        computed_quantity = max(0, int(row["computed_quantity"] or 0))
        connection.execute(
            """
            UPDATE deck_entries
            SET quantity = ?
            WHERE id = ?
            """,
            (computed_quantity, deck_entry_id),
        )


# SQLite allows at most 999 bound variables in one statement by default, so any
# `IN (...)` built from a caller-supplied id list has to be issued in chunks.
# Sized below the limit to leave headroom for other bound values in the query.
_SQL_MAX_BOUND_VARIABLES = 900


def _chunked_sql_values(values: list[str], size: int = _SQL_MAX_BOUND_VARIABLES) -> Iterable[list[str]]:
    for start in range(0, len(values), size):
        yield values[start : start + size]


def _normalized_alias_text(value: object) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    tokens = tokenize(text)
    if tokens:
        return " ".join(tokens)
    return text.lower()


def _normalized_alias_language(value: object) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    lowered = text.lower()
    if lowered in {"ja", "japanese"}:
        return "Japanese"
    if lowered in {"en", "english"}:
        return "English"
    return text


def derive_card_title_aliases(
    *,
    name: object,
    language: object,
    source_payload: object,
    extra_aliases: Iterable[object] = (),
) -> tuple[dict[str, str | None], ...]:
    aliases: list[dict[str, str | None]] = []
    seen: set[tuple[str, str]] = set()

    def add(value: object, *, alias_language: object, alias_kind: str) -> None:
        alias = str(value or "").strip()
        normalized_alias = _normalized_alias_text(alias)
        if not alias or not normalized_alias:
            return
        dedupe_key = (normalized_alias, alias_kind)
        if dedupe_key in seen:
            return
        seen.add(dedupe_key)
        aliases.append(
            {
                "alias": alias,
                "normalized_alias": normalized_alias,
                "alias_language": _normalized_alias_language(alias_language),
                "alias_kind": alias_kind,
            }
        )

    add(name, alias_language=language, alias_kind="canonical")

    if isinstance(source_payload, dict):
        add(source_payload.get("name"), alias_language=language, alias_kind="source_payload")
        translation = source_payload.get("translation")
        if isinstance(translation, dict):
            for translation_language, translation_payload in translation.items():
                if not isinstance(translation_payload, dict):
                    continue
                add(
                    translation_payload.get("name"),
                    alias_language=translation_language,
                    alias_kind=f"translation:{str(translation_language or '').lower()}",
                )

    for extra_alias in extra_aliases:
        add(extra_alias, alias_language=language, alias_kind="extra")

    return tuple(aliases)


def _replace_card_title_aliases(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    name: object,
    language: object,
    source_payload: object,
    extra_aliases: Iterable[object] = (),
) -> None:
    if not _table_exists(connection, "card_name_aliases"):
        return

    aliases = derive_card_title_aliases(
        name=name,
        language=language,
        source_payload=source_payload,
        extra_aliases=extra_aliases,
    )
    connection.execute("DELETE FROM card_name_aliases WHERE card_id = ?", (card_id,))
    now = utc_now()
    for alias in aliases:
        connection.execute(
            """
            INSERT INTO card_name_aliases (
                card_id, alias, normalized_alias, alias_language, alias_kind, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                card_id,
                alias["alias"],
                alias["normalized_alias"],
                alias["alias_language"],
                alias["alias_kind"],
                now,
                now,
            ),
        )


def _replace_card_artist_aliases(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    artist: object,
) -> None:
    if not _table_exists(connection, "card_artist_aliases"):
        return

    connection.execute("DELETE FROM card_artist_aliases WHERE card_id = ?", (card_id,))

    raw_artist = str(artist or "").strip()
    normalized_artist = _normalized_alias_text(artist)
    if not normalized_artist:
        return

    # Index the full normalized artist ("ken sugimori") AND each token ("ken",
    # "sugimori") so a single typed surname finds the card. De-duped, order kept.
    forms: list[str] = [normalized_artist]
    for token in tokenize(raw_artist):
        if token and token not in forms:
            forms.append(token)

    now = utc_now()
    for form in forms:
        connection.execute(
            """
            INSERT OR IGNORE INTO card_artist_aliases (
                card_id, artist_token, normalized_token, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (card_id, raw_artist, form, now, now),
        )


def _backfill_missing_card_artist_aliases(connection: sqlite3.Connection) -> None:
    if not _table_exists(connection, "card_artist_aliases"):
        return

    rows = connection.execute(
        """
        SELECT c.id, c.artist
        FROM cards c
        LEFT JOIN (
            SELECT DISTINCT card_id
            FROM card_artist_aliases
        ) aliases
          ON aliases.card_id = c.id
        WHERE aliases.card_id IS NULL
          AND c.artist IS NOT NULL
          AND TRIM(c.artist) != ''
        """
    ).fetchall()

    for row in rows:
        _replace_card_artist_aliases(
            connection,
            card_id=str(row["id"]),
            artist=row["artist"],
        )


def _delete_card_title_aliases(connection: sqlite3.Connection, card_id: str) -> None:
    if _table_exists(connection, "card_name_aliases"):
        connection.execute("DELETE FROM card_name_aliases WHERE card_id = ?", (card_id,))


def _backfill_missing_card_title_aliases(connection: sqlite3.Connection) -> None:
    if not _table_exists(connection, "card_name_aliases"):
        return

    # Sealed rows never carry name aliases (see upsert_card). Purge any written
    # before that rule: one index range scan on card_id, a no-op once clean.
    connection.execute(
        "DELETE FROM card_name_aliases WHERE card_id >= ? AND card_id < ?",
        (SEALED_CARD_ID_PREFIX, f"{SEALED_CARD_ID_PREFIX}\U0010ffff"),
    )
    rows = connection.execute(
        """
        SELECT c.id, c.name, c.language, c.source_payload_json
        FROM cards c
        LEFT JOIN (
            SELECT DISTINCT card_id
            FROM card_name_aliases
        ) aliases
          ON aliases.card_id = c.id
        WHERE aliases.card_id IS NULL
          AND c.supertype IS NOT ?
        """,
        (SEALED_SUPERTYPE,),
    ).fetchall()

    for row in rows:
        _replace_card_title_aliases(
            connection,
            card_id=str(row["id"]),
            name=row["name"],
            language=row["language"],
            source_payload=_json_load(row["source_payload_json"], {}),
        )


def _card_title_aliases_by_card_ids(
    connection: sqlite3.Connection,
    card_ids: Iterable[str],
) -> dict[str, tuple[str, ...]]:
    if not _table_exists(connection, "card_name_aliases"):
        return {}

    normalized_ids = [str(card_id or "").strip() for card_id in card_ids if str(card_id or "").strip()]
    if not normalized_ids:
        return {}

    grouped: dict[str, list[str]] = {}
    for chunk in _chunked_sql_values(normalized_ids):
        placeholders = ", ".join("?" for _ in chunk)
        rows = connection.execute(
            f"""
            SELECT card_id, alias
            FROM card_name_aliases
            WHERE card_id IN ({placeholders})
            ORDER BY card_id, alias
            """,
            chunk,
        ).fetchall()
        for row in rows:
            grouped.setdefault(str(row["card_id"]), []).append(str(row["alias"]))
    return {card_id: tuple(aliases) for card_id, aliases in grouped.items()}


def _runtime_schema_is_compatible(connection: sqlite3.Connection) -> bool:
    required_cards_columns = {
        "id",
        "name",
        "set_name",
        "number",
        "rarity",
        "variant",
        "language",
        "source_provider",
        "source_record_id",
        "set_id",
        "set_series",
        "set_ptcgo_code",
        "set_release_date",
        "supertype",
        "subtypes_json",
        "types_json",
        "artist",
        "regulation_mark",
        "national_pokedex_numbers_json",
        "image_url",
        "image_small_url",
        "source_payload_json",
        "created_at",
        "updated_at",
    }
    required_snapshot_columns = {
        "card_id",
        "provider",
        "display_currency_code",
        "default_raw_variant",
        "default_raw_condition",
        "default_raw_low_price",
        "default_raw_market_price",
        "default_raw_mid_price",
        "default_raw_high_price",
        "default_raw_direct_low_price",
        "default_raw_trend_price",
        "raw_contexts_json",
        "graded_contexts_json",
        "source_url",
        "source_updated_at",
        "source_payload_json",
        "updated_at",
    }
    required_history_columns = {
        "card_id",
        "provider",
        "price_date",
        "display_currency_code",
        "default_raw_variant",
        "default_raw_condition",
        "default_raw_low_price",
        "default_raw_market_price",
        "default_raw_mid_price",
        "default_raw_high_price",
        "default_raw_direct_low_price",
        "default_raw_trend_price",
        # raw_contexts_json / graded_contexts_json / source_payload_json are
        # intentionally NOT required: they were dropped from card_price_history_daily
        # in the Phase-5 slim-table migration (normalized cells are the source of
        # truth). If they were still required here, the startup rebuild-guard would
        # DROP TABLE the slimmed history on the first boot after the drop. source_url
        # stays — the portfolio covering index projects it.
        "source_url",
        "updated_at",
    }
    required_fx_columns = {
        "id",
        "base_currency",
        "quote_currency",
        "rate",
        "source",
        "effective_at",
        "source_url",
        "source_payload_json",
        "updated_at",
    }
    required_scan_columns = {
        "scan_id",
        "created_at",
        "resolver_mode",
        "resolver_path",
        "request_json",
        "response_json",
        "matcher_source",
        "matcher_version",
        "selected_card_id",
        "confidence",
        "review_disposition",
        "correction_type",
        "completed_at",
    }

    tables = {
        str(row["name"])
        for row in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    }

    if not tables:
        return True

    if "cards" not in tables:
        return False

    cards_columns = _table_columns(connection, "cards")
    if not required_cards_columns.issubset(cards_columns):
        return False

    if "card_price_snapshots" in tables:
        snapshot_columns = _table_columns(connection, "card_price_snapshots")
        if not required_snapshot_columns.issubset(snapshot_columns):
            return False

    if "card_price_history_daily" in tables:
        history_columns = _table_columns(connection, "card_price_history_daily")
        if not required_history_columns.issubset(history_columns):
            return False

    if "fx_rate_snapshots" in tables:
        fx_columns = _table_columns(connection, "fx_rate_snapshots")
        if not required_fx_columns.issubset(fx_columns):
            return False

    if "scan_events" in tables:
        scan_columns = _table_columns(connection, "scan_events")
        if not required_scan_columns.issubset(scan_columns):
            return False

    return True


def _reset_runtime_schema(connection: sqlite3.Connection) -> None:
    connection.execute("PRAGMA foreign_keys = OFF")
    table_rows = connection.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).fetchall()
    index_rows = connection.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'"
    ).fetchall()

    for row in index_rows:
        connection.execute(f'DROP INDEX IF EXISTS "{row["name"]}"')
    for row in table_rows:
        connection.execute(f'DROP TABLE IF EXISTS "{row["name"]}"')

    connection.execute("PRAGMA foreign_keys = ON")
    connection.commit()


def apply_schema(connection: sqlite3.Connection, schema_path: Path) -> None:
    _rebuild_pricing_tables_if_needed(connection)
    if not _runtime_schema_is_compatible(connection):
        _reset_runtime_schema(connection)
    _apply_additive_runtime_migrations(connection)
    connection.executescript(schema_path.read_text())
    _create_inventory_ledger_tables(connection)
    _seed_deck_entry_events_from_existing_rows(connection)
    _reconcile_deck_entry_quantities_from_events(connection)
    _backfill_missing_card_title_aliases(connection)
    _backfill_missing_card_artist_aliases(connection)
    connection.commit()
    _backfill_tcgplayer_product_index(connection)


def start_provider_sync_run(
    connection: sqlite3.Connection,
    *,
    provider: str,
    sync_scope: str,
    page_size: int,
    scheduled_for: str | None = None,
    started_at: str | None = None,
    usage_before: dict[str, Any] | None = None,
    notes: dict[str, Any] | None = None,
) -> str:
    started_at = started_at or utc_now()
    run_id = f"{provider}:{sync_scope}:{started_at}"
    connection.execute(
        """
        INSERT INTO provider_sync_runs (
            id, provider, sync_scope, status, scheduled_for, started_at, completed_at,
            page_size, pages_fetched, cards_seen, cards_upserted, raw_snapshots_upserted,
            graded_snapshots_upserted, estimated_credits_used, usage_before_json,
            usage_after_json, error_text, notes_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            provider,
            sync_scope,
            PROVIDER_SYNC_STATUS_RUNNING,
            scheduled_for,
            started_at,
            None,
            page_size,
            0,
            0,
            0,
            0,
            0,
            None,
            json.dumps(usage_before or {}),
            json.dumps({}),
            None,
            json.dumps(notes or {}),
        ),
    )
    return run_id


def update_provider_sync_run(
    connection: sqlite3.Connection,
    run_id: str,
    *,
    status: str | None = None,
    completed_at: str | None = None,
    pages_fetched: int | None = None,
    cards_seen: int | None = None,
    cards_upserted: int | None = None,
    raw_snapshots_upserted: int | None = None,
    graded_snapshots_upserted: int | None = None,
    estimated_credits_used: int | None = None,
    usage_after: dict[str, Any] | None = None,
    error_text: str | None = None,
    notes: dict[str, Any] | None = None,
) -> None:
    assignments: list[str] = []
    values: list[Any] = []

    def add(column: str, value: Any) -> None:
        assignments.append(f"{column} = ?")
        values.append(value)

    if status is not None:
        add("status", status)
    if completed_at is not None:
        add("completed_at", completed_at)
    if pages_fetched is not None:
        add("pages_fetched", pages_fetched)
    if cards_seen is not None:
        add("cards_seen", cards_seen)
    if cards_upserted is not None:
        add("cards_upserted", cards_upserted)
    if raw_snapshots_upserted is not None:
        add("raw_snapshots_upserted", raw_snapshots_upserted)
    if graded_snapshots_upserted is not None:
        add("graded_snapshots_upserted", graded_snapshots_upserted)
    if estimated_credits_used is not None:
        add("estimated_credits_used", estimated_credits_used)
    if usage_after is not None:
        add("usage_after_json", json.dumps(usage_after))
    if error_text is not None:
        add("error_text", error_text)
    if notes is not None:
        add("notes_json", json.dumps(notes))

    if not assignments:
        return

    values.append(run_id)
    connection.execute(
        f"""
        UPDATE provider_sync_runs
        SET {", ".join(assignments)}
        WHERE id = ?
        """,
        values,
    )


def latest_provider_sync_run(
    connection: sqlite3.Connection,
    *,
    provider: str,
    sync_scope: str | None = None,
) -> dict[str, Any] | None:
    query = """
        SELECT *
        FROM provider_sync_runs
        WHERE provider = ?
    """
    params: list[Any] = [provider]
    if sync_scope is not None:
        query += " AND sync_scope = ?"
        params.append(sync_scope)
    query += " ORDER BY started_at DESC LIMIT 1"
    row = connection.execute(query, params).fetchone()
    if row is None:
        return None
    return {
        "id": row["id"],
        "provider": row["provider"],
        "syncScope": row["sync_scope"],
        "status": row["status"],
        "scheduledFor": row["scheduled_for"],
        "startedAt": row["started_at"],
        "completedAt": row["completed_at"],
        "pageSize": row["page_size"],
        "pagesFetched": row["pages_fetched"],
        "cardsSeen": row["cards_seen"],
        "cardsUpserted": row["cards_upserted"],
        "rawSnapshotsUpserted": row["raw_snapshots_upserted"],
        "gradedSnapshotsUpserted": row["graded_snapshots_upserted"],
        "estimatedCreditsUsed": row["estimated_credits_used"],
        "usageBefore": _json_load(row["usage_before_json"], {}),
        "usageAfter": _json_load(row["usage_after_json"], {}),
        "errorText": row["error_text"],
        "notes": _json_load(row["notes_json"], {}),
    }


def provider_sync_run_is_fresh(
    connection: sqlite3.Connection,
    *,
    provider: str,
    sync_scope: str,
    max_age_hours: float = 24.0,
) -> bool:
    latest = latest_provider_sync_run(connection, provider=provider, sync_scope=sync_scope)
    if latest is None or latest.get("status") != PROVIDER_SYNC_STATUS_SUCCEEDED:
        return False
    completed_at = str(latest.get("completedAt") or "").strip()
    if not completed_at:
        return False
    try:
        completed = datetime.fromisoformat(completed_at)
    except ValueError:
        return False
    return datetime.now(timezone.utc) - completed <= timedelta(hours=max_age_hours)


# 40h: a missed day (48h) still trips it, but the one-time 36h gap from moving
# the sync from 1:05 PM to 1:05 AM PT (2026-11-18) does not.
TCGCSV_PRICE_SYNC_MAX_AGE_HOURS = 40.0


def tcgcsv_price_sync_health(
    connection: sqlite3.Connection,
    *,
    max_age_hours: float = TCGCSV_PRICE_SYNC_MAX_AGE_HOURS,
) -> dict[str, Any]:
    """Freshness of the daily TCGCSV (TCGplayer) price sync, keyed on the last
    SUCCEEDED run so an in-flight run never reads as an outage. Daily cadence +
    40h means one missed or failed day trips it."""
    enabled = str(os.environ.get("TCGCSV_SYNC_ENABLED") or "").strip().lower() in {"1", "true", "yes", "on"}
    row = connection.execute(
        """
        SELECT completed_at FROM provider_sync_runs
        WHERE provider = 'tcgcsv' AND sync_scope = 'raw-main' AND status = ?
        ORDER BY completed_at DESC LIMIT 1
        """,
        (PROVIDER_SYNC_STATUS_SUCCEEDED,),
    ).fetchone()
    last_succeeded_at = row["completed_at"] if row else None
    hours_since = None
    if last_succeeded_at:
        try:
            completed = datetime.fromisoformat(str(last_succeeded_at))
            if completed.tzinfo is None:
                completed = completed.replace(tzinfo=timezone.utc)
            hours_since = round((datetime.now(timezone.utc) - completed).total_seconds() / 3600, 1)
        except ValueError:
            hours_since = None
    return {
        "enabled": enabled,
        "lastSucceededAt": last_succeeded_at,
        "hoursSinceSuccess": hours_since,
        "maxAgeHours": max_age_hours,
        "fresh": (not enabled) or (hours_since is not None and hours_since <= max_age_hours),
        "latestRun": latest_provider_sync_run(connection, provider="tcgcsv", sync_scope="raw-main"),
    }


def runtime_setting(connection: sqlite3.Connection, key: str) -> dict[str, Any] | None:
    row = connection.execute(
        """
        SELECT key, value_json, updated_at
        FROM runtime_settings
        WHERE key = ?
        LIMIT 1
        """,
        (key,),
    ).fetchone()
    if row is None:
        return None
    return {
        "key": row["key"],
        "value": _json_load(row["value_json"], {}),
        "updatedAt": row["updated_at"],
    }


def upsert_runtime_setting(
    connection: sqlite3.Connection,
    *,
    key: str,
    value: dict[str, Any] | None,
    updated_at: str | None = None,
) -> None:
    connection.execute(
        """
        INSERT INTO runtime_settings (key, value_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
            value_json = excluded.value_json,
            updated_at = excluded.updated_at
        """,
        (key, json.dumps(value or {}), updated_at or utc_now()),
    )


def delete_runtime_setting(connection: sqlite3.Connection, key: str) -> None:
    connection.execute(
        """
        DELETE FROM runtime_settings
        WHERE key = ?
        """,
        (key,),
    )


def tokenize(text: str) -> list[str]:
    return re.findall(r"[^\W_]+", text.lower(), flags=re.UNICODE)


def _contains_japanese_text(value: str) -> bool:
    return bool(re.search(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]", value or ""))


def _raw_evidence_looks_japanese(evidence: RawEvidence) -> bool:
    return any(
        _contains_japanese_text(text)
        for text in [
            evidence.title_text_primary,
            evidence.title_text_secondary,
            evidence.footer_band_text,
            evidence.recognized_text,
        ]
        if text
    )


def _candidate_looks_japanese(card: dict[str, Any]) -> bool:
    language = str(card.get("language") or "").strip().lower()
    set_id = str(card.get("setID") or "").strip().lower()
    card_id = str(card.get("id") or "").strip().lower()
    return (
        language.startswith("ja")
        or language == "japanese"
        or set_id.endswith("_ja")
        or "_ja-" in card_id
    )


def _strip_leading_hiragana_noise(value: str) -> str:
    trimmed = re.sub(r"^[\u3041-\u3096]{1,3}(?=[\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff])", "", value)
    return trimmed if len(trimmed) >= 2 else value


def _japanese_title_components(text: str) -> tuple[str, ...]:
    normalized = unicodedata.normalize("NFKC", text or "").lower()
    normalized = re.sub(r"(tag\s*team|gx|ex|vmax|vstar|vm|hp|lv\.?|rrr|rr|sr|hr|ur|chr|csr|sar|ar|\d+)", " ", normalized)
    components = re.findall(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]+", normalized)
    stopwords = {
        "たね",
        "基本",
        "進化",
        "ポケモン",
        "トレーナー",
        "トレーナーズ",
        "サポート",
        "グッズ",
        "スタジアム",
        "エネルギー",
        "ワザ",
        "ルール",
    }
    cleaned: list[str] = []
    seen: set[str] = set()
    for component in components:
        candidate = _strip_leading_hiragana_noise(component.strip())
        if len(candidate) < 2 or candidate in stopwords or candidate in seen:
            continue
        seen.add(candidate)
        cleaned.append(candidate)
    return tuple(cleaned)


def _japanese_component_similarity(query_component: str, candidate_component: str) -> float:
    if not query_component or not candidate_component:
        return 0.0
    if query_component == candidate_component:
        return 1.0

    containment = 0.0
    if query_component in candidate_component or candidate_component in query_component:
        short_component, long_component = sorted(
            (query_component, candidate_component),
            key=len,
        )
        containment = len(short_component) / max(1, len(long_component))

    ratio = SequenceMatcher(None, query_component, candidate_component).ratio()
    return max(containment, ratio)


def _japanese_title_fuzzy_overlap(card: dict[str, Any], evidence: RawEvidence) -> float:
    query_text = " ".join(filter(None, [evidence.title_text_primary, evidence.title_text_secondary]))
    if not _contains_japanese_text(query_text):
        return 0.0

    query_components = _japanese_title_components(query_text)
    if not query_components:
        return 0.0

    candidate_components: list[str] = []
    seen_components: set[str] = set()
    for value in _candidate_title_values(card):
        for component in _japanese_title_components(value):
            if component in seen_components:
                continue
            seen_components.add(component)
            candidate_components.append(component)
    if not candidate_components:
        return 0.0

    matched_scores: list[float] = []
    for query_component in query_components:
        best_similarity = max(
            _japanese_component_similarity(query_component, candidate_component)
            for candidate_component in candidate_components
        )
        if best_similarity >= 0.72:
            matched_scores.append(best_similarity)

    if not matched_scores:
        return 0.0

    coverage = len(matched_scores) / max(1, len(query_components))
    score = (sum(matched_scores) / len(matched_scores)) * coverage
    return round(min(1.0, score), 4) if score >= 0.55 else 0.0


def _json_load(value: Any, default: Any) -> Any:
    if value in (None, ""):
        return default
    try:
        return json.loads(value)
    except (TypeError, json.JSONDecodeError):
        return default


DEFAULT_RAW_CONDITION = "NM"
DEFAULT_RAW_VARIANT = "Normal"
# The BASE printing of each game, best first. A card's default price should be
# the ordinary version of it — Normal for Pokémon and Lorcana, Foil for One
# Piece and Riftbound, whose commons print foil. Anything not on this list is a
# parallel, a promo or an event printing, ranked by the penalty below.
RAW_VARIANT_PRIORITY = ("Normal", "Foil", "Holofoil", "Reverse Holofoil", "Cold Foil")
RAW_CONDITION_PRIORITY = ("NM", "LP", "MP", "HP", "DM")


def _raw_variant_fallback_penalty(label: str) -> int:
    """Sub-rank for variant labels not in ``RAW_VARIANT_PRIORITY`` (e.g. vintage printings).

    The default raw price should reflect the printing a scanned card is most likely to be. For
    vintage cards that exist in several printings, that is the **Unlimited** printing — the
    mass-printed one, and the default TCGplayer/Cardmarket surface — not the rarer First Edition /
    Shadowless printings (whose Scrydex data is also occasionally mislabeled). Without this, such
    labels fall back to alphabetical order, where "First Edition…" wrongly beats "Unlimited…".

    Lower is preferred.
    """
    # Reduced to lowercase alphanumerics so a LABEL ("First Edition Holofoil")
    # and a cell's MATCH KEY ("firsteditionholofoil") score the same — the
    # cell-backed resolver ranks by key, and it must not disagree with the two
    # label-based paths this penalty already serves.
    text = re.sub(r"[^a-z0-9]+", "", label.lower())
    penalty = 0
    if "firstedition" in text or "1stedition" in text:
        penalty += 30
    if "shadowless" in text:
        penalty += 20
    if any(token in text for token in ("metal", "jumbo", "staff", "prerelease")):
        penalty += 40
    # Parallels: a different print treatment of the same card. They trade well
    # above the base and are never what a scanned card most likely is. Without
    # these, One Piece fell through to the alphabetical tiebreak and "Alt Art"
    # beat "Foil" on 480 of 2,633 cards — OP13-118 Luffy quoted $102.13 for a
    # card whose base Foil is $28.60 (user, 2026-09-13).
    if any(
        token in text
        for token in (
            "altart",
            "parallel",
            "fullart",
            "textured",
            "manga",
            "jollyroger",
            "wantedposter",
        )
    ):
        penalty += 25
    # Event and promo printings — tournament stamps, anniversary and collection
    # exclusives. Rarer again, and never the default.
    if any(
        token in text
        for token in (
            "stamp",
            "championship",
            "winner",
            "participant",
            "anniversary",
            "giftcollection",
            "bestselection",
            "treasurecup",
        )
    ):
        penalty += 40
    # A real printing, just not the one to quote when the base exists.
    if "starterdeck" in text:
        penalty += 15
    if "unlimited" in text:
        penalty -= 5
    return penalty


def raw_variant_sort_key(label: str) -> tuple[int, int, str]:
    """Canonical ordering for a card's raw printings. Lower sorts first.

    THE ONE ORDERING. Two places used to rank printings — the resolver that
    picks a card's stored default, and the variant x condition matrix the
    scanner tray reads — and only the first of them consulted the keyword
    penalty. The second fell through to the label itself, which is a plain
    alphabetical sort, and alphabetically "First Edition" beats "Unlimited".
    So a Neo Genesis Wooper stored its default as Unlimited at $3.09 while the
    tray showed First Edition at $9.12 for the same scan (user, 2026-09-10).
    The scanner reads artwork and cannot see an edition stamp, so a printing it
    never detected must never be the one quoted.
    """
    try:
        return (0, RAW_VARIANT_PRIORITY.index(label), label)
    except ValueError:
        return (1, _raw_variant_fallback_penalty(label), label)
# Deck entries store conditions in snake_case ("lightly_played"); raw price
# contexts are keyed by the two-letter code ("LP"). Map the long forms so a
# requested condition actually resolves instead of silently falling back to NM.
_RAW_CONDITION_CODE_ALIASES = {
    "near_mint": "NM",
    "lightly_played": "LP",
    "moderately_played": "MP",
    "heavily_played": "HP",
    "damaged": "DM",
}


# ---------------------------------------------------------------------------
# Games
# ---------------------------------------------------------------------------
# The app started Pokémon-only, so "which game" was implicit everywhere. `game`
# ROUTES — which catalog search, which visual index, which Scrydex path segment,
# which marketplace query.
#
# It is ALSO part of identity, which this comment used to deny: provider ids are
# only unique within a game, and One Piece and Gundam genuinely share `EB01-001`.
# See `namespaced_catalog_id` below for how that is resolved at ingest.
#
# Everything a game IS and HAS lives in ONE descriptor table below. Nothing
# outside this section may branch on a game id: ask the descriptor instead. That
# is what keeps "add a game" a data change rather than a grep for `== "pokemon"`.

GAME_POKEMON = "pokemon"
GAME_ONE_PIECE = "onepiece"
GAME_LORCANA = "lorcana"
GAME_RIFTBOUND = "riftbound"
GAME_GUNDAM = "gundam"
DEFAULT_GAME = GAME_POKEMON

# `cards.supertype` of sealed product rows (booster boxes, ETBs, …; see
# sealed_products.py). Card-only features skip these rows.
SEALED_SUPERTYPE = "Sealed"
# Every sealed row's id starts with this (sealed_products.sealed_card_id).
SEALED_CARD_ID_PREFIX = "tcgp-sealed-"

# TCGplayer-only cards (tcgplayer_only_catalog.py): cards Scrydex does not list,
# stored as `tcgplayer-<productId>` / `<game>~tcgplayer-<productId>`.
TCGPLAYER_ONLY_ID_PREFIX = "tcgplayer-"
TCGPLAYER_ONLY_SOURCE_PROVIDER = "tcgplayer"
CATALOG_SOURCE_SCRYDEX = "scrydex"
CATALOG_SOURCE_TCGPLAYER = "tcgplayer"
# SQL twin of is_tcgplayer_only_card_id for a `card_id` column.
TCGPLAYER_ONLY_CARD_ID_SQL = "(card_id LIKE 'tcgplayer-%' OR card_id LIKE '%~tcgplayer-%')"


def is_tcgplayer_only_card_id(value: object) -> bool:
    return bare_catalog_id(value).startswith(TCGPLAYER_ONLY_ID_PREFIX)


def is_tcgplayer_catalog_card_id(value: object) -> bool:
    """Ids Scrydex has never heard of (TCGplayer-only cards and sealed product):
    no Scrydex request may ever be made for them."""
    return is_tcgplayer_only_card_id(value) or str(value or "").strip().startswith(SEALED_CARD_ID_PREFIX)


def catalog_source_for_card_id(value: object) -> str:
    """`catalogSource` on card payloads: which catalog the card row came from."""
    return CATALOG_SOURCE_TCGPLAYER if is_tcgplayer_catalog_card_id(value) else CATALOG_SOURCE_SCRYDEX

# Coarse server-side grouping of the raw catalog rarity label ("Special
# Illustration Rare", "Rare Holo GX", …) into a small stable key set the app can
# filter by. EVERY game maps onto these same eight keys — the rarity filter chips
# are already built, tested and shipped against them, so a new game costs zero
# client work. The trade is that some keys simply never occur for some games
# (One Piece has no "sir"), which is harmless: buckets are read per game.
RARITY_BUCKET_KEYS = ("sir", "illustration", "ultra", "secret", "shiny", "promo", "standard", "other")

# Per game, exact-match first (keys are the lowercased raw rarity labels observed
# in the live catalog / API), then an ordered substring fallback, else "other".
# Mapping an unrecognized label to "other" is CORRECT — better a card that lands
# in the catch-all chip than an invented bucket no chip renders.

_POKEMON_RARITY_BUCKETS: dict[str, str] = {
    # sir — special illustration rares (EN) / special art rares (JP) / PSA 2-star style
    "special illustration rare": "sir",
    "special art rare": "sir",
    "2 star": "sir",
    # illustration — illustration rares (EN) / art rares (JP) / trainer gallery / CHR-CSR
    "illustration rare": "illustration",
    "art rare": "illustration",
    "trainer gallery rare holo": "illustration",
    "character rare": "illustration",
    "character super rare": "illustration",
    # ultra — full-art tier mechanics (EX/GX/V/VMAX/VSTAR/LV.X…)
    "rare ultra": "ultra",
    "ultra rare": "ultra",
    "super rare": "ultra",
    # Lowercasing collapses Scrydex "Rare Holo EX" and "Rare Holo ex".
    "rare holo ex": "ultra",
    "rare holo gx": "ultra",
    "rare holo v": "ultra",
    "rare holo vmax": "ultra",
    "rare holo vstar": "ultra",
    "rare holo lv.x": "ultra",
    "mega ultra rare": "ultra",
    "mega attack rare": "ultra",
    "amazing rare": "ultra",
    "legend": "ultra",
    "1 star": "ultra",
    # secret — secret/hyper/rainbow tier
    "rare secret": "secret",
    "secret rare": "secret",
    "hyper rare": "secret",
    "rare rainbow": "secret",
    "mega hyper rare": "secret",
    "black white rare": "secret",
    "crown": "secret",
    "3 star": "secret",
    # shiny — shiny/shining/radiant/gold star
    "rare shiny": "shiny",
    "shiny rare": "shiny",
    "shiny ultra rare": "shiny",
    "rare shiny gx": "shiny",
    "shiny super rare": "shiny",
    "rare shining": "shiny",
    "radiant rare": "shiny",
    "rare holo star": "shiny",
    "rare holo ☆": "shiny",
    # promo
    "promo": "promo",
    "pocket promo": "promo",
    # standard — everything in the regular pull curve
    "common": "standard",
    "uncommon": "standard",
    "rare": "standard",
    "rare holo": "standard",
    "double rare": "standard",
    "triple rare": "standard",
    "1 diamond": "standard",
    "2 diamond": "standard",
    "3 diamond": "standard",
    "4 diamond": "standard",
    "ace spec rare": "standard",
    "ace spec": "standard",
    "rare ace": "standard",
    "rare prism star": "standard",
    "prism rare": "standard",
    "rare break": "standard",
    "rare prime": "standard",
    "classic collection": "standard",
    # other
    "unknown": "other",
    "none": "other",
}

_POKEMON_RARITY_SUBSTRING_RULES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("special illustration", "special art"), "sir"),
    (("illustration rare", "art rare", "trainer gallery", "character"), "illustration"),
    (("shiny", "shining", "radiant"), "shiny"),
    (("secret", "hyper rare", "rainbow"), "secret"),
    (("promo",), "promo"),
    (("ultra", "super rare", "full art"), "ultra"),
    (("diamond",), "standard"),
)

# One Piece. Ladder: C / UC / R are the base ladder; SR and SP are the chase
# slots; SEC and TR are the top end; Leader is a card ROLE Scrydex reports in the
# rarity field. Verified against the 2,633-card synced catalog, whose observed
# labels are exactly: Common, Uncommon, Rare, Super Rare, Secret Rare, Leader,
# Promo, Unknown.
_ONE_PIECE_RARITY_BUCKETS: dict[str, str] = {
    "common": "standard",
    "uncommon": "standard",
    "rare": "standard",
    "leader": "standard",
    "super rare": "ultra",
    "special card": "ultra",
    "secret rare": "secret",
    "treasure rare": "secret",
    "manga rare": "illustration",
    "promo": "promo",
    "unknown": "other",
}

_ONE_PIECE_RARITY_SUBSTRING_RULES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("manga",), "illustration"),
    (("treasure", "secret"), "secret"),
    (("super rare", "special"), "ultra"),
    (("promo",), "promo"),
    (("leader", "common", "uncommon", "rare"), "standard"),
)

# Disney Lorcana. Ladder as of Fabled (set 9, Aug 2025): Common / Uncommon /
# Rare are the base curve, Super Rare and Legendary the in-set chase, and Epic /
# Enchanted / Iconic the top end (Epic and Iconic were both added in Fabled;
# Iconic is rarer than Enchanted).
#
# Enchanted is Lorcana's alternate-ART chase rather than another rarity step —
# the honest Pokémon analogue is an illustration rare — which is why it buckets
# to "illustration" and Iconic takes "secret".
#
# "super_rare" is carried as its own key because sibling Lorcana APIs emit the
# underscored spelling; the bucket normalizer collapses whitespace, not
# underscores, and widening it would touch Pokémon's matching for no reason.
_LORCANA_RARITY_BUCKETS: dict[str, str] = {
    "common": "standard",
    "uncommon": "standard",
    "rare": "standard",
    "super rare": "ultra",
    "super_rare": "ultra",
    "legendary": "ultra",
    "epic": "ultra",
    "enchanted": "illustration",
    "iconic": "secret",
    "promo": "promo",
    "unknown": "other",
}

_LORCANA_RARITY_SUBSTRING_RULES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("enchanted",), "illustration"),
    (("iconic",), "secret"),
    (("legendary", "super rare", "super_rare", "epic"), "ultra"),
    (("promo",), "promo"),
    (("common", "uncommon", "rare"), "standard"),
)

# Riftbound (the Riot / League of Legends TCG, Scrydex Beta). The GAMEPLAY
# ladder is only four deep — Common / Uncommon / Rare / Epic — which is what
# Scrydex's own Riftbound docs enumerate. Notably there is NO "Legendary"
# rarity: in Riftbound "Legend" is a card TYPE, not a rarity.
#
# Showcase is a collector/print variant layered on top of those four (it covers
# alt-art, promo and Overnumbered printings, plus the Signature Overnumber
# sub-variant) and may well arrive on a separate field rather than in `rarity`.
# Mapped anyway so that if it does land here it buckets somewhere sensible
# instead of "other".
_RIFTBOUND_RARITY_BUCKETS: dict[str, str] = {
    "common": "standard",
    "uncommon": "standard",
    "rare": "standard",
    "epic": "ultra",
    "showcase": "illustration",
    "overnumbered": "secret",
    "overnumber": "secret",
    "promo": "promo",
    "unknown": "other",
}

_RIFTBOUND_RARITY_SUBSTRING_RULES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("overnumber",), "secret"),
    (("showcase", "signature", "alternate art"), "illustration"),
    (("epic",), "ultra"),
    (("promo",), "promo"),
    (("common", "uncommon", "rare"), "standard"),
)

# Gundam Card Game (Bandai, 2025). The one game here whose rarity is a CODE:
# Scrydex serves `rarity_code` ("C") alongside a spelled-out `rarity`
# ("Common"), so BOTH spellings are mapped for every tier.
#
# Ladder: C / U / R, topped by LR (Legend Rare). There is deliberately no Super
# Rare tier — this game does not have one, and inventing "sr" here would be
# guessing. P is the organized-play promo slot and SP the alternate-art reprint
# line (from GD03 Steel Requiem). Chase printings suffix the base code with
# "+"/"++" ("R+", "LR++"), which the substring rules below catch.
_GUNDAM_RARITY_BUCKETS: dict[str, str] = {
    "common": "standard",
    "c": "standard",
    "uncommon": "standard",
    "u": "standard",
    "rare": "standard",
    "r": "standard",
    "legend rare": "secret",
    "legendary rare": "secret",
    "lr": "secret",
    "special": "illustration",
    "sp": "illustration",
    "promo": "promo",
    "p": "promo",
    "unknown": "other",
}

# Order matters: the multi-letter codes must be tested before the single-letter
# ones, or "lr++" would fall into the "r" rule and read as a plain Rare.
_GUNDAM_RARITY_SUBSTRING_RULES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("legend", "lr"), "secret"),
    (("special", "sp", "parallel", "alternate art"), "illustration"),
    (("promo",), "promo"),
    (("uncommon", "u"), "standard"),
    (("common", "c"), "standard"),
    (("rare", "r"), "standard"),
)


@dataclass(frozen=True)
class GameDescriptor:
    """Everything the backend needs to know about one supported TCG.

    Capability flags are statements about the DATA WE CAN ACTUALLY GET, not
    about the game itself. One Piece slabs plainly exist in the world; what is
    false is that any source we integrate serves their prices, so offering that
    surface would render it empty. Measured against the live Scrydex API and the
    synced catalogs (2026-08-13/14), NOT assumed:

      * graded prices exist for Pokémon and for LORCANA (1,525 of 3,170 priced
        Lorcana cards carry graded contexts, across eight companies), and for
        neither One Piece, Riftbound nor Gundam — all three measured at zero
      * `/{game}/v1/cards/{id}/listings` returns 0 rows for One Piece but real
        eBay sold rows for LORCANA (measured 2026-08-14), and is unmeasured for
        Riftbound and Gundam — which therefore do not claim listings
      * only Pokémon has per-language sub-paths (`/pokemon/v1/ja/cards`); the
        others carry language as a card field

    The flags stay SEPARATE rather than collapsing into one "is this a graded
    game" boolean because each is its own measurement against its own endpoint.
    One field per measured fact is the only shape that cannot lie.
    """

    id: str
    display_name: str
    # Scrydex serves each game under its own path prefix. Kept explicit so a
    # future game whose Scrydex segment differs from our key has somewhere to
    # say so.
    scrydex_segment: str
    # The word a human puts in a TCGplayer search box to scope it to this game.
    # Drives the marketplace deep links on the client.
    marketplace_keyword: str
    # The same word for eBay, or None to add NOTHING. eBay AND-requires every
    # keyword, so a token is not free: Pokémon's queries are tuned and shipped
    # (name + set + grade already pin the card, and vintage solds are sparse
    # enough that one more required word can zero the page), so Pokémon declares
    # None and its URLs stay byte-identical. Every other game needs the word —
    # "Ace", "Nami", "Elsa" are not searches, they are collisions.
    ebay_search_keyword: str | None
    has_graded_pricing: bool
    has_listings: bool
    has_language_paths: bool
    # The grading companies this game actually has priced data for, "Raw" first.
    # NOT a constant: the Pokémon set (PSA/BGS/CGC) is a Pokémon fact, and
    # Lorcana's priced slabs span eight companies including SGC, TAG, ACE, AGS
    # and CCIC. Offering a game a Pokémon-shaped subset would hide half its real
    # data; offering a game Lorcana's list would invent lanes it cannot fill.
    # Games with no graded pricing carry ("Raw",) — the card is still ownable,
    # it just cannot claim a grade.
    graders: tuple[str, ...]
    rarity_buckets: Mapping[str, str]
    rarity_substring_rules: tuple[tuple[tuple[str, ...], str], ...] = ()
    # Spellings a caller might pass for this game. Normalized (lowercased,
    # separators stripped) before lookup, so "One Piece" and "one-piece" both
    # only need "onepiece" here.
    aliases: tuple[str, ...] = ()


GAMES: dict[str, GameDescriptor] = {
    GAME_POKEMON: GameDescriptor(
        id=GAME_POKEMON,
        display_name="Pokémon",
        scrydex_segment="pokemon",
        marketplace_keyword="pokemon",
        ebay_search_keyword=None,
        has_graded_pricing=True,
        has_listings=True,
        has_language_paths=True,
        graders=("Raw", "PSA", "BGS", "CGC"),
        rarity_buckets=_POKEMON_RARITY_BUCKETS,
        rarity_substring_rules=_POKEMON_RARITY_SUBSTRING_RULES,
        aliases=("pokemon", "pkmn", "ptcg"),
    ),
    GAME_ONE_PIECE: GameDescriptor(
        id=GAME_ONE_PIECE,
        display_name="One Piece",
        scrydex_segment="onepiece",
        marketplace_keyword="one piece",
        ebay_search_keyword="one piece",
        has_graded_pricing=False,
        has_listings=False,
        has_language_paths=False,
        graders=("Raw",),
        rarity_buckets=_ONE_PIECE_RARITY_BUCKETS,
        rarity_substring_rules=_ONE_PIECE_RARITY_SUBSTRING_RULES,
        aliases=("onepiece", "op", "optcg"),
    ),
    GAME_LORCANA: GameDescriptor(
        id=GAME_LORCANA,
        display_name="Disney Lorcana",
        scrydex_segment="lorcana",
        marketplace_keyword="lorcana",
        ebay_search_keyword="lorcana",
        # Lorcana DOES have graded pricing — measured, not assumed: 1,525 of
        # 3,170 priced cards carry graded contexts (e.g. AOTV-224 PSA 10
        # Holofoil at $140 market with low/mid/high populated).
        has_graded_pricing=True,
        # MEASURED, 2026-08-14, one live request
        # (tools/probe_scrydex_lorcana_listings.py): the broadest possible query
        # for AOTV-224 — a $140 PSA 10, the best candidate we have — returned a
        # real eBay sold row ("Mulan Elite Archer 224/204 Foil Legendary PSA 10
        # GEM Deep Trouble Lorcana"). So Lorcana is NOT like One Piece, which
        # returns zero: the comps drawer under its graded lanes has something to
        # show. Flipped from the earlier "no evidence" default, which was a
        # guess, not a measurement.
        has_listings=True,
        has_language_paths=False,
        # Ordered by how much data each company actually has, most first:
        # PSA 1,488 cards, CGC 770, SGC 267, BGS 232, TAG 202, ACE 82, AGS 11,
        # CCIC 6.
        graders=("Raw", "PSA", "CGC", "SGC", "BGS", "TAG", "ACE", "AGS", "CCIC"),
        rarity_buckets=_LORCANA_RARITY_BUCKETS,
        rarity_substring_rules=_LORCANA_RARITY_SUBSTRING_RULES,
        aliases=("lorcana", "disneylorcana"),
    ),
    GAME_RIFTBOUND: GameDescriptor(
        id=GAME_RIFTBOUND,
        display_name="Riftbound",
        scrydex_segment="riftbound",
        marketplace_keyword="riftbound",
        ebay_search_keyword="riftbound",
        has_graded_pricing=False,
        has_listings=False,
        has_language_paths=False,
        graders=("Raw",),
        rarity_buckets=_RIFTBOUND_RARITY_BUCKETS,
        rarity_substring_rules=_RIFTBOUND_RARITY_SUBSTRING_RULES,
        aliases=("riftbound", "lolriftbound"),
    ),
    GAME_GUNDAM: GameDescriptor(
        id=GAME_GUNDAM,
        display_name="Gundam",
        scrydex_segment="gundam",
        marketplace_keyword="gundam",
        ebay_search_keyword="gundam",
        has_graded_pricing=False,
        has_listings=False,
        has_language_paths=False,
        graders=("Raw",),
        rarity_buckets=_GUNDAM_RARITY_BUCKETS,
        rarity_substring_rules=_GUNDAM_RARITY_SUBSTRING_RULES,
        aliases=("gundam", "gcg", "gundamcardgame"),
    ),
}

SUPPORTED_GAMES = tuple(GAMES)

# Back-compat view for callers that only ever wanted the path segment.
SCRYDEX_GAME_SEGMENTS = {game_id: game.scrydex_segment for game_id, game in GAMES.items()}


def _normalized_game_key(game: str | None) -> str:
    return str(game or "").strip().lower().replace("-", "").replace("_", "").replace(" ", "")


_GAME_ALIASES: dict[str, str] = {
    alias: game.id for game in GAMES.values() for alias in (game.id, *game.aliases)
}


def normalize_game(game: str | None) -> str:
    """Coerce any caller's game string to a supported id, defaulting to Pokémon.

    Deliberately forgiving: every pre-multi-game caller passes nothing at all,
    and an unknown value must not silently create a catalog partition that
    nothing can search. ABSENT MEANS POKÉMON, everywhere — payloads from an
    older backend carry no game, and treating those as "unknown" would strip
    PSA pricing off every Pokémon card.
    """
    return _GAME_ALIASES.get(_normalized_game_key(game), DEFAULT_GAME)


# ---------------------------------------------------------------------------
# Card / expansion id namespacing
# ---------------------------------------------------------------------------
# Provider card ids are NOT unique across games. One Piece and Gundam both ship
# an expansion literally called EB01 numbered from 001, so `EB01-001` is
# "Kouzuki Oden" in one game and "Gundam Astray Red Frame Custom (EX)" in the
# other. `cards.id` is a TEXT PRIMARY KEY with no game component, so merging
# both catalogs dropped 211 Gundam cards on the floor (947 -> 736) with no error
# anywhere: the second sync just UPSERTed over the first. 11 expansion ids
# collide the same way (EB01, ST01..ST10).
#
# The fix is to make the game part of the id for every game EXCEPT Pokémon.
# Pokémon ids stay byte-identical because they are already load-bearing
# everywhere that matters: the live catalog, every user's collection rows, the
# shipped visual index NPZ, deck entries, price snapshots. Rewriting them would
# be a data migration across all of those for zero benefit — Pokémon ids collide
# with nothing (measured: 0 overlap against all four other games).
#
# Separator: "~". NOT ":" — measured against how ids actually travel:
#
#   * URL. Card ids ride in the path of `/api/v1/cards/{id}` and friends. Some
#     of those handlers unquote the segment and some do not (see server.py:
#     /price-trends unquotes, the bare card read at /api/v1/cards/{id} does
#     not). `encodeURIComponent(":")` is "%3A", so a colon id would reach the
#     non-unquoting handlers as a literal "%3A" and miss every row. "~" is an
#     RFC 3986 UNRESERVED character that encodeURIComponent leaves alone, so it
#     survives both kinds of handler unchanged.
#   * Filename. Reference images are cached as `{card_id}{suffix}`
#     (tools/build_raw_visual_index.py). ":" is illegal in a Windows filename
#     and is the historical HFS path separator on macOS; "~" is legal on every
#     platform (and is not leading, so no shell tilde expansion).
#   * Collision. "~" appears in ZERO ids across all five synced catalogs.
#     "_" would have been the other unreserved candidate, but it occurs in
#     20,566 Pokémon ids, which makes it a poor visual signal for "this prefix
#     is a namespace".
#
# "-" is disqualified outright: several call sites split a card id on "-" to
# recover its set code, and a "gundam-EB01-001" would hand them "gundam".
GAME_ID_NAMESPACE_SEPARATOR = "~"

# Longest-first so a future game id that prefixes another can never shadow it.
_GAME_ID_NAMESPACE_PREFIXES: tuple[tuple[str, str], ...] = tuple(
    sorted(
        (
            (f"{game_id}{GAME_ID_NAMESPACE_SEPARATOR}", game_id)
            for game_id in GAMES
            if game_id != GAME_POKEMON
        ),
        key=lambda pair: len(pair[0]),
        reverse=True,
    )
)


def namespaced_catalog_id(game: str | None, raw_id: object) -> str:
    """The id a provider card/expansion should be STORED under for `game`.

    Applied in the mapper/sync layer so the namespaced value is what reaches the
    database — a display-time transform would leave the primary key colliding,
    which is the actual bug.

    Idempotent, and idempotent against ANY game's prefix rather than only
    `game`'s: re-running a sync, or passing an id that has already been through
    here, must never produce "gundam~gundam~EB01-001".
    """
    value = str(raw_id or "").strip()
    normalized_game = normalize_game(game)
    # Pokémon is the identity case, and an empty id must stay empty — emitting a
    # bare "gundam~" would be a row keyed on nothing.
    if not value or normalized_game == GAME_POKEMON:
        return value
    if any(value.startswith(prefix) for prefix, _ in _GAME_ID_NAMESPACE_PREFIXES):
        return value
    return f"{normalized_game}{GAME_ID_NAMESPACE_SEPARATOR}{value}"


def game_id_namespace_prefix(game: str | None) -> str:
    """The literal prefix every id for `game` carries — "" for Pokémon.

    For SQL that matches ids by PREFIX or SUBSTRING rather than equality. Those
    predicates are the ones namespacing quietly breaks: an unanchored
    `set_id LIKE '%gundam%'` matches every Gundam set once the game name is
    inside the id, and a `set_id >= 'gundam'` range scan matches the whole game.
    Anchoring the pattern to this prefix puts the comparison back on the part of
    the id the user actually typed.
    """
    normalized_game = normalize_game(game)
    if normalized_game == GAME_POKEMON:
        return ""
    return f"{normalized_game}{GAME_ID_NAMESPACE_SEPARATOR}"


def split_namespaced_catalog_id(value: object) -> tuple[str, str]:
    """Split a stored id back into `(game, provider_id)`.

    An id with no recognized namespace is Pokémon's by construction, so this is
    also the reader that answers "which game is this id" without a DB round
    trip. It matches on the KNOWN game prefixes only; a Pokémon id that happened
    to contain a "~" would still come back whole.
    """
    text = str(value or "").strip()
    for prefix, game_id in _GAME_ID_NAMESPACE_PREFIXES:
        if text.startswith(prefix):
            return game_id, text[len(prefix) :]
    return DEFAULT_GAME, text


def bare_catalog_id(value: object) -> str:
    """The provider's own id, with any game namespace stripped.

    Use this at every outbound provider boundary: Scrydex knows `EB01-001`, it
    has never heard of `gundam~EB01-001`.
    """
    return split_namespaced_catalog_id(value)[1]


def game_for_catalog_id(value: object) -> str:
    """Which game a stored catalog id belongs to. Unnamespaced -> Pokémon."""
    return split_namespaced_catalog_id(value)[0]


def game_for_scan_payload(payload: Mapping[str, Any] | None) -> str:
    """Which game a scan payload is for. Absent/unknown -> Pokémon.

    ONE reader for the wire shape, because the scanner has two consumers of it —
    the per-game visual index and the OCR text fallback — and if they ever read
    different keys the fallback would search a different catalog than the index
    it is backing up. That is the cross-game contamination, arrived at by
    drift rather than by omission. `cardGame` is the older client spelling.
    """
    if not isinstance(payload, Mapping):
        return DEFAULT_GAME
    return normalize_game(payload.get("game") or payload.get("cardGame"))


def game_descriptor(game: str | None) -> GameDescriptor:
    """The descriptor for a game. Never raises — unknown resolves to Pokémon."""
    return GAMES[normalize_game(game)]


def scrydex_game_segment(game: str | None) -> str:
    """The path segment for Scrydex's per-game API ("/pokemon/v1", "/onepiece/v1")."""
    return game_descriptor(game).scrydex_segment


def game_display_name(game: str | None) -> str:
    return game_descriptor(game).display_name


def game_marketplace_keyword(game: str | None) -> str:
    """The word that scopes a TCGplayer search to this game."""
    return game_descriptor(game).marketplace_keyword


def game_ebay_search_keyword(game: str | None) -> str | None:
    """The word that scopes an eBay search to this game, or None to add nothing."""
    return game_descriptor(game).ebay_search_keyword


def game_has_graded_pricing(game: str | None) -> bool:
    return game_descriptor(game).has_graded_pricing


def game_graders(game: str | None) -> tuple[str, ...]:
    """The grading companies this game has priced data for, "Raw" first."""
    return game_descriptor(game).graders


def game_has_listings(game: str | None) -> bool:
    """Whether a sold-comps / active-listings surface has anything to show."""
    return game_descriptor(game).has_listings


def game_has_language_paths(game: str | None) -> bool:
    """Whether Scrydex serves this game under per-language sub-paths."""
    return game_descriptor(game).has_language_paths


def catalog_sync_request_type(game: str | None, language: str | None) -> str:
    """The Scrydex usage-rollup label for one catalog-sync page request.

    Pokémon keeps its EXACT historical string. This is the group-by key for
    `scrydex_daily_usage_rollups`, so qualifying it would split years of credit
    history in two at the rename. Every other game gets a game-qualified label
    so its spend is separable from day one.
    """
    normalized_game = normalize_game(game)
    normalized_language = str(language or "").strip().lower() or "all"
    if normalized_game == DEFAULT_GAME:
        return f"catalog_sync_{normalized_language}"
    return f"catalog_sync_{normalized_game}_{normalized_language}"


def scrydex_request_type(base_request_type: str, game: str | None) -> str:
    """The Scrydex usage-rollup label for one request of `base_request_type`.

    Same rule as `catalog_sync_request_type`, for the same reason: this string
    is the GROUP BY key of `scrydex_daily_usage_rollups`, so Pokémon keeps its
    EXACT historical label — qualifying it would split years of credit history
    in two at the rename — while every other game gets a game-qualified one so
    its spend is separable from its very first request.

    Kept separate from `catalog_sync_request_type` rather than folded into it
    because that label also carries a language and composes the two in a fixed
    order (`catalog_sync_onepiece_en`); reusing this generic form would silently
    reorder it and break the same history it exists to protect.
    """
    normalized_game = normalize_game(game)
    if normalized_game == DEFAULT_GAME:
        return base_request_type
    return f"{base_request_type}_{normalized_game}"


def rarity_bucket(rarity, game: str | None = None) -> str:
    """Coarse bucket key for a raw rarity label, for the given game.

    Never raises: None/empty/garbage → "other". Case- and whitespace-
    insensitive; the game's exact catalog labels first, then its ordered
    substring fallback. `game` is optional so the dozen existing Pokémon callers
    keep working untouched.
    """
    try:
        text = re.sub(r"\s+", " ", str(rarity or "").strip().lower())
    except Exception:
        return "other"
    if not text:
        return "other"
    descriptor = game_descriptor(game)
    exact = descriptor.rarity_buckets.get(text)
    if exact is not None:
        return exact
    for needles, bucket in descriptor.rarity_substring_rules:
        if any(needle in text for needle in needles):
            return bucket
    return "other"


def _normalized_variant_label(value: str | None) -> str:
    return _normalized_variant_label_text(str(value or "").strip())


# Pure and called per history cell (tens of thousands per portfolio read) over a
# few dozen distinct labels, so memoized.
@functools.lru_cache(maxsize=4096)
def _normalized_variant_label_text(text: str) -> str:
    if not text:
        return DEFAULT_RAW_VARIANT
    # Canonicalize the edition token so "1st Edition" (TCGplayer spelling)
    # matches Scrydex's "First Edition" spelling. Without this the graded
    # per-printing lookup silently falls back to the base printing.
    text = re.sub(r"\b1st\b", "First", text, flags=re.IGNORECASE)
    normalized_key = re.sub(r"[^a-z0-9]+", "", text.lower())
    # Collapse the edition spelling in the compared key too ("1stedition" was
    # already rewritten to "firstedition" above, but guard explicitly).
    normalized_key = normalized_key.replace("1stedition", "firstedition")
    if normalized_key in {"", "raw", "normal", "standard"}:
        return DEFAULT_RAW_VARIANT
    if normalized_key == "holofoil":
        return "Holofoil"
    if normalized_key == "reverseholofoil":
        return "Reverse Holofoil"
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    text = re.sub(r"[_-]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text.title() or DEFAULT_RAW_VARIANT


def _normalized_condition_code(value: str | None) -> str:
    raw = str(value or "").strip()
    if not raw:
        return DEFAULT_RAW_CONDITION
    return _RAW_CONDITION_CODE_ALIASES.get(raw.lower(), raw.upper()) or DEFAULT_RAW_CONDITION


def _empty_raw_contexts() -> dict[str, Any]:
    return {"variants": {}}


def _empty_graded_contexts() -> dict[str, Any]:
    return {"graders": {}}


def _raw_contexts_payload(value: Any) -> dict[str, Any]:
    payload = _json_load(value, _empty_raw_contexts())
    if not isinstance(payload, dict):
        return _empty_raw_contexts()
    variants = payload.get("variants")
    if not isinstance(variants, dict):
        payload["variants"] = {}
    return payload


def _graded_contexts_payload(value: Any) -> dict[str, Any]:
    payload = _json_load(value, _empty_graded_contexts())
    if not isinstance(payload, dict):
        return _empty_graded_contexts()
    graders = payload.get("graders")
    if not isinstance(graders, dict):
        payload["graders"] = {}
    return payload


def _price_summary_payload(
    *,
    provider: str | None = None,
    currency_code: str,
    low_price: float | None,
    market_price: float | None,
    mid_price: float | None,
    high_price: float | None,
    direct_low_price: float | None = None,
    trend_price: float | None = None,
    source_url: str | None = None,
    source_updated_at: str | None = None,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "provider": str(provider or "").strip() or None,
        "currencyCode": str(currency_code or "USD"),
        "low": low_price,
        "market": market_price,
        "mid": mid_price,
        "high": high_price,
        "directLow": direct_low_price,
        "trend": trend_price,
        "sourceURL": str(source_url or "").strip() or None,
        "sourceUpdatedAt": str(source_updated_at or "").strip() or None,
        "payload": dict(payload or {}),
    }


def _upsert_raw_context_entry(
    raw_contexts: dict[str, Any],
    *,
    variant: str | None,
    condition: str | None,
    provider: str | None = None,
    currency_code: str,
    low_price: float | None,
    market_price: float | None,
    mid_price: float | None,
    high_price: float | None,
    direct_low_price: float | None = None,
    trend_price: float | None = None,
    source_url: str | None = None,
    source_updated_at: str | None = None,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    variant_label = _normalized_variant_label(variant)
    condition_code = _normalized_condition_code(condition)
    variants = raw_contexts.setdefault("variants", {})
    variant_bucket = variants.setdefault(
        variant_label,
        {
            "variant": variant_label,
            "variantKey": str((payload or {}).get("variantKey") or variant_label).strip() or variant_label,
            "conditions": {},
        },
    )
    conditions = variant_bucket.setdefault("conditions", {})
    entry = _price_summary_payload(
        provider=provider,
        currency_code=currency_code,
        low_price=low_price,
        market_price=market_price,
        mid_price=mid_price,
        high_price=high_price,
        direct_low_price=direct_low_price,
        trend_price=trend_price,
        source_url=source_url,
        source_updated_at=source_updated_at,
        payload=payload,
    )
    entry["condition"] = condition_code
    entry["variant"] = variant_label
    conditions[condition_code] = entry
    if payload and payload.get("variantKey"):
        variant_bucket["variantKey"] = str(payload.get("variantKey")).strip() or variant_bucket.get("variantKey")
    return entry


def _graded_entry_key(entry: dict[str, Any]) -> tuple[str, int, int, int]:
    return (
        _normalized_variant_label(entry.get("variant")),
        1 if bool(entry.get("isPerfect")) else 0,
        1 if bool(entry.get("isSigned")) else 0,
        1 if bool(entry.get("isError")) else 0,
    )


def _upsert_graded_context_entry(
    graded_contexts: dict[str, Any],
    *,
    grader: str,
    grade: str,
    variant: str | None,
    provider: str | None = None,
    currency_code: str,
    low_price: float | None,
    market_price: float | None,
    mid_price: float | None,
    high_price: float | None,
    direct_low_price: float | None = None,
    trend_price: float | None = None,
    source_url: str | None = None,
    source_updated_at: str | None = None,
    is_perfect: bool = False,
    is_signed: bool = False,
    is_error: bool = False,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    grader_key = str(grader or "").strip().upper()
    grade_key = str(grade or "").strip().upper()
    if not grader_key or not grade_key:
        raise ValueError("grader and grade are required for graded pricing contexts")
    graders = graded_contexts.setdefault("graders", {})
    grade_bucket = graders.setdefault(grader_key, {}).setdefault(grade_key, [])
    entry = _price_summary_payload(
        provider=provider,
        currency_code=currency_code,
        low_price=low_price,
        market_price=market_price,
        mid_price=mid_price,
        high_price=high_price,
        direct_low_price=direct_low_price,
        trend_price=trend_price,
        source_url=source_url,
        source_updated_at=source_updated_at,
        payload=payload,
    )
    entry.update(
        {
            "grader": grader_key,
            "grade": grade_key,
            "variant": _normalized_variant_label(variant),
            "isPerfect": bool(is_perfect),
            "isSigned": bool(is_signed),
            "isError": bool(is_error),
        }
    )
    key = _graded_entry_key(entry)
    replaced = False
    for index, existing in enumerate(list(grade_bucket)):
        if not isinstance(existing, dict):
            continue
        if _graded_entry_key(existing) == key:
            grade_bucket[index] = entry
            replaced = True
            break
    if not replaced:
        grade_bucket.append(entry)
    return entry


def _raw_context_variants(raw_contexts: dict[str, Any]) -> list[str]:
    variants = raw_contexts.get("variants")
    if not isinstance(variants, dict):
        return []
    return [variant for variant in variants.keys() if str(variant).strip()]


def _raw_context_conditions(raw_contexts: dict[str, Any], variant: str | None) -> list[str]:
    variants = raw_contexts.get("variants")
    if not isinstance(variants, dict):
        return []
    variant_bucket = variants.get(_normalized_variant_label(variant))
    if not isinstance(variant_bucket, dict):
        return []
    conditions = variant_bucket.get("conditions")
    if not isinstance(conditions, dict):
        return []
    return [str(condition).upper() for condition in conditions.keys() if str(condition).strip()]


def _raw_context_entry(
    raw_contexts: dict[str, Any],
    *,
    variant: str | None,
    condition: str | None,
) -> dict[str, Any] | None:
    variants = raw_contexts.get("variants")
    if not isinstance(variants, dict):
        return None
    variant_bucket = variants.get(_normalized_variant_label(variant))
    if not isinstance(variant_bucket, dict):
        return None
    conditions = variant_bucket.get("conditions")
    if not isinstance(conditions, dict):
        return None
    resolved_condition = _normalized_condition_code(condition)
    entry = conditions.get(resolved_condition)
    return entry if isinstance(entry, dict) else None


def _resolve_default_raw_context(raw_contexts: dict[str, Any]) -> tuple[str | None, str | None, dict[str, Any] | None]:
    variants = _raw_context_variants(raw_contexts)
    if not variants:
        return None, None, None

    ordered_variants = sorted(variants, key=raw_variant_sort_key)
    for preferred_condition in RAW_CONDITION_PRIORITY:
        for variant in ordered_variants:
            entry = _raw_context_entry(raw_contexts, variant=variant, condition=preferred_condition)
            if entry is not None:
                return variant, preferred_condition, entry
    first_variant = ordered_variants[0]
    conditions = _raw_context_conditions(raw_contexts, first_variant)
    if not conditions:
        return first_variant, None, None
    entry = _raw_context_entry(raw_contexts, variant=first_variant, condition=conditions[0])
    return first_variant, conditions[0], entry


def _default_display_currency_code(
    *,
    raw_contexts: dict[str, Any],
    graded_contexts: dict[str, Any],
    fallback: str | None = None,
) -> str:
    _, _, raw_entry = _resolve_default_raw_context(raw_contexts)
    if raw_entry is not None:
        return str(raw_entry.get("currencyCode") or "USD")
    graders = graded_contexts.get("graders")
    if isinstance(graders, dict):
        for grade_map in graders.values():
            if not isinstance(grade_map, dict):
                continue
            for entries in grade_map.values():
                if not isinstance(entries, list):
                    continue
                for entry in entries:
                    if isinstance(entry, dict) and str(entry.get("currencyCode") or "").strip():
                        return str(entry.get("currencyCode"))
    return str(fallback or "USD")


def _coerce_price_summary_from_entry(entry: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(entry, dict):
        return None
    trends_pct_raw = entry.get("trendsPct")
    trends_pct = dict(trends_pct_raw) if isinstance(trends_pct_raw, dict) else None
    return {
        "currencyCode": entry.get("currencyCode"),
        "low": entry.get("low"),
        "market": entry.get("market"),
        "mid": entry.get("mid"),
        "high": entry.get("high"),
        "directLow": entry.get("directLow"),
        "trend": entry.get("trend"),
        "trendsPct": trends_pct,
        "payload": dict(entry.get("payload") or {}),
    }


def _resolve_raw_context_summary(
    raw_contexts: dict[str, Any],
    *,
    variant: str | None = None,
    condition: str | None = None,
) -> tuple[str | None, str | None, dict[str, Any] | None]:
    resolved_variant = _normalized_variant_label(variant) if variant else None
    resolved_condition = _normalized_condition_code(condition) if condition else None
    if resolved_variant is None and resolved_condition is not None:
        # A condition was requested without an explicit variant (e.g. a raw deck
        # entry with variant_name=NULL): resolve the default/best variant but
        # still honor the requested condition within it, instead of dropping
        # straight to the NM default and showing "—" for a real LP/MP price.
        resolved_variant, _, _ = _resolve_default_raw_context(raw_contexts)
    entry = _raw_context_entry(raw_contexts, variant=resolved_variant, condition=resolved_condition) if resolved_variant else None
    if entry is None and resolved_variant:
        # Requested condition isn't priced. Pick the NEAREST available condition
        # (by position on the NM..DM quality ladder, preferring the closer-grade
        # side on a tie) so e.g. a Heavily Played card with no HP comp shows the
        # Moderately Played price instead of "—" or the inflated NM price. With
        # no specific condition requested, keep the NM-first default order.
        if resolved_condition in RAW_CONDITION_PRIORITY:
            target = RAW_CONDITION_PRIORITY.index(resolved_condition)
            fallback_order = sorted(
                RAW_CONDITION_PRIORITY,
                key=lambda code: (
                    abs(RAW_CONDITION_PRIORITY.index(code) - target),
                    RAW_CONDITION_PRIORITY.index(code),
                ),
            )
        else:
            fallback_order = RAW_CONDITION_PRIORITY
        for candidate in fallback_order:
            entry = _raw_context_entry(raw_contexts, variant=resolved_variant, condition=candidate)
            if entry is not None:
                resolved_condition = candidate
                break
    if entry is not None:
        return resolved_variant, resolved_condition, _coerce_price_summary_from_entry(entry)
    default_variant, default_condition, default_entry = _resolve_default_raw_context(raw_contexts)
    return default_variant, default_condition, _coerce_price_summary_from_entry(default_entry)


def _default_raw_field_values(raw_contexts: dict[str, Any]) -> dict[str, Any]:
    variant, condition, entry = _resolve_default_raw_context(raw_contexts)
    summary = _coerce_price_summary_from_entry(entry) or {}
    return {
        "defaultRawVariant": variant,
        "defaultRawCondition": condition or DEFAULT_RAW_CONDITION,
        "defaultRawLowPrice": summary.get("low"),
        "defaultRawMarketPrice": summary.get("market"),
        "defaultRawMidPrice": summary.get("mid"),
        "defaultRawHighPrice": summary.get("high"),
        "defaultRawDirectLowPrice": summary.get("directLow"),
        "defaultRawTrendPrice": summary.get("trend"),
    }


# Vintage cards (Base Set, Jungle, ...) store several printings under ONE card id —
# "Unlimited Holofoil", "Unlimited Shadowless Holofoil", "First Edition Shadowless
# Holofoil", novelty "Metal"/"Jumbo", etc. — and the provider stores multiple, often
# noisy, price records per (variant, grade). The helpers below pick a *sane* graded
# entry: prefer the base printing when no exact variant is requested (never a
# 1st-edition / shadowless / novelty record just because of storage order), and take
# the MEDIAN market among duplicate records so a single bad scrape (a raw price
# mislabeled as a PSA 9, or a shadowless sale leaking into the unlimited bucket) can
# never be the surfaced price.
_NOVELTY_VARIANT_TOKENS = (
    "first edition", "1st edition", "1st ed", "shadowless",
    "metal", "jumbo", "promo", "staff", "prerelease", "pre-release",
    "stamp",
)

# Base printings a variantless graded entry should default to, in preference
# order. Anything else (store stamps, novelty prints…) ranks after ALL of
# these — a denylist alone can't keep up with exotic variant names, and the
# alphabetical tiebreak then picks them (a variantless PSA-10 Suicune me2-26
# resolved to "Gamestop Stamp" $589 instead of "Holofoil" $106.97,
# 2026-07-16).
_BASE_VARIANT_RANK = {
    "normal": 0,
    "holofoil": 1,
    "reverse holofoil": 2,
    "unlimited": 3,
}


def _graded_variant_base_rank(label: str) -> int:
    return _BASE_VARIANT_RANK.get(str(label or "").strip().lower(), len(_BASE_VARIANT_RANK))


def _graded_variant_demerit(label: str) -> int:
    low = str(label or "").lower()
    return sum(1 for token in _NOVELTY_VARIANT_TOKENS if token in low)


def _median_market_item(items: list[Any], get_market) -> Any | None:
    if not items:
        return None
    priced = [
        (float(market), item)
        for item, market in ((item, get_market(item)) for item in items)
        if isinstance(market, (int, float))
    ]
    if not priced:
        return items[0]
    priced.sort(key=lambda pair: pair[0])
    return priced[len(priced) // 2][1]


def _pick_graded_item(items, *, variant, get_variant, get_market, is_special):
    """Shared selection for the snapshot + cell graded resolvers. Picks the base
    printing when no matching variant is requested (so an unlimited slab never shows a
    1st-edition / novelty price), then the median-market record among duplicates.
    Special (perfect / signed / error) records are a last resort."""
    requested = _normalized_variant_label(variant) if variant else None
    pool = [item for item in items if not is_special(item)] or list(items)
    if not pool:
        return None
    by_variant: dict[str, list[Any]] = {}
    for item in pool:
        by_variant.setdefault(_normalized_variant_label(get_variant(item)), []).append(item)
    if requested and requested in by_variant:
        group = by_variant[requested]
    else:
        # Base printings first (Normal > Holofoil > Reverse Holofoil >
        # Unlimited), then non-novelty exotics, then novelty; record count and
        # label only break remaining ties. Alphabetical must never outrank a
        # base printing.
        best_label = min(
            by_variant,
            key=lambda label: (
                _graded_variant_base_rank(label),
                _graded_variant_demerit(label),
                -len(by_variant[label]),
                label,
            ),
        )
        group = by_variant[best_label]
    return _median_market_item(group, get_market)


def _resolve_graded_context_entry(
    graded_contexts: dict[str, Any],
    *,
    grader: str | None,
    grade: str | None,
    variant: str | None = None,
) -> dict[str, Any] | None:
    grader_key = str(grader or "").strip().upper()
    grade_key = str(grade or "").strip().upper()
    if not grader_key or not grade_key:
        return None
    graders = graded_contexts.get("graders")
    if not isinstance(graders, dict):
        return None
    grade_map = graders.get(grader_key)
    if not isinstance(grade_map, dict):
        return None
    entries = grade_map.get(grade_key)
    if not isinstance(entries, list):
        return None
    items = [entry for entry in entries if isinstance(entry, dict)]
    if not items:
        return None
    return _pick_graded_item(
        items,
        variant=variant,
        get_variant=lambda entry: entry.get("variant"),
        get_market=lambda entry: entry.get("market"),
        is_special=lambda entry: any(
            bool(entry.get(flag)) for flag in ("isPerfect", "isSigned", "isError")
        ),
    )


def _graded_variants_for_context(
    graded_contexts: dict[str, Any],
    *,
    grader: str | None,
    grade: str | None,
) -> list[str]:
    grader_key = str(grader or "").strip().upper()
    grade_key = str(grade or "").strip().upper()
    if not grader_key or not grade_key:
        return []
    graders = graded_contexts.get("graders")
    if not isinstance(graders, dict):
        return []
    grade_map = graders.get(grader_key)
    if not isinstance(grade_map, dict):
        return []
    entries = grade_map.get(grade_key)
    if not isinstance(entries, list):
        return []
    seen: set[str] = set()
    variants: list[str] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        label = _normalized_variant_label(entry.get("variant"))
        if label and label not in seen:
            seen.add(label)
            variants.append(label)
    return variants


def canonicalize_collector_number(value: str) -> str:
    normalized = value.strip().replace(" ", "").replace("\\", "/").replace("／", "/")
    normalized = normalized.replace("#", "")
    return normalized.lower()


def _collector_components(value: str | None) -> tuple[str | None, int | None]:
    if not value:
        return None, None
    normalized = canonicalize_collector_number(value)
    match = re.fullmatch(r"([a-z]*\d+)(?:/(\d+))?", normalized)
    if not match:
        return normalized or None, None
    query_value = match.group(1)
    printed_total = int(match.group(2)) if match.group(2) else None
    return query_value, printed_total


def _collector_hint_from_text(*values: str) -> str | None:
    for value in values:
        match = re.search(r"\b([a-z]*\d+(?:/\d+)?)\b", value, flags=re.IGNORECASE)
        if match:
            return canonicalize_collector_number(match.group(1))
    return None


def _normalized_set_tokens(tokens: Iterable[str]) -> tuple[str, ...]:
    normalized = []
    seen: set[str] = set()
    for token in tokens:
        cleaned = token.strip().lower()
        if not cleaned or cleaned in seen or _looks_like_junk_set_token(cleaned):
            continue
        seen.add(cleaned)
        normalized.append(cleaned)
    return tuple(normalized)


def _looks_like_junk_set_token(token: str) -> bool:
    cleaned = str(token or "").strip().lower()
    if not cleaned:
        return True
    if re.fullmatch(r"hp\d{2,4}", cleaned):
        return True
    if re.fullmatch(r"p\d{2,4}", cleaned):
        return True
    if re.fullmatch(r"\d{2,4}", cleaned):
        return True
    return False


def _payload_set_badge_hint(payload: dict[str, Any]) -> dict[str, Any]:
    raw_evidence = _payload_raw_evidence(payload)
    set_badge_hint = raw_evidence.get("setBadgeHint") or payload.get("setBadgeHint") or {}
    return set_badge_hint if isinstance(set_badge_hint, dict) else {}


def _payload_raw_evidence(payload: dict[str, Any]) -> dict[str, Any]:
    ocr_analysis = payload.get("ocrAnalysis") or {}
    if not isinstance(ocr_analysis, dict):
        return {}
    raw_evidence = ocr_analysis.get("rawEvidence") or {}
    return raw_evidence if isinstance(raw_evidence, dict) else {}


def _payload_normalized_target(payload: dict[str, Any]) -> dict[str, Any]:
    ocr_analysis = payload.get("ocrAnalysis") or {}
    if not isinstance(ocr_analysis, dict):
        return {}
    normalized_target = ocr_analysis.get("normalizedTarget") or {}
    return normalized_target if isinstance(normalized_target, dict) else {}


def _ocr_confidence_score(value: Any) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, dict):
        score = value.get("score")
        if isinstance(score, (int, float)):
            return float(score)
    return 0.0


def _recognized_token_texts(payload: dict[str, Any]) -> tuple[str, ...]:
    normalized: list[str] = []
    for token in payload.get("recognizedTokens") or []:
        text = ""
        if isinstance(token, str):
            text = token
        elif isinstance(token, dict):
            text = str(token.get("text") or "")
        cleaned = text.strip().lower()
        if cleaned:
            normalized.append(cleaned)
    return tuple(normalized)


def build_raw_evidence(payload: dict[str, Any]) -> RawEvidence:
    raw_evidence = _payload_raw_evidence(payload)
    normalized_target = _payload_normalized_target(payload)
    set_badge_hint = _payload_set_badge_hint(payload)
    title_primary = str(raw_evidence.get("titleTextPrimary") or payload.get("titleTextPrimary") or "").strip()
    title_secondary = str(raw_evidence.get("titleTextSecondary") or payload.get("titleTextSecondary") or "").strip()
    whole_card_text = str(raw_evidence.get("wholeCardText") or payload.get("wholeCardText") or "").strip()
    footer_band_text = str(raw_evidence.get("footerBandText") or payload.get("footerBandText") or "").strip()
    collector_number_exact = (
        str(raw_evidence.get("collectorNumberExact") or "").strip()
        or str(payload.get("collectorNumber") or "").strip()
        or None
    )
    collector_number_partial = (
        str(raw_evidence.get("collectorNumberPartial") or "").strip()
        or None
    )
    if not collector_number_exact and not collector_number_partial:
        collector_number_partial = _collector_hint_from_text(footer_band_text, whole_card_text)
    query_value, printed_total = _collector_components(collector_number_exact or collector_number_partial)
    query_values = (query_value,) if query_value else ()
    set_badge_kind = str(set_badge_hint.get("kind") or "").strip().lower() or None
    set_badge_source = str(set_badge_hint.get("source") or "").strip().lower() or None
    set_badge_raw_value = str(set_badge_hint.get("rawValue") or "").strip() or None
    badge_canonical_tokens = _normalized_set_tokens(set_badge_hint.get("canonicalTokens") or [])
    set_hint_tokens = badge_canonical_tokens or _normalized_set_tokens(raw_evidence.get("setHints") or payload.get("setHintTokens") or [])
    explicit_trusted_tokens = _normalized_set_tokens(payload.get("trustedSetHints") or [])
    set_badge_confidence = _ocr_confidence_score(set_badge_hint.get("confidence"))
    if explicit_trusted_tokens:
        trusted_set_hint_tokens = explicit_trusted_tokens
    elif set_badge_kind in {"text", "icon"} and badge_canonical_tokens and set_badge_confidence >= 0.40:
        trusted_set_hint_tokens = badge_canonical_tokens
    else:
        trusted_set_hint_tokens = ()
    promo_code_hint = str(payload.get("promoCodeHint") or "").strip() or None
    recognized_tokens = _recognized_token_texts(payload)
    recognized_text = " ".join(part for part in [whole_card_text, footer_band_text] if part).strip()
    target_quality_payload = normalized_target.get("targetQuality") or {}
    target_quality_score = 0.0
    if isinstance(target_quality_payload, dict):
        overall_score = target_quality_payload.get("overallScore")
        if isinstance(overall_score, (int, float)):
            target_quality_score = float(overall_score)
    if target_quality_score <= 0.0:
        target_quality_score = float(payload.get("cropConfidence") or 0.0)
    return RawEvidence(
        title_text_primary=title_primary,
        title_text_secondary=title_secondary,
        recognized_text=recognized_text,
        footer_band_text=footer_band_text,
        bottom_left_text="",
        bottom_right_text="",
        collector_number_exact=collector_number_exact,
        collector_number_partial=collector_number_partial,
        collector_number_query_values=query_values,
        collector_number_printed_total=printed_total,
        set_badge_hint_kind=set_badge_kind,
        set_badge_hint_source=set_badge_source,
        set_badge_hint_raw_value=set_badge_raw_value,
        set_hint_tokens=set_hint_tokens,
        trusted_set_hint_tokens=trusted_set_hint_tokens,
        promo_code_hint=promo_code_hint,
        recognized_tokens=recognized_tokens,
        crop_confidence=float(payload.get("cropConfidence") or 0.0),
        title_confidence_score=_ocr_confidence_score(raw_evidence.get("titleConfidence") or payload.get("titleConfidence")),
        collector_confidence_score=_ocr_confidence_score(raw_evidence.get("collectorConfidence") or payload.get("collectorConfidence")),
        set_confidence_score=_ocr_confidence_score(raw_evidence.get("setConfidence") or payload.get("setConfidence")),
        used_fallback_normalization=bool(normalized_target.get("usedFallback") or False),
        target_quality_score=target_quality_score,
    )


def score_raw_signals(evidence: RawEvidence) -> RawSignalScores:
    title_tokens = tokenize(" ".join(filter(None, [evidence.title_text_primary, evidence.title_text_secondary])))
    generic_title_tokens = {"pokemon", "card", "glare"}
    title_signal = 0
    if title_tokens:
        non_generic = [token for token in title_tokens if token not in generic_title_tokens]
        title_signal = 80 if non_generic else 35
        if len(non_generic) >= 3:
            title_signal = 88

    if evidence.collector_number_exact:
        collector_signal = 95
    elif evidence.collector_number_partial:
        collector_signal = 60
    else:
        collector_signal = 0

    if evidence.trusted_set_hint_tokens:
        set_signal = 75
    elif evidence.set_hint_tokens:
        set_signal = 65
    else:
        set_signal = 0

    if evidence.collector_number_exact and evidence.footer_band_text:
        footer_signal = 85
    elif evidence.collector_number_partial and evidence.footer_band_text:
        footer_signal = 65
    elif evidence.footer_band_text:
        footer_signal = 40
    else:
        footer_signal = 0

    overall_signal = int(
        min(
            100,
            round(
                (title_signal * 0.35)
                + (collector_signal * 0.35)
                + (set_signal * 0.20)
                + (footer_signal * 0.10)
            ),
        )
    )

    return RawSignalScores(
        title_signal=title_signal,
        collector_signal=collector_signal,
        set_signal=set_signal,
        footer_signal=footer_signal,
        overall_signal=overall_signal,
    )


def build_raw_retrieval_plan(evidence: RawEvidence, signals: RawSignalScores) -> RawRetrievalPlan:
    routes: list[str] = []
    if signals.collector_signal >= 80 and signals.set_signal >= 55:
        routes.append(RAW_ROUTE_COLLECTOR_SET_EXACT)
    if signals.title_signal >= 65 and signals.set_signal >= 45:
        routes.append(RAW_ROUTE_TITLE_SET_PRIMARY)
    if signals.title_signal >= 65 and signals.collector_signal >= 45:
        routes.append(RAW_ROUTE_TITLE_COLLECTOR)
    if signals.title_signal >= 70:
        routes.append(RAW_ROUTE_TITLE_ONLY)
    if signals.collector_signal >= 70:
        routes.append(RAW_ROUTE_COLLECTOR_ONLY)
    if not routes and (evidence.recognized_text or evidence.recognized_tokens):
        routes.append(RAW_ROUTE_BROAD_TEXT_FALLBACK)
    should_query_remote = bool(routes) and (
        RAW_ROUTE_BROAD_TEXT_FALLBACK in routes
        or signals.title_signal >= 65
        or signals.collector_signal >= 70
    )
    return RawRetrievalPlan(routes=tuple(routes), should_query_remote=should_query_remote)


def _card_row_to_dict(
    row: sqlite3.Row | None,
    *,
    title_aliases: Iterable[str] = (),
    include_source_payload: bool = True,
) -> dict[str, Any] | None:
    """`include_source_payload=False` leaves `sourcePayload` as `{}` instead of
    parsing the ~18KB Scrydex blob. Manual search hydrates ~500 candidates per
    query only to SCORE them, and that parse was half the search's server time;
    the scorer needs nothing from the blob that `titleAliases` does not already
    carry (see `derive_card_title_aliases`). Anything returned to a caller must
    still be hydrated in full."""
    if row is None:
        return None
    # `SELECT *` gives us the column when it exists; older callers that build a
    # row dict by hand simply do not have it, hence the guard.
    row_keys = row.keys() if hasattr(row, "keys") else ()
    game = normalize_game(row["game"] if "game" in row_keys else None)
    return {
        "id": row["id"],
        "game": game,
        "name": row["name"],
        "setName": row["set_name"],
        "number": row["number"],
        "rarity": row["rarity"],
        "rarityBucket": rarity_bucket(row["rarity"], game),
        "variant": row["variant"],
        "language": row["language"],
        "sourceProvider": row["source_provider"],
        "sourceRecordID": row["source_record_id"],
        "setID": row["set_id"],
        "setSeries": row["set_series"],
        "setPtcgoCode": row["set_ptcgo_code"],
        "setReleaseDate": row["set_release_date"],
        "supertype": row["supertype"],
        "subtypes": _json_load(row["subtypes_json"], []),
        "types": _json_load(row["types_json"], []),
        "artist": row["artist"],
        "regulationMark": row["regulation_mark"],
        "nationalPokedexNumbers": _json_load(row["national_pokedex_numbers_json"], []),
        "imageURL": row["image_url"],
        "imageSmallURL": row["image_small_url"],
        "sourcePayload": _json_load(row["source_payload_json"], {}) if include_source_payload else {},
        "titleAliases": list(title_aliases),
        # 'tcgplayer' for TCGplayer-only cards and sealed product (no graded
        # data); canonicalCardId is reserved for supersession (plan P4).
        "catalogSource": catalog_source_for_card_id(row["id"]),
        "canonicalCardId": None,
    }


# Evolution-stage subtypes recognised for the card-text "stage" field. Anything
# else (mechanic subtypes like "EX", "VMAX", "Tag Team") is ignored here.
_POKEMON_STAGE_SUBTYPES = ("Basic", "Stage 1", "Stage 2", "VStar", "VMAX", "V", "BREAK", "Mega", "Stage 3")
_POKEMON_STAGE_PRIORITY = ("Basic", "Stage 1", "Stage 2", "Stage 3")


def _pokemon_stage_from_subtypes(subtypes: Any) -> str | None:
    if not isinstance(subtypes, (list, tuple)):
        return None
    labels = [str(value).strip() for value in subtypes if str(value or "").strip()]
    for stage in _POKEMON_STAGE_PRIORITY:
        if stage in labels:
            return stage
    return None


def _string_or_none(value: Any) -> str | None:
    text = str(value).strip() if value is not None else ""
    return text or None


def _string_list(value: Any) -> list[str]:
    if not isinstance(value, (list, tuple)):
        return []
    return [str(item).strip() for item in value if str(item or "").strip()]


def _card_text_type_values(value: Any) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    if not isinstance(value, (list, tuple)):
        return rows
    for item in value:
        if not isinstance(item, dict):
            continue
        type_label = _string_or_none(item.get("type"))
        if type_label is None:
            continue
        rows.append({"type": type_label, "value": str(item.get("value") or "").strip()})
    return rows


def card_text_from_card(card: dict[str, Any] | None) -> dict[str, Any] | None:
    """Build the camelCase ``cardText`` block from a resolved card dict.

    Returns ``None`` for non-Pokemon cards or when the source payload lacks the
    Pokemon rules-text fields. Read-only: derives entirely from the card row's
    cached ``sourcePayload`` (no provider fetches).
    """
    if not isinstance(card, dict):
        return None
    supertype = str(card.get("supertype") or "").strip().lower()
    # Scrydex stores the Pokemon supertype as "Pokémon"; tolerate ascii too.
    if supertype not in {"pokémon", "pokemon"}:
        return None
    payload = card.get("sourcePayload")
    if not isinstance(payload, dict):
        return None

    attacks: list[dict[str, Any]] = []
    for attack in payload.get("attacks") or []:
        if not isinstance(attack, dict):
            continue
        name = _string_or_none(attack.get("name"))
        if name is None:
            continue
        attacks.append(
            {
                "name": name,
                "cost": _string_list(attack.get("cost")),
                "damage": _string_or_none(attack.get("damage")),
                "text": _string_or_none(attack.get("text")),
            }
        )

    abilities: list[dict[str, Any]] = []
    for ability in payload.get("abilities") or []:
        if not isinstance(ability, dict):
            continue
        name = _string_or_none(ability.get("name"))
        if name is None:
            continue
        abilities.append(
            {
                "name": name,
                "type": _string_or_none(ability.get("type")),
                "text": _string_or_none(ability.get("text")),
            }
        )

    subtypes = payload.get("subtypes")
    if not isinstance(subtypes, (list, tuple)):
        subtypes = card.get("subtypes")

    return {
        "number": _string_or_none(payload.get("number") or card.get("number")),
        "rarity": _string_or_none(payload.get("rarity") or card.get("rarity")),
        "types": _string_list(payload.get("types") or card.get("types")),
        "hp": _string_or_none(payload.get("hp")),
        "stage": _pokemon_stage_from_subtypes(subtypes),
        "abilities": abilities,
        "attacks": attacks,
        "weaknesses": _card_text_type_values(payload.get("weaknesses")),
        "resistances": _card_text_type_values(payload.get("resistances")),
        "retreatCost": _string_list(payload.get("retreat_cost")),
    }


def extract_tcgplayer_product_id(source_payload: dict[str, Any] | None) -> str | None:
    """The TCGplayer product id Scrydex stores per variant
    (``variants[].marketplaces[name=tcgplayer].product_id``): the deterministic,
    language-independent join key to TCGCSV/TCGplayer pricing. Returns the first
    TCGplayer product id found (primary printing), or ``None`` when the card has
    no TCGplayer product."""
    if not isinstance(source_payload, dict):
        return None
    variants = source_payload.get("variants")
    if not isinstance(variants, list):
        return None
    for variant in variants:
        if not isinstance(variant, dict):
            continue
        marketplaces = variant.get("marketplaces")
        if not isinstance(marketplaces, list):
            continue
        for marketplace in marketplaces:
            if not isinstance(marketplace, dict):
                continue
            if str(marketplace.get("name") or "").strip().lower() == "tcgplayer":
                product_id = marketplace.get("product_id")
                if product_id is not None and str(product_id).strip():
                    return str(product_id).strip()
    return None


def card_tcgplayer_id(connection: sqlite3.Connection, card_id: str) -> str | None:
    """The card's own ``cards.tcgplayer_id``. Unlike the Scrydex payload this is
    also filled by the TCGCSV backfill map, so JP vintage/promos resolve here
    when their payload carries no marketplace entry."""
    if not card_id or not _table_exists(connection, "cards"):
        return None
    if "tcgplayer_id" not in _table_columns(connection, "cards"):
        return None
    row = connection.execute(
        "SELECT tcgplayer_id FROM cards WHERE id = ?", (card_id,)
    ).fetchone()
    product_id = str((row[0] if row else None) or "").strip()
    return product_id or None


def tcgplayer_variants_subset(
    source_payload: dict[str, Any] | None,
    colliding_product_ids: frozenset[str] | set[str] | None = None,
    priced_product_id: str | None = None,
) -> dict[str, Any] | None:
    """Compact per-printing TCGplayer product-id map for the client deep-link
    resolver: ``{"variants": [{"name", "marketplaces": [{"name": "tcgplayer",
    "product_id"}]}]}``. Only variants that actually carry a TCGplayer product id
    are included, and only the tcgplayer marketplace is kept — so the card-detail
    response stays lean and never ships the full Scrydex ``sourcePayload`` blob.
    Returns ``None`` when the card has no TCGplayer product (PDP then falls back to
    a keyword search). Mirrors ``extract_tcgplayer_product_id``'s traversal.

    ``colliding_product_ids`` (from :func:`collision_guard`) are dropped: a product
    id shared across cards is a Scrydex mis-map, so deep-linking it would open the
    wrong card — omit it and let the PDP fall back to a name/set search."""
    variants = source_payload.get("variants") if isinstance(source_payload, dict) else None
    out_variants: list[dict[str, Any]] = []
    for variant in variants if isinstance(variants, list) else []:
        if not isinstance(variant, dict):
            continue
        marketplaces = variant.get("marketplaces")
        if not isinstance(marketplaces, list):
            continue
        for marketplace in marketplaces:
            if not isinstance(marketplace, dict):
                continue
            if str(marketplace.get("name") or "").strip().lower() != "tcgplayer":
                continue
            product_id = marketplace.get("product_id")
            if product_id is None or not str(product_id).strip():
                continue
            product_id = str(product_id).strip()
            if colliding_product_ids and product_id in colliding_product_ids:
                continue  # mis-mapped id shared with another card — skip
            out_variants.append({
                "name": variant.get("name"),
                "marketplaces": [{"name": "tcgplayer", "product_id": product_id}],
            })
            break  # one tcgplayer id per printing is enough for the deep link
    priced = str(priced_product_id or "").strip()
    if priced and colliding_product_ids and priced in colliding_product_ids:
        priced = ""
    if priced and priced not in {
        v["marketplaces"][0]["product_id"] for v in out_variants
    }:
        # The id we PRICED from (TCGCSV-validated: number-verified against
        # TCGplayer's own product, collision-blocked, override-aware) disagrees
        # with the Scrydex payload — or the payload named nothing at all. It
        # wins, unnamed, so the link opens the product the price came from. The
        # client's label match misses and its "single distinct id" path takes it.
        out_variants = [{
            "name": None,
            "marketplaces": [{"name": "tcgplayer", "product_id": priced}],
        }]
    if not out_variants:
        return None
    return {"variants": out_variants}


# --- TCGplayer product_id collision guard ----------------------------------
# A TCGplayer product_id that Scrydex maps to MORE THAN ONE distinct card is
# almost always a catalog mis-map (observed live: an ME-promo Oshawott whose
# phantom "Normal" printing shared an Archeops product id — surfacing Archeops'
# price AND deep-linking to Archeops). We suppress the offending printing on
# every card sharing the id so no card ever shows another card's price or link.
# Computed once per process and cached; call ``reset_collision_guard_cache()``
# after a catalog sync to force a rebuild. The lock is what makes "once" true:
# without it every request that arrived before the first build finished started
# its own, and on staging three threads were caught in the same build at once.
_COLLISION_GUARD_CACHE: dict[str, Any] | None = None
_COLLISION_GUARD_LOCK = threading.Lock()

# Where the product ids live once they have been extracted, so the guard reads a
# 50k-row table instead of parsing every card payload. See schema.sql.
CARD_TCGPLAYER_PRODUCTS_TABLE = "card_tcgplayer_products"
TCGPLAYER_PRODUCT_INDEX_SETTING_KEY = "tcgplayer_product_index"

_CARD_TCGPLAYER_PRODUCTS_INSERT = (
    "INSERT INTO card_tcgplayer_products (card_id, ordinal, product_id, variant_label) "
    "VALUES (?, ?, ?, ?)"
)
# Product ids claimed by more than one card — the mis-maps the guard suppresses.
# TCGplayer-only cards never count: when Scrydex later lists the same product,
# the Scrydex card must keep its price (the TCGplayer row is superseded, P4).
_COLLIDING_PRODUCT_IDS_SQL = (
    "SELECT product_id FROM card_tcgplayer_products "
    f"WHERE NOT {TCGPLAYER_ONLY_CARD_ID_SQL} "
    "GROUP BY product_id HAVING COUNT(DISTINCT card_id) > 1"
)


def _iter_card_tcgplayer_variants(source_payload: Any):
    """Yield ``(variant_name, product_id)`` for each tcgplayer marketplace entry
    in a Scrydex card ``sourcePayload``."""
    if not isinstance(source_payload, dict):
        return
    variants = source_payload.get("variants")
    if not isinstance(variants, list):
        return
    for variant in variants:
        if not isinstance(variant, dict):
            continue
        marketplaces = variant.get("marketplaces")
        if not isinstance(marketplaces, list):
            continue
        for marketplace in marketplaces:
            if not isinstance(marketplace, dict):
                continue
            if str(marketplace.get("name") or "").strip().lower() != "tcgplayer":
                continue
            product_id = marketplace.get("product_id")
            if product_id is None or not str(product_id).strip():
                continue
            yield variant.get("name"), str(product_id).strip()


def _tcgplayer_product_index_rows(source_payload: Any) -> list[tuple[int, str, str]]:
    """``(ordinal, product_id, normalized_variant_label)`` for one card's payload.

    Ordinal preserves payload order, which the TCGCSV sync depends on: when two
    printings normalize to the same label, the first one listed is the one that
    owns it."""
    return [
        (ordinal, product_id, _normalized_variant_label(name))
        for ordinal, (name, product_id) in enumerate(_iter_card_tcgplayer_variants(source_payload))
    ]


def _replace_card_tcgplayer_products(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    source_payload: Any,
) -> None:
    """Re-derive one card's rows in the product index. Called on every
    ``upsert_card`` so a catalog sync keeps the index current and nothing has to
    re-scan payloads afterwards."""
    if not _table_exists(connection, CARD_TCGPLAYER_PRODUCTS_TABLE):
        return
    connection.execute("DELETE FROM card_tcgplayer_products WHERE card_id = ?", (card_id,))
    rows = _tcgplayer_product_index_rows(source_payload)
    if not rows:
        return
    connection.executemany(
        _CARD_TCGPLAYER_PRODUCTS_INSERT,
        [(card_id, ordinal, product_id, label) for ordinal, product_id, label in rows],
    )


def tcgplayer_product_index_is_authoritative(connection: sqlite3.Connection) -> bool:
    """True when the index table can be trusted to hold every card's product ids.

    Absence is not emptiness: a catalog with no TCGplayer ids at all is a legal
    empty index, so the marker is a runtime setting written by the rebuild, not a
    row count. Fixtures and half-migrated databases answer False and fall back to
    the payload scan."""
    if not _table_exists(connection, CARD_TCGPLAYER_PRODUCTS_TABLE):
        return False
    if not _table_exists(connection, "runtime_settings"):
        return False
    return runtime_setting(connection, TCGPLAYER_PRODUCT_INDEX_SETTING_KEY) is not None


def rebuild_tcgplayer_product_index(
    connection: sqlite3.Connection, *, batch_size: int = 2000
) -> dict[str, int]:
    """Re-derive the whole product index from stored payloads.

    The one place that still pays the full parse (398 MB across 45,844 cards on
    staging). Run once when the index is missing; after that ``upsert_card``
    keeps it current. Returns ``{"scanned","rows"}``."""
    if not _table_exists(connection, CARD_TCGPLAYER_PRODUCTS_TABLE) or not _table_exists(
        connection, "cards"
    ):
        return {"scanned": 0, "rows": 0}
    connection.execute("DELETE FROM card_tcgplayer_products")
    scanned = 0
    written = 0
    pending: list[tuple[str, int, str, str]] = []
    # Read every payload once, in one pass, and never hold more than a batch of
    # extracted rows — the parsed blobs are what makes this expensive, not the ids.
    for card_id, payload_json in connection.execute(
        "SELECT id, source_payload_json FROM cards WHERE source_payload_json LIKE '%tcgplayer%'"
    ).fetchall():
        scanned += 1
        try:
            payload = json.loads(payload_json) if payload_json else None
        except (TypeError, ValueError):
            continue
        for ordinal, product_id, label in _tcgplayer_product_index_rows(payload):
            pending.append((str(card_id), ordinal, product_id, label))
        if len(pending) >= batch_size:
            connection.executemany(_CARD_TCGPLAYER_PRODUCTS_INSERT, pending)
            written += len(pending)
            pending = []
    if pending:
        connection.executemany(_CARD_TCGPLAYER_PRODUCTS_INSERT, pending)
        written += len(pending)
    if _table_exists(connection, "runtime_settings"):
        upsert_runtime_setting(
            connection,
            key=TCGPLAYER_PRODUCT_INDEX_SETTING_KEY,
            value={"builtAt": utc_now(), "scannedCards": scanned, "rows": written},
        )
    connection.commit()
    reset_collision_guard_cache()
    return {"scanned": scanned, "rows": written}


def _backfill_tcgplayer_product_index(connection: sqlite3.Connection) -> None:
    """Build the index on the first startup that finds it missing.

    A failure leaves the marker unset, so the guard keeps its payload-scan
    fallback and the next boot tries again — a slow catalog must never turn into
    a crash loop."""
    if not _table_exists(connection, CARD_TCGPLAYER_PRODUCTS_TABLE):
        return
    if tcgplayer_product_index_is_authoritative(connection):
        return
    try:
        rebuild_tcgplayer_product_index(connection)
    except sqlite3.Error:
        connection.rollback()


def _collision_guard_from_index(connection: sqlite3.Connection) -> dict[str, Any]:
    colliding = frozenset(
        str(row[0]) for row in connection.execute(_COLLIDING_PRODUCT_IDS_SQL)
    )
    suppressed_labels_by_card: dict[str, set[str]] = {}
    if colliding:
        for card_id, label in connection.execute(
            "SELECT card_id, variant_label FROM card_tcgplayer_products "
            f"WHERE product_id IN ({_COLLIDING_PRODUCT_IDS_SQL})"
        ):
            suppressed_labels_by_card.setdefault(str(card_id), set()).add(str(label))
    return {
        "colliding_product_ids": colliding,
        "suppressed_labels_by_card": suppressed_labels_by_card,
    }


def _build_collision_guard(connection: sqlite3.Connection) -> dict[str, Any]:
    from collections import defaultdict

    if tcgplayer_product_index_is_authoritative(connection):
        return _collision_guard_from_index(connection)

    # Fallback for a database whose index has not been built yet (and for the
    # bare fixtures in the tests): the original full-payload scan.
    pid_to_cards: dict[str, set[str]] = defaultdict(set)
    card_pid_labels: dict[str, dict[str, str]] = defaultdict(dict)
    cursor = connection.execute(
        "SELECT id, source_payload_json FROM cards "
        "WHERE source_payload_json LIKE '%tcgplayer%'"
    )
    for card_id, payload_json in cursor:
        if is_tcgplayer_only_card_id(card_id):
            continue
        try:
            payload = json.loads(payload_json) if payload_json else None
        except (TypeError, ValueError):
            continue
        for name, product_id in _iter_card_tcgplayer_variants(payload):
            pid_to_cards[product_id].add(card_id)
            card_pid_labels[card_id][product_id] = _normalized_variant_label(name)
    colliding = frozenset(pid for pid, cards in pid_to_cards.items() if len(cards) > 1)
    suppressed_labels_by_card: dict[str, set[str]] = {}
    for card_id, pid_labels in card_pid_labels.items():
        labels = {label for pid, label in pid_labels.items() if pid in colliding}
        if labels:
            suppressed_labels_by_card[card_id] = labels
    return {
        "colliding_product_ids": colliding,
        "suppressed_labels_by_card": suppressed_labels_by_card,
    }


def collision_guard(connection: sqlite3.Connection) -> dict[str, Any]:
    """Cached ``{colliding_product_ids, suppressed_labels_by_card}`` for the
    catalog. Built lazily on first use; O(1) thereafter.

    Serialized, because the build used to be a stampede: on a cold process every
    request that needed the guard found the cache empty and started its own
    build, so N requests paid N full builds and starved each other for CPU. One
    builds, the rest wait for that answer."""
    global _COLLISION_GUARD_CACHE
    cached = _COLLISION_GUARD_CACHE
    if cached is not None:
        return cached
    with _COLLISION_GUARD_LOCK:
        if _COLLISION_GUARD_CACHE is None:
            _COLLISION_GUARD_CACHE = _build_collision_guard(connection)
        return _COLLISION_GUARD_CACHE


def reset_collision_guard_cache() -> None:
    global _COLLISION_GUARD_CACHE
    _COLLISION_GUARD_CACHE = None


def suppressed_raw_variant_labels(connection: sqlite3.Connection, card_id: str) -> set[str]:
    """Normalized raw-variant labels to hide for a card (mis-mapped product ids)."""
    return set(collision_guard(connection)["suppressed_labels_by_card"].get(card_id, ()))


def filter_suppressed_raw_variants(
    raw_contexts: dict[str, Any], suppressed_labels: set[str]
) -> dict[str, Any]:
    """Drop raw_contexts variants whose normalized label is suppressed. Returns
    the input unchanged when nothing is suppressed (the fast path for ~all cards).
    Never empties a card that still has a legit printing left."""
    if not suppressed_labels or not isinstance(raw_contexts, dict):
        return raw_contexts
    variants = raw_contexts.get("variants")
    if not isinstance(variants, dict) or not variants:
        return raw_contexts
    suppressed_norm = {_normalized_variant_label(label).casefold() for label in suppressed_labels}
    kept = {
        label: entry
        for label, entry in variants.items()
        if _normalized_variant_label(label).casefold() not in suppressed_norm
    }
    if len(kept) == len(variants) or not kept:
        # No-op, or suppression would blank the card entirely — keep as-is rather
        # than leave the PDP with no raw price at all.
        return raw_contexts
    updated = dict(raw_contexts)
    updated["variants"] = kept
    return updated


@functools.lru_cache(maxsize=1)
def _tcgplayer_id_overrides() -> dict[str, str]:
    from sync_tcgcsv_prices import load_tcgplayer_id_overrides  # imports this module

    return load_tcgplayer_id_overrides()


def _catalog_tcgplayer_id(
    connection: sqlite3.Connection, card_id: str, source_payload: dict[str, Any] | None
) -> str | None:
    """``cards.tcgplayer_id`` for a catalog upsert. The daily price sync stores the product a card
    is priced from; the Scrydex sync hours later used to replace it with the payload's first id, or
    with nothing (mep-131's link became a text search, 2026-12-22). A hand-checked override wins,
    then the stored id unless the payload now names other products, then the payload's own."""
    override = _tcgplayer_id_overrides().get(card_id)
    if override:
        return override
    payload_ids = [str(product_id) for _, product_id in _iter_card_tcgplayer_variants(source_payload)]
    stored = card_tcgplayer_id(connection, card_id)
    if stored and (not payload_ids or stored in payload_ids):
        return stored
    return extract_tcgplayer_product_id(source_payload)


def upsert_card(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    name: str,
    set_name: str,
    number: str,
    rarity: str,
    variant: str,
    language: str,
    game: str = DEFAULT_GAME,
    source_provider: str | None = None,
    source_record_id: str | None = None,
    set_id: str | None = None,
    set_series: str | None = None,
    set_ptcgo_code: str | None = None,
    set_release_date: str | None = None,
    supertype: str | None = None,
    subtypes: list[str] | None = None,
    types: list[str] | None = None,
    artist: str | None = None,
    regulation_mark: str | None = None,
    national_pokedex_numbers: list[int] | None = None,
    image_url: str | None = None,
    image_small_url: str | None = None,
    tcgplayer_id: str | None = None,
    source_payload: dict[str, Any] | None = None,
) -> None:
    now = utc_now()
    normalized_game = normalize_game(game)
    # Auto-derive the TCGplayer product id from the Scrydex payload when the caller
    # didn't pass one, so the TCGplayer join key stays populated on every catalog sync.
    resolved_tcgplayer_id = tcgplayer_id or _catalog_tcgplayer_id(connection, card_id, source_payload)
    connection.execute(
        """
        INSERT INTO cards (
            id, game, name, set_name, number, rarity, variant, language,
            source_provider, source_record_id, set_id, set_series, set_ptcgo_code, set_release_date,
            supertype, subtypes_json, types_json, artist, regulation_mark,
            national_pokedex_numbers_json, image_url, image_small_url, tcgplayer_id, source_payload_json,
            created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            game=excluded.game,
            name=excluded.name,
            set_name=excluded.set_name,
            number=excluded.number,
            rarity=excluded.rarity,
            variant=excluded.variant,
            language=excluded.language,
            source_provider=excluded.source_provider,
            source_record_id=excluded.source_record_id,
            set_id=excluded.set_id,
            set_series=excluded.set_series,
            set_ptcgo_code=excluded.set_ptcgo_code,
            set_release_date=excluded.set_release_date,
            supertype=excluded.supertype,
            subtypes_json=excluded.subtypes_json,
            types_json=excluded.types_json,
            artist=excluded.artist,
            regulation_mark=excluded.regulation_mark,
            national_pokedex_numbers_json=excluded.national_pokedex_numbers_json,
            image_url=excluded.image_url,
            image_small_url=excluded.image_small_url,
            tcgplayer_id=excluded.tcgplayer_id,
            source_payload_json=excluded.source_payload_json,
            updated_at=excluded.updated_at
        """,
        (
            card_id,
            normalized_game,
            name,
            set_name,
            number,
            rarity,
            variant,
            language,
            source_provider,
            source_record_id,
            set_id,
            set_series,
            set_ptcgo_code,
            set_release_date,
            supertype,
            json.dumps(subtypes or []),
            json.dumps(types or []),
            artist,
            regulation_mark,
            json.dumps(national_pokedex_numbers or []),
            image_url,
            image_small_url,
            resolved_tcgplayer_id,
            json.dumps(source_payload or {}),
            now,
            now,
        ),
    )
    if supertype == SEALED_SUPERTYPE:
        # Name aliases feed CARD search retrieval only; sealed product has its
        # own search. With aliases, a set-name query retrieved the set's boxes
        # and tins instead of its cards, and the sealed gate then dropped them.
        _delete_card_title_aliases(connection, card_id)
    else:
        _replace_card_title_aliases(
            connection,
            card_id=card_id,
            name=name,
            language=language,
            source_payload=source_payload or {},
        )
    _replace_card_artist_aliases(
        connection,
        card_id=card_id,
        artist=artist,
    )
    _replace_card_tcgplayer_products(
        connection,
        card_id=card_id,
        source_payload=source_payload or {},
    )


def backfill_cards_tcgplayer_id(
    connection: sqlite3.Connection, *, batch_size: int = 2000
) -> dict[str, int]:
    """One-time backfill of ``cards.tcgplayer_id`` from each card's stored Scrydex
    payload (``extract_tcgplayer_product_id``). Idempotent and safe to re-run: it
    walks every card by an id cursor (so it always advances, never loops) and
    re-writes the same product id harmlessly. Going forward ``upsert_card`` keeps it
    current. Returns ``{"scanned","updated","missing"}`` counts."""
    if not _table_exists(connection, "cards") or "tcgplayer_id" not in _table_columns(connection, "cards"):
        return {"scanned": 0, "updated": 0, "missing": 0}
    scanned = updated = missing = 0
    last_id = ""
    while True:
        rows = connection.execute(
            "SELECT id, source_payload_json FROM cards WHERE id > ? ORDER BY id LIMIT ?",
            (last_id, batch_size),
        ).fetchall()
        if not rows:
            break
        updates: list[tuple[str, str]] = []
        for row in rows:
            scanned += 1
            last_id = str(row[0])
            try:
                payload = json.loads(row[1] or "{}")
            except (TypeError, ValueError):
                payload = {}
            product_id = extract_tcgplayer_product_id(payload)
            if product_id:
                updates.append((product_id, str(row[0])))
            else:
                missing += 1
        if updates:
            connection.executemany("UPDATE cards SET tcgplayer_id = ? WHERE id = ?", updates)
            updated += len(updates)
        connection.commit()
    return {"scanned": scanned, "updated": updated, "missing": missing}


def card_by_id(connection: sqlite3.Connection, card_id: str) -> dict[str, Any] | None:
    row = connection.execute("SELECT * FROM cards WHERE id = ? LIMIT 1", (card_id,)).fetchone()
    alias_map = _card_title_aliases_by_card_ids(connection, [card_id])
    return _card_row_to_dict(row, title_aliases=alias_map.get(card_id, ()))


def cards_by_ids(
    connection: sqlite3.Connection,
    card_ids: Iterable[str],
    *,
    include_source_payload: bool = True,
) -> dict[str, dict[str, Any]]:
    normalized_ids: list[str] = []
    seen_ids: set[str] = set()
    for raw_card_id in card_ids:
        card_id = str(raw_card_id or "").strip()
        if not card_id or card_id in seen_ids:
            continue
        seen_ids.add(card_id)
        normalized_ids.append(card_id)

    if not normalized_ids:
        return {}

    rows: list[sqlite3.Row] = []
    for chunk in _chunked_sql_values(normalized_ids):
        placeholders = ",".join("?" for _ in chunk)
        rows.extend(
            connection.execute(
                f"SELECT * FROM cards WHERE id IN ({placeholders})",
                tuple(chunk),
            ).fetchall()
        )
    alias_map = _card_title_aliases_by_card_ids(connection, normalized_ids)
    return {
        str(row["id"]): _card_row_to_dict(
            row,
            title_aliases=alias_map.get(str(row["id"]), ()),
            include_source_payload=include_source_payload,
        )
        for row in rows
    }


# Ceiling on the candidate pool a single search gathers, so offset pagination
# has a STABLE, complete set to slice (a top illustrator like Kagemaru Himeno
# has many hundreds of cards). No longer tied to SQLite's 999-variable limit —
# cards_by_ids chunks its `IN (...)` — so this is now purely a scoring-cost
# bound and can be raised if a broad query is found losing real matches.
_MANUAL_SEARCH_POOL_CEILING = 900

# Weight on the fraction of the user's typed words a card actually accounts for.
# Sized below the exact-alias retrieval tier (500) so a full-name match still
# beats a card that merely covers more query words.
_MANUAL_SEARCH_COVERAGE_WEIGHT = 400.0


def _normalized_manual_search_limit(limit: int) -> int:
    try:
        requested_limit = int(limit)
    except (TypeError, ValueError):
        requested_limit = 20
    # Per-PAGE cap. Raised above 100 only for headroom on the "fetch one extra to
    # detect hasMore" pagination trick; real page sizes are ~30.
    return max(1, min(requested_limit, 200))


def _manual_search_query_phrases(tokens: list[str]) -> tuple[str, ...]:
    phrases: list[str] = []
    seen: set[str] = set()
    max_window = min(3, len(tokens))
    for window_size in range(max_window, 0, -1):
        for start in range(0, len(tokens) - window_size + 1):
            phrase = " ".join(tokens[start:start + window_size]).strip()
            if not phrase or phrase in seen:
                continue
            seen.add(phrase)
            phrases.append(phrase)
    return tuple(phrases)


def _manual_search_number_forms(value: str) -> tuple[str, ...]:
    normalized = canonicalize_collector_number(value)
    if not normalized:
        return tuple()

    forms: list[str] = []
    seen: set[str] = set()

    def add(text: str) -> None:
        cleaned = str(text or "").strip()
        if not cleaned or cleaned in seen:
            return
        seen.add(cleaned)
        forms.append(cleaned)

    add(normalized)
    if "/" in normalized:
        add(normalized.split("/", 1)[0])
    return tuple(forms)


_MANUAL_SEARCH_EXACT_NUMBER_PATTERN = re.compile(
    r"(?<![\w])#?([a-z]*\d+[a-z0-9-]*\s*[/／\\]\s*[a-z0-9-]+)(?![\w])",
    flags=re.IGNORECASE,
)


def _manual_search_exact_number_forms_from_query(
    query: str,
    structured_filters: dict[str, tuple[str, ...]],
) -> tuple[str, ...]:
    forms: list[str] = []
    seen: set[str] = set()

    def add(value: str) -> None:
        normalized = canonicalize_collector_number(value)
        if not normalized or normalized in seen:
            return
        seen.add(normalized)
        forms.append(normalized)

        match = re.fullmatch(r"(\d+)/(\d+)", normalized)
        if not match:
            return

        left, right = match.groups()
        for left_form in (left.lstrip("0") or "0", left.zfill(3)):
            for right_form in (right.lstrip("0") or "0", right.zfill(3)):
                variant = f"{left_form}/{right_form}"
                if variant and variant not in seen:
                    seen.add(variant)
                    forms.append(variant)

    for clause in structured_filters.get("number", ()):
        add(clause)

    for match in _MANUAL_SEARCH_EXACT_NUMBER_PATTERN.finditer(str(query or "")):
        add(match.group(1))

    return tuple(forms)


def _manual_search_candidate_rows_for_exact_numbers(
    connection: sqlite3.Connection,
    number_forms: tuple[str, ...],
    *,
    limit: int,
) -> list[tuple[str, float]]:
    if not number_forms:
        return []

    clause_limit = max(1, min(int(limit), 100))
    fetch_limit = min(max(clause_limit * 2, clause_limit), 100)
    best_scores: dict[str, float] = {}
    ordered_ids: list[str] = []
    seen_ids: set[str] = set()

    for number_form in number_forms:
        rows = connection.execute(
            """
            SELECT id AS id,
                   CASE WHEN number = ? COLLATE NOCASE THEN 760.0 ELSE 620.0 END AS score
            FROM cards
            WHERE number = ? COLLATE NOCASE
               OR number >= ? COLLATE NOCASE AND number < ? COLLATE NOCASE
            ORDER BY
                CASE WHEN number = ? COLLATE NOCASE THEN 0 ELSE 1 END,
                CASE WHEN language = 'English' THEN 0 ELSE 1 END,
                name,
                set_name,
                id
            LIMIT ?
            """,
            (
                number_form,
                number_form,
                *(_manual_search_prefix_bounds(f"{number_form}/")),
                number_form,
                fetch_limit,
            ),
        ).fetchall()

        for row in rows:
            card_id = str(row["id"] or "").strip()
            if not card_id:
                continue
            score = float(row["score"] or 0.0)
            if card_id not in seen_ids:
                seen_ids.add(card_id)
                ordered_ids.append(card_id)
            best_scores[card_id] = max(best_scores.get(card_id, 0.0), score)

    ordered_ids.sort(key=lambda card_id: (-best_scores.get(card_id, 0.0), card_id))
    return [(card_id, best_scores[card_id]) for card_id in ordered_ids[:clause_limit]]


def _manual_search_prefix_bounds(prefix: str) -> tuple[str, str]:
    normalized_prefix = str(prefix or "").strip()
    if not normalized_prefix:
        return "", ""
    return normalized_prefix, f"{normalized_prefix}\U0010ffff"


_MANUAL_SEARCH_FIELD_NAMES = ("name", "set", "number", "rarity")


# Free-text rarity aliases: whole-token phrases in the typed query that imply a
# rarity-bucket filter ("sir umbreon" → name "umbreon" filtered to bucket sir).
# Matched longest-phrase-first so "special illustration rare" wins over
# "illustration rare". Values are RARITY_BUCKET_KEYS entries.
_RARITY_QUERY_ALIASES: dict[str, str] = {
    "sir": "sir",
    "special illustration": "sir",
    "special illustration rare": "sir",
    "special art rare": "sir",
    "illustration rare": "illustration",
    "alt art": "illustration",
    "full art": "ultra",
    "ultra rare": "ultra",
    "secret rare": "secret",
    "hyper rare": "secret",
    "rainbow rare": "secret",
    "shiny": "shiny",
    "gold star": "shiny",
    # The printed star itself ("treecko ☆"); ★ ⭐ ✩ fold to it below.
    "☆": "shiny",
}

# Star glyphs people type for a gold star; split off so "treecko☆" works too.
_STAR_GLYPHS = ("☆", "★", "⭐", "✩", "✪")

_RARITY_QUERY_ALIAS_PHRASES: tuple[tuple[tuple[str, ...], str], ...] = tuple(
    sorted(
        ((tuple(alias.split()), bucket) for alias, bucket in _RARITY_QUERY_ALIASES.items()),
        key=lambda item: (-len(item[0]), item[0]),
    )
)


def _manual_search_extract_rarity_aliases(free_parts: list[str]) -> tuple[list[str], list[str]]:
    """Split free-text terms into (remaining name terms, rarity bucket filters).

    Alias phrases match on whole-token boundaries only — "shinx" never triggers
    the "shiny" alias — with the longest phrase winning at each position. A
    bare alias as the entire query is still extracted (rarity-only browse).
    """
    tokens: list[str] = []
    for part in free_parts:
        for glyph in _STAR_GLYPHS:
            part = part.replace(glyph, " ☆ ")
        tokens.extend(part.split())

    remaining: list[str] = []
    buckets: list[str] = []
    index = 0
    while index < len(tokens):
        matched = False
        for phrase_tokens, bucket in _RARITY_QUERY_ALIAS_PHRASES:
            window = tokens[index : index + len(phrase_tokens)]
            if len(window) == len(phrase_tokens) and tuple(token.lower() for token in window) == phrase_tokens:
                buckets.append(bucket)
                index += len(phrase_tokens)
                matched = True
                break
        if not matched:
            remaining.append(tokens[index])
            index += 1
    return remaining, buckets


def _manual_search_unquote(value: str) -> str:
    cleaned = str(value or "").strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in {'"', "'"}:
        return cleaned[1:-1].strip()
    return cleaned


def _manual_search_parse_query(
    query: str, *, rarity_aliases: bool = True
) -> tuple[dict[str, tuple[str, ...]], str]:
    structured: dict[str, list[str]] = {field: [] for field in _MANUAL_SEARCH_FIELD_NAMES}
    free_parts: list[str] = []

    raw_query = str(query or "")
    try:
        parts = shlex.split(raw_query)
    except ValueError:
        parts = raw_query.split()

    for raw_part in parts:
        part = raw_part.strip()
        if not part:
            continue

        field, separator, value = part.partition(":")
        if separator:
            field_key = field.strip().lower()
            if field_key in structured:
                cleaned_value = _manual_search_unquote(value)
                if cleaned_value:
                    structured[field_key].append(cleaned_value)
                continue

        cleaned_part = _manual_search_unquote(part)
        if cleaned_part:
            free_parts.append(cleaned_part)

    # Free-text rarity aliases ("sir umbreon", "gold star zapdos") become
    # structured rarity filters and are stripped from the name-term text.
    if rarity_aliases:
        free_terms, alias_buckets = _manual_search_extract_rarity_aliases(free_parts)
        structured["rarity"].extend(alias_buckets)
    else:
        free_terms = [token for part in free_parts for token in part.split()]

    search_terms = free_terms[:]
    for field in _MANUAL_SEARCH_FIELD_NAMES:
        if field == "rarity":
            # Rarity values are bucket filters, not retrieval text — appending
            # "sir" to the search terms would look for cards named "sir".
            continue
        search_terms.extend(structured[field])

    return {field: tuple(values) for field, values in structured.items()}, " ".join(search_terms)


def _manual_search_clause_matches_name(card: dict[str, Any], clause: str) -> bool:
    normalized_clause = _normalized_alias_text(clause)
    if not normalized_clause:
        return False

    normalized_title_values = tuple(
        normalized
        for normalized in (_normalized_alias_text(value) for value in _candidate_title_values(card))
        if normalized
    )
    if normalized_clause in normalized_title_values:
        return True
    if any(value.startswith(normalized_clause) for value in normalized_title_values):
        return True

    clause_tokens = set(tokenize(clause))
    if not clause_tokens:
        return False

    title_tokens = set(tokenize(" ".join(_candidate_title_values(card))))
    return clause_tokens.issubset(title_tokens)


def _manual_search_clause_matches_set(card: dict[str, Any], clause: str) -> bool:
    normalized_clause = _normalized_alias_text(clause)
    if not normalized_clause:
        return False

    # `set:eb01` has to keep matching a stored "gundam~EB01" — the user types the
    # printed set code, never our namespace.
    set_id_text = bare_catalog_id(card.get("setID"))
    normalized_set_values = tuple(
        normalized
        for normalized in (
            _normalized_alias_text(value)
            for value in [
                str(card.get("setName") or ""),
                set_id_text,
                str(card.get("setPtcgoCode") or ""),
            ]
        )
        if normalized
    )
    if normalized_clause in normalized_set_values:
        return True
    if any(value.startswith(normalized_clause) for value in normalized_set_values):
        return True

    clause_tokens = set(tokenize(clause))
    if not clause_tokens:
        return False

    set_tokens = set(
        tokenize(
            " ".join(
                [
                    str(card.get("setName") or ""),
                    set_id_text,
                    str(card.get("setPtcgoCode") or ""),
                ]
            )
        )
    )
    return clause_tokens.issubset(set_tokens)


def _manual_search_clause_matches_number(card: dict[str, Any], clause: str) -> bool:
    clause_number = canonicalize_collector_number(clause)
    card_number = canonicalize_collector_number(str(card.get("number") or ""))
    if not clause_number or not card_number:
        return False

    if clause_number == card_number:
        return True
    if card_number.startswith(f"{clause_number}/"):
        return True
    return card_number.startswith(clause_number)


def _manual_search_clause_matches_rarity(card: dict[str, Any], clause: str, *, game: str) -> bool:
    # The bucket a rarity label falls into is a PER-GAME fact: "Manga Rare" is
    # One Piece's illustration tier and means nothing in Pokémon's table, so
    # bucketing it with Pokémon's rules silently drops it into "other" and the
    # chip that should list it comes back empty. `rarity_bucket` still defaults
    # to Pokémon for its dozen older callers, which is exactly why this one has
    # to say what it means.
    value = str(clause or "").strip().lower()
    if not value:
        return True
    raw_rarity = str(card.get("rarity") or "")
    if value == rarity_bucket(raw_rarity, game):
        return True
    return value in raw_rarity.lower()


def _manual_search_card_matches_structured_filters(
    card: dict[str, Any],
    structured_filters: dict[str, tuple[str, ...]],
    *,
    game: str,
) -> bool:
    for clause in structured_filters["name"]:
        if not _manual_search_clause_matches_name(card, clause):
            return False

    for clause in structured_filters["set"]:
        if not _manual_search_clause_matches_set(card, clause):
            return False

    for clause in structured_filters["number"]:
        if not _manual_search_clause_matches_number(card, clause):
            return False

    # .get: older callers/tests may build filter dicts without the rarity key.
    for clause in structured_filters.get("rarity", ()):
        if not _manual_search_clause_matches_rarity(card, clause, game=game):
            return False

    return True


def _manual_search_candidate_rows_for_phrase(
    connection: sqlite3.Connection,
    phrase: str,
    *,
    limit: int,
    game: str,
) -> list[tuple[str, float]]:
    normalized_phrase = _normalized_alias_text(phrase)
    if not normalized_phrase:
        return []

    query_specs: list[tuple[str, tuple[object, ...]]] = [
        (
            "SELECT card_id AS id, 500.0 AS score FROM card_name_aliases WHERE normalized_alias = ? LIMIT ?",
            (normalized_phrase,),
        ),
        (
            "SELECT card_id AS id, 450.0 AS score FROM card_name_aliases WHERE normalized_alias >= ? AND normalized_alias < ? LIMIT ?",
            _manual_search_prefix_bounds(normalized_phrase),
        ),
        (
            "SELECT id AS id, 420.0 AS score FROM cards WHERE name >= ? AND name < ? LIMIT ?",
            _manual_search_prefix_bounds(normalized_phrase),
        ),
    ]
    # Set NAMES are retrieved by _manual_search_candidate_rows_for_set_names: a
    # range on the stored set_name cannot match a lowercased, punctuation-free
    # phrase ("prismatic evolutions" vs "Prismatic Evolutions").

    # Substring match on the alias text. Every branch above is exact-or-prefix, so
    # a word that is not at the START of the name is unreachable: "nidoking" never
    # matches "Team Rocket's Nidoking ex". That hides ~2k cards — every owner
    # possessive (Team Rocket's, Giovanni's, Cynthia's, Ethan's …) plus the Dark /
    # Shining / Radiant prefixes — behind names the user has no reason to guess.
    #
    # Restricted to single tokens of 3+ characters. Multi-word phrases are already
    # served by the prefix tiers plus token coverage in the scorer, and short
    # tokens ("s", "ex") appear in most of the catalog, so scanning for them costs
    # a full pass to return noise. Scored below every prefix tier so a prefix hit
    # still wins: "char" keeps ranking Charizard above Dark Charizard.
    #
    # No LIKE escaping needed — tokenize() (`[^\W_]+`) has already stripped `%`
    # and `_` out of normalized_phrase.
    #
    # Anchored at a WORD start ("% tok%"): the bare start is the prefix tier
    # above, and a mid-word hit ("luffy" in "Fluffy", "nami" in "Tsunami") is
    # noise that the scorer's word-start gate would drop anyway. CJK names have
    # no spaces, so they keep the plain substring.
    if len(normalized_phrase) >= 3 and " " not in normalized_phrase:
        like_pattern = (
            f"%{normalized_phrase}%"
            if _contains_japanese_text(normalized_phrase)
            else f"% {normalized_phrase}%"
        )
        query_specs.append(
            (
                "SELECT card_id AS id, 300.0 AS score FROM card_name_aliases WHERE normalized_alias LIKE ? LIMIT ?",
                (like_pattern,),
            )
        )

    if len(normalized_phrase) <= 12:
        query_specs.extend(
            [
                (
                    "SELECT id AS id, 360.0 AS score FROM cards WHERE set_id >= ? AND set_id < ? LIMIT ?",
                    # Bounds carry the game's id namespace, so this stays one
                    # indexed range scan over the part of set_id the user typed.
                    # Without it, "gundam" is a prefix of EVERY Gundam set_id and
                    # this tier would hand the scorer the whole game at 360.
                    _manual_search_prefix_bounds(
                        f"{game_id_namespace_prefix(game)}{normalized_phrase}"
                    ),
                ),
                (
                    "SELECT id AS id, 360.0 AS score FROM cards WHERE set_ptcgo_code >= ? AND set_ptcgo_code < ? LIMIT ?",
                    _manual_search_prefix_bounds(normalized_phrase),
                ),
            ]
        )

    for number_form in _manual_search_number_forms(normalized_phrase):
        number_range = _manual_search_prefix_bounds(number_form)
        # Number forms are canonicalized to lowercase, but promo collector
        # numbers are stored uppercase in the catalog ("SWSH039", "TG05/TG30").
        # SQLite's default collation is case-sensitive, so a "swsh039" query
        # would never match "SWSH039". COLLATE NOCASE makes these comparisons
        # case-insensitive (ASCII), which is exactly the promo-code case.
        query_specs.extend(
            [
                (
                    "SELECT id AS id, 520.0 AS score FROM cards WHERE number = ? COLLATE NOCASE LIMIT ?",
                    (number_form,),
                ),
                (
                    "SELECT id AS id, 480.0 AS score FROM cards WHERE number >= ? COLLATE NOCASE AND number < ? COLLATE NOCASE LIMIT ?",
                    _manual_search_prefix_bounds(f"{number_form}/"),
                ),
                (
                    "SELECT id AS id, 430.0 AS score FROM cards WHERE number >= ? COLLATE NOCASE AND number < ? COLLATE NOCASE LIMIT ?",
                    number_range,
                ),
            ]
        )

    if not query_specs:
        return []

    clause_limit = max(1, min(int(limit), _MANUAL_SEARCH_POOL_CEILING))
    # A card can have several alias rows (name variants, casing), so the alias
    # queries return more rows than distinct cards (~2x). Fetch clause_limit * 2
    # so we can still collect up to clause_limit *distinct* cards after dedup —
    # a low cap here silently halved a large request.
    fetch_limit = max(clause_limit * 2, min(clause_limit, 25))
    fetch_limit = min(fetch_limit, 2 * _MANUAL_SEARCH_POOL_CEILING)
    best_scores: dict[str, float] = {}
    ordered_ids: list[str] = []
    seen_ids: set[str] = set()

    for sql, values in query_specs:
        rows = connection.execute(sql, (*values, fetch_limit)).fetchall()
        for row in rows:
            card_id = str(row["id"] or "").strip()
            if not card_id:
                continue
            score = float(row["score"] or 0.0)
            if card_id not in seen_ids:
                seen_ids.add(card_id)
                ordered_ids.append(card_id)
            best_scores[card_id] = max(best_scores.get(card_id, 0.0), score)

    ordered_ids.sort(key=lambda card_id: (-best_scores.get(card_id, 0.0), card_id))
    return [(card_id, best_scores[card_id]) for card_id in ordered_ids[:clause_limit]]


# Distinct `cards.set_name` values per database, as (normalized, stored) pairs.
# Keyed on MAX(rowid): a new set only arrives as new card rows, and reading the
# stamp is one index probe. Rebuilding reads the covering idx_cards_set_name.
_MANUAL_SEARCH_SET_NAMES_CACHE: dict[str, tuple[int, tuple[tuple[str, str], ...]]] = {}
# More set names than this matching one query is a vague query, not a set search.
_MANUAL_SEARCH_MAX_MATCHED_SETS = 8


def _manual_search_set_names(connection: sqlite3.Connection) -> tuple[tuple[str, str], ...]:
    database_file = ""
    for row in connection.execute("PRAGMA database_list"):
        if row[1] == "main":
            database_file = str(row[2] or "")
    cache_key = database_file or f"memory:{id(connection)}"
    stamp = int(connection.execute("SELECT MAX(rowid) FROM cards").fetchone()[0] or 0)
    cached = _MANUAL_SEARCH_SET_NAMES_CACHE.get(cache_key)
    if cached is not None and cached[0] == stamp:
        return cached[1]
    names: list[tuple[str, str]] = []
    for row in connection.execute("SELECT DISTINCT set_name FROM cards"):
        stored = str(row[0] or "")
        normalized = _normalized_alias_text(stored)
        if normalized:
            names.append((normalized, stored))
    _MANUAL_SEARCH_SET_NAMES_CACHE[cache_key] = (stamp, tuple(names))
    return _MANUAL_SEARCH_SET_NAMES_CACHE[cache_key][1]


def _manual_search_candidate_rows_for_set_names(
    connection: sqlite3.Connection,
    tokens: list[str],
    *,
    limit: int,
) -> list[tuple[str, float, tuple[str, ...]]]:
    """Cards of every set whose name the query spells out, as
    (card_id, retrieval score, query tokens the hit accounts for).

    A run of typed words matches a set when it equals the set's normalized name
    (400) or is a prefix of it (380), so "prismatic evol" finds Prismatic
    Evolutions mid-typing. A single word must equal the whole set name, or be a
    whole-word prefix that no card name starts with: "fossil" / "evolutions" are
    sets, but "dragon" is someone typing Dragonite, not Dragon Majesty.

    The query's other words then pick cards INSIDE the set (540, above every
    name-only tier): "ascended heroes dragonite" → Mega Dragonite ex from
    Ascended Heroes, not every Dragonite ever printed.

    Lookups are `set_name = ?` equality on idx_cards_set_name. Sealed rows are
    filtered in SQL (a residual predicate, the plan is unchanged) so they never
    spend a LIMIT slot."""
    if not tokens:
        return []
    set_names = _manual_search_set_names(connection)
    if not set_names:
        return []
    word_tokens = tokens[:12]
    matched: dict[str, tuple[float, int, int]] = {}  # stored → (score, start, end)
    # Spans that spelled a set name exactly. A shorter run inside one is part
    # of that name, not another set: "base set 2" never also means "Base".
    exact_spans: list[tuple[int, int]] = []
    for size in range(len(word_tokens), 0, -1):
        for start in range(0, len(word_tokens) - size + 1):
            phrase = " ".join(word_tokens[start:start + size])
            if len(phrase) < 3:
                continue
            if any(
                span_start <= start and start + size <= span_end and span_end - span_start > size
                for span_start, span_end in exact_spans
            ):
                continue
            names_a_card: bool | None = None
            # "base set" is how people name the set stored as "Base".
            bare_phrase = phrase[: -len(" set")] if size > 1 and phrase.endswith(" set") else None
            for normalized, stored in set_names:
                if normalized == phrase or normalized == bare_phrase:
                    score = 400.0
                elif normalized.startswith(phrase if size > 1 else f"{phrase} "):
                    if size == 1:
                        if names_a_card is None:
                            names_a_card = connection.execute(
                                "SELECT 1 FROM card_name_aliases WHERE normalized_alias >= ? AND normalized_alias < ? LIMIT 1",
                                _manual_search_prefix_bounds(phrase),
                            ).fetchone() is not None
                        if names_a_card:
                            continue
                    score = 380.0
                else:
                    continue
                # Longest spelled-out run wins; it is found first.
                if stored not in matched:
                    matched[stored] = (score, start, start + size)
                    if score >= 400.0:
                        exact_spans.append((start, start + size))
    if not matched or len(matched) > _MANUAL_SEARCH_MAX_MATCHED_SETS:
        return []

    clause_limit = max(1, min(int(limit), _MANUAL_SEARCH_POOL_CEILING))
    results: dict[str, tuple[float, tuple[str, ...]]] = {}

    def record(card_id: object, score: float, hit_tokens: tuple[str, ...]) -> None:
        normalized_id = str(card_id or "").strip()
        if not normalized_id:
            return
        previous = results.get(normalized_id)
        if previous is None or score > previous[0]:
            results[normalized_id] = (score, hit_tokens)

    for stored, (score, start, end) in matched.items():
        set_tokens = tuple(word_tokens[start:end])
        for row in connection.execute(
            "SELECT id FROM cards WHERE set_name = ? AND supertype IS NOT ? LIMIT ?",
            (stored, SEALED_SUPERTYPE, clause_limit),
        ):
            record(row["id"], score, set_tokens)
        other_words = [
            token
            for index, token in enumerate(word_tokens)
            if not start <= index < end
            and len(token) >= 3
            and not any(ch.isdigit() for ch in token)
            and token not in MANUAL_SEARCH_STOP_WORDS
        ]
        # The set the query names EXACTLY outranks sets it is only a prefix
        # of: "base set charizard" is Base, then Base Set 2.
        in_set_score = 560.0 if score >= 400.0 else 540.0
        for token in other_words:
            # tokenize() already stripped LIKE's `%` and `_`.
            for row in connection.execute(
                "SELECT id FROM cards WHERE set_name = ? AND name LIKE ? AND supertype IS NOT ? LIMIT ?",
                (stored, f"%{token}%", SEALED_SUPERTYPE, clause_limit),
            ):
                record(row["id"], in_set_score, set_tokens + (token,))
    return [(card_id, score, hit_tokens) for card_id, (score, hit_tokens) in results.items()]


def _manual_search_candidate_rows_for_artist(
    connection: sqlite3.Connection,
    phrase: str,
    *,
    limit: int,
) -> list[tuple[str, float]]:
    # Match the illustrator. Scores are intentionally BELOW the name (420–500) and
    # set (380) tiers in _manual_search_candidate_rows_for_phrase, so a card pulled
    # in by its artist never outranks a genuine name/set match.
    if not _table_exists(connection, "card_artist_aliases"):
        return []
    normalized_phrase = _normalized_alias_text(phrase)
    if not normalized_phrase:
        return []

    query_specs: list[tuple[str, tuple[object, ...]]] = [
        (
            "SELECT card_id AS id, 320.0 AS score FROM card_artist_aliases WHERE normalized_token = ? LIMIT ?",
            (normalized_phrase,),
        ),
        (
            "SELECT card_id AS id, 280.0 AS score FROM card_artist_aliases WHERE normalized_token >= ? AND normalized_token < ? LIMIT ?",
            _manual_search_prefix_bounds(normalized_phrase),
        ),
    ]

    clause_limit = max(1, min(int(limit), _MANUAL_SEARCH_POOL_CEILING))
    fetch_limit = min(max(clause_limit * 2, min(clause_limit, 25)), 2 * _MANUAL_SEARCH_POOL_CEILING)
    best_scores: dict[str, float] = {}
    ordered_ids: list[str] = []
    seen_ids: set[str] = set()

    for sql, values in query_specs:
        rows = connection.execute(sql, (*values, fetch_limit)).fetchall()
        for row in rows:
            card_id = str(row["id"] or "").strip()
            if not card_id:
                continue
            score = float(row["score"] or 0.0)
            if card_id not in seen_ids:
                seen_ids.add(card_id)
                ordered_ids.append(card_id)
            best_scores[card_id] = max(best_scores.get(card_id, 0.0), score)

    ordered_ids.sort(key=lambda card_id: (-best_scores.get(card_id, 0.0), card_id))
    return [(card_id, best_scores[card_id]) for card_id in ordered_ids[:clause_limit]]


# Promo set codes printed on cards as a number suffix, e.g. "172/SM-P",
# "024/ADV-P", "129/SV-P". Reviewers type the code they see ("sm-p"); we target
# the matching ".../SM-P" number suffix so the right promo set surfaces.
_MANUAL_SEARCH_PROMO_CODE_PATTERN = re.compile(r"\b([a-z]{1,4}-p)\b", flags=re.IGNORECASE)


def _manual_search_promo_codes(search_text: str) -> list[str]:
    seen: list[str] = []
    for match in _MANUAL_SEARCH_PROMO_CODE_PATTERN.findall(str(search_text or "")):
        code = str(match or "").strip().upper()
        if code and code not in seen:
            seen.append(code)
    return seen


def _manual_search_candidate_rows_for_name_qualifiers(
    connection: sqlite3.Connection,
    tokens: list[str],
    search_text: str,
    *,
    limit: int,
    game: str,
) -> list[tuple[str, float]]:
    """Retrieve cards by a NAME token intersected with a SET/number qualifier —
    e.g. "pikachu sun moon promos" (set name words) or "pikachu sm-p" (the
    printed promo code, stored in the number as ".../SM-P").

    Why this exists: a common name has hundreds of prints (263 "Pikachu" in the
    catalog), but per-phrase retrieval caps at ~45 same-name rows in ingestion
    (rowid) order, so later-synced prints — especially Japanese promos — never
    even become candidates and can't be surfaced by name + set. This pass joins
    the name-alias index to the cards' set/number so the right print is pulled
    in regardless of ingestion order. Gated to multi-word queries so single-name
    searches keep their existing behavior.
    """
    alpha_tokens = [
        token for token in tokens if token and not any(ch.isdigit() for ch in token)
    ]
    if len(alpha_tokens) < 2:
        return []
    alpha_tokens = [token for token in alpha_tokens if token not in MANUAL_SEARCH_STOP_WORDS]
    name_tokens = [token for token in alpha_tokens if len(token) >= 3]
    qualifier_tokens = [token for token in alpha_tokens if len(token) >= 2]
    if not name_tokens:
        return []

    clause_limit = max(8, min(int(limit), _MANUAL_SEARCH_POOL_CEILING))
    set_sql = (
        "SELECT a.card_id AS id, 490.0 AS score "
        "FROM card_name_aliases a JOIN cards c ON c.id = a.card_id "
        "WHERE a.normalized_alias >= ? AND a.normalized_alias < ? "
        "AND (c.set_name LIKE ? OR c.set_id LIKE ? OR c.number LIKE ?) "
        "LIMIT ?"
    )
    # The set_id pattern is anchored past the game namespace; the other two are
    # not, because set_name and number never carried one. Unanchored, a
    # qualifier token that happens to BE the game name ("launcher strike
    # gundam") substring-matches every set_id in the game and floods the pool at
    # score 490 — measured against the Gundam catalog, not theorized.
    set_id_prefix = game_id_namespace_prefix(game)
    # The exact printed promo code ("SM-P") gets a higher retrieval score so the
    # matching promo set outranks generic same-prefix prints (e.g. English "SM04").
    code_sql = (
        "SELECT a.card_id AS id, 560.0 AS score "
        "FROM card_name_aliases a JOIN cards c ON c.id = a.card_id "
        "WHERE a.normalized_alias >= ? AND a.normalized_alias < ? "
        "AND c.number LIKE ? "
        "LIMIT ?"
    )
    promo_codes = _manual_search_promo_codes(search_text)
    best_scores: dict[str, float] = {}

    def record(rows: list[Any]) -> None:
        for row in rows:
            card_id = str(row["id"] or "").strip()
            if not card_id:
                continue
            best_scores[card_id] = max(
                best_scores.get(card_id, 0.0), float(row["score"] or 0.0)
            )

    for name_token in name_tokens:
        low, high = _manual_search_prefix_bounds(name_token)
        for qualifier in qualifier_tokens:
            if qualifier == name_token:
                continue
            like = f"%{qualifier}%"
            record(
                connection.execute(
                    set_sql,
                    (low, high, like, f"{set_id_prefix}{like}", like, clause_limit),
                ).fetchall()
            )
        for code in promo_codes:
            record(
                connection.execute(
                    code_sql, (low, high, f"%{code}%", clause_limit)
                ).fetchall()
            )
    return list(best_scores.items())


# Connective words that never identify a card on their own: "pikachu with grey
# felt hat" must not match "Withdraw" or "The Empty Throne". They still take
# part in multi-word phrases; they just never count as a matched word.
MANUAL_SEARCH_STOP_WORDS = frozenset(
    {"a", "an", "and", "the", "of", "with", "on", "in", "at", "to", "for", "from", "or", "by", "is"}
    # Filler in a card catalog: "charizard card(s)", "base set charizard". A
    # name holding one ("Card Sharp") still matches through its other words
    # and the whole-phrase retrieval tiers.
    | {"card", "cards", "set", "sets"}
)

# "pokemon card(s)" is filler too, but "pokemon" alone is a name word
# ("Pokémon Catcher"), so it only drops when a filler noun follows it.
_MANUAL_SEARCH_FILLER_NOUNS = frozenset({"card", "cards"})
_MANUAL_SEARCH_FILLER_GAME_WORDS = frozenset({"pokemon"})


def _manual_search_fold(text: str) -> str:
    """Lowercase + accent-fold ("Pokémon" → "pokemon") so typed ASCII matches."""
    decomposed = unicodedata.normalize("NFKD", str(text or ""))
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


def manual_search_meaningful_tokens(query: str) -> tuple[str, ...]:
    """The typed words that must identify a card: no collector numbers (they
    only narrow), no stop-words, no structured/rarity filter words."""
    _, search_text = _manual_search_parse_query(query)
    return _manual_search_meaningful_text_tokens(search_text)


def _manual_search_meaningful_text_tokens(search_text: str) -> tuple[str, ...]:
    seen: dict[str, None] = {}
    tokens = tokenize(_manual_search_fold(search_text))
    for index, token in enumerate(tokens):
        if any(ch.isdigit() for ch in token) or token in MANUAL_SEARCH_STOP_WORDS:
            continue
        if (
            token in _MANUAL_SEARCH_FILLER_GAME_WORDS
            and index + 1 < len(tokens)
            and tokens[index + 1] in _MANUAL_SEARCH_FILLER_NOUNS
        ):
            continue
        seen.setdefault(token, None)
    return tuple(seen)


def _manual_search_card_word_fields(card: dict[str, Any]) -> list[list[str]]:
    """The card's searchable text as one word list per field (title values, set
    name, set id, set code, number, artist, rarity)."""
    fields = list(_candidate_title_values(card)) + [
        str(card.get("setName") or ""),
        bare_catalog_id(card.get("setID")),
        str(card.get("setPtcgoCode") or ""),
        str(card.get("number") or ""),
        str(card.get("artist") or ""),
        str(card.get("rarity") or ""),
    ]
    return [words for words in (tokenize(_manual_search_fold(value)) for value in fields) if words]


def _manual_search_token_hits_words(token: str, field_words: list[list[str]]) -> bool:
    # CJK text has no spaces, so a Japanese name is one "word": substring there.
    if _contains_japanese_text(token):
        return any(token in word for words in field_words for word in words)
    for words in field_words:
        for index, word in enumerate(words):
            if word.startswith(token):
                return True
            # Punctuation splits a name into pieces the user types joined:
            # "hooh" (Ho-Oh), "rockets" (Rocket's), "farfetchd". Still anchored
            # at a word start, so "luffy" never hits "Fluffy".
            if token.startswith(word) and "".join(words[index:]).startswith(token):
                return True
    return False


def manual_search_card_token_hits(card: dict[str, Any], tokens: Iterable[str]) -> frozenset[str]:
    """Which of `tokens` start a word of the card's name/set/number/artist/rarity
    text. Word-start, not substring: "nami" is not in "Tsunami", "box" is not
    in "Jukebox"."""
    field_words = _manual_search_card_word_fields(card)
    return frozenset(token for token in tokens if _manual_search_token_hits_words(token, field_words))


def manual_search_relevance_filter(
    cards: list[dict[str, Any]], query: str
) -> list[dict[str, Any]]:
    """Cross-game result gate (all-games search merges per-game lists):

    - If any card matches EVERY meaningful word, only such cards survive:
      "roronoa zoro" keeps One Piece Zoro and drops Pokémon Zoroark; "charizard
      ex" drops Riftbound "Existential Dread".
    - Otherwise the word that is a whole word in the most card NAMES is the
      name the user means ("pikachu" in "pikachu booster box", "charizard" in
      "show me charizard"; earliest word on a tie), and cards missing it are
      dropped.
    """
    tokens = manual_search_meaningful_tokens(query)
    if not tokens or not cards:
        return cards
    # A NAME that holds the filler words too ("card sharp" → Card Sharp) is the
    # card typed, ahead of cards that only answer the non-filler words.
    _, search_text = _manual_search_parse_query(query)
    all_words = tuple(
        dict.fromkeys(
            token
            for token in tokenize(_manual_search_fold(search_text))
            if not any(ch.isdigit() for ch in token)
        )
    )
    if len(all_words) > len(tokens):
        whole_name = [
            card
            for card in cards
            if all(
                _manual_search_token_hits_words(
                    word,
                    [tokenize(_manual_search_fold(value)) for value in _candidate_title_values(card)],
                )
                for word in all_words
            )
        ]
        if whole_name:
            return whole_name
    hits = [manual_search_card_token_hits(card, tokens) for card in cards]
    full = [card for card, hit in zip(cards, hits) if len(hit) == len(tokens)]
    if full:
        return full
    name_counts = dict.fromkeys(tokens, 0)
    for card in cards:
        title_words = {
            word
            for value in _candidate_title_values(card)
            for word in tokenize(_manual_search_fold(value))
        }
        for token in tokens:
            if token in title_words:
                name_counts[token] += 1
    main = max(tokens, key=lambda token: name_counts[token])  # max keeps the first on ties
    with_main = [card for card, hit in zip(cards, hits) if main in hit]
    return with_main or cards


def _manual_search_score(
    card: dict[str, Any],
    query: str,
    tokens: list[str],
    structured_filters: dict[str, tuple[str, ...]] | None = None,
    explicit_number_forms: tuple[str, ...] = tuple(),
) -> float:
    if structured_filters is None:
        structured_filters = {field: tuple() for field in _MANUAL_SEARCH_FIELD_NAMES}

    normalized_query = _normalized_alias_text(query)
    query_phrases = _manual_search_query_phrases(tokens)
    normalized_title_values = tuple(
        normalized
        for normalized in (_normalized_alias_text(value) for value in _candidate_title_values(card))
        if normalized
    )
    title_token_set = set(tokenize(" ".join(_candidate_title_values(card))))
    # BARE set id: the namespace is our storage detail, not text the user typed
    # at. `tokenize` splits on non-word chars, so a stored "gundam~GD01" would
    # otherwise contribute a "gundam" token — and every Gundam card would score
    # a set-token hit for the query "gundam", reordering results by nothing.
    set_id_text = bare_catalog_id(card.get("setID"))
    set_token_set = set(
        tokenize(
            " ".join(
                [
                    str(card.get("setName") or ""),
                    set_id_text,
                    str(card.get("setPtcgoCode") or ""),
                ]
            )
        )
    )
    query_token_set = set(tokens)
    card_number = canonicalize_collector_number(str(card.get("number") or ""))
    score = 0.0
    # Number matches accumulate separately so we can down-weight them for cards
    # whose name/set matches none of the typed words. Without this, a name + a
    # mis-read number (e.g. "Cinccino 026/049") surfaces unrelated cards that
    # merely share the number (Kirlia/Tapu Lele 026/049) above the real name
    # match. A pure number search (no name typed) keeps full number weight.
    number_score = 0.0
    # Name/word tokens are the typed tokens with no digits (collector numbers
    # like "026", "049", "tg29" all contain digits). canonicalize_collector_number
    # is a passthrough normalizer, not a validator, so it can't be used here.
    name_query_tokens = {
        token for token in tokens if not any(ch.isdigit() for ch in token)
    }
    name_or_set_tokens = title_token_set | set_token_set
    name_query_present = bool(name_query_tokens)
    name_or_set_match = bool(name_query_tokens & name_or_set_tokens)
    number_weight = 0.2 if (name_query_present and not name_or_set_match) else 1.0

    if card_number and explicit_number_forms:
        if card_number in explicit_number_forms:
            number_score += 280.0
            if str(card.get("language") or "").strip().lower() == "english":
                number_score += 45.0
        elif any(card_number.startswith(f"{number_form}/") for number_form in explicit_number_forms):
            number_score += 190.0

    if normalized_query:
        if normalized_query in normalized_title_values:
            score += 220.0
        if any(value.startswith(normalized_query) for value in normalized_title_values):
            score += 160.0

    for phrase in query_phrases:
        if phrase in normalized_title_values:
            score += 100.0
        if any(value.startswith(phrase) for value in normalized_title_values):
            score += 70.0
        if phrase == _normalized_alias_text(card.get("setName") or ""):
            score += 55.0
        if phrase == _normalized_alias_text(set_id_text):
            score += 50.0
        if phrase == _normalized_alias_text(card.get("setPtcgoCode") or ""):
            score += 50.0

    score += float(len(query_token_set & title_token_set)) * 16.0
    score += float(len(query_token_set & set_token_set)) * 12.0

    for clause in structured_filters["name"]:
        normalized_clause = _normalized_alias_text(clause)
        if not normalized_clause:
            continue
        if normalized_clause in normalized_title_values:
            score += 240.0
        elif any(value.startswith(normalized_clause) for value in normalized_title_values):
            score += 190.0
        elif set(tokenize(clause)).issubset(title_token_set):
            score += 120.0

    for clause in structured_filters["set"]:
        normalized_clause = _normalized_alias_text(clause)
        if not normalized_clause:
            continue
        set_values = tuple(
            normalized
            for normalized in (
                _normalized_alias_text(value)
                for value in [
                    str(card.get("setName") or ""),
                    set_id_text,
                    str(card.get("setPtcgoCode") or ""),
                ]
            )
            if normalized
        )
        if normalized_clause in set_values:
            score += 220.0
        elif any(value.startswith(normalized_clause) for value in set_values):
            score += 170.0
        elif set(tokenize(clause)).issubset(set_token_set):
            score += 110.0

    for clause in structured_filters["number"]:
        clause_number = canonicalize_collector_number(clause)
        if not clause_number or not card_number:
            continue
        if clause_number == card_number:
            number_score += 240.0
        elif card_number.startswith(f"{clause_number}/"):
            number_score += 190.0
        elif card_number.startswith(clause_number):
            number_score += 150.0

    if card_number:
        for token in tokens:
            normalized_token = canonicalize_collector_number(token)
            if not normalized_token:
                continue
            if normalized_token == card_number:
                number_score += 180.0
            elif card_number.startswith(f"{normalized_token}/"):
                number_score += 120.0
            elif card_number.startswith(normalized_token):
                number_score += 90.0
            elif normalized_token in card_number:
                number_score += 30.0

    # Down-weight number-only matches for cards that match none of the typed
    # name/set words (keeps the right Pokémon on top despite a mis-read number).
    score += number_score * number_weight

    if str(card.get("id") or "").lower().startswith("tcgp-") or str(card.get("sourceRecordID") or "").lower().startswith("tcgp-"):
        if "tcgp" not in query_token_set and "tcgp" not in normalized_query:
            score -= 60.0

    return score


def manual_search_rarity_labels(
    connection: sqlite3.Connection,
    rarity_clauses: tuple[str, ...],
    *,
    game: str,
) -> tuple[list[str], bool]:
    """(stored rarity labels in the bucket(s), whether NULL rarity matches) for
    one game — buckets are computed in Python over the small DISTINCT set."""
    rarity_rows = connection.execute(
        "SELECT DISTINCT rarity FROM cards WHERE +game = ?", (game,)
    ).fetchall()
    matching_labels: list[str] = []
    include_null = False
    for row in rarity_rows:
        raw_label = row["rarity"]
        probe = {"rarity": raw_label}
        if all(
            _manual_search_clause_matches_rarity(probe, clause, game=game)
            for clause in rarity_clauses
        ):
            if raw_label is None:
                include_null = True
            else:
                matching_labels.append(str(raw_label))
    return matching_labels, include_null


def _rarity_browse_duplicates(
    connection: sqlite3.Connection, rarity_sql: str, rarity_params: list[object], *, game: str
) -> tuple[dict[str, str], list[str]]:
    """(copy id -> Scrydex id, copies to leave out) for one rarity browse. A copy
    is left out when its Scrydex card is in the browse too; otherwise (the two
    catalogs label the rarity differently) the Scrydex card takes its place."""
    prefix = game_id_namespace_prefix(game) + TCGPLAYER_ONLY_ID_PREFIX
    # An id range, so only the game's TCGplayer-only rows are read.
    copy_ids = [
        str(row[0])
        for row in connection.execute(
            f"SELECT id FROM cards WHERE id >= ? AND id < ? AND {rarity_sql}",
            (prefix, prefix[:-1] + ".", *rarity_params),  # "." follows "-" in ASCII
        )
    ]
    canonical = canonical_ids(connection, copy_ids)
    in_browse: set[str] = set()
    for chunk in _chunked_sql_values(list(canonical.values()), size=500):
        placeholders = ",".join("?" for _ in chunk)
        in_browse.update(
            str(row[0])
            for row in connection.execute(
                f"SELECT id FROM cards WHERE id IN ({placeholders}) AND {rarity_sql}",
                (*chunk, *rarity_params),
            )
        )
    return canonical, [copy_id for copy_id, card_id in canonical.items() if card_id in in_browse]


def _manual_search_rarity_browse(
    connection: sqlite3.Connection,
    rarity_clauses: tuple[str, ...],
    *,
    game: str,
    limit: int,
    offset: int,
    collapse_duplicates: bool = True,
) -> list[dict[str, Any]]:
    """Rarity-only browse: a bare rarity query ("shiny", "rarity:sir") with no
    name terms lists all cards in the bucket. Buckets are computed in Python,
    so resolve the (small) DISTINCT rarity-label set first, then page a
    deterministic name/number/id ordering in SQL.

    Scoped in SQL rather than in Python (unlike `search_cards`, see there)
    because THIS path does its paging in SQL: filtering the page after LIMIT/
    OFFSET would hand back short pages and make the scroll skip rows.

    On `+game`: the unary plus suppresses index use for that term only. Without
    it SQLite prefers `idx_cards_game` — an equality constraint looks more
    selective than a range — and since every production row is 'pokemon' that
    index selects the entire table. Measured: the plan flips from
    `SEARCH … USING INDEX idx_cards_name_set_number` to
    `SEARCH … USING INDEX idx_cards_game`. `+game` keeps every existing plan
    byte-for-byte and applies the game as a row filter, which is all we want.
    """
    matching_labels, include_null = manual_search_rarity_labels(connection, rarity_clauses, game=game)
    if not matching_labels and not include_null:
        return []

    where_clauses: list[str] = []
    params: list[object] = []
    if matching_labels:
        placeholders = ",".join("?" for _ in matching_labels)
        where_clauses.append(f"rarity IN ({placeholders})")
        params.extend(matching_labels)
    if include_null:
        where_clauses.append("rarity IS NULL")
    rarity_sql = f"({' OR '.join(where_clauses)})"
    canonical: dict[str, str] = {}
    hidden: list[str] = []
    if collapse_duplicates:
        canonical, hidden = _rarity_browse_duplicates(connection, rarity_sql, params, game=game)
    # Hidden in SQL, before LIMIT/OFFSET, so pages have no gaps.
    hidden_sql = "AND id NOT IN (SELECT value FROM json_each(?)) " if hidden else ""
    id_rows = connection.execute(
        f"SELECT id FROM cards WHERE {rarity_sql} AND +game = ? {hidden_sql}"
        "ORDER BY name, number, id LIMIT ? OFFSET ?",
        (*params, game, *([json.dumps(hidden)] if hidden else []), limit, offset),
    ).fetchall()
    ordered_ids = [canonical.get(str(row["id"]), str(row["id"])) for row in id_rows]
    card_map = cards_by_ids(connection, ordered_ids)
    return [card_map[card_id] for card_id in ordered_ids if card_id in card_map]


def _manual_search_price_usd_by_card_id(
    connection: sqlite3.Connection,
    card_ids: list[str],
) -> dict[str, float]:
    """USD market price per card, for the desirability tie-break only. TRUSTED
    prices only: the TCGCSV main lane (sales-verified, already USD). The Scrydex
    fallback is deliberately excluded — its inflated JP raws would buy ranking
    (live example: fallback-priced JP Charizards at $4k outranking every
    verified EN printing). Cards without a verified price are absent (→ 0)."""
    normalized_ids = [card_id for card_id in card_ids if card_id]
    prices: dict[str, float] = {}
    if not normalized_ids or not _table_exists(connection, "card_price_snapshots"):
        return prices
    for chunk in _chunked_sql_values(normalized_ids):
        placeholders = ", ".join("?" for _ in chunk)
        rows = connection.execute(
            "SELECT card_id, main_raw_market_price "
            f"FROM card_price_snapshots WHERE card_id IN ({placeholders})",
            chunk,
        ).fetchall()
        for row in rows:
            main_price = row["main_raw_market_price"]
            if isinstance(main_price, (int, float)) and not isinstance(main_price, bool):
                prices[str(row["card_id"])] = float(main_price)
    return prices


# ---------------------------------------------------------------------------
# Typo tolerance: a bounded, zero-hit-only correction pass. The vocabulary is
# built lazily from catalog names/aliases and cached per process — tests swap
# databases within one process, hence the reset hook.
# ---------------------------------------------------------------------------

_MANUAL_SEARCH_VOCAB_CACHE: tuple[dict[str, int], dict[str, list[str]]] | None = None

# Structured clauses are precise intent — never second-guess their spelling.
_MANUAL_SEARCH_TYPO_STRUCTURED_GUARD = re.compile(r"\b(name|set|number|rarity)\s*:", re.IGNORECASE)


def reset_manual_search_vocabulary() -> None:
    global _MANUAL_SEARCH_VOCAB_CACHE
    _MANUAL_SEARCH_VOCAB_CACHE = None
    _MANUAL_SEARCH_KNOWN_WORDS_CACHE.clear()


def _manual_search_vocabulary(
    connection: sqlite3.Connection,
) -> tuple[dict[str, int], dict[str, list[str]]]:
    """(token → frequency, first-letter → tokens) over alphabetic name/alias
    word tokens of length ≥ 4. Frequency doubles as a popularity prior when
    several vocabulary tokens sit at the same edit distance."""
    global _MANUAL_SEARCH_VOCAB_CACHE
    if _MANUAL_SEARCH_VOCAB_CACHE is not None:
        return _MANUAL_SEARCH_VOCAB_CACHE

    frequencies: dict[str, int] = {}

    def ingest(text: object) -> None:
        for token in tokenize(str(text or "")):
            if len(token) >= 4 and token.isalpha():
                frequencies[token] = frequencies.get(token, 0) + 1

    for row in connection.execute("SELECT name FROM cards"):
        ingest(row["name"])
    if _table_exists(connection, "card_name_aliases"):
        for row in connection.execute("SELECT DISTINCT normalized_alias FROM card_name_aliases"):
            ingest(row["normalized_alias"])

    buckets: dict[str, list[str]] = {}
    for token in frequencies:
        buckets.setdefault(token[0], []).append(token)
    _MANUAL_SEARCH_VOCAB_CACHE = (frequencies, buckets)
    return _MANUAL_SEARCH_VOCAB_CACHE


def _bounded_edit_distance(a: str, b: str, cutoff: int) -> int | None:
    """Levenshtein distance, or None once it provably exceeds ``cutoff``."""
    if a == b:
        return 0
    if abs(len(a) - len(b)) > cutoff:
        return None
    previous = list(range(len(b) + 1))
    for i, ch_a in enumerate(a, start=1):
        current = [i]
        row_min = i
        for j, ch_b in enumerate(b, start=1):
            value = min(
                previous[j] + 1,
                current[j - 1] + 1,
                previous[j - 1] + (0 if ch_a == ch_b else 1),
            )
            current.append(value)
            if value < row_min:
                row_min = value
        if row_min > cutoff:
            return None
        previous = current
    return previous[-1] if previous[-1] <= cutoff else None


def _manual_search_best_vocab_match(
    token: str,
    frequencies: dict[str, int],
    buckets: dict[str, list[str]],
) -> str | None:
    # Distance 2 only for longer tokens — a 2-edit change to a 4-letter word is
    # usually a different word, not a typo.
    max_distance = 2 if len(token) >= 6 else 1
    best: tuple[int, int, str] | None = None
    for candidate in buckets.get(token[0], ()):  # first-letter + length prefilter
        if abs(len(candidate) - len(token)) > max_distance:
            continue
        distance = _bounded_edit_distance(token, candidate, max_distance)
        if distance is None or distance == 0:
            continue
        key = (distance, -frequencies[candidate], candidate)
        if best is None or key < best:
            best = key
    return best[2] if best is not None else None


def _manual_search_corrected_query(connection: sqlite3.Connection, query: str) -> str | None:
    """One corrected query string for a zero-hit free-text query, or None.
    Narrow by design: no structured clauses, no digit-bearing queries, and only
    alphabetic tokens of length ≥ 4 that are absent from the vocabulary."""
    raw_query = str(query or "")
    if _MANUAL_SEARCH_TYPO_STRUCTURED_GUARD.search(raw_query):
        return None
    _, search_text = _manual_search_parse_query(raw_query)
    tokens = tokenize(search_text)
    if not tokens or any(any(ch.isdigit() for ch in token) for token in tokens):
        return None
    correctable = [token for token in tokens if token.isalpha() and len(token) >= 4]
    if not correctable:
        return None

    frequencies, buckets = _manual_search_vocabulary(connection)
    if not frequencies:
        return None

    replacements: dict[str, str] = {}
    for token in correctable:
        if token in frequencies or token in replacements:
            continue
        suggestion = _manual_search_best_vocab_match(token, frequencies, buckets)
        if suggestion:
            replacements[token] = suggestion
    if not replacements:
        return None

    corrected = raw_query
    for token, suggestion in replacements.items():
        corrected = re.sub(rf"\b{re.escape(token)}\b", suggestion, corrected, flags=re.IGNORECASE)
    if _normalized_alias_text(corrected) == _normalized_alias_text(raw_query):
        return None
    return corrected


# ---------------------------------------------------------------------------
# Exact collector numbers: "charizard 4/102", "pikachu 025/165", "charizard
# 199". The printing whose number matches exactly ranks first, then the other
# printings of the name. Leading zeros never matter ("025/165" = "25/165").
# ---------------------------------------------------------------------------

_LEADING_ZEROS = re.compile(r"(?<!\d)0+(?=\d)")


def _collector_number_key(value: object) -> tuple[str, ...]:
    """Collector number as zero-stripped '/'-parts: "004/102" → ("4", "102")."""
    canonical = canonicalize_collector_number(str(value or ""))
    if not canonical:
        return tuple()
    return tuple(_LEADING_ZEROS.sub("", part) for part in canonical.split("/"))


def _manual_search_typed_number_keys(
    connection: sqlite3.Connection,
    search_text: str,
    structured_filters: dict[str, tuple[str, ...]],
) -> tuple[tuple[str, ...], ...]:
    """The collector numbers the user typed, as _collector_number_key tuples.
    A bare number ("199") is a 1-tuple and matches the left side of a card's
    number. A number that is part of a set name the query spells out ("base
    set 2", "151") is the set, not a collector number."""
    keys: list[tuple[str, ...]] = []

    def add(value: str) -> None:
        key = _collector_number_key(value)
        if key and any(ch.isdigit() for ch in key[0]) and key not in keys:
            keys.append(key)

    for clause in structured_filters.get("number", ()):
        add(clause)
    text = str(search_text or "")
    for match in _MANUAL_SEARCH_EXACT_NUMBER_PATTERN.finditer(text):
        add(match.group(1))
    remainder = _MANUAL_SEARCH_EXACT_NUMBER_PATTERN.sub(" ", text)
    bare = [
        token
        for token in (part.strip("#").lower() for part in remainder.split())
        if token and any(ch.isdigit() for ch in token) and re.fullmatch(r"[a-z0-9-]+", token)
    ]
    if bare:
        query_words = f" {' '.join(tokenize(_manual_search_fold(text)))} "
        set_phrases = [
            normalized
            for normalized, _ in _manual_search_set_names(connection)
            if any(ch.isdigit() for ch in normalized) and f" {normalized} " in query_words
        ]
        for token in bare:
            if any(f" {token} " in f" {phrase} " for phrase in set_phrases):
                continue
            add(token)
    return tuple(keys)


def _manual_search_number_key_matches(
    card_number: object, typed_keys: tuple[tuple[str, ...], ...]
) -> bool:
    card_key = _collector_number_key(card_number)
    if not card_key:
        return False
    for typed in typed_keys:
        if len(typed) > 1:
            if card_key == typed:
                return True
        elif card_key[0] == typed[0]:
            return True
    return False


def _manual_search_candidate_rows_for_name_numbers(
    connection: sqlite3.Connection,
    meaningful_tokens: tuple[str, ...],
    typed_keys: tuple[tuple[str, ...], ...],
) -> list[tuple[str, float, str]]:
    """Cards whose name starts with the first typed name word AND whose number
    is a typed number — a common name has more printings than the per-phrase
    retrieval cap, so the exact printing must be fetched directly. One indexed
    alias range joined to cards by primary key; the number test is in Python
    (zero-padding varies by set)."""
    name_token = next((token for token in meaningful_tokens if len(token) >= 3), None)
    if not typed_keys or name_token is None:
        return []
    rows = connection.execute(
        "SELECT DISTINCT a.card_id AS id, c.number AS number "
        "FROM card_name_aliases a JOIN cards c ON c.id = a.card_id "
        "WHERE a.normalized_alias >= ? AND a.normalized_alias < ? LIMIT 5000",
        _manual_search_prefix_bounds(name_token),
    ).fetchall()
    return [
        (str(row["id"]), 600.0, name_token)
        for row in rows
        if row["id"] and _manual_search_number_key_matches(row["number"], typed_keys)
    ]


# ---------------------------------------------------------------------------
# Query rewrite before search: a plural last word ("dark charizards") reads
# singular, and a misspelled name word ("umbroen vmax") reads as the closest
# catalog name word. Both fire ONLY for a word that starts no word anywhere in
# the catalog, so a query that already matches is never touched.
# ---------------------------------------------------------------------------

# (cache stamp, sorted words) per database. Words = every word of every card
# name / alias / set name / artist / rarity / set code, plus each
# punctuation-joined chunk as typed ("rockets", "hooh", "farfetchd").
_MANUAL_SEARCH_KNOWN_WORDS_CACHE: dict[str, tuple[int, tuple[str, ...]]] = {}

# Query words that are never card names but are not typos either.
_MANUAL_SEARCH_NON_NAME_WORDS = frozenset(
    "japanese english korean chinese french german italian spanish portuguese "
    "holo holofoil reverse foil graded grade mint psa cgc bgs cheap cheapest expensive "
    "price prices priced value sealed promo promos vintage modern raw slab slabs".split()
)


def _manual_search_known_words(connection: sqlite3.Connection) -> tuple[str, ...]:
    database_file = ""
    for row in connection.execute("PRAGMA database_list"):
        if row[1] == "main":
            database_file = str(row[2] or "")
    cache_key = database_file or f"memory:{id(connection)}"
    stamp = int(connection.execute("SELECT MAX(rowid) FROM cards").fetchone()[0] or 0)
    cached = _MANUAL_SEARCH_KNOWN_WORDS_CACHE.get(cache_key)
    if cached is not None and cached[0] == stamp:
        return cached[1]
    words: set[str] = set(_MANUAL_SEARCH_NON_NAME_WORDS)

    def ingest(text: object) -> None:
        folded = _manual_search_fold(str(text or ""))
        for chunk in folded.split():
            pieces = tokenize(chunk)
            words.update(pieces)
            if len(pieces) > 1:
                words.add("".join(pieces))

    for row in connection.execute(
        "SELECT DISTINCT name, set_name, set_id, set_ptcgo_code, rarity FROM cards"
    ):
        for value in row:
            ingest(value)
    if _table_exists(connection, "card_name_aliases"):
        for row in connection.execute("SELECT DISTINCT normalized_alias FROM card_name_aliases"):
            ingest(row[0])
    if _table_exists(connection, "card_artist_aliases"):
        for row in connection.execute("SELECT DISTINCT normalized_token FROM card_artist_aliases"):
            ingest(row[0])
    _MANUAL_SEARCH_KNOWN_WORDS_CACHE[cache_key] = (stamp, tuple(sorted(words)))
    return _MANUAL_SEARCH_KNOWN_WORDS_CACHE[cache_key][1]


def _manual_search_word_is_known(token: str, known_words: tuple[str, ...]) -> bool:
    """True when `token` starts some catalog word (the search's own match rule)."""
    index = bisect.bisect_left(known_words, token)
    return index < len(known_words) and known_words[index].startswith(token)


def _manual_search_singular(word: str) -> str | None:
    """'charizards' -> 'charizard', 'boxes' -> 'box'; None without a plural ending.
    (Mirrors mcp_server.assistant.search_rules._singular.)"""
    if len(word) > 4 and word.endswith("es") and word[-3] in "sxz":
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return None


def manual_search_rewritten_query(
    connection: sqlite3.Connection, query: str
) -> tuple[str, bool] | None:
    """(rewritten query, whether a typo was corrected), or None when the query
    stands as typed. Free text only: structured clauses are precise intent."""
    raw_query = str(query or "")
    if _MANUAL_SEARCH_TYPO_STRUCTURED_GUARD.search(raw_query):
        return None
    _, search_text = _manual_search_parse_query(raw_query)
    tokens = [
        token
        for token in _manual_search_meaningful_text_tokens(search_text)
        if token.isascii() and token.isalpha()
    ]
    if not tokens:
        return None
    known_words = _manual_search_known_words(connection)
    if not known_words:
        return None
    replacements: dict[str, str] = {}
    typo = False
    # Same line as the zero-hit corrector: a typed number is precise intent,
    # so a query carrying one is never spell-corrected.
    has_digits = any(ch.isdigit() for ch in search_text)
    last = tokens[-1]
    if not _manual_search_word_is_known(last, known_words):
        singular = _manual_search_singular(last)
        if singular and _manual_search_word_is_known(singular, known_words):
            replacements[last] = singular
    for token in tokens:
        if has_digits or token in replacements or len(token) < 5:
            continue
        if _manual_search_word_is_known(token, known_words):
            continue
        frequencies, buckets = _manual_search_vocabulary(connection)
        suggestion = _manual_search_best_vocab_match(token, frequencies, buckets)
        if suggestion:
            replacements[token] = suggestion
            typo = True
    if not replacements:
        return None
    # Keep the user's own text (casing, accents) unless a word only exists in
    # its folded form ("pokémons").
    rewritten = raw_query
    if not all(re.search(rf"\b{re.escape(token)}\b", raw_query, re.IGNORECASE) for token in replacements):
        rewritten = _manual_search_fold(raw_query)
    def cased(replacement: str) -> Callable[[re.Match[str]], str]:
        def apply(match: re.Match[str]) -> str:
            typed = match.group(0)
            if typed.isupper() and len(typed) > 1:
                return replacement.upper()
            return replacement.capitalize() if typed[:1].isupper() else replacement

        return apply

    for token, replacement in replacements.items():
        rewritten = re.sub(rf"\b{re.escape(token)}\b", cased(replacement), rewritten, flags=re.IGNORECASE)
    return rewritten, typo


class ManualSearchResults(list):
    """Card-dict list annotated with the typo correction that produced it."""

    corrected_query: str | None = None


def search_cards(
    connection: sqlite3.Connection,
    query: str,
    limit: int = 20,
    *,
    game: str,
    offset: int = 0,
    pool_ceiling: int | None = None,
    rarity_bucket_filter: str | None = None,
    full_pool: bool = False,
    collapse_duplicates: bool = True,
) -> list[dict[str, Any]]:
    """Manual catalog search, scoped to ONE game.

    `game` is REQUIRED and deliberately has no default. This function is the
    single place a cross-game catalog leak can happen — every text search in the
    product funnels through here, including the scanner's OCR fallback — and a
    default would make the leak the thing you get by forgetting. The request's
    game is decided by the outermost caller (the HTTP boundary, which is where
    "absent means Pokémon" lives) and threaded down; nothing in here guesses.

    `offset`/`pool_ceiling` power the paginated catalog-search endpoint: pass a
    `pool_ceiling` and the query gathers a large, STABLE candidate pool (the same
    for every page) so `[offset:offset+limit]` slices are consistent as the user
    scrolls. Callers that only want the top-N (matcher shortlist, portfolio
    import, `search_cards_local`) omit both and keep the cheap small pool.

    `rarity_bucket_filter` applies a structured rarity filter regardless of the
    query text (the `rarityBucket` query param on the search endpoint).

    `full_pool` (filtered search, search_price_index) returns EVERY scored card
    in relevance order, lite-hydrated (no source payload), ignoring
    limit/offset — the caller filters/sorts the bounded pool, pages it, and
    hydrates only the page. Name-less queries return [] in this mode (the
    filtered path browses those itself).

    `collapse_duplicates=False` keeps both rows of a card listed twice
    (duplicate_cards.py), for a caller that filters first and collapses itself.

    A free-text query whose retrieval finds ZERO candidates gets one bounded
    typo-correction retry; when it fires the returned list is a
    ManualSearchResults carrying ``corrected_query``.
    """
    game = normalize_game(game)
    rewrite = manual_search_rewritten_query(connection, query)
    if rewrite is not None:
        # A plural / misspelled word that starts no catalog word: search the
        # fixed text. Falls through to the query as typed when that finds nothing.
        rewritten, typo_corrected = rewrite
        rewritten_results, _ = _search_cards_attempt(
            connection,
            rewritten,
            limit,
            game=game,
            offset=offset,
            pool_ceiling=pool_ceiling,
            rarity_bucket_filter=rarity_bucket_filter,
            full_pool=full_pool,
            collapse_duplicates=collapse_duplicates,
        )
        if rewritten_results:
            if not typo_corrected:
                return rewritten_results
            annotated = ManualSearchResults(rewritten_results)
            annotated.corrected_query = rewritten
            return annotated
    results, correctable_miss = _search_cards_attempt(
        connection,
        query,
        limit,
        game=game,
        offset=offset,
        pool_ceiling=pool_ceiling,
        rarity_bucket_filter=rarity_bucket_filter,
        full_pool=full_pool,
        collapse_duplicates=collapse_duplicates,
    )
    if not results and _manual_search_rarity_alias_is_a_name(connection, query, game=game, offset=offset):
        # "sir hiss" is Lorcana's Sir Hiss, not the SIR bucket filtering
        # "hiss": when reading a word as a rarity leaves nothing, read it as
        # part of the name instead.
        literal_results, _ = _search_cards_attempt(
            connection,
            query,
            limit,
            game=game,
            offset=offset,
            pool_ceiling=pool_ceiling,
            rarity_bucket_filter=rarity_bucket_filter,
            full_pool=full_pool,
            collapse_duplicates=collapse_duplicates,
            rarity_aliases=False,
        )
        if literal_results:
            return literal_results
    if not correctable_miss:
        return results
    corrected = _manual_search_corrected_query(connection, query)
    if not corrected:
        return results
    corrected_results, _ = _search_cards_attempt(
        connection,
        corrected,
        limit,
        game=game,
        offset=offset,
        pool_ceiling=pool_ceiling,
        rarity_bucket_filter=rarity_bucket_filter,
        full_pool=full_pool,
        collapse_duplicates=collapse_duplicates,
    )
    annotated = ManualSearchResults(corrected_results)
    annotated.corrected_query = corrected
    return annotated


def _manual_search_rarity_alias_is_a_name(
    connection: sqlite3.Connection, query: str, *, game: str, offset: int
) -> bool:
    """True when free-text words were read as a rarity filter, name words remain
    alongside them, and that reading finds nothing on ANY page (checked at
    offset 0 so page 2 of a literal search never mixes with page 1 of the
    rarity reading)."""
    structured, search_text = _manual_search_parse_query(query)
    literal_structured, _ = _manual_search_parse_query(query, rarity_aliases=False)
    if len(structured.get("rarity", ())) == len(literal_structured.get("rarity", ())):
        return False  # no free-text alias was extracted
    if not _normalized_alias_text(search_text):
        return False  # a bare "sir" is a rarity browse
    if offset > 0:
        first, _ = _search_cards_attempt(connection, query, 1, game=game, offset=0)
        return not first
    return True


def _search_cards_attempt(
    connection: sqlite3.Connection,
    query: str,
    limit: int = 20,
    *,
    game: str,
    offset: int = 0,
    pool_ceiling: int | None = None,
    rarity_bucket_filter: str | None = None,
    full_pool: bool = False,
    rarity_aliases: bool = True,
    collapse_duplicates: bool = True,
) -> tuple[list[dict[str, Any]], bool]:
    """One retrieval+scoring pass, scoped to `game` (required — see search_cards).
    Second element: True only when retrieval ran and produced zero candidates —
    the only state the typo fallback may act on."""
    structured_filters, search_text = _manual_search_parse_query(query, rarity_aliases=rarity_aliases)
    if rarity_bucket_filter:
        normalized_bucket = str(rarity_bucket_filter).strip().lower()
        if normalized_bucket:
            structured_filters = dict(structured_filters)
            structured_filters["rarity"] = tuple(structured_filters.get("rarity", ())) + (normalized_bucket,)
    normalized_query = _normalized_alias_text(search_text)
    if not normalized_query:
        # No name terms left: a rarity filter alone becomes a bucket browse.
        if structured_filters.get("rarity") and not full_pool:
            return (
                _manual_search_rarity_browse(
                    connection,
                    tuple(structured_filters["rarity"]),
                    game=game,
                    limit=_normalized_manual_search_limit(limit),
                    offset=max(0, int(offset or 0)),
                    collapse_duplicates=collapse_duplicates,
                ),
                False,
            )
        return [], False

    tokens = tokenize(search_text)
    # Word (non-number) tokens the user typed — used to down-weight cards that
    # match only on collector number when a name/set word was clearly typed.
    # Stop-words ("card", "set", "the") are not words a card has to cover.
    name_query_tokens = {token for token in tokens if not any(ch.isdigit() for ch in token)}
    name_query_tokens = {
        token for token in name_query_tokens if token not in MANUAL_SEARCH_STOP_WORDS
    } or name_query_tokens
    requested_limit = _normalized_manual_search_limit(limit)
    offset = max(0, int(offset or 0))
    query_phrases = _manual_search_query_phrases(tokens)
    explicit_number_forms = _manual_search_exact_number_forms_from_query(search_text, structured_filters)
    typed_number_keys = _manual_search_typed_number_keys(connection, search_text, structured_filters)
    meaningful_tokens = _manual_search_meaningful_text_tokens(search_text)
    candidate_scores: dict[str, float] = {}
    candidate_order: list[str] = []
    seen_candidates: set[str] = set()
    # Which of the user's typed word tokens each candidate was retrieved by. The
    # pool gets truncated before any card row is loaded, so this is the only
    # relevance signal available at truncation time — without it the cut falls
    # through to card_id and drops real matches alphabetically.
    candidate_token_hits: dict[str, set[str]] = {}

    def add_candidate(card_id: str, score: float, matched_tokens: Iterable[str] = ()) -> None:
        normalized_card_id = str(card_id or "").strip()
        if not normalized_card_id:
            return
        if normalized_card_id not in seen_candidates:
            seen_candidates.add(normalized_card_id)
            candidate_order.append(normalized_card_id)
        candidate_scores[normalized_card_id] = max(candidate_scores.get(normalized_card_id, 0.0), float(score))
        hits = {token for token in matched_tokens if token in name_query_tokens}
        if hits:
            candidate_token_hits.setdefault(normalized_card_id, set()).update(hits)

    # Non-paginating callers (pool_ceiling=None) keep the original small pool.
    # The paginated endpoint passes a ceiling so the whole candidate set (up to
    # the ceiling) is gathered — the same set on every page, which is what makes
    # offset slicing stable.
    if pool_ceiling is None:
        per_phrase_limit = max(8, min(100, requested_limit * 3))
    else:
        per_phrase_limit = max(requested_limit, min(int(pool_ceiling), _MANUAL_SEARCH_POOL_CEILING))
    for card_id, score in _manual_search_candidate_rows_for_exact_numbers(
        connection,
        explicit_number_forms,
        limit=per_phrase_limit,
    ):
        add_candidate(card_id, score)

    for card_id, score, name_token in _manual_search_candidate_rows_for_name_numbers(
        connection, meaningful_tokens, typed_number_keys
    ):
        add_candidate(card_id, score, (name_token,))

    for phrase in query_phrases:
        if phrase in MANUAL_SEARCH_STOP_WORDS and len(tokens) > 1:
            # A lone "with"/"the" retrieves only noise; it still rides along in
            # the multi-word phrases above it.
            continue
        phrase_tokens = tokenize(phrase)
        for card_id, score in _manual_search_candidate_rows_for_phrase(
            connection,
            phrase,
            limit=per_phrase_limit,
            game=game,
        ):
            add_candidate(card_id, score, phrase_tokens)
        # Illustrator match (e.g. "sugimori" → Ken Sugimori's cards). Scored below
        # name/set so artist-only hits rank under genuine name matches.
        for card_id, score in _manual_search_candidate_rows_for_artist(
            connection,
            phrase,
            limit=per_phrase_limit,
        ):
            add_candidate(card_id, score, phrase_tokens)

    for card_id, score, hit_tokens in _manual_search_candidate_rows_for_set_names(
        connection,
        tokens,
        limit=per_phrase_limit,
    ):
        add_candidate(card_id, score, hit_tokens)

    # Name + set/code intersection (e.g. "pikachu sun moon promos", "pikachu
    # sm-p"). Pulls in prints that the per-phrase retrieval misses because a
    # common name has more prints than the per-phrase cap.
    for card_id, score in _manual_search_candidate_rows_for_name_qualifiers(
        connection,
        tokens,
        search_text,
        limit=per_phrase_limit,
        game=game,
    ):
        add_candidate(card_id, score)

    if not candidate_order:
        return [], True

    # Bound the total distinct candidates before cards_by_ids (several phrases ×
    # several helpers accumulate well past the ceiling on a broad query). Rank by
    # how many of the user's typed words each candidate was retrieved by FIRST:
    # retrieval tiers are coarse, so a broad query leaves hundreds of cards tied
    # on score alone and an id tie-break then drops real matches alphabetically —
    # "Team Rocket's Nidoking ex" fell at rank 959 of 1651 cards tied at 450 and
    # never reached the scorer at all. Score and id still break remaining ties,
    # which keeps offset pagination stable across page requests.
    if len(candidate_order) > _MANUAL_SEARCH_POOL_CEILING:
        candidate_order = sorted(
            candidate_order,
            key=lambda card_id: (
                -len(candidate_token_hits.get(card_id, ())),
                -candidate_scores.get(card_id, 0.0),
                card_id,
            ),
        )[:_MANUAL_SEARCH_POOL_CEILING]

    # LITE hydration for scoring: the scorer reads names/aliases/set/number,
    # never the Scrydex payload blob, and parsing ~500 of those blobs was half
    # the search's server time. The returned page is re-hydrated in full below.
    candidate_map = cards_by_ids(connection, candidate_order, include_source_payload=False)
    scored_cards: list[tuple[float, dict[str, Any]]] = []
    full_match_by_id: dict[str, bool] = {}
    # The printing whose collector number IS the typed one leads its name's
    # other printings ("charizard 4/102" → Base Charizard first).
    number_match_by_id: dict[str, bool] = {}
    for card_id in candidate_order:
        card = candidate_map.get(card_id)
        if card is None:
            continue
        # The game gate, and the reason it is HERE rather than in the retrieval
        # SQL above. Retrieval fans out across a dozen statements, several of
        # which read `card_name_aliases` / `card_artist_aliases` — tables with no
        # game column, so scoping them means joining `cards` into the hot path.
        # Both that join and a plain `AND game = ?` flip SQLite off the name/set/
        # number indexes onto `idx_cards_game` (an equality term reads as more
        # selective than a range), and because every production row is 'pokemon'
        # that index selects the whole table: every keystroke becomes a full
        # catalog scan. Measured, not assumed — see the plan assertions in
        # backend/tests/test_multi_game_catalog_scoping.py.
        #
        # Filtering at the one point card rows actually materialize is airtight
        # anyway: `candidate_map` is the only way a row reaches a caller. The
        # cost is that a foreign-game card can occupy a candidate-pool slot
        # before being dropped, which trims recall slightly on a shared catalog
        # — a ranking nuance, never a wrong-game result.
        if card.get("game") != game:
            continue
        # Sealed product has its own search (sealed_products.search_sealed_products);
        # card search, and the scanner's text fallback through it, never returns it.
        if card.get("supertype") == SEALED_SUPERTYPE:
            continue
        if not _manual_search_card_matches_structured_filters(card, structured_filters, game=game):
            continue
        # Word-start gate: a card that matches none of the typed words at a
        # word start was pulled in by a substring ("Fluffy" for "luffy"), a
        # stop-word, or a shared collector number alone — never a result when
        # the user typed a name. Cards matching every word rank first.
        full_match = True
        if meaningful_tokens:
            token_hits = manual_search_card_token_hits(card, meaningful_tokens)
            if not token_hits:
                continue
            full_match = len(token_hits) == len(meaningful_tokens)
        search_score = _manual_search_score(
            card,
            search_text,
            tokens,
            structured_filters,
            explicit_number_forms=explicit_number_forms,
        )
        retrieval_score = candidate_scores.get(card_id, 0.0)
        coverage_score = 0.0
        # If the user typed a name/set word but this card matches none of them,
        # it was pulled in only by a shared collector number — down-weight its
        # retrieval boost too so the real name match isn't buried (e.g. a
        # mis-read "Cinccino 026/049" must still rank Cinccino above Kirlia).
        if name_query_tokens:
            card_word_tokens = set(
                tokenize(
                    " ".join(
                        list(_candidate_title_values(card))
                        + [
                            str(card.get("setName") or ""),
                            # Bare: a namespaced "gundam~GD01" would tokenize to
                            # include "gundam", so the query "gundam" would count
                            # as covered by every card in the game and skip the
                            # number-only ×0.2 penalty on all of them.
                            bare_catalog_id(card.get("setID")),
                            str(card.get("setPtcgoCode") or ""),
                            # Include the illustrator so a card legitimately matched
                            # by its artist isn't treated as a number-only hit and
                            # ×0.2-penalized (it still ranks below name matches via
                            # its lower retrieval/search score).
                            str(card.get("artist") or ""),
                        ]
                    )
                )
            )
            if not (name_query_tokens & card_word_tokens):
                retrieval_score *= 0.2
            # How much of what the user typed this card actually accounts for.
            # Retrieval tiers are per-phrase, so a card matching one word of the
            # query scores identically to one matching every word, and the sort
            # then falls through to the alphabetical tie-break in scored_cards —
            # which is why "Team Rocket's Nidoking ex" returned Ampharos, Arbok,
            # Archer and never reached N. Weighted below the exact-alias tier
            # (500) so a whole-name hit still outranks a broader partial match.
            coverage_score = (
                len(name_query_tokens & card_word_tokens) / len(name_query_tokens)
            ) * _MANUAL_SEARCH_COVERAGE_WEIGHT
        final_score = retrieval_score + search_score + coverage_score
        if final_score <= 0:
            continue
        full_match_by_id[card_id] = full_match
        if typed_number_keys:
            number_match_by_id[card_id] = _manual_search_number_key_matches(
                card.get("number"), typed_number_keys
            )
        scored_cards.append((final_score, card))

    # Desirability tie-break: within an IDENTICAL final score, pricier cards
    # surface first (every "Charizard" ties on text score; the alphabetical
    # fallback buried the iconic prints). Price is a pure tie-break — never
    # added to the score — so relative order across different scores is fixed.
    price_usd_by_id = _manual_search_price_usd_by_card_id(
        connection, [str(card.get("id") or "") for _, card in scored_cards]
    )
    scored_cards.sort(
        key=lambda item: (
            not full_match_by_id.get(str(item[1].get("id") or ""), True),
            not number_match_by_id.get(str(item[1].get("id") or ""), True),
            -item[0],
            -price_usd_by_id.get(str(item[1].get("id") or ""), 0.0),
            str(item[1]["name"]),
            str(item[1]["number"]),
        )
    )
    ranked = [card for _, card in scored_cards]
    if collapse_duplicates:
        # Before slicing, so offset pages stay stable.
        ranked = collapse_duplicate_cards(
            connection, ranked, lambda ids: cards_by_ids(connection, ids, include_source_payload=False)
        )
    if full_pool:
        return ranked, False
    page = ranked[offset : offset + requested_limit]
    full_map = cards_by_ids(connection, [str(card.get("id") or "") for card in page])
    # Keep the aliases collapse_duplicate_cards added.
    return [
        {**full_map.get(str(card.get("id") or ""), card), "titleAliases": card.get("titleAliases") or []}
        for card in page
    ], False


def search_cards_local(
    connection: sqlite3.Connection, query: str, limit: int = 20, *, game: str
) -> list[dict[str, Any]]:
    return search_cards(connection, query, limit=limit, game=game)


# A whole set in one call (the set page grid); the biggest sets are ~400 cards.
EXPANSION_CARDS_MAX_LIMIT = 1000

_COLLECTOR_NUMBER_DIGITS = re.compile(r"\d+")


def collector_number_sort_key(number: object) -> tuple[Any, ...]:
    """Numeric-aware collector-number order: 2 < 10 < 100, and secret rares
    (201/197) after the main set. Plain numbers first, then prefixed subsets
    (TG01, GG01, SV001) grouped by prefix; no digits at all sorts last.
    Keyed on the LAST digit run before any "/" so "OP01-001" sorts by 001."""
    text = str(number or "").strip()
    head = text.split("/", 1)[0].strip()
    runs = list(_COLLECTOR_NUMBER_DIGITS.finditer(head))
    if not runs:
        return (2, "", 0, text.lower())
    last = runs[-1]
    prefix = (head[: last.start()]).lower()
    return (0 if not prefix else 1, prefix, int(last.group()), text.lower())


def expansion_card_counts(connection: sqlite3.Connection, *, game: str) -> dict[str, int]:
    """`{set_id: card rows}` for one game: the same rows `get_cards_by_expansion`
    serves, secret rares included (they are ordinary rows of the set)."""
    rows = connection.execute(
        "SELECT set_id, COUNT(*) FROM cards "
        "WHERE set_id IS NOT NULL AND set_id != '' AND game = ? GROUP BY set_id",
        (normalize_game(game),),
    ).fetchall()
    return {str(row[0]): int(row[1]) for row in rows}


def get_cards_by_expansion(
    connection: sqlite3.Connection,
    set_id: str,
    *,
    game: str,
    query: str = "",
    limit: int = 50,
) -> list[dict[str, Any]]:
    """Cards in one expansion, scoped to one game.

    `set_id` alone is NOT a safe key. It is provider-assigned per game, so
    nothing stops One Piece's "OP01" from colliding with a Pokémon set code —
    and this reads straight out of the shared `cards` table. `game` is required
    for the same reason it is on `search_cards`: the caller knows, this does not.

    See `_manual_search_rarity_browse` for why the predicate is `+game`.
    """
    game = normalize_game(game)
    normalized_set_id = str(set_id or "").strip()
    if not normalized_set_id:
        return []
    clamped_limit = max(1, min(limit, EXPANSION_CARDS_MAX_LIMIT))
    normalized_query = str(query or "").strip()

    if not normalized_query:
        # Whole set fetched, then sorted in Python: SQL's text ORDER BY puts
        # "10" before "2". A set is a few hundred rows at most.
        rows = connection.execute(
            "SELECT * FROM cards WHERE set_id = ? AND +game = ?",
            (normalized_set_id, game),
        ).fetchall()
        rows = sorted(rows, key=lambda row: collector_number_sort_key(row["number"]))[:clamped_limit]
        return [r for r in (_card_row_to_dict(row) for row in rows) if r is not None]

    clean = normalized_query.lstrip("#").strip()
    if not clean:
        return []

    number_patterns: list[str] = [clean]
    if clean.isdigit():
        for width in (2, 3):
            padded = clean.zfill(width)
            if padded not in number_patterns:
                number_patterns.append(padded)

    or_parts: list[str] = ["LOWER(name) LIKE ?"]
    params: list[str] = [f"%{clean.lower()}%"]
    for pattern in number_patterns:
        or_parts.append("number = ?")
        params.append(pattern)
        or_parts.append("number LIKE ?")
        params.append(f"{pattern}/%")

    sql = f"""
        SELECT * FROM cards
        WHERE set_id = ?
          AND +game = ?
          AND ({" OR ".join(or_parts)})
    """
    rows = connection.execute(sql, (normalized_set_id, game, *params)).fetchall()
    name_prefix = clean.lower()
    rows = sorted(
        rows,
        key=lambda row: (
            0 if str(row["name"] or "").lower().startswith(name_prefix) else 1,
            collector_number_sort_key(row["number"]),
        ),
    )[:clamped_limit]
    return [r for r in (_card_row_to_dict(row) for row in rows) if r is not None]


def list_local_expansions(
    connection: sqlite3.Connection, *, game: str | None = None
) -> list[dict[str, Any]]:
    normalized_game = normalize_game(game)
    persisted = list_persisted_expansions(connection, game=normalized_game)
    if persisted:
        return persisted
    # `+game` (not `game`) for the same reason as the card queries: it keeps the
    # existing plan and applies the game as a row filter. That matters more here
    # than elsewhere because the bare set_name/set_series/set_release_date
    # columns come from an ARBITRARY row of each GROUP BY set_id group, so a plan
    # flip could silently reorder or re-pick Pokémon's fallback list.
    rows = connection.execute(
        """
        SELECT set_id, set_name, set_series, set_release_date, language
        FROM cards
        WHERE set_id IS NOT NULL AND set_id != '' AND +game = ?
        GROUP BY set_id
        ORDER BY set_release_date DESC
        """,
        (normalized_game,),
    ).fetchall()
    return [
        {
            "id": row["set_id"],
            "name": row["set_name"],
            "series": row["set_series"],
            "code": None,
            "language": row["language"],
            "releaseDate": row["set_release_date"],
            "imageUrl": None,
        }
        for row in rows
    ]


def list_persisted_expansions(
    connection: sqlite3.Connection, *, game: str | None = None
) -> list[dict[str, Any]]:
    """The set browser's list for ONE game. Absent means Pokémon, as everywhere.

    On `+game` and on the missing index: this is the query the shipped Pokémon
    set browser runs, and its output must stay byte-identical. Measured on a
    449-row table, adding `idx_expansions_game` flips the plan from
    `SCAN … USING INDEX idx_expansions_release_date` + a temp b-tree for the LAST
    ORDER BY term to `SEARCH … USING INDEX idx_expansions_game` + a temp b-tree
    for the WHOLE ORDER BY — a different sort, so rows tied on
    (release_date, name) could come back in a different order. There is nothing
    to win either way: `game` has five values over a few hundred rows and the
    listing sorts the whole result regardless. So: no index, and `+game` so that
    adding one later cannot silently move Pokémon's rows.
    """
    rows = connection.execute(
        """
        SELECT id, name, series, code, language, release_date, logo_url, symbol_url, image_url
        FROM expansions
        WHERE +game = ?
        ORDER BY release_date DESC NULLS LAST, name ASC
        """,
        (normalize_game(game),),
    ).fetchall()
    return [
        {
            "id": row["id"],
            "name": row["name"],
            "series": row["series"],
            "code": row["code"],
            # The set browser tabs English/Japanese within a game, so the row has
            # to say which it is. Pokémon is the only game that carries both.
            "language": row["language"],
            "releaseDate": row["release_date"],
            "imageUrl": row["logo_url"] or row["image_url"] or row["symbol_url"],
        }
        for row in rows
    ]


def expansion_count(connection: sqlite3.Connection, *, game: str | None = None) -> int:
    """How many sets are stored FOR ONE GAME.

    Per game, not global: the count gates the first-run sync, and a global count
    is non-zero the moment Pokémon syncs — which is why `?game=onepiece` against
    a populated Pokémon table never synced and returned a pure-Pokémon list.
    """
    # Synthetic TCGplayer group sets (tcgplayer_only_catalog.py) are not Scrydex
    # sets and must not satisfy the first-run gate.
    row = connection.execute(
        "SELECT COUNT(*) AS count FROM expansions WHERE +game = ? "
        "AND IFNULL(source_provider, '') != ?",
        (normalize_game(game), TCGPLAYER_ONLY_SOURCE_PROVIDER),
    ).fetchone()
    return int(row["count"]) if row else 0


def upsert_expansion(
    connection: sqlite3.Connection,
    *,
    expansion_id: str,
    name: str,
    series: str | None = None,
    code: str | None = None,
    language: str | None = None,
    release_date: str | None = None,
    logo_url: str | None = None,
    symbol_url: str | None = None,
    image_url: str | None = None,
    source_provider: str | None = None,
    source_payload: dict[str, Any] | None = None,
    imported_at: str | None = None,
    game: str | None = None,
) -> None:
    normalized_id = str(expansion_id or "").strip()
    if not normalized_id:
        raise ValueError("expansion_id is required")
    timestamp = imported_at or utc_now()
    payload_json = json.dumps(source_payload or {}, ensure_ascii=False)
    # The sync that wrote the row is the authority on which game it is, so a
    # re-sync repairs a mis-stamped row the same way it repairs a renamed set.
    connection.execute(
        """
        INSERT INTO expansions (
            id, game, name, series, code, language, release_date,
            logo_url, symbol_url, image_url,
            source_provider, source_payload_json, created_at, updated_at
        ) VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
            game=excluded.game,
            name=excluded.name,
            series=excluded.series,
            code=excluded.code,
            language=excluded.language,
            release_date=excluded.release_date,
            logo_url=excluded.logo_url,
            symbol_url=excluded.symbol_url,
            image_url=excluded.image_url,
            source_provider=excluded.source_provider,
            source_payload_json=excluded.source_payload_json,
            updated_at=excluded.updated_at
        """,
        (
            normalized_id,
            normalize_game(game),
            str(name or "").strip(),
            series,
            code,
            language,
            release_date,
            logo_url,
            symbol_url,
            image_url,
            source_provider,
            payload_json,
            timestamp,
            timestamp,
        ),
    )


def upsert_price_snapshot(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    provider: str,
    display_currency_code: str | None = None,
    raw_contexts: dict[str, Any] | None = None,
    graded_contexts: dict[str, Any] | None = None,
    default_raw_variant: str | None = None,
    default_raw_condition: str | None = None,
    default_raw_low_price: float | None = None,
    default_raw_market_price: float | None = None,
    default_raw_mid_price: float | None = None,
    default_raw_high_price: float | None = None,
    default_raw_direct_low_price: float | None = None,
    default_raw_trend_price: float | None = None,
    source_url: str | None = None,
    source_updated_at: str | None = None,
    payload: dict[str, Any] | None = None,
    pricing_mode: str | None = None,
    currency_code: str | None = None,
    grader: str | None = None,
    grade: str | None = None,
    variant: str | None = None,
    low_price: float | None = None,
    market_price: float | None = None,
    mid_price: float | None = None,
    high_price: float | None = None,
    direct_low_price: float | None = None,
    trend_price: float | None = None,
    condition: str | None = None,
    is_perfect: bool = False,
    is_signed: bool = False,
    is_error: bool = False,
) -> None:
    existing_row = connection.execute(
        """
        SELECT *
        FROM card_price_snapshots
        WHERE card_id = ?
        LIMIT 1
        """,
        (card_id,),
    ).fetchone()
    merged_raw_contexts = _raw_contexts_payload(existing_row["raw_contexts_json"] if existing_row is not None else None)
    merged_graded_contexts = _graded_contexts_payload(existing_row["graded_contexts_json"] if existing_row is not None else None)

    if raw_contexts is not None:
        merged_raw_contexts = _raw_contexts_payload(json.dumps(raw_contexts))
    elif pricing_mode == RAW_PRICING_MODE:
        _upsert_raw_context_entry(
            merged_raw_contexts,
            variant=variant,
            condition=condition or DEFAULT_RAW_CONDITION,
            currency_code=str(currency_code or display_currency_code or "USD"),
            low_price=low_price,
            market_price=market_price,
            mid_price=mid_price,
            high_price=high_price,
            direct_low_price=direct_low_price,
            trend_price=trend_price,
            payload=payload,
        )

    if graded_contexts is not None:
        merged_graded_contexts = _graded_contexts_payload(json.dumps(graded_contexts))
    elif pricing_mode == PSA_GRADE_PRICING_MODE and grader and grade:
        _upsert_graded_context_entry(
            merged_graded_contexts,
            grader=grader,
            grade=grade,
            variant=variant,
            currency_code=str(currency_code or display_currency_code or "USD"),
            low_price=low_price,
            market_price=market_price,
            mid_price=mid_price,
            high_price=high_price,
            direct_low_price=direct_low_price,
            trend_price=trend_price,
            is_perfect=is_perfect,
            is_signed=is_signed,
            is_error=is_error,
            payload=payload,
        )

    default_fields = _default_raw_field_values(merged_raw_contexts)
    has_existing_raw_contexts = bool(_raw_context_variants(merged_raw_contexts))
    graded_only_merge = graded_contexts is not None or (pricing_mode == PSA_GRADE_PRICING_MODE and grader and grade)
    resolved_provider = provider
    if existing_row is not None and graded_only_merge and has_existing_raw_contexts:
        existing_provider = str(existing_row["provider"] or "").strip()
        if existing_provider:
            resolved_provider = existing_provider
    resolved_currency_code = str(
        display_currency_code
        or _default_display_currency_code(
            raw_contexts=merged_raw_contexts,
            graded_contexts=merged_graded_contexts,
            fallback=existing_row["display_currency_code"] if existing_row is not None else currency_code,
        )
        or "USD"
    )
    connection.execute(
        """
        INSERT INTO card_price_snapshots (
            card_id, provider, display_currency_code,
            default_raw_variant, default_raw_condition,
            default_raw_low_price, default_raw_market_price, default_raw_mid_price, default_raw_high_price,
            default_raw_direct_low_price, default_raw_trend_price,
            raw_contexts_json, graded_contexts_json,
            source_url, source_updated_at, source_payload_json, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(card_id) DO UPDATE SET
            provider=excluded.provider,
            display_currency_code=excluded.display_currency_code,
            default_raw_variant=excluded.default_raw_variant,
            default_raw_condition=excluded.default_raw_condition,
            default_raw_low_price=excluded.default_raw_low_price,
            default_raw_market_price=excluded.default_raw_market_price,
            default_raw_mid_price=excluded.default_raw_mid_price,
            default_raw_high_price=excluded.default_raw_high_price,
            default_raw_direct_low_price=excluded.default_raw_direct_low_price,
            default_raw_trend_price=excluded.default_raw_trend_price,
            raw_contexts_json=excluded.raw_contexts_json,
            graded_contexts_json=excluded.graded_contexts_json,
            source_url=excluded.source_url,
            source_updated_at=excluded.source_updated_at,
            source_payload_json=excluded.source_payload_json,
            updated_at=excluded.updated_at
        """,
        (
            card_id,
            resolved_provider,
            resolved_currency_code,
            default_raw_variant or default_fields["defaultRawVariant"],
            default_raw_condition or default_fields["defaultRawCondition"],
            default_raw_low_price if default_raw_low_price is not None else default_fields["defaultRawLowPrice"],
            default_raw_market_price if default_raw_market_price is not None else default_fields["defaultRawMarketPrice"],
            default_raw_mid_price if default_raw_mid_price is not None else default_fields["defaultRawMidPrice"],
            default_raw_high_price if default_raw_high_price is not None else default_fields["defaultRawHighPrice"],
            default_raw_direct_low_price if default_raw_direct_low_price is not None else default_fields["defaultRawDirectLowPrice"],
            default_raw_trend_price if default_raw_trend_price is not None else default_fields["defaultRawTrendPrice"],
            json.dumps(merged_raw_contexts),
            json.dumps(merged_graded_contexts),
            source_url,
            source_updated_at,
            json.dumps(payload or {}),
            utc_now(),
        ),
    )


_PRICE_HISTORY_CELL_COLUMNS = (
    "card_id", "provider", "price_date", "lane", "cell_key",
    "variant_key", "condition", "grader", "grade",
    "is_perfect", "is_signed", "is_error",
    "currency_code", "low", "market", "mid", "high", "direct_low", "trend",
    "updated_at",
)


def _coerce_price_float(value: Any) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


# --- Phase 4: price-history read source flag ---------------------------------
#
# ``PRICE_HISTORY_SOURCE`` selects which physical store the HISTORY readers use:
#   - "json"  (default) parse the ``card_price_history_daily`` JSON blobs.
#   - "cells" resolve from the normalized ``card_price_history_cell`` table.
# Default stays "json" so nothing changes until the flag is explicitly flipped.
# This ONLY gates ``card_price_history_daily`` JSON readers; ``card_price_snapshots``
# readers keep their own JSON regardless of this flag.
PRICE_HISTORY_SOURCE_JSON = "json"
PRICE_HISTORY_SOURCE_CELLS = "cells"


def price_history_source() -> str:
    """Active price-history read source ("json" | "cells"), from env, default json."""
    value = str(os.environ.get("PRICE_HISTORY_SOURCE") or "").strip().lower()
    return PRICE_HISTORY_SOURCE_CELLS if value == PRICE_HISTORY_SOURCE_CELLS else PRICE_HISTORY_SOURCE_JSON


def price_history_cells_enabled() -> bool:
    """True when the HISTORY readers should resolve from the normalized cell table."""
    return price_history_source() == PRICE_HISTORY_SOURCE_CELLS


def pricing_provider() -> str:
    """The provider whose rows the PRICE read/write paths use (snapshot, daily,
    cell). Always Scrydex."""
    return "scrydex"


# --- Main-lane raw headline source flag (TCGCSV cutover) ----------------------
RAW_MAIN_PRICE_SOURCE_SCRYDEX = "scrydex"
RAW_MAIN_PRICE_SOURCE_TCGCSV = "tcgcsv"


def raw_main_price_source() -> str:
    """Which lane serves the raw HEADLINE price: ``"scrydex"`` (default, today's
    resolution) or ``"tcgcsv"`` (the ``main_raw_*`` columns the TCGCSV sync
    writes). Per-card semantics even when flipped: a card without a FRESH
    ``main_raw_market_price`` falls back to the Scrydex resolution unchanged.
    The per-condition matrix and the entire graded lane stay on Scrydex."""
    value = str(os.environ.get("RAW_MAIN_PRICE_SOURCE") or "").strip().lower()
    return RAW_MAIN_PRICE_SOURCE_TCGCSV if value == RAW_MAIN_PRICE_SOURCE_TCGCSV else RAW_MAIN_PRICE_SOURCE_SCRYDEX


def raw_main_price_enabled() -> bool:
    """True when the raw headline should serve the TCGCSV main lane."""
    return raw_main_price_source() == RAW_MAIN_PRICE_SOURCE_TCGCSV


def tcgcsv_stale_hours() -> float:
    """Freshness window (hours) for ``main_raw_updated_at`` — a dead TCGCSV sync
    must not freeze headlines, so anything older falls back to Scrydex."""
    try:
        return float(os.environ.get("TCGCSV_STALE_HOURS") or 48.0)
    except (TypeError, ValueError):
        return 48.0


def _parse_utc_timestamp(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _timestamp_within_hours(value: Any, hours: float) -> bool:
    parsed = _parse_utc_timestamp(value)
    return parsed is not None and datetime.now(timezone.utc) - parsed <= timedelta(hours=hours)


def stamp_main_raw_refresh(pricing: dict[str, Any], row: Any) -> None:
    """A served TCGCSV main price carries its own clock: ``refreshedAt``/``isFresh``
    otherwise come from the Scrydex lane's ``updated_at``, which sealed rows never
    get bumped (no Scrydex record), so they read as frozen at first ingest."""
    main_updated_at = _cell_field(row, "main_raw_updated_at")
    main_parsed = _parse_utc_timestamp(main_updated_at)
    snapshot_parsed = _parse_utc_timestamp(pricing.get("refreshedAt"))
    if main_parsed and (snapshot_parsed is None or main_parsed > snapshot_parsed):
        pricing["refreshedAt"] = main_updated_at
        pricing["isFresh"] = bool(pricing.get("isFresh")) or _timestamp_within_hours(main_updated_at, 24)


def _main_raw_is_fresh(updated_at: Any) -> bool:
    """NULL/unparseable timestamps count as stale (never serve a frozen main)."""
    if not updated_at:
        return False
    try:
        parsed = datetime.fromisoformat(str(updated_at))
    except ValueError:
        return False
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc) - parsed <= timedelta(hours=tcgcsv_stale_hours())


def _is_default_main_raw_read(
    *,
    variant: str | None,
    condition: str | None,
    main_raw_variant: Any,
) -> bool:
    """True when a raw read targets the main-lane headline: condition unset/NM
    and variant unset or the main lane's own printing."""
    # Pure over three short labels and asked twice per history row, so memoized.
    # Inputs are str/None straight off rows and requests (hashable).
    return _is_default_main_raw_read_cached(variant, condition, main_raw_variant)


@functools.lru_cache(maxsize=4096)
def _is_default_main_raw_read_cached(variant: Any, condition: Any, main_raw_variant: Any) -> bool:
    if str(condition or "").strip() and _normalized_condition_code(condition) != DEFAULT_RAW_CONDITION:
        return False
    if not str(variant or "").strip():
        return True
    requested_key = _variant_match_key(variant)
    main_key = _variant_match_key(str(main_raw_variant or "") or None)
    if requested_key in _NORMAL_VARIANT_MATCH_KEYS:
        requested_key = "normal"
    if main_key in _NORMAL_VARIANT_MATCH_KEYS:
        main_key = "normal"
    if requested_key == main_key:
        return True
    # main_raw_variant is a TCGplayer subtype; owned copies carry the Scrydex
    # label ("First Edition" vs "1st Edition" / "1st Edition Holofoil",
    # "Unlimited" vs "Unlimited Holofoil").
    return bool(main_key) and canonical_printing(variant, [str(main_raw_variant)]) is not None


def resolve_main_raw_summary_from_row(
    row: Any,
    *,
    variant: str | None = None,
    condition: str | None = None,
) -> dict[str, Any] | None:
    """TCGCSV main-lane summary for a snapshot row, or ``None`` when the flag is
    off, the read is not the default raw read, or the main price is absent/stale.
    ``trend`` mirrors ``market`` (TCGCSV has no trend series) and ``condition``
    is always NM — the RN owned-copy gate matches on it, so a non-NM request
    must never land here."""
    if not raw_main_price_enabled():
        return None
    market = _coerce_price_float(_cell_field(row, "main_raw_market_price"))
    if market is None:
        return None
    if not _main_raw_is_fresh(_cell_field(row, "main_raw_updated_at")):
        return None
    main_variant = _cell_field(row, "main_raw_variant")
    if not _is_default_main_raw_read(variant=variant, condition=condition, main_raw_variant=main_variant):
        return None
    return {
        "currencyCode": "USD",
        "low": _coerce_price_float(_cell_field(row, "main_raw_low_price")),
        "market": market,
        "mid": _coerce_price_float(_cell_field(row, "main_raw_mid_price")),
        "high": _coerce_price_float(_cell_field(row, "main_raw_high_price")),
        "directLow": _coerce_price_float(_cell_field(row, "main_raw_direct_low_price")),
        "trend": market,
        "trendsPct": None,
        "condition": DEFAULT_RAW_CONDITION,
        "variant": _normalized_variant_label(main_variant),
        "payload": {},
    }


def main_raw_history_market(
    row: Any,
    *,
    variant: str | None = None,
    condition: str | None = None,
) -> float | None:
    """COALESCE head for daily-history RAW rows: the row's
    ``main_raw_market_price`` when the flag is on and the read is the default
    raw read. No freshness check — the row is pinned to its own day."""
    if not raw_main_price_enabled():
        return None
    market = _coerce_price_float(_cell_field(row, "main_raw_market_price"))
    if market is None:
        return None
    if not _is_default_main_raw_read(
        variant=variant, condition=condition, main_raw_variant=_cell_field(row, "main_raw_variant")
    ):
        return None
    return market


def main_raw_cell_points_by_variant_date(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, dict[str, dict[str, Any]]]:
    """Per-day TCGCSV main-lane points for a card's series window, grouped as
    ``{Scrydex-variant match key: {price_date: {market, low, mid, high}}}``.
    Same read as ``main_raw_cell_series_by_variant``, without the labels."""
    return {
        key: entry["points"]
        for key, entry in main_raw_cell_series_by_variant(
            connection, card_id=card_id, start_date=start_date, end_date=end_date
        ).items()
    }


def main_raw_cell_series_by_variant(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, dict[str, Any]]:
    """``{Scrydex-variant match key: {"label": Scrydex label, "points":
    {price_date: {market, low, mid, high}}}}`` from the card's raw_main cells.
    The subtype -> label step is the one the headline price and the PDP
    condition ladder use (bare vintage subtypes included: "Normal" -> "Normal",
    "Unlimited" -> "Unlimited", "1st Edition" -> "First Edition").

    ONE query per card window on the ``(card_id, price_date, cell_key)`` unique
    index prefix. Flag-gated: returns ``{}`` when RAW_MAIN_PRICE_SOURCE is not
    ``tcgcsv`` (or the cell table is absent), so every series merge built on it
    is a no-op and flag-off output stays byte-identical. No freshness gate —
    cells are pinned to their own day, like ``main_raw_history_market``."""
    if not raw_main_price_enabled():
        return {}
    if not _table_exists(connection, "card_price_history_cell"):
        return {}
    query = (
        "SELECT price_date, variant_key, low, market, mid, high "
        "FROM card_price_history_cell WHERE card_id = ? AND lane = 'raw_main'"
    )
    params: list[Any] = [card_id]
    if start_date:
        query += " AND price_date >= ?"
        params.append(str(start_date))
    if end_date:
        query += " AND price_date <= ?"
        params.append(str(end_date))
    # The main printing's cells belong to the Scrydex printing they ARE
    # (Computer Search: "Normal" -> "Unlimited"), so its NM line is the one the
    # merged PDP chip draws.
    snapshot = price_snapshot_row(connection, card_id)
    main_key, main_label = served_main_printing_alias(snapshot)
    # The card's own keying first: "Unlimited Holofoil" is a TCGplayer subtype
    # AND a Scrydex label, so a label-keyed cell must not be read as a subtype
    # (base1-4's NM line split in two on 2026-09-14 when the sync's keys changed).
    cell_labels = printing_labels_by_cell_key(
        _cell_field(snapshot, "main_raw_printings_json") if snapshot is not None else None
    )
    result: dict[str, dict[str, Any]] = {}
    for row in connection.execute(query, params).fetchall():
        sub_type = str(_cell_field(row, "variant_key") or "").strip()
        # A subtype maps to its Scrydex label; a key that is no subtype is
        # already the label (the sync keys subtype-collision printings — One
        # Piece alt arts, Poke Ball reverses — by label).
        aliased = main_label is not None and sub_type == main_key
        label = main_label if aliased else (cell_labels.get(sub_type) or printing_label(sub_type))
        if label is None:
            continue
        market = _coerce_price_float(_cell_field(row, "market"))
        if market is None:
            continue
        bucket = result.setdefault(_variant_match_key(label), {"label": label, "points": {}})["points"]
        date = str(_cell_field(row, "price_date"))
        # Two subtypes can collapse to one label (1st Edition Normal/Holofoil):
        # the exact per-printing mapping (or the label-keyed cell) wins,
        # mirroring the sync's printings map.
        exact = (
            aliased
            or scrydex_variant_label_for_subtype(sub_type) is None
            or sub_type == subtype_for_variant_label(label)
        )
        if date in bucket and not exact:
            continue
        bucket[date] = {
            "market": market,
            "low": _coerce_price_float(_cell_field(row, "low")),
            "mid": _coerce_price_float(_cell_field(row, "mid")),
            "high": _coerce_price_float(_cell_field(row, "high")),
        }
    return result


# --- Owned copies of a NON-main printing (Alt Art, stamped promos, ...) --------
# The raw headline COALESCE above only covers the card's MAIN printing. A copy of
# any other printing that has its own TCGCSV raw_main cell prices from that cell,
# exactly as the PDP's condition ladder does for that printing:
#   - NM is the cell (the ladder's Rule 1);
#   - another condition keeps its own Scrydex price for that printing unless it
#     is out of scale with the cell (Rule 2) or Scrydex has no exact price for
#     it — then the printing's NM, i.e. the cell, is the best available price.

#: Same margin as the PDP ladder's Rule 2 (server._MAIN_CONDITION_SCALE_MARGIN).
PRINTING_CONDITION_SCALE_MARGIN = 2.0


def _printing_identity_key(value: str | None) -> str:
    key = _variant_match_key(_normalized_variant_label(value))
    return "normal" if key in _NORMAL_VARIANT_MATCH_KEYS else key


def printing_cell_serves_condition(
    connection: sqlite3.Connection,
    *,
    condition: str | None,
    printing_market: float | None,
    scrydex_variant: str | None,
    scrydex_condition: str | None,
    scrydex_summary: dict[str, Any] | None,
    variant: str | None,
) -> bool:
    """True when the printing's TCGCSV cell is the price for this condition
    (see the block comment above). ``scrydex_*`` is what the Scrydex resolver
    returned for (variant, condition) — it may have fallen back to another
    condition or another printing, which never counts as an exact price."""
    if printing_market is None:
        return False
    if not str(condition or "").strip():
        return True
    requested = _normalized_condition_code(condition)
    if requested == DEFAULT_RAW_CONDITION:
        return True
    if (
        not isinstance(scrydex_summary, dict)
        or scrydex_summary.get("market") is None
        or _normalized_condition_code(scrydex_condition) != requested
        or _printing_identity_key(scrydex_variant) != _printing_identity_key(variant)
    ):
        return True
    usd = _amount_to_usd(connection, scrydex_summary.get("market"), scrydex_summary.get("currencyCode"))
    # Unconvertible: keep the Scrydex price (never judge what we cannot compare).
    return usd is not None and usd > PRINTING_CONDITION_SCALE_MARGIN * float(printing_market)


def apply_printing_point(
    connection: sqlite3.Connection,
    *,
    point: dict[str, Any] | None,
    variant: str | None,
    condition: str | None,
    resolved_variant: str | None,
    resolved_condition: str | None,
    summary: dict[str, Any] | None,
) -> tuple[str | None, str | None, dict[str, Any] | None]:
    """One history day of an owned non-main-printing copy: the Scrydex
    resolution ``(resolved_variant, resolved_condition, summary)`` with that
    day's TCGCSV point for the printing applied when the rule above picks it.
    ``point`` is ``{market, low?, mid?, high?}`` in USD, or None (no cell that
    day: the Scrydex resolution stands, like the main lane's mixed series)."""
    if point is None or not printing_cell_serves_condition(
        connection,
        condition=condition,
        printing_market=_coerce_price_float(point.get("market")),
        scrydex_variant=resolved_variant,
        scrydex_condition=resolved_condition,
        scrydex_summary=summary,
        variant=variant,
    ):
        return resolved_variant, resolved_condition, summary
    return (
        _normalized_variant_label(variant),
        DEFAULT_RAW_CONDITION,
        {
            "currencyCode": "USD",
            "low": _coerce_price_float(point.get("low")),
            "market": _coerce_price_float(point.get("market")),
            "mid": _coerce_price_float(point.get("mid")),
            "high": _coerce_price_float(point.get("high")),
            "payload": {},
        },
    )


def _variant_match_key(value: str | None) -> str:
    """Lowercase-alphanumeric reduction used to reconcile a variant *label*
    ("Holofoil", "Reverse Holofoil") with a stored ``variant_key``
    ("holofoil", "reverseHolofoil"). Empty/None reduces to "" (the implicit
    Normal/default bucket)."""
    return _variant_match_key_text(str(value or ""))


@functools.lru_cache(maxsize=4096)
def _variant_match_key_text(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", text.lower())


# Normalized-default variant priority (mirrors RAW_VARIANT_PRIORITY but as match
# keys, so it orders cells by their lowercase variant_key the same way the JSON
# resolver orders by variant label).
_RAW_VARIANT_PRIORITY_MATCH_KEYS = tuple(_variant_match_key(label) for label in RAW_VARIANT_PRIORITY)
# The match key for the implicit "Normal" default bucket: a cell whose
# variant_key reduces to "" or "normal"/"raw"/"standard" is treated as Normal,
# matching _normalized_variant_label.
_NORMAL_VARIANT_MATCH_KEYS = {"", "raw", "normal", "standard"}


def _cell_variant_priority_rank(variant_match_key: str) -> tuple[int, int, str]:
    """Rank a cell's variant match key against RAW_VARIANT_PRIORITY. The "Normal"
    bucket collapses Normal/raw/standard/empty to the same rank the JSON resolver
    gives the "Normal" label, so default-variant ordering is identical.

    Off-priority keys (vintage printings) rank by the SAME keyword penalty as
    `raw_variant_sort_key`, not alphabetically. This was the third ranking
    path, missed when the other two were unified: search and the tray price
    read cells, so a Neo Genesis Wooper quoted First Edition ($9.52) under a
    printing list that led with Unlimited (user, 2026-09-10)."""
    key = "normal" if variant_match_key in _NORMAL_VARIANT_MATCH_KEYS else variant_match_key
    try:
        return (_RAW_VARIANT_PRIORITY_MATCH_KEYS.index(key), 0, key)
    except ValueError:
        return (len(_RAW_VARIANT_PRIORITY_MATCH_KEYS), _raw_variant_fallback_penalty(key), key)


def _cell_summary_from_row(row: Any) -> dict[str, Any]:
    """A price summary in the same shape ``_coerce_price_summary_from_entry``
    returns, built from a cell row (sqlite Row / mapping / sequence-keyed dict).
    Cells do not persist ``trendsPct`` or ``payload`` (those live only in the JSON
    entry's ``payload``), so the JSON resolver always yields ``trendsPct=None`` and
    ``payload={}`` for the price fields the parity harness compares; the cell
    summary matches that."""
    def _get(name: str) -> Any:
        try:
            return row[name]
        except (KeyError, IndexError, TypeError):
            return None

    return {
        "currencyCode": _get("currency_code"),
        "low": _coerce_price_float(_get("low")),
        "market": _coerce_price_float(_get("market")),
        "mid": _coerce_price_float(_get("mid")),
        "high": _coerce_price_float(_get("high")),
        "directLow": _coerce_price_float(_get("direct_low")),
        "trend": _coerce_price_float(_get("trend")),
        "trendsPct": None,
        "payload": {},
    }


def price_history_cell_rows_for_day(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    price_date: str,
    lane: str | None = None,
) -> list[Any]:
    """All cell rows for one ``(card_id, price_date)``, optionally lane-filtered.
    Served by the ``(card_id, price_date, cell_key)`` UNIQUE index prefix."""
    if not _table_exists(connection, "card_price_history_cell"):
        return []
    # ORDER BY +rowid restores WRITER order (the daily sync inserts cells while
    # iterating the JSON contexts, so rowid order == the JSON blob's entry
    # order). Without it SQLite serves rows in (card_id, price_date, cell_key)
    # INDEX order — alphabetical by cell_key — and the graded resolvers' ranked
    # sort then breaks ties differently than the JSON path (which inherits blob
    # order via stable sort). That single divergence produced 1,919 of 1,930
    # parity mismatches on the 2026-07-10 full-DB harness run.
    if lane:
        return connection.execute(
            "SELECT * FROM card_price_history_cell WHERE card_id = ? AND price_date = ? AND lane = ? ORDER BY +rowid",
            (card_id, price_date, lane),
        ).fetchall()
    return connection.execute(
        "SELECT * FROM card_price_history_cell WHERE card_id = ? AND price_date = ? ORDER BY +rowid",
        (card_id, price_date),
    ).fetchall()


def resolve_raw_summary_from_cells(
    cells: list[Any],
    *,
    variant: str | None = None,
    condition: str | None = None,
) -> tuple[str | None, str | None, dict[str, Any] | None]:
    """Cell-backed twin of ``_resolve_raw_context_summary``.

    Replicates: exact (variant, condition) -> for that variant, RAW_CONDITION_PRIORITY
    -> default fallback (RAW_VARIANT_PRIORITY ordered, then condition priority, then
    first variant's first condition). Returns ``(variant_label, condition, summary)``
    where ``variant_label`` is renormalized through ``_normalized_variant_label`` so
    it matches the JSON resolver's returned variant exactly."""
    raw_cells = [c for c in cells if str(_cell_field(c, "lane") or "") == "raw"]
    if not raw_cells:
        return None, None, None

    # Index by (variant_match_key, condition) and remember the original variant_key
    # so we can re-normalize the resolved variant label identically to the JSON path.
    by_variant: dict[str, dict[str, Any]] = {}
    variant_key_by_match: dict[str, str] = {}
    for cell in raw_cells:
        vkey = str(_cell_field(cell, "variant_key") or "")
        cond = _normalized_condition_code(_cell_field(cell, "condition"))
        match_key = _variant_match_key(vkey)
        match_key = "normal" if match_key in _NORMAL_VARIANT_MATCH_KEYS else match_key
        by_variant.setdefault(match_key, {})[cond] = cell
        variant_key_by_match.setdefault(match_key, vkey)

    def _label(match_key: str) -> str:
        return _normalized_variant_label(variant_key_by_match.get(match_key))

    resolved_variant = _normalized_variant_label(variant) if variant else None
    resolved_condition = _normalized_condition_code(condition) if condition else None

    if resolved_variant:
        target_key = _variant_match_key(resolved_variant)
        target_key = "normal" if target_key in _NORMAL_VARIANT_MATCH_KEYS else target_key
        conditions = by_variant.get(target_key)
        if conditions:
            cell = conditions.get(resolved_condition) if resolved_condition else None
            if cell is None:
                for candidate in RAW_CONDITION_PRIORITY:
                    if candidate in conditions:
                        cell = conditions[candidate]
                        resolved_condition = candidate
                        break
            if cell is not None:
                return _label(target_key), resolved_condition, _cell_summary_from_row(cell)

    # Default fallback: variant-priority order, then condition priority.
    ordered_keys = sorted(by_variant.keys(), key=_cell_variant_priority_rank)
    for preferred_condition in RAW_CONDITION_PRIORITY:
        for match_key in ordered_keys:
            conditions = by_variant[match_key]
            if preferred_condition in conditions:
                return _label(match_key), preferred_condition, _cell_summary_from_row(conditions[preferred_condition])
    # No priority condition anywhere: first variant's first condition. The JSON
    # path uses dict insertion order for "first condition"; cells have no stable
    # per-day insertion order, so order conditions by RAW_CONDITION_PRIORITY then
    # natural sort to stay deterministic (the only case this differs from JSON is
    # a variant carrying ONLY non-standard condition codes, which the catalog does
    # not produce — see the parity report).
    first_key = ordered_keys[0]
    conditions = by_variant[first_key]
    if not conditions:
        return _label(first_key), None, None
    cond_order = sorted(
        conditions.keys(),
        key=lambda c: (
            RAW_CONDITION_PRIORITY.index(c) if c in RAW_CONDITION_PRIORITY else len(RAW_CONDITION_PRIORITY),
            c,
        ),
    )
    chosen = cond_order[0]
    return _label(first_key), chosen, _cell_summary_from_row(conditions[chosen])


def resolve_graded_entry_from_cells(
    cells: list[Any],
    *,
    grader: str | None,
    grade: str | None,
    variant: str | None = None,
) -> Any | None:
    """Cell-backed twin of ``_resolve_graded_context_entry``. Returns the chosen
    cell row (or ``None``); use ``_cell_summary_from_row`` to price it, or read its
    flags/variant_key directly. UPPER-cases grader/grade, then defers to
    ``_pick_graded_item`` (base printing when no exact variant requested, median
    market among duplicates) so it stays in lock-step with the snapshot resolver.
    Then drops the result if it's a corrupt-pull outlier vs same-day peer graders
    (see ``_graded_cell_is_corrupt``) — returns ``None`` so the trend gaps that day
    rather than spiking to a garbage value."""
    grader_key = str(grader or "").strip().upper()
    grade_key = str(grade or "").strip().upper()
    if not grader_key or not grade_key:
        return None
    matches = [
        c
        for c in cells
        if str(_cell_field(c, "lane") or "") == "graded"
        and str(_cell_field(c, "grader") or "").strip().upper() == grader_key
        and str(_cell_field(c, "grade") or "").strip().upper() == grade_key
    ]
    if not matches:
        return None
    chosen = _pick_graded_item(
        matches,
        variant=variant,
        get_variant=lambda cell: _cell_field(cell, "variant_key"),
        get_market=lambda cell: _cell_field(cell, "market"),
        is_special=lambda cell: any(
            bool(_cell_field(cell, flag)) for flag in ("is_perfect", "is_signed", "is_error")
        ),
    )
    if chosen is not None and _graded_cell_is_corrupt(chosen, cells, grade_key=grade_key, grader_key=grader_key):
        return None
    return chosen


# A single corrupt cell (a Scrydex bad pull — e.g. a "$198 PSA 10" beside $2k–$5k
# peers) must not surface as a graded price, especially once the signed/perfect
# records that used to mask it are filtered out. We reject the chosen cell only
# when its market collapses *far* below what OTHER graders report for the SAME
# grade that day: comparing within a grade (PSA 10 vs BGS/CGC/ACE 10) keeps
# legitimate low grades safe (a PSA 5 sits next to other graders' 5s), and the
# 4x-below floor never trips on normal grader spreads (the cheapest legit grader
# of a tier is ~0.5–0.7x the peer median, far above 0.25x). Needs >=3 peers so the
# reference median is stable; otherwise the guard stays out of the way.
_GRADED_OUTLIER_FLOOR_FRAC = 0.25
_GRADED_OUTLIER_MIN_PEERS = 3


def _graded_cell_is_corrupt(
    chosen: Any,
    cells: list[Any],
    *,
    grade_key: str,
    grader_key: str,
) -> bool:
    chosen_market = _cell_field(chosen, "market")
    if not isinstance(chosen_market, (int, float)):
        return False
    peers: list[float] = []
    for c in cells:
        if str(_cell_field(c, "lane") or "") != "graded":
            continue
        if str(_cell_field(c, "grade") or "").strip().upper() != grade_key:
            continue
        if str(_cell_field(c, "grader") or "").strip().upper() == grader_key:
            continue
        if any(bool(_cell_field(c, flag)) for flag in ("is_perfect", "is_signed", "is_error")):
            continue
        market = _cell_field(c, "market")
        if isinstance(market, (int, float)):
            peers.append(float(market))
    if len(peers) < _GRADED_OUTLIER_MIN_PEERS:
        return False
    peers.sort()
    peer_median = peers[len(peers) // 2]
    return peer_median > 0 and float(chosen_market) < _GRADED_OUTLIER_FLOOR_FRAC * peer_median


def raw_cell_exact_from_cells(
    cells: list[Any],
    *,
    variant: str | None,
    condition: str | None,
) -> Any | None:
    """Cell-backed twin of ``_raw_context_entry`` (EXACT match, no priority
    fallback). Reconciles a variant *label* to a stored ``variant_key`` by
    lowercase-alphanumeric match. Returns the cell row or ``None``."""
    target_variant = _normalized_variant_label(variant)
    target_key = _variant_match_key(target_variant)
    target_key = "normal" if target_key in _NORMAL_VARIANT_MATCH_KEYS else target_key
    target_condition = _normalized_condition_code(condition)
    for cell in cells:
        if str(_cell_field(cell, "lane") or "") != "raw":
            continue
        vkey = _variant_match_key(_cell_field(cell, "variant_key"))
        vkey = "normal" if vkey in _NORMAL_VARIANT_MATCH_KEYS else vkey
        if vkey != target_key:
            continue
        if _normalized_condition_code(_cell_field(cell, "condition")) == target_condition:
            return cell
    return None


def price_history_cell_rows_by_date(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    provider: str,
    price_dates: Iterable[str],
) -> dict[str, list[Any]]:
    """All cell rows for a card grouped by ``price_date`` (restricted to the given
    dates). One query (chunked) so the trend-list point series resolves from cells
    without a per-day round trip."""
    if not _table_exists(connection, "card_price_history_cell"):
        return {}
    dates = [str(d) for d in price_dates if str(d or "").strip()]
    result: dict[str, list[Any]] = {}
    for start in range(0, len(dates), 400):
        chunk = dates[start : start + 400]
        if not chunk:
            continue
        placeholders = ",".join("?" for _ in chunk)
        rows = connection.execute(
            f"""
            SELECT * FROM card_price_history_cell
            WHERE card_id = ? AND provider = ? AND price_date IN ({placeholders})
            """,
            (card_id, provider, *chunk),
        ).fetchall()
        for row in rows:
            result.setdefault(str(_cell_field(row, "price_date")), []).append(row)
    return result


# Exactly the cell columns the trend-list builder + its cell resolvers read
# (resolve_graded_entry_from_cells / raw_cell_exact_from_cells match on lane +
# grader/grade/variant_key/condition + the is_* flags; the builder reads market;
# currency comes from the snapshot, not the cell). Projecting to these lets the
# covering index `idx_cell_trend_market` serve the query INDEX-ONLY — avoiding the
# scattered cold table-row fetches that dominate a card's first PDP open
# (`SELECT *` was ~1.3s cold vs ~1ms index-only on the 27.5M-row cell table).
_TREND_CELL_COLUMNS = (
    "price_date, lane, grader, grade, variant_key, condition, "
    "is_perfect, is_signed, is_error, market"
)


def price_history_cell_trend_rows_by_date(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    provider: str,
    price_dates: Iterable[str],
) -> dict[str, list[Any]]:
    """Like ``price_history_cell_rows_by_date`` but PROJECTED to only the columns
    the price-trend list reads, so the read is served index-only by
    ``idx_cell_trend_market`` (no cold scattered table-row fetches). Grouped by
    ``price_date``. Falls back to no rows if the cell table is absent."""
    if not _table_exists(connection, "card_price_history_cell"):
        return {}
    dates = [str(d) for d in price_dates if str(d or "").strip()]
    result: dict[str, list[Any]] = {}
    for start in range(0, len(dates), 400):
        chunk = dates[start : start + 400]
        if not chunk:
            continue
        placeholders = ",".join("?" for _ in chunk)
        rows = connection.execute(
            f"""
            SELECT {_TREND_CELL_COLUMNS} FROM card_price_history_cell
            WHERE card_id = ? AND provider = ? AND price_date IN ({placeholders})
            ORDER BY +rowid
            """,
            (card_id, provider, *chunk),
        ).fetchall()
        for row in rows:
            result.setdefault(str(_cell_field(row, "price_date")), []).append(row)
    return result


# Every cell column the PORTFOLIO-dashboard resolvers read: the raw/graded match
# keys (lane/grader/grade/variant_key/condition + the is_* flags) plus the full
# price summary `_cell_summary_from_row` builds (currency + low/market/mid/high/
# direct_low/trend). card_id/price_date are carried so results can be regrouped.
# Projecting to these — instead of `SELECT *` — lets the dashboard read skip the
# wide row (cell_key/provider/updated_at) and the scattered cold table-row fetches
# that dominate a large portfolio's first refresh.
_PORTFOLIO_CELL_COLUMNS = (
    "card_id, price_date, lane, grader, grade, variant_key, condition, "
    "is_perfect, is_signed, is_error, currency_code, low, market, mid, high, "
    "direct_low, trend"
)


def price_history_cell_portfolio_rows_by_card_date(
    connection: sqlite3.Connection,
    *,
    provider: str,
    card_ids: Iterable[str],
    price_dates: Iterable[str],
) -> dict[str, dict[str, list[Any]]]:
    """Batched, projected cell read for the portfolio dashboard's range-scoped
    prefetch. Replaces the per-card N+1 (``price_history_cell_rows_by_date`` called
    once per owned card — hundreds-to-thousands of queries against the 31M-row cell
    table per range) with chunked ``card_id IN (...) AND price_date IN (...)``
    queries served by the ``(card_id, price_date, cell_key)`` unique index. Daily
    snapshot dates are shared across cards, so the union of needed dates is small.
    Returns ``{card_id: {price_date: [rows]}}`` — the same shape the resolver
    consumes — projected to ``_PORTFOLIO_CELL_COLUMNS``.

    REVERTED 2026-09-11. This briefly split the read by lane (graded cards on
    every lane, the rest on ``lane IN (raw, raw_main)``) and traded the
    ``ORDER BY +rowid`` for a per-bucket Python sort. Measured 2.2x faster on the
    INSIGHTS shape — and it HUNG the Collection shape outright.

    `_sparklines_for_requests` reaches this same function from
    `_compute_deck_entries_for_owner` with a different shape: ~30 dates across
    every owned card. There, the extra `lane IN (...)` predicate and the missing
    `+rowid` let the planner fall back to a date-only index and scan every cell
    of each day. Two request threads sat pinned at 100% CPU with no completion
    and the Collection never loaded — confirmed by a py-spy dump naming this
    frame, twice on staging.

    The `+rowid` is load-bearing for exactly the reason e824f159 gives. Do not
    remove it, and do not add a lane predicate here, without measuring BOTH the
    Insights and Collection call shapes."""
    if not _table_exists(connection, "card_price_history_cell"):
        return {}
    ids = [str(c) for c in card_ids if str(c or "").strip()]
    dates = [str(d) for d in price_dates if str(d or "").strip()]
    result: dict[str, dict[str, list[Any]]] = {}
    if not ids or not dates:
        return result
    for date_start in range(0, len(dates), 400):
        date_chunk = dates[date_start : date_start + 400]
        date_placeholders = ",".join("?" for _ in date_chunk)
        for id_start in range(0, len(ids), 400):
            id_chunk = ids[id_start : id_start + 400]
            id_placeholders = ",".join("?" for _ in id_chunk)
            rows = connection.execute(
                f"""
                SELECT {_PORTFOLIO_CELL_COLUMNS} FROM card_price_history_cell
                WHERE provider = ?
                  AND card_id IN ({id_placeholders})
                  AND price_date IN ({date_placeholders})
                ORDER BY +rowid
                """,
                (provider, *id_chunk, *date_chunk),
            ).fetchall()
            for row in rows:
                card_id = str(_cell_field(row, "card_id"))
                price_date = str(_cell_field(row, "price_date"))
                result.setdefault(card_id, {}).setdefault(price_date, []).append(row)
    return result


def price_history_cell_lane_rows_by_card_date(
    connection: sqlite3.Connection,
    *,
    provider: str,
    card_ids: Iterable[str],
    price_dates: Iterable[str],
    lane: str,
    market_only: bool = False,
) -> dict[str, dict[str, list[Any]]]:
    """``price_history_cell_portfolio_rows_by_card_date`` restricted to ONE lane.

    Raw resolvers only read ``lane='raw'`` cells and graded ones only
    ``lane='graded'``, but a vintage card carries ~10x more graded cells than
    raw per day (base1-1 on staging: ~140 graded vs ~15 raw). The lane sits in
    ``idx_cell_trend_market`` right after ``(card_id, provider, price_date)``,
    so the test runs on the index entry and the other lane's rows are never
    fetched from the table. Separate from the unscoped reader on purpose (see
    its docstring): callers opt in, and ``+rowid`` stays.

    ``market_only`` projects to the index's own columns (no low/mid/high/
    currency), so the read never touches the table at all — for series that
    only plot ``market``."""
    columns = f"card_id, {_TREND_CELL_COLUMNS}" if market_only else _PORTFOLIO_CELL_COLUMNS
    if not _table_exists(connection, "card_price_history_cell"):
        return {}
    ids = sorted({str(c) for c in card_ids if str(c or "").strip()})
    dates = sorted({str(d) for d in price_dates if str(d or "").strip()})
    result: dict[str, dict[str, list[Any]]] = {}
    if not ids or not dates:
        return result
    for date_start in range(0, len(dates), 400):
        date_chunk = dates[date_start : date_start + 400]
        date_placeholders = ",".join("?" for _ in date_chunk)
        for id_start in range(0, len(ids), 400):
            id_chunk = ids[id_start : id_start + 400]
            id_placeholders = ",".join("?" for _ in id_chunk)
            rows = connection.execute(
                f"""
                SELECT {columns} FROM card_price_history_cell
                WHERE provider = ?
                  AND card_id IN ({id_placeholders})
                  AND price_date IN ({date_placeholders})
                  AND lane = ?
                ORDER BY +rowid
                """,
                (provider, *id_chunk, *date_chunk, lane),
            ).fetchall()
            for row in rows:
                card_id = str(_cell_field(row, "card_id"))
                price_date = str(_cell_field(row, "price_date"))
                result.setdefault(card_id, {}).setdefault(price_date, []).append(row)
    return result


def price_history_cell_lane_rows_by_pairs(
    connection: sqlite3.Connection,
    *,
    provider: str,
    pairs: Iterable[tuple[str, str]],
    lane: str,
    market_only: bool = False,
) -> dict[str, dict[str, list[Any]]]:
    """``price_history_cell_lane_rows_by_card_date`` for exact ``(card_id,
    price_date)`` pairs instead of the cross product of two IN lists, in ONE
    query. When cards need different dates (each row's own since-baseline), the
    cross product read every card on every other card's dates; on the
    non-market-only projection each of those is a table-page read.

    The pairs drive the join (``CROSS JOIN`` pins ``json_each`` as the outer
    loop), so each pair is one equality seek on ``idx_cell_trend_market``; same
    rows and the same per-(card, date) rowid order as the IN-list reader."""
    if not _table_exists(connection, "card_price_history_cell"):
        return {}
    wanted = sorted(
        {
            (str(card_id), str(price_date))
            for card_id, price_date in pairs
            if str(card_id or "").strip() and str(price_date or "").strip()
        }
    )
    result: dict[str, dict[str, list[Any]]] = {}
    if not wanted:
        return result
    base_columns = f"card_id, {_TREND_CELL_COLUMNS}" if market_only else _PORTFOLIO_CELL_COLUMNS
    columns = ", ".join(f"c.{column.strip()}" for column in base_columns.split(","))
    rows = connection.execute(
        f"""
        SELECT {columns}
        FROM json_each(?) AS w
        CROSS JOIN card_price_history_cell AS c
        WHERE c.card_id = json_extract(w.value, '$[0]')
          AND c.provider = ?
          AND c.price_date = json_extract(w.value, '$[1]')
          AND c.lane = ?
        ORDER BY c.rowid
        """,
        (json.dumps(wanted), provider, lane),
    ).fetchall()
    for row in rows:
        card_id = str(_cell_field(row, "card_id"))
        price_date = str(_cell_field(row, "price_date"))
        result.setdefault(card_id, {}).setdefault(price_date, []).append(row)
    return result


def _cell_field(row: Any, name: str) -> Any:
    try:
        return row[name]
    except (KeyError, IndexError, TypeError):
        return None


def price_history_cells_from_contexts(
    *,
    card_id: str,
    provider: str,
    price_date: str,
    currency_code: str | None,
    raw_contexts: dict[str, Any] | None,
    graded_contexts: dict[str, Any] | None,
    updated_at: str,
) -> list[tuple[Any, ...]]:
    """Decompose merged raw/graded context dicts into normalized cell rows.

    Mirrors the JSON shape (migration plan Appendix A): raw =
    ``variants[<v>] -> {variantKey, conditions[<cond>] -> {prices}}``; graded =
    ``graders[<g>] -> {grade[<gr>] -> [ {variantKey, prices, flags} ]}`` (a list,
    since a grade can hold multiple variants). Returns column-ordered tuples
    matching ``_PRICE_HISTORY_CELL_COLUMNS``, deduped by ``cell_key`` (last wins)
    so a malformed duplicate can't break the PK on insert.
    """
    cells: dict[str, tuple[Any, ...]] = {}

    variants = (raw_contexts or {}).get("variants")
    if isinstance(variants, dict):
        for variant_payload in variants.values():
            if not isinstance(variant_payload, dict):
                continue
            variant_key = str(variant_payload.get("variantKey") or variant_payload.get("variant") or "")
            conditions = variant_payload.get("conditions")
            if not isinstance(conditions, dict):
                continue
            for condition_code, cell in conditions.items():
                if not isinstance(cell, dict):
                    continue
                cond = str(condition_code or "")
                cell_key = f"raw|{variant_key}|{cond}"
                cells[cell_key] = (
                    card_id, provider, price_date, "raw", cell_key,
                    variant_key or None, cond or None, None, None,
                    0, 0, 0,
                    str(cell.get("currencyCode") or currency_code or "USD"),
                    _coerce_price_float(cell.get("low")), _coerce_price_float(cell.get("market")),
                    _coerce_price_float(cell.get("mid")), _coerce_price_float(cell.get("high")),
                    _coerce_price_float(cell.get("directLow")), _coerce_price_float(cell.get("trend")),
                    updated_at,
                )

    graders = (graded_contexts or {}).get("graders")
    if isinstance(graders, dict):
        for grader_name, grades in graders.items():
            if not isinstance(grades, dict):
                continue
            for grade_value, entries in grades.items():
                entry_list = entries if isinstance(entries, list) else [entries]
                for entry in entry_list:
                    if not isinstance(entry, dict):
                        continue
                    variant_key = str(entry.get("variantKey") or entry.get("variant") or "")
                    is_perfect = 1 if entry.get("isPerfect") else 0
                    is_signed = 1 if entry.get("isSigned") else 0
                    is_error = 1 if entry.get("isError") else 0
                    grader = str(grader_name or "")
                    grade = str(grade_value or "")
                    cell_key = f"graded|{grader}|{grade}|{variant_key}|p{is_perfect}s{is_signed}e{is_error}"
                    cells[cell_key] = (
                        card_id, provider, price_date, "graded", cell_key,
                        variant_key or None, None, grader or None, grade or None,
                        is_perfect, is_signed, is_error,
                        str(entry.get("currencyCode") or currency_code or "USD"),
                        _coerce_price_float(entry.get("low")), _coerce_price_float(entry.get("market")),
                        _coerce_price_float(entry.get("mid")), _coerce_price_float(entry.get("high")),
                        _coerce_price_float(entry.get("directLow")), _coerce_price_float(entry.get("trend")),
                        updated_at,
                    )

    return list(cells.values())


def reconstruct_raw_contexts_from_cells(
    connection: sqlite3.Connection,
    card_id: str,
    price_date: str,
) -> dict[str, Any]:
    """Rebuild the raw-lane ``{"variants": {...}}`` context dict from the stored
    ``card_price_history_cell`` rows for one ``(card_id, price_date)``.

    This is the JSON-free replacement for reading ``raw_contexts_json`` when the
    writer needs the *existing* raw lane in order to lane-merge (e.g. a graded-only
    update that must preserve existing raw cells). Each cell becomes
    ``variants[<variant_key>] -> {variant, variantKey, conditions[<cond>] -> {prices}}``.

    Crucially the variants dict is keyed by ``variant_key`` AND each entry's
    ``variant``/``variantKey`` are set to the same ``variant_key`` so that
    re-decomposing through ``price_history_cells_from_contexts`` reproduces the
    *identical* cell rows (the dual-write decomposition reads ``variantKey``).
    Only the fields cells persist are emitted (no ``payload``/``trendsPct``/source),
    which is exactly what the cell-backed default-raw + dual-write computations use.
    """
    rows = price_history_cell_rows_for_day(
        connection, card_id=card_id, price_date=price_date, lane="raw"
    )
    variants: dict[str, Any] = {}
    for row in rows:
        variant_key = str(_cell_field(row, "variant_key") or "")
        condition = str(_cell_field(row, "condition") or "")
        # Key the variants dict by the *label* (as the original JSON did) so the
        # default-raw resolver (_default_raw_field_values -> _raw_context_entry,
        # which looks up via _normalized_variant_label) resolves identically to the
        # JSON path. Keep ``variantKey`` = the cell's lowercase key so the
        # dual-write decomposition (which reads ``variantKey``) reproduces the
        # identical cell rows.
        variant_label = _normalized_variant_label(variant_key)
        bucket = variants.get(variant_label)
        if bucket is None:
            bucket = {
                "variant": variant_label,
                "variantKey": variant_key,
                "conditions": {},
            }
            variants[variant_label] = bucket
        bucket["conditions"][condition] = {
            "currencyCode": _cell_field(row, "currency_code"),
            "low": _coerce_price_float(_cell_field(row, "low")),
            "market": _coerce_price_float(_cell_field(row, "market")),
            "mid": _coerce_price_float(_cell_field(row, "mid")),
            "high": _coerce_price_float(_cell_field(row, "high")),
            "directLow": _coerce_price_float(_cell_field(row, "direct_low")),
            "trend": _coerce_price_float(_cell_field(row, "trend")),
        }
    return {"variants": variants}


def reconstruct_graded_contexts_from_cells(
    connection: sqlite3.Connection,
    card_id: str,
    price_date: str,
) -> dict[str, Any]:
    """Rebuild the graded-lane ``{"graders": {...}}`` context dict from the stored
    ``card_price_history_cell`` rows for one ``(card_id, price_date)``.

    JSON-free replacement for reading ``graded_contexts_json`` during a lane-merge.
    Shape: ``graders[<grader>] -> {<grade> -> [ {grader, grade, variant, variantKey,
    isPerfect, isSigned, isError, prices} ]}`` (a list, since one grade can hold
    multiple variants). Both ``variant`` and ``variantKey`` are set to the cell's
    ``variant_key`` so re-decomposition reproduces the identical cells.
    """
    rows = price_history_cell_rows_for_day(
        connection, card_id=card_id, price_date=price_date, lane="graded"
    )
    graders: dict[str, Any] = {}
    for row in rows:
        grader = str(_cell_field(row, "grader") or "")
        grade = str(_cell_field(row, "grade") or "")
        variant_key = str(_cell_field(row, "variant_key") or "")
        grade_map = graders.setdefault(grader, {})
        entries = grade_map.setdefault(grade, [])
        entries.append(
            {
                "grader": grader,
                "grade": grade,
                # ``variant`` is the label (graded resolution compares via
                # _normalized_variant_label) and ``variantKey`` stays the cell's
                # lowercase key so re-decomposition reproduces identical cells.
                "variant": _normalized_variant_label(variant_key),
                "variantKey": variant_key,
                "isPerfect": bool(_cell_field(row, "is_perfect")),
                "isSigned": bool(_cell_field(row, "is_signed")),
                "isError": bool(_cell_field(row, "is_error")),
                "currencyCode": _cell_field(row, "currency_code"),
                "low": _coerce_price_float(_cell_field(row, "low")),
                "market": _coerce_price_float(_cell_field(row, "market")),
                "mid": _coerce_price_float(_cell_field(row, "mid")),
                "high": _coerce_price_float(_cell_field(row, "high")),
                "directLow": _coerce_price_float(_cell_field(row, "direct_low")),
                "trend": _coerce_price_float(_cell_field(row, "trend")),
            }
        )
    return {"graders": graders}


def replace_price_history_cells(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    provider: str,
    price_date: str,
    currency_code: str | None,
    raw_contexts: dict[str, Any] | None,
    graded_contexts: dict[str, Any] | None,
    updated_at: str,
) -> None:
    """Phase 2 dual-write: rewrite the normalized cells for one ``(card, date)``
    to match the merged contexts just written to ``card_price_history_daily``.

    Delete-then-insert because ``merged_*`` is the COMPLETE post-merge state, so
    this preserves lane-scoped merges (a graded-only update keeps the existing raw
    cells, which are still in ``merged_raw_contexts``) and naturally drops removed
    cells. Runs in the caller's transaction, so it commits atomically with the
    JSON row. Guarded on the Phase-1 table existing: if it's absent (pre-migration
    or rolled back) this is a no-op and the JSON write remains the source of truth.
    """
    if not _table_exists(connection, "card_price_history_cell"):
        return
    cells = price_history_cells_from_contexts(
        card_id=card_id,
        provider=provider,
        price_date=price_date,
        currency_code=currency_code,
        raw_contexts=raw_contexts,
        graded_contexts=graded_contexts,
        updated_at=updated_at,
    )
    # The TCGCSV sync owns the 'raw_main' cell; the Scrydex rewrite of the same
    # (card, day) must not wipe it.
    connection.execute(
        "DELETE FROM card_price_history_cell WHERE card_id = ? AND price_date = ? AND lane != 'raw_main'",
        (card_id, price_date),
    )
    if cells:
        placeholders = ",".join(["?"] * len(_PRICE_HISTORY_CELL_COLUMNS))
        connection.executemany(
            f"INSERT INTO card_price_history_cell ({', '.join(_PRICE_HISTORY_CELL_COLUMNS)}) "
            f"VALUES ({placeholders})",
            cells,
        )


def upsert_price_history_daily(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    provider: str,
    price_date: str,
    display_currency_code: str | None = None,
    raw_contexts: dict[str, Any] | None = None,
    graded_contexts: dict[str, Any] | None = None,
    default_raw_variant: str | None = None,
    default_raw_condition: str | None = None,
    default_raw_low_price: float | None = None,
    default_raw_market_price: float | None = None,
    default_raw_mid_price: float | None = None,
    default_raw_high_price: float | None = None,
    default_raw_direct_low_price: float | None = None,
    default_raw_trend_price: float | None = None,
    source_url: str | None = None,
    payload: dict[str, Any] | None = None,
    pricing_mode: str | None = None,
    currency_code: str | None = None,
    variant: str | None = None,
    condition: str | None = None,
    grader: str | None = None,
    grade: str | None = None,
    is_perfect: bool = False,
    is_signed: bool = False,
    is_error: bool = False,
    low_price: float | None = None,
    market_price: float | None = None,
    mid_price: float | None = None,
    high_price: float | None = None,
    direct_low_price: float | None = None,
    trend_price: float | None = None,
) -> None:
    existing_row = connection.execute(
        """
        SELECT *
        FROM card_price_history_daily
        WHERE card_id = ? AND price_date = ?
        LIMIT 1
        """,
        (card_id, price_date),
    ).fetchone()

    # Phase 5: detect whether the legacy JSON columns are still present on the
    # daily table. After the slim-table swap they are gone, so the write must
    # omit them AND the merge must source the existing lanes from the normalized
    # cell table instead of the (absent) JSON blobs. We also prefer cells whenever
    # the Phase-4 cells read source is active, so the merge is JSON-free in
    # cells-mode even before the columns are physically dropped. The JSON-reading
    # path is kept for json-mode/back-compat on a table that still has the blobs.
    daily_columns = _table_columns(connection, "card_price_history_daily")
    has_raw_json_column = "raw_contexts_json" in daily_columns
    has_graded_json_column = "graded_contexts_json" in daily_columns
    has_source_url_column = "source_url" in daily_columns
    has_source_payload_column = "source_payload_json" in daily_columns
    cells_table_present = _table_exists(connection, "card_price_history_cell")
    source_existing_from_cells = cells_table_present and (
        price_history_cells_enabled() or not has_raw_json_column or not has_graded_json_column
    )

    if source_existing_from_cells and existing_row is not None:
        merged_raw_contexts = reconstruct_raw_contexts_from_cells(connection, card_id, price_date)
        merged_graded_contexts = reconstruct_graded_contexts_from_cells(connection, card_id, price_date)
    elif existing_row is not None and has_raw_json_column and has_graded_json_column:
        merged_raw_contexts = _raw_contexts_payload(existing_row["raw_contexts_json"])
        merged_graded_contexts = _graded_contexts_payload(existing_row["graded_contexts_json"])
    else:
        merged_raw_contexts = _raw_contexts_payload(None)
        merged_graded_contexts = _graded_contexts_payload(None)

    if raw_contexts is not None:
        merged_raw_contexts = _raw_contexts_payload(json.dumps(raw_contexts))
    elif pricing_mode == RAW_PRICING_MODE:
        _upsert_raw_context_entry(
            merged_raw_contexts,
            variant=variant,
            condition=condition or DEFAULT_RAW_CONDITION,
            currency_code=str(currency_code or display_currency_code or "USD"),
            low_price=low_price,
            market_price=market_price,
            mid_price=mid_price,
            high_price=high_price,
            direct_low_price=direct_low_price,
            trend_price=trend_price,
            payload=payload,
        )

    if graded_contexts is not None:
        merged_graded_contexts = _graded_contexts_payload(json.dumps(graded_contexts))
    elif pricing_mode == PSA_GRADE_PRICING_MODE and grader and grade:
        _upsert_graded_context_entry(
            merged_graded_contexts,
            grader=grader,
            grade=grade,
            variant=variant,
            currency_code=str(currency_code or display_currency_code or "USD"),
            low_price=low_price,
            market_price=market_price,
            mid_price=mid_price,
            high_price=high_price,
            direct_low_price=direct_low_price,
            trend_price=trend_price,
            is_perfect=is_perfect,
            is_signed=is_signed,
            is_error=is_error,
            payload=payload,
        )

    default_fields = _default_raw_field_values(merged_raw_contexts)
    has_existing_raw_contexts = bool(_raw_context_variants(merged_raw_contexts))
    graded_only_merge = graded_contexts is not None or (pricing_mode == PSA_GRADE_PRICING_MODE and grader and grade)
    resolved_provider = provider
    if existing_row is not None and graded_only_merge and has_existing_raw_contexts:
        existing_provider = str(existing_row["provider"] or "").strip()
        if existing_provider:
            resolved_provider = existing_provider
    resolved_currency_code = str(
        display_currency_code
        or _default_display_currency_code(
            raw_contexts=merged_raw_contexts,
            graded_contexts=merged_graded_contexts,
            fallback=existing_row["display_currency_code"] if existing_row is not None else currency_code,
        )
        or "USD"
    )
    # Build the column list dynamically so the same writer works BEFORE and AFTER
    # the Phase-5 slim-table swap that drops the 4 JSON columns. The default_raw_*
    # values and the dual-write cells below are identical either way — the only
    # difference is whether the now-redundant JSON blobs are written.
    insert_columns: list[str] = [
        "card_id", "provider", "price_date", "display_currency_code",
        "default_raw_variant", "default_raw_condition",
        "default_raw_low_price", "default_raw_market_price", "default_raw_mid_price", "default_raw_high_price",
        "default_raw_direct_low_price", "default_raw_trend_price",
    ]
    insert_values: list[Any] = [
        card_id,
        resolved_provider,
        price_date,
        resolved_currency_code,
        default_raw_variant or default_fields["defaultRawVariant"],
        default_raw_condition or default_fields["defaultRawCondition"],
        default_raw_low_price if default_raw_low_price is not None else default_fields["defaultRawLowPrice"],
        default_raw_market_price if default_raw_market_price is not None else default_fields["defaultRawMarketPrice"],
        default_raw_mid_price if default_raw_mid_price is not None else default_fields["defaultRawMidPrice"],
        default_raw_high_price if default_raw_high_price is not None else default_fields["defaultRawHighPrice"],
        default_raw_direct_low_price if default_raw_direct_low_price is not None else default_fields["defaultRawDirectLowPrice"],
        default_raw_trend_price if default_raw_trend_price is not None else default_fields["defaultRawTrendPrice"],
    ]
    if has_raw_json_column:
        insert_columns.append("raw_contexts_json")
        insert_values.append(json.dumps(merged_raw_contexts))
    if has_graded_json_column:
        insert_columns.append("graded_contexts_json")
        insert_values.append(json.dumps(merged_graded_contexts))
    if has_source_url_column:
        insert_columns.append("source_url")
        insert_values.append(source_url)
    if has_source_payload_column:
        insert_columns.append("source_payload_json")
        insert_values.append(json.dumps(payload or {}))
    insert_columns.append("updated_at")
    insert_values.append(utc_now())

    # Every non-PK column gets a DO UPDATE SET clause so an existing row is
    # overwritten (mirrors the previous static UPSERT). card_id/price_date are the
    # PK conflict target and are excluded from the SET list.
    update_columns = [c for c in insert_columns if c not in ("card_id", "price_date")]
    set_clause = ", ".join(f"{c}=excluded.{c}" for c in update_columns)
    placeholders = ", ".join(["?"] * len(insert_columns))
    connection.execute(
        f"""
        INSERT INTO card_price_history_daily ({", ".join(insert_columns)})
        VALUES ({placeholders})
        ON CONFLICT(card_id, price_date) DO UPDATE SET
            {set_clause}
        """,
        insert_values,
    )

    # Phase 2 dual-write: keep the normalized cell table in lockstep with the
    # JSON row just written, in the same transaction. No-op if the Phase-1 table
    # is absent, so the sync is unaffected pre-migration or after a rollback.
    replace_price_history_cells(
        connection,
        card_id=card_id,
        provider=resolved_provider,
        price_date=price_date,
        currency_code=resolved_currency_code,
        raw_contexts=merged_raw_contexts,
        graded_contexts=merged_graded_contexts,
        updated_at=utc_now(),
    )


def price_history_rows_for_card(
    connection: sqlite3.Connection,
    card_id: str,
    *,
    provider: str,
    days: int,
    pricing_mode: str | None = None,
    variant: str | None = None,
    condition: str | None = None,
    grader: str | None = None,
    grade: str | None = None,
    is_perfect: bool | None = None,
    is_signed: bool | None = None,
    is_error: bool | None = None,
) -> list[dict[str, Any]]:
    query = """
        SELECT *
        FROM card_price_history_daily
        WHERE card_id = ? AND provider = ?
    """
    params: list[Any] = [card_id, provider]
    query += " ORDER BY price_date DESC LIMIT ?"
    params.append(max(1, int(days)))
    rows = connection.execute(query, params).fetchall()
    use_cells = price_history_cells_enabled() and _table_exists(connection, "card_price_history_cell")
    resolved_rows: list[dict[str, Any]] = []
    for row in rows:
        summary: dict[str, Any] | None = None
        resolved_variant: str | None = None
        resolved_condition: str | None = None
        resolved_mode = pricing_mode or (PSA_GRADE_PRICING_MODE if grader or grade else RAW_PRICING_MODE)
        # Main-lane COALESCE (flag-gated): on default raw reads a row's TCGCSV
        # main market wins over the Scrydex resolution, matching the headline.
        if resolved_mode != PSA_GRADE_PRICING_MODE:
            main_market = main_raw_history_market(row, variant=variant, condition=condition)
            if main_market is not None:
                summary = {"currencyCode": "USD", "market": main_market, "payload": {}}
                resolved_variant = _normalized_variant_label(_cell_field(row, "main_raw_variant"))
                resolved_condition = DEFAULT_RAW_CONDITION
        if summary is None and use_cells:
            cells = price_history_cell_rows_for_day(
                connection, card_id=card_id, price_date=str(row["price_date"])
            )
            if resolved_mode == PSA_GRADE_PRICING_MODE:
                entry = resolve_graded_entry_from_cells(
                    cells, grader=grader, grade=grade, variant=variant
                )
                summary = _cell_summary_from_row(entry) if entry is not None else None
                resolved_variant = (
                    _normalized_variant_label(_cell_field(entry, "variant_key"))
                    if entry is not None
                    else variant
                )
            else:
                resolved_variant, resolved_condition, summary = resolve_raw_summary_from_cells(
                    cells, variant=variant, condition=condition
                )
        elif summary is None:
            raw_contexts = _raw_contexts_payload(row["raw_contexts_json"])
            graded_contexts = _graded_contexts_payload(row["graded_contexts_json"])
            if resolved_mode == PSA_GRADE_PRICING_MODE:
                entry = _resolve_graded_context_entry(
                    graded_contexts,
                    grader=grader,
                    grade=grade,
                    variant=variant,
                )
                summary = _coerce_price_summary_from_entry(entry)
                resolved_variant = _normalized_variant_label(entry.get("variant")) if isinstance(entry, dict) else variant
            else:
                resolved_variant, resolved_condition, summary = _resolve_raw_context_summary(
                    raw_contexts,
                    variant=variant,
                    condition=condition,
                )
        if summary is None:
            continue
        resolved_rows.append(
            {
                "id": f"{row['card_id']}:{row['price_date']}",
                "cardID": row["card_id"],
                "pricingMode": resolved_mode,
                "provider": row["provider"],
                "date": row["price_date"],
                "currencyCode": summary.get("currencyCode") or row["display_currency_code"],
                "variant": resolved_variant,
                "condition": resolved_condition,
                "grader": str(grader or "").strip().upper() or None,
                "grade": str(grade or "").strip().upper() or None,
                "isPerfect": bool(is_perfect),
                "isSigned": bool(is_signed),
                "isError": bool(is_error),
                "low": summary.get("low"),
                "market": summary.get("market"),
                "mid": summary.get("mid"),
                "high": summary.get("high"),
                "sourceURL": row["source_url"],
                "payload": summary.get("payload") or {},
                "updatedAt": row["updated_at"],
            }
        )
    return resolved_rows


# The non-blob columns of `card_price_history_daily` that the history-row
# resolver actually reads: `price_date` (the series key + row id), the display
# currency (fallback when a summary omits currency), `source_url`, and
# `updated_at`. Projecting to these — instead of `SELECT *` — lets the batched
# read skip the fat `raw_contexts_json`/`graded_contexts_json`/
# `source_payload_json` overflow pages in cells mode (the same win the portfolio
# dashboard's `_portfolio_history_rows_by_card_id` gets). In JSON mode the two
# context blobs are re-added by the caller-supplied `include_*_json` flags.
_HISTORY_DAILY_BASE_COLUMNS = (
    "card_id",
    "provider",
    "price_date",
    "display_currency_code",
    "source_url",
    "updated_at",
    # Main-lane raw headline (TCGCSV): two thin scalar columns, needed so the
    # projected batched read can apply the flag-gated main-market COALESCE.
    "main_raw_market_price",
    "main_raw_variant",
)


def _history_daily_select_columns(
    *, include_raw_json: bool, include_graded_json: bool, table_alias: str | None = None
) -> str:
    prefix = f"{table_alias}." if table_alias else ""
    columns = [f"{prefix}{column}" for column in _HISTORY_DAILY_BASE_COLUMNS]
    columns.append(f"{prefix}raw_contexts_json" if include_raw_json else "NULL AS raw_contexts_json")
    columns.append(
        f"{prefix}graded_contexts_json" if include_graded_json else "NULL AS graded_contexts_json"
    )
    return ", ".join(columns)


def _request_min_date(req: dict[str, Any]) -> str | None:
    return str(req.get("min_date") or "")[:10] or None


def _rows_from_min_date(rows: list[Any], min_date: str | None) -> list[Any]:
    if min_date is None:
        return rows
    return [row for row in rows if str(row["price_date"] or "")[:10] >= min_date]


def price_history_rows_for_cards_batched(
    connection: sqlite3.Connection,
    requests: list[dict[str, Any]],
    *,
    provider: str,
    days: int,
    floor_slack_days: int | None = None,
    lane_scoped_cells: bool = False,
    market_only_cells: bool = False,
) -> dict[Any, list[dict[str, Any]]]:
    """Batched, projected twin of ``price_history_rows_for_card`` for the Insights
    (portfolio performance) table.

    Replaces the per-card N+1 — one ``SELECT *`` daily read per owned card, then
    one ``SELECT *`` cell read *per day per card* against the 27M-row
    ``card_price_history_cell`` table — with:

    1. ONE projected daily read over all owned ``card_id``s (``card_id IN (...)``,
       ordered ``card_id, price_date DESC`` so each card's most-recent ``days``
       rows lead), skipping the fat context-JSON overflow pages in cells mode.
    2. ONE batched, projected cell read (``price_history_cell_portfolio_rows_by_card_date``)
       over the union of ``(card_id, price_date)`` pairs the daily read produced.

    Each request is ``{"key": <opaque>, "card_id": str, "pricing_mode": str,
    "variant": str|None, "condition": str|None, "grader": str|None,
    "grade": str|None, "is_perfect"/"is_signed"/"is_error": bool|None,
    "printing_points": {price_date: {market, low}}|None}`` (``printing_points``:
    an owned non-main printing's TCGCSV cells, see ``apply_printing_point``). Returns
    ``{key: [resolved_rows]}`` where each list is byte-for-byte identical to what
    ``price_history_rows_for_card`` would return for that request (same row shape,
    same DESC ``price_date`` order, same resolver semantics).

    Opt-in read reducers (the watchlist uses both; other callers are unchanged):

    - ``floor_slack_days`` floors the daily read at each card's newest date
      minus ``days + floor_slack_days`` calendar days, so it stops walking the
      card's WHOLE history (~150 rows/card and growing) to keep the newest
      ``days``. Anchored on the card's own newest row (one covering-index
      aggregate), so a card whose prices stopped weeks ago keeps its series;
      only a card with more than ``floor_slack_days`` missing days inside the
      window loses its oldest rows.
    - ``lane_scoped_cells`` fetches cells only for the (card, day) pairs the
      main-lane COALESCE did not already price, and only on the lane each
      request resolves on (``raw`` or ``graded``). The resolved output is
      identical: raw resolution reads only raw cells, graded only graded.
    - ``market_only_cells`` (with ``lane_scoped_cells``) reads cells index-only:
      resolved rows carry ``market`` but no low/mid/high, and a cell with no
      market yields no price. For sparkline-style series that plot market.

    A request may also carry ``"min_date"`` (ISO date, inclusive): its rows
    older than that are dropped, and the card's daily/cell reads start there
    when every request on the card has one. The kept rows are exactly the
    unbounded result filtered to ``date >= min_date``."""
    if not requests:
        return {}
    day_limit = max(1, int(days))
    use_cells = price_history_cells_enabled() and _table_exists(connection, "card_price_history_cell")

    # 1. Batched, projected daily read over the union of requested card_ids. In
    #    cells mode the context blobs are never read (every price comes from the
    #    cell table), so skip them; in JSON mode keep only the side(s) some
    #    request actually needs.
    unique_card_ids = sorted({str(req["card_id"] or "").strip() for req in requests if str(req.get("card_id") or "").strip()})
    include_raw_json = (not use_cells) and any(
        (req.get("pricing_mode") or (PSA_GRADE_PRICING_MODE if req.get("grader") or req.get("grade") else RAW_PRICING_MODE)) == RAW_PRICING_MODE
        for req in requests
    )
    include_graded_json = (not use_cells) and any(
        (req.get("pricing_mode") or (PSA_GRADE_PRICING_MODE if req.get("grader") or req.get("grade") else RAW_PRICING_MODE)) == PSA_GRADE_PRICING_MODE
        for req in requests
    )
    select_columns = _history_daily_select_columns(
        include_raw_json=include_raw_json, include_graded_json=include_graded_json
    )
    # Card -> oldest min_date among its requests; a card with any unbounded
    # request reads unbounded.
    min_date_by_card: dict[str, str] = {}
    unbounded_cards: set[str] = set()
    for req in requests:
        card_id = str(req.get("card_id") or "").strip()
        bound = _request_min_date(req)
        if bound is None:
            unbounded_cards.add(card_id)
        elif card_id not in min_date_by_card or bound < min_date_by_card[card_id]:
            min_date_by_card[card_id] = bound
    for card_id in unbounded_cards:
        min_date_by_card.pop(card_id, None)

    daily_by_card: dict[str, list[sqlite3.Row]] = {}
    # (card chunk, floor date or None) — one daily read per group.
    read_groups: list[tuple[list[str], str | None]] = []
    for start in range(0, len(unique_card_ids), 400):
        chunk = unique_card_ids[start : start + 400]
        if not chunk:
            continue
        if floor_slack_days is None:
            read_groups.append((chunk, None))
            continue
        placeholders = ",".join("?" for _ in chunk)
        floor_by_card: dict[str, str] = {}
        for card_id, latest in connection.execute(
            f"""
            SELECT card_id, MAX(price_date) FROM card_price_history_daily
            WHERE provider = ? AND card_id IN ({placeholders})
            GROUP BY card_id
            """,
            (provider, *chunk),
        ):
            try:
                latest_day = datetime.fromisoformat(str(latest)[:10]).date()
            except ValueError:
                continue
            floor_by_card[str(card_id)] = (
                latest_day - timedelta(days=day_limit + max(0, int(floor_slack_days)))
            ).isoformat()
        if not floor_by_card:
            continue
        # Cards priced through the newest date share one floor; the few stale
        # ones are read together at their oldest floor. Two reads at most.
        current_floor = max(floor_by_card.values())
        current = [c for c, f in floor_by_card.items() if f == current_floor]
        stale = [c for c, f in floor_by_card.items() if f != current_floor]
        read_groups.append((current, current_floor))
        if stale:
            read_groups.append((stale, min(floor_by_card[c] for c in stale)))
    for chunk, floor_date in read_groups:
        if any(card_id in min_date_by_card for card_id in chunk):
            # Each bounded card reads from max(group floor, its min_date), in
            # one query: rows below min_date are dropped below anyway, and the
            # newest-``days`` cap keeps the same rows above it.
            bounds = []
            for card_id in sorted(chunk):
                card_floor = floor_date or ""
                bound = min_date_by_card.get(card_id)
                if bound is not None and bound > card_floor:
                    card_floor = bound
                bounds.append((card_id, card_floor))
            bounded_columns = _history_daily_select_columns(
                include_raw_json=include_raw_json,
                include_graded_json=include_graded_json,
                table_alias="d",
            )
            rows = connection.execute(
                f"""
                SELECT {bounded_columns}
                FROM json_each(?) AS b
                CROSS JOIN card_price_history_daily AS d
                WHERE d.provider = ?
                  AND d.card_id = json_extract(b.value, '$[0]')
                  AND d.price_date >= json_extract(b.value, '$[1]')
                ORDER BY d.card_id ASC, d.price_date DESC
                """,
                (json.dumps(bounds), provider),
            ).fetchall()
        else:
            placeholders = ",".join("?" for _ in chunk)
            floor_sql = " AND price_date >= ?" if floor_date else ""
            floor_params = (floor_date,) if floor_date else ()
            rows = connection.execute(
                f"""
                SELECT {select_columns}
                FROM card_price_history_daily
                WHERE provider = ? AND card_id IN ({placeholders}){floor_sql}
                ORDER BY card_id ASC, price_date DESC
                """,
                (provider, *sorted(chunk), *floor_params),
            ).fetchall()
        for row in rows:
            cid = str(row["card_id"] or "").strip()
            if not cid:
                continue
            bucket = daily_by_card.setdefault(cid, [])
            # Mirror the per-card ``ORDER BY price_date DESC LIMIT days`` window.
            if len(bucket) < day_limit:
                bucket.append(row)

    # 2. Batched, projected cell read over the union of (card_id, price_date)
    #    pairs the daily window produced (cells mode only).
    cells_by_card_date: dict[str, dict[str, list[Any]]] = {}
    if use_cells and lane_scoped_cells:
        # {lane: {card_id: {price_date}}} for only the rows that need cells.
        needed_by_lane: dict[str, dict[str, set[str]]] = {}
        for req in requests:
            card_id = str(req.get("card_id") or "").strip()
            is_graded_req = (
                req.get("pricing_mode")
                or (PSA_GRADE_PRICING_MODE if req.get("grader") or req.get("grade") else RAW_PRICING_MODE)
            ) == PSA_GRADE_PRICING_MODE
            for row in _rows_from_min_date(daily_by_card.get(card_id, []), _request_min_date(req)):
                if not is_graded_req and main_raw_history_market(
                    row, variant=req.get("variant"), condition=req.get("condition")
                ) is not None:
                    continue
                needed_by_lane.setdefault(
                    "graded" if is_graded_req else "raw", {}
                ).setdefault(card_id, set()).add(str(row["price_date"]))
        for lane, dates_by_card in needed_by_lane.items():
            # Exact pairs: a card never reads another card's dates.
            lane_cells = price_history_cell_lane_rows_by_pairs(
                connection,
                provider=provider,
                pairs=[
                    (card_id, price_date)
                    for card_id, card_dates in dates_by_card.items()
                    for price_date in card_dates
                ],
                lane=lane,
                market_only=market_only_cells,
            )
            for card_id, by_date in lane_cells.items():
                merged = cells_by_card_date.setdefault(card_id, {})
                for price_date, cells in by_date.items():
                    merged.setdefault(price_date, []).extend(cells)
    elif use_cells:
        needed_dates = sorted(
            {str(row["price_date"]) for card_rows in daily_by_card.values() for row in card_rows}
        )
        cells_by_card_date = price_history_cell_portfolio_rows_by_card_date(
            connection,
            provider=provider,
            card_ids=daily_by_card.keys(),
            price_dates=needed_dates,
        )

    results: dict[Any, list[dict[str, Any]]] = {}
    for req in requests:
        card_id = str(req["card_id"] or "").strip()
        variant = req.get("variant")
        condition = req.get("condition")
        grader = req.get("grader")
        grade = req.get("grade")
        is_perfect = req.get("is_perfect")
        is_signed = req.get("is_signed")
        is_error = req.get("is_error")
        printing_points = req.get("printing_points") or None
        resolved_mode = req.get("pricing_mode") or (
            PSA_GRADE_PRICING_MODE if grader or grade else RAW_PRICING_MODE
        )
        card_cells = cells_by_card_date.get(card_id, {}) if use_cells else {}

        resolved_rows: list[dict[str, Any]] = []
        for row in _rows_from_min_date(daily_by_card.get(card_id, []), _request_min_date(req)):
            summary: dict[str, Any] | None = None
            resolved_variant: str | None = None
            resolved_condition: str | None = None
            # Same flag-gated main-lane COALESCE as price_history_rows_for_card.
            if resolved_mode != PSA_GRADE_PRICING_MODE:
                main_market = main_raw_history_market(row, variant=variant, condition=condition)
                if main_market is not None:
                    summary = {"currencyCode": "USD", "market": main_market, "payload": {}}
                    resolved_variant = _normalized_variant_label(_cell_field(row, "main_raw_variant"))
                    resolved_condition = DEFAULT_RAW_CONDITION
            if summary is None and use_cells:
                cells = card_cells.get(str(row["price_date"]), [])
                if resolved_mode == PSA_GRADE_PRICING_MODE:
                    entry = resolve_graded_entry_from_cells(
                        cells, grader=grader, grade=grade, variant=variant
                    )
                    summary = _cell_summary_from_row(entry) if entry is not None else None
                    resolved_variant = (
                        _normalized_variant_label(_cell_field(entry, "variant_key"))
                        if entry is not None
                        else variant
                    )
                else:
                    resolved_variant, resolved_condition, summary = resolve_raw_summary_from_cells(
                        cells, variant=variant, condition=condition
                    )
            elif summary is None:
                raw_contexts = _raw_contexts_payload(row["raw_contexts_json"])
                graded_contexts = _graded_contexts_payload(row["graded_contexts_json"])
                if resolved_mode == PSA_GRADE_PRICING_MODE:
                    entry = _resolve_graded_context_entry(
                        graded_contexts, grader=grader, grade=grade, variant=variant
                    )
                    summary = _coerce_price_summary_from_entry(entry)
                    resolved_variant = _normalized_variant_label(entry.get("variant")) if isinstance(entry, dict) else variant
                else:
                    resolved_variant, resolved_condition, summary = _resolve_raw_context_summary(
                        raw_contexts, variant=variant, condition=condition
                    )
            if printing_points and resolved_mode != PSA_GRADE_PRICING_MODE:
                # Owned non-main printing: that day's TCGCSV cell (see apply_printing_point).
                resolved_variant, resolved_condition, summary = apply_printing_point(
                    connection,
                    point=printing_points.get(str(row["price_date"])[:10]),
                    variant=variant,
                    condition=condition,
                    resolved_variant=resolved_variant,
                    resolved_condition=resolved_condition,
                    summary=summary,
                )
            if summary is None:
                continue
            resolved_rows.append(
                {
                    "id": f"{row['card_id']}:{row['price_date']}",
                    "cardID": row["card_id"],
                    "pricingMode": resolved_mode,
                    "provider": row["provider"],
                    "date": row["price_date"],
                    "currencyCode": summary.get("currencyCode") or row["display_currency_code"],
                    "variant": resolved_variant,
                    "condition": resolved_condition,
                    "grader": str(grader or "").strip().upper() or None,
                    "grade": str(grade or "").strip().upper() or None,
                    "isPerfect": bool(is_perfect),
                    "isSigned": bool(is_signed),
                    "isError": bool(is_error),
                    "low": summary.get("low"),
                    "market": summary.get("market"),
                    "mid": summary.get("mid"),
                    "high": summary.get("high"),
                    "sourceURL": row["source_url"],
                    "payload": summary.get("payload") or {},
                    "updatedAt": row["updated_at"],
                }
            )
        results[req["key"]] = resolved_rows
    return results


def latest_price_history_update_for_context(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    provider: str,
    pricing_mode: str | None = None,
    variant: str | None = None,
    condition: str | None = None,
    grader: str | None = None,
    grade: str | None = None,
    is_perfect: bool | None = None,
    is_signed: bool | None = None,
    is_error: bool | None = None,
) -> str | None:
    query = """
        SELECT *
        FROM card_price_history_daily
        WHERE card_id = ? AND provider = ?
    """
    params: list[Any] = [card_id, provider]
    query += " ORDER BY price_date DESC, updated_at DESC"
    rows = connection.execute(query, params).fetchall()
    use_cells = price_history_cells_enabled() and _table_exists(connection, "card_price_history_cell")
    resolved_mode = pricing_mode or (PSA_GRADE_PRICING_MODE if grader or grade else RAW_PRICING_MODE)
    for row in rows:
        if use_cells:
            cells = price_history_cell_rows_for_day(
                connection, card_id=card_id, price_date=str(row["price_date"])
            )
            if resolved_mode == PSA_GRADE_PRICING_MODE:
                entry = resolve_graded_entry_from_cells(
                    cells, grader=grader, grade=grade, variant=variant
                )
                if entry is None:
                    continue
                if is_perfect is not None and bool(_cell_field(entry, "is_perfect")) != bool(is_perfect):
                    continue
                if is_signed is not None and bool(_cell_field(entry, "is_signed")) != bool(is_signed):
                    continue
                if is_error is not None and bool(_cell_field(entry, "is_error")) != bool(is_error):
                    continue
            else:
                _, _, summary = resolve_raw_summary_from_cells(
                    cells, variant=variant, condition=condition
                )
                if summary is None:
                    continue
        elif resolved_mode == PSA_GRADE_PRICING_MODE:
            entry = _resolve_graded_context_entry(
                _graded_contexts_payload(row["graded_contexts_json"]),
                grader=grader,
                grade=grade,
                variant=variant,
            )
            if entry is None:
                continue
            if is_perfect is not None and bool(entry.get("isPerfect")) != bool(is_perfect):
                continue
            if is_signed is not None and bool(entry.get("isSigned")) != bool(is_signed):
                continue
            if is_error is not None and bool(entry.get("isError")) != bool(is_error):
                continue
        else:
            _, _, summary = _resolve_raw_context_summary(
                _raw_contexts_payload(row["raw_contexts_json"]),
                variant=variant,
                condition=condition,
            )
            if summary is None:
                continue
        return str(row["updated_at"] or "").strip() or None
    return None


def price_snapshot_row(connection: sqlite3.Connection, card_id: str) -> sqlite3.Row | None:
    return connection.execute(
        """
        SELECT *
        FROM card_price_snapshots
        WHERE card_id = ?
        LIMIT 1
        """,
        (card_id,),
    ).fetchone()


def latest_price_history_row_for_card(
    connection: sqlite3.Connection,
    card_id: str,
    *,
    provider: str,
    as_of_date: str | None = None,
) -> sqlite3.Row | None:
    if as_of_date:
        return connection.execute(
            """
            SELECT *
            FROM card_price_history_daily
            WHERE card_id = ? AND provider = ? AND price_date <= ?
            ORDER BY price_date DESC, updated_at DESC
            LIMIT 1
            """,
            (card_id, provider, as_of_date),
        ).fetchone()
    return connection.execute(
        """
        SELECT *
        FROM card_price_history_daily
        WHERE card_id = ? AND provider = ?
        ORDER BY price_date DESC, updated_at DESC
        LIMIT 1
        """,
        (card_id, provider),
    ).fetchone()


# --- Price-trend list (per-condition raw / per-grade graded) -----------------

# Full condition-name labels keyed by the stored short code. The data carries
# "DM" for damaged (matching RAW_CONDITION_PRIORITY); we also accept "DMG".
_RAW_CONDITION_LABELS: dict[str, str] = {
    "NM": "Near Mint",
    "LP": "Lightly Played",
    "MP": "Moderately Played",
    "HP": "Heavily Played",
    "DM": "Damaged",
    "DMG": "Damaged",
}


def _price_trend_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _grade_sort_key(grade: str) -> tuple[int, float, str]:
    """Order grades high to low; numeric grades sort by value descending."""
    try:
        return (0, -float(grade), grade)
    except (TypeError, ValueError):
        return (1, 0.0, grade)


def _trend_pct_from_points(points: list[float], entry: dict[str, Any] | None) -> float | None:
    """First->last percent change; falls back to the entry's 30-day trendsPct."""
    if len(points) >= 2 and points[0] not in (None, 0):
        try:
            return (points[-1] - points[0]) / points[0] * 100.0
        except (TypeError, ZeroDivisionError):
            pass
    if isinstance(entry, dict):
        trends_pct = entry.get("trendsPct")
        if isinstance(trends_pct, dict):
            return _price_trend_float(trends_pct.get("days30"))
    return None


# Below this raw-vs-graded sanity floor we don't bother suppressing — sub-$20 raw
# noise isn't worth a "no price" surface (matches the phantom-price analysis).
_RAW_PHANTOM_MIN_USD = 20.0

# Raw must exceed the PSA 10 by this multiple to count as "phantom". A margin keeps
# thin/under-traded PSA 10 data (which can read artificially low) from suppressing a
# legit raw price that's merely near or slightly above the slab.
_RAW_PHANTOM_MARGIN = 1.5


def _amount_to_usd(
    connection: sqlite3.Connection,
    amount: float | None,
    currency_code: str | None,
) -> float | None:
    """Convert ``amount`` in ``currency_code`` to USD using the cached FX snapshot
    (read path: never blocks on a network fetch). USD/empty passes through. Returns
    None when the amount is missing or no FX rate is available for a non-USD code."""
    if not isinstance(amount, (int, float)) or isinstance(amount, bool):
        return None
    code = str(currency_code or "USD").strip().upper() or "USD"
    if code == "USD":
        return float(amount)
    snapshot = fx_rate_snapshot_for_pair(connection, code, "USD")
    rate = snapshot.get("rate") if isinstance(snapshot, dict) else None
    if not isinstance(rate, (int, float)) or isinstance(rate, bool):
        return None
    return float(amount) * float(rate)


def _is_raw_phantom_price(
    connection: sqlite3.Connection,
    raw_contexts: dict[str, Any] | None,
    graded_contexts: dict[str, Any] | None,
    *,
    served_market: float | None = None,
    served_currency: str | None = None,
) -> bool:
    """True when a SINGLE-PRINTING card's RAW NM market sits well above its OWN PSA
    10 market (USD) — an illiquid "phantom" raw price (a raw card cannot be worth
    much more than its graded slab). CURRENCY-AWARE: both sides convert to USD via
    the cached FX snapshot before comparing.

    Conservative by design:
    - **Single raw variant only.** Multi-printing cards are NEVER judged: a high-
      value parallel (e.g. Reverse Holofoil) legitimately exceeds the base printing's
      PSA 10, so a cross-variant raw-vs-slab comparison false-flags the whole card
      (it nulled common vintage Machops). One printing = unambiguous to compare.
    - No PSA 10 (or PSA 10 <= 0) -> False (never suppress when we can't compare).
    - Raw NM USD below ``_RAW_PHANTOM_MIN_USD`` -> False (skip sub-$20 trivia).
    - Suppress only when raw_nm_usd > psa10_usd * ``_RAW_PHANTOM_MARGIN``."""
    if not isinstance(raw_contexts, dict) or not isinstance(graded_contexts, dict):
        return False

    variants = raw_contexts.get("variants")
    if not isinstance(variants, dict) or len(variants) != 1:
        return False
    (variant_bucket,) = variants.values()
    if not isinstance(variant_bucket, dict):
        return False
    # ``served_market`` overrides the NM cell: the guard must judge the value
    # actually served (the TCGCSV main price when that lane wins), while the
    # single-printing gate above stays on the Scrydex variant cardinality.
    if served_market is not None:
        raw_nm_usd = _amount_to_usd(connection, served_market, served_currency)
    else:
        conditions = variant_bucket.get("conditions")
        cell = conditions.get("NM") if isinstance(conditions, dict) else None
        if not isinstance(cell, dict):
            return False
        raw_nm_usd = _amount_to_usd(connection, cell.get("market"), cell.get("currencyCode"))
    if raw_nm_usd is None or raw_nm_usd < _RAW_PHANTOM_MIN_USD:
        return False

    psa10_entry = _resolve_graded_context_entry(graded_contexts, grader="PSA", grade="10")
    if not isinstance(psa10_entry, dict):
        return False
    psa10_usd = _amount_to_usd(connection, psa10_entry.get("market"), psa10_entry.get("currencyCode"))
    if psa10_usd is None or psa10_usd <= 0:
        return False

    return raw_nm_usd > psa10_usd * _RAW_PHANTOM_MARGIN


def _is_raw_phantom_price_from_cells(
    connection: sqlite3.Connection,
    day_cells: list[Any] | None,
    *,
    served_market: float | None = None,
    served_currency: str | None = None,
) -> bool:
    """Cells twin of ``_is_raw_phantom_price`` for the cells-first CURRENT-price
    path: evaluates the same raw-NM-vs-own-PSA-10 rule on a card's latest-day
    normalized cells instead of the snapshot JSON blobs, so the cells path keeps
    the phantom suppression WITHOUT parsing the very blobs it exists to avoid.

    Mirrors the JSON rule exactly:
    - Single raw printing only (one normalized raw variant bucket across the
      day's cells; the Normal/raw/standard/"" spellings collapse to one bucket
      like the JSON variants map does).
    - The NM cell's market, FX-converted to USD, must be >= _RAW_PHANTOM_MIN_USD.
    - The card's own PSA 10 must exist with a positive USD market; suppress only
      when raw NM USD > PSA-10 USD * _RAW_PHANTOM_MARGIN.

    One deliberate asymmetry: the PSA-10 side resolves through
    ``resolve_graded_entry_from_cells``, which carries the cells-only
    corrupt-pull guard — a guard-tripped PSA 10 yields False here (no
    suppression), the conservative direction (never blanks a price the JSON
    path would show because of a *guarded* comparison target)."""
    if not day_cells:
        return False
    raw_variant_keys: set[str] = set()
    nm_cell: Any | None = None
    for cell in day_cells:
        if str(_cell_field(cell, "lane") or "") != "raw":
            continue
        match_key = _variant_match_key(_cell_field(cell, "variant_key"))
        match_key = "normal" if match_key in _NORMAL_VARIANT_MATCH_KEYS else match_key
        raw_variant_keys.add(match_key)
        if len(raw_variant_keys) > 1:
            return False
        if _normalized_condition_code(_cell_field(cell, "condition")) == "NM":
            nm_cell = cell
    if len(raw_variant_keys) != 1:
        return False
    # Same override as the JSON twin: judge the value actually served.
    if served_market is not None:
        raw_nm_usd = _amount_to_usd(connection, served_market, served_currency)
    elif nm_cell is None:
        return False
    else:
        raw_nm_usd = _amount_to_usd(
            connection, _cell_field(nm_cell, "market"), _cell_field(nm_cell, "currency_code")
        )
    if raw_nm_usd is None or raw_nm_usd < _RAW_PHANTOM_MIN_USD:
        return False

    psa10_cell = resolve_graded_entry_from_cells(day_cells, grader="PSA", grade="10")
    if psa10_cell is None:
        return False
    psa10_usd = _amount_to_usd(
        connection, _cell_field(psa10_cell, "market"), _cell_field(psa10_cell, "currency_code")
    )
    if psa10_usd is None or psa10_usd <= 0:
        return False

    return raw_nm_usd > psa10_usd * _RAW_PHANTOM_MARGIN


# How far back a trend row whose source stopped updating looks for its points.
PRICE_TREND_LOOKBACK_ROWS = 400


def card_price_trend_list(
    connection: sqlite3.Connection,
    card_id: str,
    *,
    mode: str,
    provider: str,
    variant: str | None = None,
    grader: str | None = None,
    days: int = 90,
    history_memo: dict[Any, Any] | None = None,
) -> dict[str, Any]:
    """Build a CardPriceTrendList for a card from cached pricing rows.

    ``history_memo`` (optional, caller-owned dict) shares the daily-history + cell
    reads between calls for the same card (raw and graded read the same rows).

    Read-only: reads daily history (oldest->newest point series) plus the
    current snapshot (currentPrice / trendsPct) from SQLite. No provider fetch.
    - mode='graded' -> one row per grader/grade, label/key "<grader> <grade>".
    - mode='raw'    -> one row per condition for the chosen/default variant.
    """
    normalized_mode = PSA_GRADE_PRICING_MODE if str(mode).strip().lower() == PSA_GRADE_PRICING_MODE else RAW_PRICING_MODE
    is_graded = normalized_mode == PSA_GRADE_PRICING_MODE
    response_provider = "ebay" if is_graded else "tcgplayer"

    # Decide the read source FIRST so the daily-history query can be projected.
    # On the cells path the JSON blob columns are never read (the per-day POINT
    # SERIES is resolved from the normalized cell table), so selecting only
    # `price_date` keeps the query on the covering index
    # (card_id, provider, price_date, updated_at) and avoids a cold-cache scan of
    # the large raw/graded context blobs — the dominant cost on a card's first
    # PDP open. The snapshot below stays on card_price_snapshots JSON regardless.
    use_cells = price_history_cells_enabled() and _table_exists(connection, "card_price_history_cell")

    window = max(1, int(days))

    def _load_history(limit: int) -> tuple[list[Any], dict[str, list[Any]]]:
        """The NEWEST `limit` daily rows, served oldest->newest, plus their cells."""
        memo_key = (card_id, provider, use_cells)
        if history_memo is not None:
            held = history_memo.get(memo_key)
            if held is not None and held[0] >= limit:
                # The newest `limit` of a longer newest-first load are its tail.
                rows_held, cells_held = held[1][-limit:], held[2]
                dates = {str(r["price_date"]) for r in rows_held}
                return list(rows_held), {d: c for d, c in cells_held.items() if d in dates}
        fetched_pair = _load_history_uncached(limit)
        if history_memo is not None:
            history_memo[memo_key] = (limit, fetched_pair[0], fetched_pair[1])
        return fetched_pair

    def _load_history_uncached(limit: int) -> tuple[list[Any], dict[str, list[Any]]]:
        columns = "price_date" if use_cells else "price_date, raw_contexts_json, graded_contexts_json"
        fetched = connection.execute(
            f"""
            SELECT {columns}
            FROM card_price_history_daily
            WHERE card_id = ? AND provider = ?
            ORDER BY price_date DESC, updated_at DESC
            LIMIT ?
            """,
            (card_id, provider, limit),
        ).fetchall()
        fetched = list(reversed(fetched))
        cells: dict[str, list[Any]] = (
            price_history_cell_trend_rows_by_date(
                connection,
                card_id=card_id,
                provider=provider,
                price_dates=[str(r["price_date"]) for r in fetched],
            )
            if use_cells
            else {}
        )
        return fetched, cells

    history_rows, cells_by_date = _load_history(window)
    snapshot_row = price_snapshot_row(connection, card_id)

    # A source can stop updating while daily rows keep coming (TCGCSV writes a
    # row every day; a keyless Scrydex leaves conditions/graded frozen). A row
    # with < 2 points in the newest window then reads its own newest `window`
    # points from a longer lookback, loaded once and only when needed.
    lookback: list[tuple[list[Any], dict[str, list[Any]]]] = []

    def _lookback_history() -> tuple[list[Any], dict[str, list[Any]]]:
        if not lookback:
            lookback.append(_load_history(max(window, PRICE_TREND_LOOKBACK_ROWS)))
        return lookback[0]

    rows: list[dict[str, Any]] = []
    currency_code = "USD"

    if is_graded:
        grader_filter = str(grader or "").strip().upper() or None
        # Honor the selected printing (e.g. "First Edition Holofoil" vs
        # "Unlimited Holofoil") so the per-grade row price matches the headline.
        # None falls back to the base printing inside the resolvers.
        graded_variant = variant
        snapshot_graded = (
            _graded_contexts_payload(snapshot_row["graded_contexts_json"]) if snapshot_row is not None else _empty_graded_contexts()
        )
        snapshot_graders = snapshot_graded.get("graders") if isinstance(snapshot_graded.get("graders"), dict) else {}
        # Junk graded prices (999999 placeholders, a grade that dwarfs all its
        # siblings) are dropped here, judged against EVERY grader before the
        # grader filter, so search facets and "Worth grading?" see the same rows.
        from price_quality import graded_price_guard  # local: price_quality imports this module

        usd_rates: dict[str, float | None] = {}

        def _to_usd(amount: Any, currency: Any) -> float | None:
            value = _price_trend_float(amount)
            if value is None:
                return None
            code = str(currency or "USD").strip().upper() or "USD"
            if code not in usd_rates:  # one FX lookup per currency, not per point
                usd_rates[code] = _amount_to_usd(connection, 1.0, code)
            rate = usd_rates[code]
            return value * rate if rate is not None else None

        junk_guard = graded_price_guard(snapshot_graded, variant=graded_variant, to_usd=_to_usd)

        # Collect the (grader, grade) pairs that appear in the snapshot, in a
        # stable grader order with grades high->low.
        ordered_pairs: list[tuple[str, str]] = []
        for grader_key in sorted(snapshot_graders.keys()):
            if grader_filter and grader_key != grader_filter:
                continue
            grade_map = snapshot_graders.get(grader_key)
            if not isinstance(grade_map, dict):
                continue
            for grade_key in sorted(grade_map.keys(), key=_grade_sort_key):
                if junk_guard.is_rejected(grader_key, grade_key):
                    continue
                ordered_pairs.append((grader_key, grade_key))

        def _graded_points(source_rows: list[Any], source_cells: dict[str, list[Any]], grader_key: str, grade_key: str) -> list[float]:
            points: list[float] = []
            point_currency = None
            current_entry = _resolve_graded_context_entry(
                snapshot_graded, grader=grader_key, grade=grade_key, variant=graded_variant
            )
            if isinstance(current_entry, dict):
                point_currency = current_entry.get("currencyCode")
            for row in source_rows:
                if use_cells:
                    cell = resolve_graded_entry_from_cells(
                        source_cells.get(str(row["price_date"]), []),
                        grader=grader_key,
                        grade=grade_key,
                        variant=graded_variant,
                    )
                    market = _price_trend_float(_cell_field(cell, "market")) if cell is not None else None
                else:
                    entry = _resolve_graded_context_entry(
                        _graded_contexts_payload(row["graded_contexts_json"]),
                        grader=grader_key,
                        grade=grade_key,
                        variant=graded_variant,
                    )
                    market = _price_trend_float(entry.get("market")) if isinstance(entry, dict) else None
                if market is not None and not junk_guard.rejects_amount(
                    grader_key, grade_key, market, _to_usd(market, point_currency)
                ):
                    points.append(market)
            return points

        for grader_key, grade_key in ordered_pairs:
            points = _graded_points(history_rows, cells_by_date, grader_key, grade_key)
            if len(points) < 2:
                points = _graded_points(*_lookback_history(), grader_key, grade_key)[-window:]
            snapshot_entry = _resolve_graded_context_entry(
                snapshot_graded,
                grader=grader_key,
                grade=grade_key,
                variant=graded_variant,
            )
            current_price = _price_trend_float(snapshot_entry.get("market")) if isinstance(snapshot_entry, dict) else None
            if not points and current_price is None:
                continue
            if isinstance(snapshot_entry, dict) and str(snapshot_entry.get("currencyCode") or "").strip():
                currency_code = str(snapshot_entry.get("currencyCode"))
            label = f"{grader_key} {grade_key}"
            rows.append(
                {
                    "label": label,
                    "key": label,
                    "currentPrice": current_price,
                    "currencyCode": currency_code,
                    "points": points,
                    "trendPct": _trend_pct_from_points(points, snapshot_entry),
                }
            )
        return {"mode": PSA_GRADE_PRICING_MODE, "provider": response_provider, "rows": rows}

    # Raw mode.
    snapshot_raw = (
        _raw_contexts_payload(snapshot_row["raw_contexts_json"]) if snapshot_row is not None else _empty_raw_contexts()
    )
    if snapshot_row is not None:
        # The printing we QUOTE must be resolvable here, or the fallback below
        # serves another printing's condition ladder under its label.
        snapshot_raw = with_served_main_printing(snapshot_row, snapshot_raw)
    # Suppress illiquid "phantom" raw prices (raw NM > own PSA 10): null the
    # currentPrice and flag the row so the trend surface matches the headline read.
    snapshot_graded_for_phantom = (
        _graded_contexts_payload(snapshot_row["graded_contexts_json"]) if snapshot_row is not None else _empty_graded_contexts()
    )
    raw_is_phantom = _is_raw_phantom_price(connection, snapshot_raw, snapshot_graded_for_phantom)
    resolved_variant = _normalized_variant_label(variant) if variant else None
    if resolved_variant is None or not _raw_context_conditions(snapshot_raw, resolved_variant):
        default_variant, _, _ = _resolve_default_raw_context(snapshot_raw)
        resolved_variant = default_variant or resolved_variant

    condition_codes = _raw_context_conditions(snapshot_raw, resolved_variant) if resolved_variant else []
    # Order NM->LP->MP->HP->DM(G); unknown codes trail in their natural order.
    priority_index = {code: idx for idx, code in enumerate(RAW_CONDITION_PRIORITY)}
    ordered_conditions = sorted(
        condition_codes,
        key=lambda code: (priority_index.get(code, len(RAW_CONDITION_PRIORITY)), code),
    )

    # Main-lane per-day override (flag-gated): the NM series of a printing with
    # its own raw_main cells serves those points; days without a cell keep the
    # Scrydex value — the accepted mixed series (no backfill before the cell epoch).
    # TCGCSV keeps syncing after Scrydex history stops, so NM's window is the
    # newest `days` dates across BOTH sources, not just the Scrydex rows.
    window_dates = [str(r["price_date"]) for r in history_rows]
    main_points_by_date: dict[str, dict[str, Any]] = {}
    if resolved_variant:
        main_points_by_date = main_raw_cell_points_by_variant_date(
            connection,
            card_id=card_id,
            start_date=min(window_dates) if window_dates else None,
        ).get(_variant_match_key(resolved_variant), {})
    rows_by_date = {str(r["price_date"]): r for r in history_rows}
    nm_dates = sorted(set(window_dates) | set(main_points_by_date))[-window:]

    def _raw_points(
        dates: list[str],
        source_rows_by_date: dict[str, Any],
        source_cells: dict[str, list[Any]],
        condition_code: str,
        main_by_date: dict[str, dict[str, Any]],
    ) -> list[tuple[str, float]]:
        points: list[tuple[str, float]] = []
        for price_date in dates:
            main_point = main_by_date.get(price_date)
            if main_point is not None:
                points.append((price_date, main_point["market"]))
                continue
            row = source_rows_by_date.get(price_date)
            if row is None:
                continue
            if use_cells:
                cell = raw_cell_exact_from_cells(
                    source_cells.get(str(row["price_date"]), []),
                    variant=resolved_variant,
                    condition=condition_code,
                )
                market = _price_trend_float(_cell_field(cell, "market")) if cell is not None else None
            else:
                entry = _raw_context_entry(
                    _raw_contexts_payload(row["raw_contexts_json"]),
                    variant=resolved_variant,
                    condition=condition_code,
                )
                market = _price_trend_float(entry.get("market")) if isinstance(entry, dict) else None
            if market is not None:
                points.append((price_date, market))
        return points

    for condition_code in ordered_conditions:
        is_main = condition_code == DEFAULT_RAW_CONDITION
        main_by_date = main_points_by_date if is_main else {}
        dated_points = _raw_points(nm_dates if is_main else window_dates, rows_by_date, cells_by_date, condition_code, main_by_date)
        if len(dated_points) < 2:
            older_rows, older_cells = _lookback_history()
            dated_points = _raw_points(
                [str(r["price_date"]) for r in older_rows],
                {str(r["price_date"]): r for r in older_rows},
                older_cells,
                condition_code,
                {},
            )[-window:]
        points = [value for _, value in dated_points]
        snapshot_entry = _raw_context_entry(snapshot_raw, variant=resolved_variant, condition=condition_code)
        current_price = _price_trend_float(snapshot_entry.get("market")) if isinstance(snapshot_entry, dict) else None
        if not points and current_price is None:
            continue
        if isinstance(snapshot_entry, dict) and str(snapshot_entry.get("currencyCode") or "").strip():
            currency_code = str(snapshot_entry.get("currencyCode"))
        if is_main and main_by_date:
            # The headline is TCGCSV (USD) here: judge its own days only, never Scrydex fill-ins.
            insight_series = [(d, v) for d, v in dated_points if d in main_by_date]
            insight_currency = "USD"
        else:
            insight_series, insight_currency = dated_points, currency_code
        row_dict: dict[str, Any] = {
            "label": _RAW_CONDITION_LABELS.get(condition_code, condition_code),
            "key": condition_code,
            "currentPrice": current_price,
            "currencyCode": currency_code,
            "points": points,
            "trendPct": _trend_pct_from_points(points, snapshot_entry),
            "insight": compute_price_insight(insight_series, currency_code=insight_currency),
        }
        if raw_is_phantom:
            row_dict["currentPrice"] = None
            row_dict["points"] = []
            row_dict["trendPct"] = None
            row_dict["insight"] = None
            row_dict["suppressionReason"] = "phantom"
        rows.append(row_dict)
    return {"mode": RAW_PRICING_MODE, "provider": response_provider, "rows": rows}


def upsert_fx_rate_snapshot(
    connection: sqlite3.Connection,
    *,
    base_currency: str,
    quote_currency: str,
    rate: float,
    source: str,
    effective_at: str | None = None,
    source_url: str | None = None,
    payload: dict[str, Any] | None = None,
) -> None:
    snapshot_id = f"{base_currency.upper()}:{quote_currency.upper()}:{source}"
    connection.execute(
        """
        INSERT INTO fx_rate_snapshots (
            id, base_currency, quote_currency, rate, source, effective_at,
            source_url, source_payload_json, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            rate=excluded.rate,
            effective_at=excluded.effective_at,
            source_url=excluded.source_url,
            source_payload_json=excluded.source_payload_json,
            updated_at=excluded.updated_at
        """,
        (
            snapshot_id,
            base_currency.upper(),
            quote_currency.upper(),
            rate,
            source,
            effective_at,
            source_url,
            json.dumps(payload or {}),
            utc_now(),
        ),
    )


def fx_rate_snapshot_for_pair(
    connection: sqlite3.Connection,
    base_currency: str,
    quote_currency: str,
) -> dict[str, Any] | None:
    row = connection.execute(
        """
        SELECT *
        FROM fx_rate_snapshots
        WHERE base_currency = ? AND quote_currency = ?
        ORDER BY updated_at DESC
        LIMIT 1
        """,
        (base_currency.upper(), quote_currency.upper()),
    ).fetchone()
    if row is None:
        return None
    updated_at = row["updated_at"]
    is_fresh = False
    if updated_at:
        try:
            refreshed = datetime.fromisoformat(str(updated_at))
            is_fresh = datetime.now(timezone.utc) - refreshed <= timedelta(hours=24)
        except ValueError:
            is_fresh = False
    return {
        "id": row["id"],
        "baseCurrency": row["base_currency"],
        "quoteCurrency": row["quote_currency"],
        "rate": row["rate"],
        "source": row["source"],
        "effectiveAt": row["effective_at"],
        "sourceURL": row["source_url"],
        "refreshedAt": row["updated_at"],
        "payload": _json_load(row["source_payload_json"], {}),
        "isFresh": is_fresh,
    }


def price_snapshot_for_card(
    connection: sqlite3.Connection,
    card_id: str,
    *,
    pricing_mode: str,
    grader: str | None = None,
    grade: str | None = None,
    variant: str | None = None,
    condition: str | None = None,
) -> dict[str, Any] | None:
    query = """
        SELECT *
        FROM card_price_snapshots
        WHERE card_id = ?
    """
    row = connection.execute(query, (card_id,)).fetchone()
    if row is None:
        return None
    updated_at = row["updated_at"]
    is_fresh = False
    if updated_at:
        try:
            refreshed = datetime.fromisoformat(str(updated_at))
            is_fresh = datetime.now(timezone.utc) - refreshed <= timedelta(hours=24)
        except ValueError:
            is_fresh = False
    raw_contexts = _raw_contexts_payload(row["raw_contexts_json"])
    graded_contexts = _graded_contexts_payload(row["graded_contexts_json"])
    payload = _json_load(row["source_payload_json"], {})
    summary: dict[str, Any] | None = None
    resolved_variant: str | None = None
    resolved_payload: dict[str, Any] = {}
    # The requested (pre-resolution) context drives the main-lane eligibility
    # and source stamp below; ``variant`` is mutated by the raw resolution.
    requested_variant = variant
    requested_condition = condition
    main_summary: dict[str, Any] | None = None
    if pricing_mode == PSA_GRADE_PRICING_MODE:
        entry = _resolve_graded_context_entry(graded_contexts, grader=grader, grade=grade, variant=variant)
        summary = _coerce_price_summary_from_entry(entry)
        if summary is None:
            return None
        resolved_variant = _normalized_variant_label(entry.get("variant")) if isinstance(entry, dict) else variant
        resolved_payload = summary.get("payload") or {}
        resolved_condition = None
    else:
        # Main-lane intercept (flag-gated): a fresh TCGCSV main price serves the
        # default raw read before any Scrydex resolution runs.
        main_summary = resolve_main_raw_summary_from_row(row, variant=variant, condition=condition)
        if main_summary is not None:
            summary = main_summary
            resolved_variant = main_summary["variant"]
            resolved_condition = main_summary["condition"]
        else:
            resolved_variant, resolved_condition, summary = _resolve_raw_context_summary(
                raw_contexts,
                variant=variant or row["default_raw_variant"],
                condition=condition or DEFAULT_RAW_CONDITION,
            )
            if summary is None and row["default_raw_market_price"] is not None:
                summary = {
                    "currencyCode": row["display_currency_code"],
                    "low": row["default_raw_low_price"],
                    "market": row["default_raw_market_price"],
                    "mid": row["default_raw_mid_price"],
                    "high": row["default_raw_high_price"],
                    "directLow": row["default_raw_direct_low_price"],
                    "trend": row["default_raw_trend_price"],
                    "payload": {},
                }
                resolved_condition = row["default_raw_condition"]
        if summary is None:
            return None
        resolved_payload = summary.get("payload") or {}
        variant = resolved_variant
    result = {
        "id": row["card_id"],
        "cardID": row["card_id"],
        "pricingMode": "psa_grade_estimate" if pricing_mode == PSA_GRADE_PRICING_MODE else pricing_mode,
        "provider": row["provider"],
        "source": row["provider"],
        "grader": str(grader or "").strip().upper() or None,
        "grade": str(grade or "").strip().upper() or None,
        "variant": resolved_variant if pricing_mode == PSA_GRADE_PRICING_MODE else (variant or row["default_raw_variant"]),
        "currencyCode": summary.get("currencyCode") or row["display_currency_code"],
        "low": summary.get("low"),
        "market": summary.get("market"),
        "mid": summary.get("mid"),
        "high": summary.get("high"),
        "directLow": summary.get("directLow"),
        "trend": summary.get("trend"),
        "trendsPct": summary.get("trendsPct"),
        "sourceURL": row["source_url"],
        "updatedAt": row["source_updated_at"],
        "refreshedAt": row["updated_at"],
        "pricingTier": resolved_payload.get("pricingTier") if resolved_payload else payload.get("pricingTier"),
        "confidenceLabel": resolved_payload.get("confidenceLabel") if resolved_payload else payload.get("confidenceLabel"),
        "confidenceLevel": resolved_payload.get("confidenceLevel") if resolved_payload else payload.get("confidenceLevel"),
        "compCount": resolved_payload.get("compCount") if resolved_payload else payload.get("compCount"),
        "recentCompCount": resolved_payload.get("recentCompCount") if resolved_payload else payload.get("recentCompCount"),
        "lastSoldPrice": resolved_payload.get("lastSalePrice") if resolved_payload else payload.get("lastSalePrice"),
        "lastSoldAt": resolved_payload.get("lastSaleDate") if resolved_payload else payload.get("lastSaleDate"),
        "bucketKey": resolved_payload.get("bucketKey") if resolved_payload else payload.get("bucketKey"),
        "methodologySummary": resolved_payload.get("summary") if resolved_payload else payload.get("summary"),
        "payload": resolved_payload if resolved_payload else payload,
        "isFresh": is_fresh,
    }
    # Source stamp on DEFAULT raw reads only (flag-gated so the DTO stays
    # byte-identical with the flag off). ``provider``/``source`` keep meaning
    # the snapshot-row provider; the served condition is stamped because the RN
    # owned-copy gate matches on it.
    if pricing_mode != PSA_GRADE_PRICING_MODE and raw_main_price_enabled():
        if main_summary is not None:
            result["condition"] = DEFAULT_RAW_CONDITION
            result["mainPriceSource"] = RAW_MAIN_PRICE_SOURCE_TCGCSV
            stamp_main_raw_refresh(result, row)
        elif _is_default_main_raw_read(
            variant=requested_variant,
            condition=requested_condition,
            main_raw_variant=_cell_field(row, "main_raw_variant"),
        ):
            result["mainPriceSource"] = RAW_MAIN_PRICE_SOURCE_SCRYDEX
    return result


def contextual_pricing_summary_for_card(
    connection: sqlite3.Connection,
    card_id: str,
    grader: str | None = None,
    grade: str | None = None,
    variant: str | None = None,
    condition: str | None = None,
) -> dict[str, Any] | None:
    if grader or grade:
        return price_snapshot_for_card(
            connection,
            card_id,
            pricing_mode=PSA_GRADE_PRICING_MODE,
            grader=grader,
            grade=grade,
            variant=variant,
        )
    return price_snapshot_for_card(
        connection,
        card_id,
        pricing_mode=RAW_PRICING_MODE,
        variant=variant,
        condition=condition,
    )


def _slab_recent_sales_source_key(source: str, variant_key: str | None) -> str:
    """Compose the cache `source` token with an optional printing dimension so
    1st-Edition and Unlimited comps (now edition-specific eBay queries) don't
    collide under one (card_id, grader, grade, source) key. `variant_key=None` —
    or the DEFAULT raw printing ("Normal"/"Raw") — preserves the prior bare key
    exactly, so existing cache rows still round-trip. Only a real, non-default
    printing is normalized + slugified and appended after a `#` separator
    (e.g. "ebay#firstedition" vs "ebay#unlimitedholofoil")."""
    base = str(source or "").strip().lower()
    if not variant_key:
        return base
    normalized = _normalized_variant_label(variant_key)
    if normalized == DEFAULT_RAW_VARIANT:
        return base
    slug = re.sub(r"[^a-z0-9]+", "", normalized.lower())
    if not slug:
        return base
    return f"{base}#{slug}"


def slab_recent_sales_cache(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    grader: str,
    grade: str,
    source: str = "ebay",
    variant_key: str | None = None,
    limit: int = 5,
) -> dict[str, Any] | None:
    normalized_card_id = str(card_id or "").strip()
    normalized_grader = str(grader or "").strip().upper()
    normalized_grade = str(grade or "").strip().upper()
    normalized_source = _slab_recent_sales_source_key(source, variant_key)
    if not normalized_card_id or not normalized_grader or not normalized_grade or not normalized_source:
        return None
    if not _table_exists(connection, "slab_recent_sales_cache"):
        return None

    cache_row = connection.execute(
        """
        SELECT *
        FROM slab_recent_sales_cache
        WHERE card_id = ?
          AND grader = ?
          AND grade = ?
          AND source = ?
        LIMIT 1
        """,
        (normalized_card_id, normalized_grader, normalized_grade, normalized_source),
    ).fetchone()
    if cache_row is None:
        return None

    safe_limit = max(1, min(int(limit), 25))
    key = (normalized_card_id, normalized_grader, normalized_grade, normalized_source)
    has_sales_table = _table_exists(connection, "slab_recent_sales")
    # Legacy PPT rows (`ppt:` ids, from the cancelled vendor) are never served.
    sale_rows = connection.execute(
        """
        SELECT *
        FROM slab_recent_sales
        WHERE card_id = ?
          AND grader = ?
          AND grade = ?
          AND source = ?
          AND (source_sale_id IS NULL OR source_sale_id NOT LIKE 'ppt:%')
        ORDER BY rank ASC, sold_at DESC, id ASC
        LIMIT ?
        """,
        (*key, safe_limit),
    ).fetchall() if has_sales_table else []
    # A key still holding legacy rows is stale whatever its age, so the next
    # refresh rebuilds it. Index-bounded to this key's rows.
    has_legacy_rows = bool(has_sales_table and connection.execute(
        """
        SELECT 1
        FROM slab_recent_sales
        WHERE card_id = ?
          AND grader = ?
          AND grade = ?
          AND source = ?
          AND (source_sale_id LIKE 'ppt:%' OR source_payload_json LIKE '%"priceSource": "ppt"%')
        LIMIT 1
        """,
        key,
    ).fetchone())

    return {
        "cardID": cache_row["card_id"],
        "grader": cache_row["grader"],
        "grade": cache_row["grade"],
        "source": cache_row["source"],
        "status": cache_row["status"],
        "resultCount": int(cache_row["result_count"] or 0),
        "fetchedAt": cache_row["fetched_at"],
        "sourceURL": cache_row["source_url"],
        "sourcePayload": _json_load(cache_row["source_payload_json"], {}),
        "createdAt": cache_row["created_at"],
        "updatedAt": cache_row["updated_at"],
        "hasLegacyRows": has_legacy_rows,
        "sales": [_slab_recent_sale_from_row(row) for row in sale_rows],
    }


def _slab_recent_sale_from_row(row: sqlite3.Row) -> dict[str, Any]:
    payload = _json_load(row["source_payload_json"], {})
    price = row["price"]
    currency_code = row["currency_code"]
    spotlight = payload.get("_spotlight") if isinstance(payload, dict) else None
    if isinstance(spotlight, dict) and spotlight.get("priceSource") == "ppt":
        # Legacy row repriced from PPT: serve Scrydex's own number.
        price = spotlight.get("scrydexPrice")
        currency_code = str(spotlight.get("scrydexCurrency") or "").strip().upper() or currency_code
    return {
        "id": row["id"],
        "cardID": row["card_id"],
        "grader": row["grader"],
        "grade": row["grade"],
        "source": row["source"],
        "sourceSaleID": row["source_sale_id"],
        "rank": int(row["rank"] or 0),
        "title": row["title"],
        "soldAt": row["sold_at"],
        "price": price,
        "currencyCode": currency_code,
        "listingURL": row["listing_url"],
        "variant": row["variant"],
        "sourcePayload": payload,
    }


def _shared_subtype_printing_by_market(printings: Any, main_key: str, main_market: float) -> str | None:
    """The one printing among several that share TCGplayer subtype ``main_key``
    whose market IS the main price, else None. Base Set Charizard base1-4:
    Scrydex's Metal ($290.27) and Unlimited Holofoil ($1,001.05) both carry
    subtype "Holofoil", so the cell map keys them by label and the bare
    "Holofoil" main ($1,001.05) matched neither, surfacing as an NM-only
    duplicate chip that broke the condition picker (2026-11-21). The price
    picks the printing; zero or several matches stay unmerged."""
    try:
        entries = json.loads(printings) if isinstance(printings, str) else printings
    except (TypeError, ValueError):
        return None
    if not isinstance(entries, dict):
        return None
    wanted = normalize_variant_key(main_key)
    matches = [
        str(label)
        for label, entry in entries.items()
        if isinstance(entry, dict)
        and normalize_variant_key(entry.get("subTypeName")) == wanted
        and (market := _coerce_price_float(entry.get("market"))) is not None
        and abs(market - main_market) <= 0.005
    ]
    return matches[0] if len(matches) == 1 else None


def served_main_printing_alias(row: Any) -> tuple[str | None, str | None]:
    """``(main_raw_variant, Scrydex label)`` when the TCGCSV main printing is a
    Scrydex printing that TCGplayer spells differently, else ``(None, None)``.

    Computer Search base1-71: TCGplayer sells it as product 42417, subtype bare
    "Normal"; Scrydex calls that product "unlimited". The TCGCSV sync already
    recorded the match in ``main_raw_printings_json`` as
    ``{"Unlimited": {"subTypeName": "Normal", ...}}`` (Unlimited's own product,
    claimed by no other printing of the card, whose only priced subtype is
    Normal). Two checks make the main that same row: its subtype is the cell key
    the sync wrote for exactly one printing, and its market is that printing's
    market (same product + subtype in one sync write). A subtype several
    printings share merges only into the single one whose market equals the
    main's. Anything short of that (no map entry, no or several price matches,
    a different number) keeps the printings apart: a wrong merge is worse than
    a duplicate chip. Not freshness-gated;
    it states identity, not price."""
    if row is None:
        return None, None
    main_key = str(_cell_field(row, "main_raw_variant") or "").strip()
    main_market = _coerce_price_float(_cell_field(row, "main_raw_market_price"))
    if not main_key or main_market is None:
        return None, None
    printings = _cell_field(row, "main_raw_printings_json")
    label = printing_labels_by_cell_key(printings).get(main_key) or _shared_subtype_printing_by_market(
        printings, main_key, main_market
    )
    if not label:
        return None, None
    if _variant_match_key(label) == _variant_match_key(printing_label(main_key)):
        return None, None  # TCGplayer and Scrydex already agree on the name
    try:
        entry = json.loads(printings) if isinstance(printings, str) else printings
        entry_market = _coerce_price_float(entry[label].get("market"))
    except (TypeError, ValueError, KeyError, AttributeError):
        return None, None
    if entry_market is None or abs(entry_market - main_market) > 0.005:
        return None, None
    return main_key, label


def with_served_main_printing(row: Any, raw_contexts: dict[str, Any]) -> dict[str, Any]:
    """Add the main lane's own printing to `raw_contexts` as an NM-only entry
    when Scrydex has no printing under that label, or add its NM when Scrydex
    lists the printing without one.

    Scrydex decides which printings a card HAS, and it is sometimes missing one
    TCGplayer sells: One Piece P-043 is a single product carrying a Normal
    ($89.78) and a Foil ($460.66), and Scrydex lists only the Foil. Without
    this, asking for the printing we QUOTE finds nothing and every caller
    silently falls back to the Scrydex default — serving the Foil's ladder
    under a "Normal" label (user, 2026-09-16).

    Returns the input unchanged on every other path — flag off, main
    absent/stale, or the label already present with an NM — so a Scrydex-only read stays
    byte-identical. Lives here, not on the service, because three separate
    surfaces load raw contexts from a snapshot row and all three must agree.
    """
    summary = resolve_main_raw_summary_from_row(row)  # flag + freshness gated
    if summary is None:
        return raw_contexts
    label = _normalized_variant_label(summary.get("variant"))
    if not label:
        return raw_contexts
    variants = raw_contexts.get("variants")
    variants = variants if isinstance(variants, dict) else {}
    # TCGplayer's name for a printing Scrydex already lists ("Normal" for
    # Computer Search's "Unlimited") is that printing, not a second chip.
    _, alias = served_main_printing_alias(row)
    if alias is not None and any(_variant_match_key(existing) == _variant_match_key(alias) for existing in variants):
        label = alias
    match = _variant_match_key(label)
    existing_label = next((existing for existing in variants if _variant_match_key(existing) == match), None)
    if existing_label is not None:
        # Scrydex lists the printing but may not price its NM (Espeon ex
        # ex10-102: Holofoil LP/MP/DM only), and the NM-first default would
        # then land on a cheap sibling printing. Give it the quoted NM.
        existing = variants[existing_label]
        conditions = existing.get("conditions") if isinstance(existing, dict) else None
        if not isinstance(conditions, dict) or DEFAULT_RAW_CONDITION in conditions:
            return raw_contexts
        variant_key = str(existing.get("variantKey") or match or existing_label.lower().replace(" ", ""))
        label = existing_label
    else:
        conditions = {}
        variant_key = match or label.lower().replace(" ", "")
    entry = {
        "variant": label,
        "variantKey": variant_key,
        "condition": DEFAULT_RAW_CONDITION,
        "currencyCode": "USD",
        "low": summary.get("low"),
        "market": summary.get("market"),
        "mid": summary.get("mid"),
        "high": summary.get("high"),
        "directLow": summary.get("directLow"),
        "trend": summary.get("trend"),
        "trendsPct": None,
        "payload": {
            "provider": TCGCSV_PROVIDER,
            "variantKey": variant_key,
            "variant": label,
            "condition": DEFAULT_RAW_CONDITION,
        },
    }
    updated = dict(raw_contexts)
    updated["variants"] = {
        **variants,
        label: {
            "variant": label,
            "variantKey": variant_key,
            "conditions": {DEFAULT_RAW_CONDITION: entry, **conditions},
        },
    }
    return updated


def remember_ebay_listing_images(
    connection: sqlite3.Connection, ebay_items: dict[str, dict[str, Any]] | None
) -> int:
    """Persist every listing photo eBay just handed us, keyed by item id.

    Browse stops answering ~90 days after a listing ends, but the image itself
    stays served. Recording the URL the one time we can ask is what makes an
    old comp keep its photo instead of going grey forever. Returns how many
    rows were written."""
    if not ebay_items or not _table_exists(connection, "ebay_listing_images"):
        return 0
    now = utc_now()
    rows = [
        (str(item_id).strip(), url, now, now)
        for item_id, item in ebay_items.items()
        if str(item_id or "").strip()
        and isinstance(item, dict)
        and (url := str(item.get("imageURL") or "").strip())
    ]
    if not rows:
        return 0
    connection.executemany(
        """
        INSERT INTO ebay_listing_images (item_id, image_url, first_seen_at, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
            image_url = excluded.image_url,
            last_seen_at = excluded.last_seen_at
        """,
        rows,
    )
    return len(rows)


def ebay_listing_images_by_item_id(
    connection: sqlite3.Connection, item_ids: Iterable[str]
) -> dict[str, str]:
    """Stored photo URLs for the given eBay item ids. Empty when the table is
    absent, so a database that has not taken the patch yet behaves exactly as
    before."""
    if not _table_exists(connection, "ebay_listing_images"):
        return {}
    unique = sorted({str(item_id).strip() for item_id in item_ids if str(item_id or "").strip()})
    if not unique:
        return {}
    found: dict[str, str] = {}
    # Chunked to stay clear of SQLite's variable limit on a card with many comps.
    for start in range(0, len(unique), 400):
        chunk = unique[start:start + 400]
        placeholders = ",".join("?" for _ in chunk)
        for row in connection.execute(
            f"SELECT item_id, image_url FROM ebay_listing_images WHERE item_id IN ({placeholders})",
            chunk,
        ).fetchall():
            url = str(_cell_field(row, "image_url") or "").strip()
            if url:
                found[str(_cell_field(row, "item_id"))] = url
    return found


def replace_slab_recent_sales_cache(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    grader: str,
    grade: str,
    source: str = "ebay",
    variant_key: str | None = None,
    sales: list[dict[str, Any]] | None = None,
    fetched_at: str | None = None,
    source_url: str | None = None,
    source_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    normalized_card_id = str(card_id or "").strip()
    normalized_grader = str(grader or "").strip().upper()
    normalized_grade = str(grade or "").strip().upper()
    normalized_source = _slab_recent_sales_source_key(source, variant_key)
    if not normalized_card_id or not normalized_grader or not normalized_grade or not normalized_source:
        raise ValueError("card_id, grader, grade, and source are required")
    if not _card_exists(connection, normalized_card_id):
        raise ValueError("card_id does not exist")
    if not _table_exists(connection, "slab_recent_sales_cache") or not _table_exists(connection, "slab_recent_sales"):
        raise ValueError("slab recent sales schema is not installed")

    recorded_at = str(fetched_at or utc_now()).strip() or utc_now()
    normalized_sales = [dict(sale or {}) for sale in (sales or [])]
    status = "available" if normalized_sales else "no_results"
    now = utc_now()
    connection.execute(
        """
        INSERT INTO slab_recent_sales_cache (
            card_id, grader, grade, source, status, result_count, fetched_at,
            source_url, source_payload_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(card_id, grader, grade, source) DO UPDATE SET
            status=excluded.status,
            result_count=excluded.result_count,
            fetched_at=excluded.fetched_at,
            source_url=excluded.source_url,
            source_payload_json=excluded.source_payload_json,
            updated_at=excluded.updated_at
        """,
        (
            normalized_card_id,
            normalized_grader,
            normalized_grade,
            normalized_source,
            status,
            len(normalized_sales),
            recorded_at,
            str(source_url or "").strip() or None,
            json.dumps(source_payload or {}),
            now,
            now,
        ),
    )
    connection.execute(
        """
        DELETE FROM slab_recent_sales
        WHERE card_id = ?
          AND grader = ?
          AND grade = ?
          AND source = ?
        """,
        (normalized_card_id, normalized_grader, normalized_grade, normalized_source),
    )
    for index, sale in enumerate(normalized_sales, start=1):
        source_sale_id = str(sale.get("sourceSaleID") or sale.get("source_sale_id") or "").strip() or None
        sale_id = "|".join(
            [
                "slab-recent-sale",
                normalized_card_id,
                normalized_grader,
                normalized_grade,
                normalized_source,
                source_sale_id or str(index),
            ]
        )
        connection.execute(
            """
            INSERT INTO slab_recent_sales (
                id, card_id, grader, grade, source, source_sale_id, rank, title,
                sold_at, price, currency_code, listing_url, variant,
                source_payload_json, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sale_id,
                normalized_card_id,
                normalized_grader,
                normalized_grade,
                normalized_source,
                source_sale_id,
                int(sale.get("rank") or index),
                str(sale.get("title") or "").strip() or None,
                str(sale.get("soldAt") or sale.get("sold_at") or "").strip() or None,
                None if sale.get("price") is None else float(sale.get("price")),
                str(sale.get("currencyCode") or sale.get("currency") or "").strip().upper() or None,
                str(sale.get("listingURL") or sale.get("url") or "").strip() or None,
                str(sale.get("variant") or "").strip() or None,
                json.dumps(sale.get("sourcePayload") if isinstance(sale.get("sourcePayload"), dict) else sale),
                now,
            ),
        )
    return slab_recent_sales_cache(
        connection,
        card_id=normalized_card_id,
        grader=normalized_grader,
        grade=normalized_grade,
        source=normalized_source,
        limit=max(1, len(normalized_sales) or 1),
    ) or {
        "cardID": normalized_card_id,
        "grader": normalized_grader,
        "grade": normalized_grade,
        "source": normalized_source,
        "status": status,
        "resultCount": len(normalized_sales),
        "fetchedAt": recorded_at,
        "sourceURL": source_url,
        "sourcePayload": source_payload or {},
        "sales": [],
    }


def card_ebay_listings_cache(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    grader: str,
    grade: str,
    variant: str | None = None,
) -> dict[str, Any] | None:
    """Read the cached "Lowest Listed" (active eBay listings) response blob for a
    card+grader+grade+variant, or None if absent. The caller decides freshness."""
    normalized_card_id = str(card_id or "").strip()
    normalized_grader = str(grader or "").strip().upper()
    normalized_grade = str(grade or "").strip().upper()
    normalized_variant = str(variant or "").strip()
    if not normalized_card_id or not normalized_grader or not normalized_grade:
        return None
    if not _table_exists(connection, "card_ebay_listings_cache"):
        return None
    row = connection.execute(
        """
        SELECT *
        FROM card_ebay_listings_cache
        WHERE card_id = ? AND grader = ? AND grade = ? AND variant = ?
        LIMIT 1
        """,
        (normalized_card_id, normalized_grader, normalized_grade, normalized_variant),
    ).fetchone()
    if row is None:
        return None
    return {
        "cardID": row["card_id"],
        "grader": row["grader"],
        "grade": row["grade"],
        "variant": row["variant"],
        "status": row["status"],
        "statusReason": row["status_reason"],
        "resultCount": int(row["result_count"] or 0),
        "fetchedAt": row["fetched_at"],
        "payload": _json_load(row["payload_json"], {}),
    }


def replace_card_ebay_listings_cache(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    grader: str,
    grade: str,
    variant: str | None = None,
    status: str,
    status_reason: str | None = None,
    result_count: int = 0,
    payload: dict[str, Any] | None = None,
    fetched_at: str | None = None,
) -> dict[str, Any] | None:
    """Upsert the cached active-eBay-listings response blob. Callers should only
    cache SUCCESSFUL fetches (status 'available'); transient failures stay live."""
    normalized_card_id = str(card_id or "").strip()
    normalized_grader = str(grader or "").strip().upper()
    normalized_grade = str(grade or "").strip().upper()
    normalized_variant = str(variant or "").strip()
    if not normalized_card_id or not normalized_grader or not normalized_grade:
        raise ValueError("card_id, grader, and grade are required")
    if not _card_exists(connection, normalized_card_id):
        raise ValueError("card_id does not exist")
    if not _table_exists(connection, "card_ebay_listings_cache"):
        raise ValueError("card_ebay_listings_cache schema is not installed")
    now = utc_now()
    recorded_at = str(fetched_at or now).strip() or now
    connection.execute(
        """
        INSERT INTO card_ebay_listings_cache (
            card_id, grader, grade, variant, status, status_reason,
            result_count, fetched_at, payload_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(card_id, grader, grade, variant) DO UPDATE SET
            status=excluded.status,
            status_reason=excluded.status_reason,
            result_count=excluded.result_count,
            fetched_at=excluded.fetched_at,
            payload_json=excluded.payload_json,
            updated_at=excluded.updated_at
        """,
        (
            normalized_card_id,
            normalized_grader,
            normalized_grade,
            normalized_variant,
            str(status),
            str(status_reason) if status_reason is not None else None,
            int(result_count or 0),
            recorded_at,
            json.dumps(payload or {}),
            now,
            now,
        ),
    )
    return card_ebay_listings_cache(
        connection,
        card_id=normalized_card_id,
        grader=normalized_grader,
        grade=normalized_grade,
        variant=normalized_variant,
    )


def upsert_card_price_summary(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    source: str,
    currency_code: str,
    variant: str | None,
    low_price: float | None,
    market_price: float | None,
    mid_price: float | None,
    high_price: float | None,
    direct_low_price: float | None,
    trend_price: float | None,
    source_updated_at: str | None,
    source_url: str | None,
    payload: dict[str, Any] | None,
) -> None:
    upsert_price_snapshot(
        connection,
        card_id=card_id,
        provider=source,
        pricing_mode=RAW_PRICING_MODE,
        currency_code=currency_code,
        variant=variant,
        condition=DEFAULT_RAW_CONDITION,
        low_price=low_price,
        market_price=market_price,
        mid_price=mid_price,
        high_price=high_price,
        direct_low_price=direct_low_price,
        trend_price=trend_price,
        source_updated_at=source_updated_at,
        source_url=source_url,
        payload=payload,
    )


def upsert_slab_price_snapshot(
    connection: sqlite3.Connection,
    *,
    card_id: str,
    grader: str,
    grade: str,
    variant: str | None = None,
    pricing_tier: str,
    currency_code: str,
    low_price: float | None,
    market_price: float | None,
    mid_price: float | None,
    high_price: float | None,
    last_sale_price: float | None,
    last_sale_date: str | None,
    comp_count: int,
    recent_comp_count: int,
    confidence_level: int,
    confidence_label: str,
    bucket_key: str | None,
    source_url: str | None,
    source: str,
    summary: str | None,
    payload: dict[str, Any] | None,
) -> None:
    snapshot_payload = dict(payload or {})
    snapshot_payload.update(
        {
            "pricingTier": pricing_tier,
            "lastSalePrice": last_sale_price,
            "lastSaleDate": last_sale_date,
            "compCount": comp_count,
            "recentCompCount": recent_comp_count,
            "confidenceLevel": confidence_level,
            "confidenceLabel": confidence_label,
            "bucketKey": bucket_key,
            "summary": summary,
        }
    )
    upsert_price_snapshot(
        connection,
        card_id=card_id,
        provider=source,
        pricing_mode=PSA_GRADE_PRICING_MODE,
        grader=grader,
        grade=grade,
        variant=variant or DEFAULT_RAW_VARIANT,
        currency_code=currency_code,
        low_price=low_price,
        market_price=market_price,
        mid_price=mid_price,
        high_price=high_price,
        is_perfect=bool(snapshot_payload.get("isPerfect")),
        is_signed=bool(snapshot_payload.get("isSigned")),
        is_error=bool(snapshot_payload.get("isError")),
        source_url=source_url,
        payload=snapshot_payload,
    )


def upsert_scan_event(
    connection: sqlite3.Connection,
    *,
    scan_id: str,
    owner_user_id: str | None = None,
    request_payload: dict[str, Any],
    response_payload: dict[str, Any],
    matcher_source: str,
    matcher_version: str,
    created_at: str | None = None,
    predicted_card_id: str | None = None,
    selected_card_id: str | None = None,
    selected_rank: int | None = None,
    was_top_prediction: bool | None = None,
    selection_source: str | None = None,
    confirmed_card_id: str | None = None,
    confirmation_source: str | None = None,
    deck_entry_id: str | None = None,
    confidence: str | None = None,
    review_disposition: str | None = None,
    correction_type: str | None = None,
    resolver_mode: str | None = None,
    resolver_path: str | None = None,
    completed_at: str | None = None,
    confirmed_at: str | None = None,
) -> None:
    connection.execute(
        """
        INSERT INTO scan_events (
            scan_id, owner_user_id, created_at, resolver_mode, resolver_path,
            request_json, response_json, matcher_source, matcher_version,
            predicted_card_id, selected_card_id, selected_rank, was_top_prediction,
            selection_source, confirmed_card_id, confirmation_source, deck_entry_id,
            confidence, review_disposition, correction_type, completed_at, confirmed_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(scan_id) DO UPDATE SET
            owner_user_id=COALESCE(excluded.owner_user_id, scan_events.owner_user_id),
            resolver_mode=excluded.resolver_mode,
            resolver_path=excluded.resolver_path,
            request_json=excluded.request_json,
            response_json=excluded.response_json,
            matcher_source=excluded.matcher_source,
            matcher_version=excluded.matcher_version,
            predicted_card_id=excluded.predicted_card_id,
            selected_card_id=excluded.selected_card_id,
            selected_rank=excluded.selected_rank,
            was_top_prediction=excluded.was_top_prediction,
            selection_source=excluded.selection_source,
            confirmed_card_id=excluded.confirmed_card_id,
            confirmation_source=excluded.confirmation_source,
            deck_entry_id=excluded.deck_entry_id,
            confidence=excluded.confidence,
            review_disposition=excluded.review_disposition,
            correction_type=excluded.correction_type,
            completed_at=excluded.completed_at,
            confirmed_at=excluded.confirmed_at
        """,
        (
            scan_id,
            owner_user_id,
            created_at or utc_now(),
            resolver_mode,
            resolver_path,
            json.dumps(request_payload or {}),
            json.dumps(response_payload or {}),
            matcher_source,
            matcher_version,
            predicted_card_id,
            selected_card_id,
            selected_rank,
            None if was_top_prediction is None else (1 if was_top_prediction else 0),
            selection_source,
            confirmed_card_id,
            confirmation_source,
            deck_entry_id,
            confidence,
            review_disposition,
            correction_type,
            completed_at,
            confirmed_at,
        ),
    )


def replace_scan_prediction_candidates(
    connection: sqlite3.Connection,
    *,
    scan_id: str,
    candidates: list[dict[str, Any]],
) -> None:
    if not _table_exists(connection, "scan_prediction_candidates"):
        return

    connection.execute("DELETE FROM scan_prediction_candidates WHERE scan_id = ?", (scan_id,))
    for rank, candidate in enumerate(candidates, start=1):
        candidate_payload = candidate.get("candidate") or {}
        card_id = str(candidate_payload.get("id") or "").strip()
        if not _card_exists(connection, card_id):
            continue
        connection.execute(
            """
            INSERT INTO scan_prediction_candidates (
                scan_id, rank, card_id, final_score, candidate_json
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                scan_id,
                rank,
                card_id,
                float(candidate.get("finalScore") or 0.0),
                json.dumps(candidate),
            ),
        )


def replace_scan_price_observations(
    connection: sqlite3.Connection,
    *,
    scan_id: str,
    candidates: list[dict[str, Any]],
    observed_at: str | None = None,
) -> None:
    if not _table_exists(connection, "scan_price_observations"):
        return

    connection.execute("DELETE FROM scan_price_observations WHERE scan_id = ?", (scan_id,))
    recorded_at = observed_at or utc_now()
    for rank, candidate in enumerate(candidates, start=1):
        candidate_payload = candidate.get("candidate") or {}
        card_id = str(candidate_payload.get("id") or "").strip()
        if not _card_exists(connection, card_id):
            continue
        pricing = candidate_payload.get("pricing") or {}
        connection.execute(
            """
            INSERT INTO scan_price_observations (
                scan_id, rank, card_id, pricing_source, pricing_mode, grader, grade,
                variant, currency_code, low_price, market_price, mid_price, high_price,
                trend_price, source_updated_at, snapshot_updated_at, observed_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                scan_id,
                rank,
                card_id,
                pricing.get("source"),
                pricing.get("pricingMode"),
                pricing.get("grader"),
                pricing.get("grade"),
                pricing.get("variant"),
                pricing.get("currencyCode"),
                pricing.get("low"),
                pricing.get("market"),
                pricing.get("mid"),
                pricing.get("high"),
                pricing.get("trend"),
                pricing.get("updatedAt") or pricing.get("sourceUpdatedAt"),
                pricing.get("refreshedAt"),
                recorded_at,
            ),
        )


def upsert_scan_artifact(
    connection: sqlite3.Connection,
    *,
    scan_id: str,
    owner_user_id: str | None = None,
    source_object_path: str | None = None,
    normalized_object_path: str | None = None,
    source_width: int | None = None,
    source_height: int | None = None,
    normalized_width: int | None = None,
    normalized_height: int | None = None,
    camera_zoom_factor: float | None = None,
    capture_source: str | None = None,
    upload_status: str = "uploaded",
    uploaded_at: str | None = None,
    artifact_version: str = "v1",
    created_at: str | None = None,
) -> None:
    connection.execute(
        """
        INSERT INTO scan_artifacts (
            scan_id, owner_user_id, source_object_path, normalized_object_path, source_width, source_height,
            normalized_width, normalized_height, camera_zoom_factor, capture_source,
            upload_status, uploaded_at, artifact_version, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(scan_id) DO UPDATE SET
            owner_user_id=COALESCE(excluded.owner_user_id, scan_artifacts.owner_user_id),
            source_object_path=excluded.source_object_path,
            normalized_object_path=excluded.normalized_object_path,
            source_width=excluded.source_width,
            source_height=excluded.source_height,
            normalized_width=excluded.normalized_width,
            normalized_height=excluded.normalized_height,
            camera_zoom_factor=excluded.camera_zoom_factor,
            capture_source=excluded.capture_source,
            upload_status=excluded.upload_status,
            uploaded_at=excluded.uploaded_at,
            artifact_version=excluded.artifact_version
        """,
        (
            scan_id,
            owner_user_id,
            source_object_path,
            normalized_object_path,
            source_width,
            source_height,
            normalized_width,
            normalized_height,
            camera_zoom_factor,
            capture_source,
            upload_status,
            uploaded_at or utc_now(),
            artifact_version,
            created_at or utc_now(),
        ),
    )


def insert_card_transaction(
    connection: sqlite3.Connection,
    *,
    transaction_id: str,
    owner_user_id: str,
    kind: str,
    amount_cents: int | None,
    currency_code: str,
    occurred_at: str,
    item_count: int = 1,
    note: str | None = None,
    photo_object_path: str | None = None,
    photo_upload_status: str | None = None,
    photo_uploaded_at: str | None = None,
    photo_width: int | None = None,
    photo_height: int | None = None,
    image_url: str | None = None,
    payment_method: str | None = None,
    created_at: str | None = None,
) -> None:
    connection.execute(
        """
        INSERT INTO card_transactions (
            id, owner_user_id, kind, amount_cents, item_count, currency_code, note,
            photo_object_path, photo_upload_status, photo_uploaded_at,
            photo_width, photo_height, image_url, payment_method, occurred_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            transaction_id,
            owner_user_id,
            kind,
            amount_cents,
            item_count,
            currency_code,
            note,
            photo_object_path,
            photo_upload_status,
            photo_uploaded_at,
            photo_width,
            photo_height,
            image_url,
            payment_method,
            occurred_at,
            created_at or utc_now(),
        ),
    )


def list_card_transactions(
    connection: sqlite3.Connection,
    *,
    owner_user_id: str,
    kind: str | None = None,
    limit: int | None = None,
    offset: int = 0,
) -> list[dict[str, Any]]:
    clauses = ["owner_user_id = ?"]
    params: list[Any] = [owner_user_id]
    if kind:
        clauses.append("kind = ?")
        params.append(kind)
    where = " AND ".join(clauses)
    sql = (
        "SELECT id, owner_user_id, kind, amount_cents, item_count, currency_code, note, "
        "photo_object_path, photo_upload_status, photo_uploaded_at, "
        "photo_width, photo_height, image_url, payment_method, occurred_at, created_at "
        f"FROM card_transactions WHERE {where} "
        "ORDER BY occurred_at DESC, id DESC"
    )
    if limit is not None:
        sql += " LIMIT ? OFFSET ?"
        params.extend([int(limit), int(offset)])
    rows = connection.execute(sql, tuple(params)).fetchall()
    return [dict(row) for row in rows]


def get_card_transaction(
    connection: sqlite3.Connection,
    *,
    transaction_id: str,
    owner_user_id: str,
) -> dict[str, Any] | None:
    row = connection.execute(
        "SELECT id, owner_user_id, kind, amount_cents, item_count, currency_code, note, "
        "photo_object_path, photo_upload_status, photo_uploaded_at, "
        "photo_width, photo_height, image_url, payment_method, occurred_at, created_at "
        "FROM card_transactions WHERE id = ? AND owner_user_id = ?",
        (transaction_id, owner_user_id),
    ).fetchone()
    if row is None:
        return None
    return dict(row)


def delete_card_transaction(
    connection: sqlite3.Connection,
    *,
    transaction_id: str,
    owner_user_id: str,
) -> bool:
    cursor = connection.execute(
        "DELETE FROM card_transactions WHERE id = ? AND owner_user_id = ?",
        (transaction_id, owner_user_id),
    )
    return cursor.rowcount > 0


def deck_entry_storage_key(
    *,
    card_id: str,
    grader: str | None = None,
    grade: str | None = None,
    cert_number: str | None = None,
    variant_name: str | None = None,
    condition: str | None = None,
) -> str:
    normalized_card_id = str(card_id or "").strip()
    normalized_variant_name = str(variant_name or "").strip() or None
    normalized_condition = str(condition or "").strip().lower() or None
    is_slab_entry = any(str(value or "").strip() for value in (grader, grade, cert_number))

    if not is_slab_entry:
        if not normalized_variant_name and normalized_condition in {None, "", "near_mint"}:
            return f"raw|{normalized_card_id}"
        return "|".join(
            [
                "raw",
                normalized_card_id,
                normalized_variant_name or "",
                normalized_condition or "near_mint",
            ]
        )

    if not any(str(value or "").strip() for value in (grader, grade, cert_number, variant_name)):
        return f"raw|{normalized_card_id}"
    return "|".join(
        [
            "slab",
            normalized_card_id,
            str(grader or "").strip(),
            str(grade or "").strip(),
            str(cert_number or "").strip(),
            normalized_variant_name or "",
        ]
    )


def append_deck_entry_event(
    connection: sqlite3.Connection,
    *,
    owner_user_id: str | None = None,
    deck_entry_id: str,
    card_id: str,
    event_kind: str,
    quantity_delta: int = 0,
    unit_price: float | None = None,
    total_price: float | None = None,
    currency_code: str | None = None,
    payment_method: str | None = None,
    condition: str | None = None,
    grader: str | None = None,
    grade: str | None = None,
    cert_number: str | None = None,
    variant_name: str | None = None,
    sale_id: str | None = None,
    source_scan_id: str | None = None,
    source_confirmation_id: str | None = None,
    created_at: str | None = None,
    event_id: str | None = None,
) -> str | None:
    if not _table_exists(connection, "deck_entry_events"):
        return None

    normalized_event_id = str(event_id or "").strip() or f"{event_kind}:{uuid.uuid4().hex}"
    connection.execute(
        """
        INSERT INTO deck_entry_events (
            id, owner_user_id, deck_entry_id, card_id, event_kind, quantity_delta, unit_price,
            total_price, currency_code, payment_method, condition,
            grader, grade, cert_number, variant_name, sale_id,
            source_scan_id, source_confirmation_id, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            owner_user_id=COALESCE(excluded.owner_user_id, deck_entry_events.owner_user_id),
            deck_entry_id=excluded.deck_entry_id,
            card_id=excluded.card_id,
            event_kind=excluded.event_kind,
            quantity_delta=excluded.quantity_delta,
            unit_price=excluded.unit_price,
            total_price=excluded.total_price,
            currency_code=excluded.currency_code,
            payment_method=excluded.payment_method,
            condition=excluded.condition,
            grader=excluded.grader,
            grade=excluded.grade,
            cert_number=excluded.cert_number,
            variant_name=excluded.variant_name,
            sale_id=excluded.sale_id,
            source_scan_id=excluded.source_scan_id,
            source_confirmation_id=excluded.source_confirmation_id,
            created_at=excluded.created_at
        """,
        (
            normalized_event_id,
            owner_user_id,
            deck_entry_id,
            card_id,
            event_kind,
            int(quantity_delta or 0),
            None if unit_price is None else float(unit_price),
            None if total_price is None else float(total_price),
            str(currency_code or "").strip() or None,
            str(payment_method or "").strip() or None,
            str(condition or "").strip() or None,
            str(grader or "").strip() or None,
            str(grade or "").strip() or None,
            str(cert_number or "").strip() or None,
            str(variant_name or "").strip() or None,
            str(sale_id or "").strip() or None,
            str(source_scan_id or "").strip() or None,
            str(source_confirmation_id or "").strip() or None,
            created_at or utc_now(),
        ),
    )
    return normalized_event_id


def record_sale_event(
    connection: sqlite3.Connection,
    *,
    owner_user_id: str,
    deck_entry_id: str,
    card_id: str,
    quantity: int = 1,
    unit_price: float | None = None,
    currency_code: str | None = None,
    payment_method: str | None = None,
    sale_source: str = "manual",
    show_session_id: str | None = None,
    note: str | None = None,
    sold_at: str | None = None,
    paid_at: str | None = None,
    source_scan_id: str | None = None,
    source_confirmation_id: str | None = None,
) -> str | None:
    if not _table_exists(connection, "sale_events"):
        return None

    # Use the broader SELECT only when the Collections-redesign columns exist on
    # deck_entries (otherwise older test databases blow up). _table_columns is
    # cheap and called once per sale.
    deck_entry_columns = _table_columns(connection, "deck_entries")
    has_listing_columns = (
        "cost_basis_cents" in deck_entry_columns
        and "listing_url" in deck_entry_columns
        and "listing_price_cents" in deck_entry_columns
        and "listed_at" in deck_entry_columns
    )
    if has_listing_columns:
        row = connection.execute(
            """
            SELECT
                quantity,
                cost_basis_total,
                condition,
                grader,
                grade,
                cert_number,
                variant_name,
                cost_basis_cents,
                listing_url,
                listing_price_cents,
                listed_at
            FROM deck_entries
            WHERE id = ?
              AND owner_user_id = ?
            LIMIT 1
            """,
            (deck_entry_id, owner_user_id),
        ).fetchone()
    else:
        row = connection.execute(
            """
            SELECT quantity, cost_basis_total, condition, grader, grade, cert_number, variant_name
            FROM deck_entries
            WHERE id = ?
              AND owner_user_id = ?
            LIMIT 1
            """,
            (deck_entry_id, owner_user_id),
        ).fetchone()
    if row is None:
        return None

    current_quantity = max(0, int(row["quantity"] or 0))
    normalized_quantity = max(1, int(quantity))
    if normalized_quantity > current_quantity:
        raise ValueError("sale quantity exceeds deck quantity")

    current_cost_basis_total = float(row["cost_basis_total"] or 0.0)
    cost_basis_unit_price = None
    cost_basis_total = 0.0
    if current_quantity > 0 and current_cost_basis_total > 0:
        cost_basis_unit_price = current_cost_basis_total / float(current_quantity)
        cost_basis_total = round(cost_basis_unit_price * normalized_quantity, 2)
    remaining_cost_basis_total = round(max(0.0, current_cost_basis_total - cost_basis_total), 2)

    # Per-unit cents snapshot: prefer the explicit `cost_basis_cents` column on
    # the inventory row (new field). Fall back to deriving from cost_basis_total
    # / quantity only when the new field is null but the legacy total is set.
    cost_basis_per_unit_cents: int | None = None
    if has_listing_columns:
        raw_cost_basis_cents = row["cost_basis_cents"]
        if raw_cost_basis_cents is not None:
            try:
                cost_basis_per_unit_cents = int(raw_cost_basis_cents)
            except (TypeError, ValueError):
                cost_basis_per_unit_cents = None
    if cost_basis_per_unit_cents is None and cost_basis_unit_price is not None:
        try:
            cost_basis_per_unit_cents = int(round(float(cost_basis_unit_price) * 100.0))
        except (TypeError, ValueError):
            cost_basis_per_unit_cents = None

    sale_id = f"sale:{uuid.uuid4().hex}"
    normalized_sold_at = sold_at or utc_now()
    normalized_paid_at = str(paid_at or "").strip() or None
    normalized_unit_price = None if unit_price is None else float(unit_price)
    total_price = None if normalized_unit_price is None else normalized_unit_price * normalized_quantity

    # profit_cents = (sold_price_cents − cost_basis_per_unit_cents) × quantity
    profit_cents: int | None = None
    if (
        cost_basis_per_unit_cents is not None
        and normalized_unit_price is not None
    ):
        try:
            unit_price_cents = int(round(float(normalized_unit_price) * 100.0))
            profit_cents = (unit_price_cents - cost_basis_per_unit_cents) * normalized_quantity
        except (TypeError, ValueError):
            profit_cents = None

    # Listing snapshot — only captured when the deck row had an active listing.
    last_listing_snapshot_json: str | None = None
    if has_listing_columns:
        listing_url_value = str(row["listing_url"] or "").strip() if row["listing_url"] is not None else ""
        if listing_url_value:
            try:
                listing_price_cents_value = (
                    int(row["listing_price_cents"]) if row["listing_price_cents"] is not None else None
                )
            except (TypeError, ValueError):
                listing_price_cents_value = None
            listed_at_value = str(row["listed_at"] or "").strip() if row["listed_at"] is not None else None
            last_listing_snapshot_json = json.dumps(
                {
                    "listing_url": listing_url_value,
                    "listing_price_cents": listing_price_cents_value,
                    "listed_at": listed_at_value or None,
                }
            )

    sale_columns = _table_columns(connection, "sale_events")
    has_redesign_sale_columns = (
        "cost_basis_per_unit_cents" in sale_columns
        and "profit_cents" in sale_columns
        and "last_listing_snapshot" in sale_columns
    )
    if has_redesign_sale_columns:
        connection.execute(
            """
            INSERT INTO sale_events (
                id, owner_user_id, deck_entry_id, card_id, quantity, unit_price, total_price,
                currency_code, payment_method, cost_basis_total, cost_basis_unit_price,
                sale_source, show_session_id, note, sold_at, paid_at,
                source_scan_id, source_confirmation_id, created_at,
                cost_basis_per_unit_cents, profit_cents, last_listing_snapshot
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sale_id,
                owner_user_id,
                deck_entry_id,
                card_id,
                normalized_quantity,
                normalized_unit_price,
                total_price,
                str(currency_code or "").strip() or None,
                str(payment_method or "").strip() or None,
                cost_basis_total if cost_basis_total > 0 else 0.0,
                cost_basis_unit_price,
                str(sale_source or "manual").strip() or "manual",
                str(show_session_id or "").strip() or None,
                str(note or "").strip() or None,
                normalized_sold_at,
                normalized_paid_at,
                str(source_scan_id or "").strip() or None,
                str(source_confirmation_id or "").strip() or None,
                utc_now(),
                cost_basis_per_unit_cents,
                profit_cents,
                last_listing_snapshot_json,
            ),
        )
    else:
        connection.execute(
            """
            INSERT INTO sale_events (
                id, owner_user_id, deck_entry_id, card_id, quantity, unit_price, total_price,
                currency_code, payment_method, cost_basis_total, cost_basis_unit_price,
                sale_source, show_session_id, note, sold_at, paid_at,
                source_scan_id, source_confirmation_id, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sale_id,
                owner_user_id,
                deck_entry_id,
                card_id,
                normalized_quantity,
                normalized_unit_price,
                total_price,
                str(currency_code or "").strip() or None,
                str(payment_method or "").strip() or None,
                cost_basis_total if cost_basis_total > 0 else 0.0,
                cost_basis_unit_price,
                str(sale_source or "manual").strip() or "manual",
                str(show_session_id or "").strip() or None,
                str(note or "").strip() or None,
                normalized_sold_at,
                normalized_paid_at,
                str(source_scan_id or "").strip() or None,
                str(source_confirmation_id or "").strip() or None,
                utc_now(),
            ),
        )

    # Clear the active listing fields on the inventory row when we snapshotted
    # a listing into the sale (idempotent — only writes the columns that exist).
    if has_listing_columns and last_listing_snapshot_json is not None:
        connection.execute(
            """
            UPDATE deck_entries
            SET listing_url = NULL,
                listing_price_cents = NULL,
                listed_at = NULL
            WHERE id = ?
              AND owner_user_id = ?
            """,
            (deck_entry_id, owner_user_id),
        )
    if normalized_paid_at is not None:
        connection.execute(
            """
            UPDATE deck_entries
            SET quantity = quantity - ?,
                cost_basis_total = ?,
                updated_at = ?
            WHERE id = ?
              AND owner_user_id = ?
            """,
            (
                normalized_quantity,
                remaining_cost_basis_total,
                normalized_sold_at,
                deck_entry_id,
                owner_user_id,
            ),
        )
        append_deck_entry_event(
            connection,
            owner_user_id=owner_user_id,
            deck_entry_id=deck_entry_id,
            card_id=card_id,
            event_kind="sale",
            quantity_delta=-normalized_quantity,
            total_price=total_price,
            unit_price=normalized_unit_price,
            currency_code=currency_code,
            payment_method=payment_method,
            sale_id=sale_id,
            source_scan_id=source_scan_id,
            source_confirmation_id=source_confirmation_id,
            created_at=normalized_sold_at,
        )
    return sale_id


# --- holding equivalence ------------------------------------------------------
#
# `identity_key` spells the printing literally, so the same physical holding can
# be written under two keys: rows from before clients sent a printing carry
# variant_name NULL ("raw|<card>"), while today's scan/PDP adds send the printing
# the row shows ("raw|<card>|Holofoil|near_mint"). Equivalence treats a
# printing-less holding as the printing it DISPLAYS as (the card's main raw
# printing), so those merge instead of becoming two holdings.


def deck_printing_match_key(
    variant_name: str | None,
    *,
    grader: str | None = None,
    grade: str | None = None,
) -> str:
    """Spelling-insensitive printing key; '' = no printing. A grade label stored
    as the variant ("PSA 10", an old slab bug) or "Raw" is not a printing."""
    text = str(variant_name or "").strip()
    if not text:
        return ""
    text = re.sub(r"\b1st\b", "First", text, flags=re.IGNORECASE)
    key = re.sub(r"[^a-z0-9]+", "", text.lower())
    if key in {"", "raw"}:
        return ""
    grade_label = re.sub(r"[^a-z0-9]+", "", f"{grader or ''}{grade or ''}".lower())
    if grade_label and key == grade_label:
        return ""
    return key


def card_main_printing_profile(connection: sqlite3.Connection, card_id: str) -> tuple[str, frozenset[str]]:
    """(match key of the printing a printing-less holding displays as — the
    TCGCSV main printing, else Scrydex's default — and every printing key the
    card is known to have)."""
    row = None
    for columns in (
        "default_raw_variant, main_raw_variant, raw_contexts_json, main_raw_printings_json",
        "default_raw_variant, raw_contexts_json",
    ):
        try:
            row = connection.execute(
                f"SELECT {columns} FROM card_price_snapshots WHERE card_id = ? LIMIT 1",
                (str(card_id or "").strip(),),
            ).fetchone()
            break
        except sqlite3.OperationalError:
            row = None
    if row is None:
        return "", frozenset()
    keys = set(row.keys())
    main_variant = row["main_raw_variant"] if "main_raw_variant" in keys else None
    default_key = deck_printing_match_key(main_variant) or deck_printing_match_key(row["default_raw_variant"])
    printings: set[str] = set()
    raw_contexts = _json_load(row["raw_contexts_json"], {})
    variants = raw_contexts.get("variants") if isinstance(raw_contexts, dict) else None
    if isinstance(variants, dict):
        printings.update(deck_printing_match_key(label) for label in variants)
    if "main_raw_printings_json" in keys:
        main_printings = _json_load(row["main_raw_printings_json"], {})
        if isinstance(main_printings, dict):
            printings.update(deck_printing_match_key(label) for label in main_printings)
    printings.discard("")
    if default_key:
        printings.add(default_key)
    return default_key, frozenset(printings)


def printing_less_holding_matches(printing_key: str, profile: tuple[str, frozenset[str]]) -> bool:
    """Does a holding with no printing stand for `printing_key` on this card?"""
    default_key, printings = profile
    if not printing_key:
        return True
    if default_key:
        return printing_key == default_key
    # No main/default printing on record: only unambiguous when the card has
    # (at most) this one printing.
    return printings <= {printing_key}


def _deck_condition_match_key(condition: str | None) -> str:
    return str(condition or "").strip().lower() or "near_mint"


def _deck_slab_fields_key(row_or_values: Any) -> tuple[str, str, str]:
    grader, grade, cert_number = row_or_values
    return (
        str(grader or "").strip().upper(),
        str(grade or "").strip().upper(),
        str(cert_number or "").strip().upper(),
    )


def find_equivalent_deck_entry(
    connection: sqlite3.Connection,
    *,
    owner_user_id: str,
    card_id: str,
    grader: str | None = None,
    grade: str | None = None,
    cert_number: str | None = None,
    variant_name: str | None = None,
    condition: str | None = None,
    collection_id: str | None = None,
    exclude_deck_entry_id: str | None = None,
) -> sqlite3.Row | None:
    """The owner's existing holding that `(card, printing, condition, grade)`
    denotes when its identity_key is spelled differently: printing case/spelling
    ("holofoil" vs "Holofoil", "1st" vs "First"), a printing-less legacy row vs
    the card's main printing, a grade label leaked into variant_name. Scoped to
    the collection when one is given (same rule as the exact lookup). Active
    holdings first, then the oldest."""
    is_slab = any(str(value or "").strip() for value in (grader, grade, cert_number))
    item_kind = "slab" if is_slab else "raw"
    params: list[Any] = [str(owner_user_id or "").strip(), str(card_id or "").strip(), item_kind]
    collection_clause = ""
    normalized_collection_id = str(collection_id or "").strip()
    if normalized_collection_id:
        collection_clause = "AND collection_id = ?"
        params.append(normalized_collection_id)
    normalized_exclude_id = str(exclude_deck_entry_id or "").strip()
    if normalized_exclude_id:
        collection_clause += " AND id != ?"
        params.append(normalized_exclude_id)
    rows = connection.execute(
        f"""
        SELECT *
        FROM deck_entries
        WHERE owner_user_id = ?
          AND card_id = ?
          AND COALESCE(item_kind, 'raw') = ?
          {collection_clause}
        ORDER BY CASE WHEN quantity > 0 THEN 0 ELSE 1 END, added_at, id
        """,
        params,
    ).fetchall()
    if not rows:
        return None
    wanted_printing = deck_printing_match_key(variant_name, grader=grader, grade=grade)
    wanted_slab = _deck_slab_fields_key((grader, grade, cert_number))
    wanted_condition = _deck_condition_match_key(condition)
    profile: tuple[str, frozenset[str]] | None = None
    for row in rows:
        if is_slab:
            if _deck_slab_fields_key((row["grader"], row["grade"], row["cert_number"])) != wanted_slab:
                continue
        elif _deck_condition_match_key(row["condition"]) != wanted_condition:
            # No condition means Near Mint, exactly as in deck_entry_storage_key.
            continue
        row_printing = deck_printing_match_key(row["variant_name"], grader=row["grader"], grade=row["grade"])
        if row_printing == wanted_printing:
            return row
        if row_printing and wanted_printing:
            continue
        if profile is None:
            profile = card_main_printing_profile(connection, card_id)
        if printing_less_holding_matches(row_printing or wanted_printing, profile):
            return row
    return None


def upsert_deck_entry(
    connection: sqlite3.Connection,
    *,
    owner_user_id: str | None = None,
    card_id: str,
    grader: str | None = None,
    grade: str | None = None,
    cert_number: str | None = None,
    variant_name: str | None = None,
    condition: str | None = None,
    quantity: int = 1,
    unit_price: float | None = None,
    currency_code: str | None = None,
    payment_method: str | None = None,
    added_at: str | None = None,
    updated_at: str | None = None,
    source_scan_id: str | None = None,
    source_confirmation_id: str | None = None,
    event_kind: str = "add",
    added_market_price: float | None = None,
    added_market_date: str | None = None,
    collection_id: str | None = None,
    exclude_deck_entry_id: str | None = None,
) -> str:
    """Add copies to the owner's holding of this exact identity (merging into an
    equivalent, differently spelled one — see `find_equivalent_deck_entry`), or
    insert a new holding. `exclude_deck_entry_id` keeps a row out of the
    equivalence match: an identity-changing replace must not merge into the row
    it is replacing (which it then zeroes)."""
    normalized_owner_user_id = (
        str(owner_user_id or "").strip()
        or _runtime_default_owner_user_id()
        or _user_isolation_backfill_owner_user_id()
    )
    if not normalized_owner_user_id:
        raise ValueError("owner_user_id is required when auth is enabled")
    identity_key = deck_entry_storage_key(
        card_id=card_id,
        grader=grader,
        grade=grade,
        cert_number=cert_number,
        variant_name=variant_name,
        condition=condition,
    )
    item_kind = "slab" if any(str(value or "").strip() for value in (grader, grade, cert_number)) else "raw"
    normalized_quantity = max(1, int(quantity))
    cost_basis_total = 0.0 if unit_price is None else round(float(unit_price) * normalized_quantity, 2)
    # The same card may be held in more than one collection, so the "do I already
    # own this?" lookup is scoped per collection — otherwise adding a card while
    # "Grails" is active would find the copy in "Main Collection" and bump ITS
    # quantity, silently adding to the collection the user is not looking at.
    normalized_collection_id = str(collection_id or "").strip() or None
    if normalized_collection_id:
        existing_row = connection.execute(
            """
            SELECT id
            FROM deck_entries
            WHERE owner_user_id = ?
              AND identity_key = ?
              AND collection_id = ?
            LIMIT 1
            """,
            (normalized_owner_user_id, identity_key, normalized_collection_id),
        ).fetchone()
    else:
        existing_row = connection.execute(
            """
            SELECT id
            FROM deck_entries
            WHERE owner_user_id = ?
              AND identity_key = ?
            LIMIT 1
            """,
            (normalized_owner_user_id, identity_key),
        ).fetchone()
    # The row the update leaves behind keeps a real printing: a printing-less
    # add into an explicit-printing holding must not blank it, and a legacy
    # printing-less row adopts the printing it was displayed as.
    stored_variant_name = variant_name
    stored_identity_key = identity_key
    if existing_row is None:
        equivalent_row = find_equivalent_deck_entry(
            connection,
            owner_user_id=normalized_owner_user_id,
            card_id=card_id,
            grader=grader,
            grade=grade,
            cert_number=cert_number,
            variant_name=variant_name,
            condition=condition,
            collection_id=normalized_collection_id,
            exclude_deck_entry_id=exclude_deck_entry_id,
        )
        if equivalent_row is not None:
            existing_row = equivalent_row
            if not deck_printing_match_key(variant_name, grader=grader, grade=grade):
                existing_variant = str(equivalent_row["variant_name"] or "").strip() or None
                stored_variant_name = (
                    existing_variant
                    if deck_printing_match_key(existing_variant, grader=grader, grade=grade)
                    else variant_name
                )
            stored_identity_key = deck_entry_storage_key(
                card_id=card_id,
                grader=grader,
                grade=grade,
                cert_number=cert_number,
                variant_name=stored_variant_name,
                condition=condition or (str(equivalent_row["condition"] or "").strip() or None),
            )
    deck_entry_id = str(existing_row["id"] or "").strip() if existing_row is not None else f"deckentry:{uuid.uuid4().hex}"
    if existing_row is None:
        connection.execute(
            """
            INSERT INTO deck_entries (
                id, owner_user_id, identity_key, item_kind, card_id, grader, grade, cert_number, variant_name,
                condition, quantity, cost_basis_total, cost_basis_currency_code,
                added_at, updated_at, source_scan_id, source_confirmation_id,
                added_market_price, added_market_date, collection_id
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                deck_entry_id,
                normalized_owner_user_id,
                identity_key,
                item_kind,
                card_id,
                grader,
                grade,
                cert_number,
                variant_name,
                str(condition or "").strip() or None,
                normalized_quantity,
                cost_basis_total,
                str(currency_code or "").strip() or None,
                added_at or utc_now(),
                updated_at or utc_now(),
                source_scan_id,
                source_confirmation_id,
                added_market_price,
                str(added_market_date or "").strip() or None,
                normalized_collection_id,
            ),
        )
    else:
        # NOTE: the UPDATE branch intentionally does NOT touch added_market_price /
        # added_market_date (nor added_at): re-adding copies of an existing entry
        # keeps the ORIGINAL "since you added it" baseline — the position was
        # opened at the first add.
        connection.execute(
            """
            UPDATE deck_entries
            SET card_id = ?,
                grader = ?,
                grade = ?,
                cert_number = ?,
                variant_name = ?,
                identity_key = ?,
                condition = COALESCE(?, condition),
                quantity = quantity + ?,
                cost_basis_total = round(COALESCE(cost_basis_total, 0) + ?, 2),
                cost_basis_currency_code = COALESCE(?, cost_basis_currency_code),
                updated_at = ?,
                source_scan_id = COALESCE(?, source_scan_id),
                source_confirmation_id = COALESCE(?, source_confirmation_id)
            WHERE id = ?
              AND owner_user_id = ?
            """,
            (
                card_id,
                grader,
                grade,
                cert_number,
                stored_variant_name,
                stored_identity_key,
                str(condition or "").strip() or None,
                normalized_quantity,
                cost_basis_total,
                str(currency_code or "").strip() or None,
                updated_at or utc_now(),
                source_scan_id,
                source_confirmation_id,
                deck_entry_id,
                normalized_owner_user_id,
            ),
        )
    append_deck_entry_event(
        connection,
        owner_user_id=normalized_owner_user_id,
        deck_entry_id=deck_entry_id,
        card_id=str(card_id or "").strip(),
        event_kind=event_kind,
        quantity_delta=normalized_quantity,
        unit_price=unit_price,
        total_price=cost_basis_total if cost_basis_total > 0 else None,
        currency_code=currency_code,
        payment_method=payment_method,
        condition=str(condition or "").strip() or None,
        grader=grader,
        grade=grade,
        cert_number=cert_number,
        variant_name=stored_variant_name,
        source_scan_id=source_scan_id,
        source_confirmation_id=source_confirmation_id,
        created_at=added_at or utc_now(),
    )
    return deck_entry_id


# Tables whose `deck_entry_id` must follow a merged-away holding to its survivor.
_DECK_ENTRY_REFERENCING_TABLES = ("deck_entry_events", "sale_events", "scan_events", "scan_confirmations")


def _deck_duplicate_clusters(
    connection: sqlite3.Connection,
    rows: list[sqlite3.Row],
) -> list[list[sqlite3.Row]]:
    """Split one (owner, collection, card, kind, condition|grade) group into
    holdings: one per printing, with printing-less rows folded into the
    printing they display as (only when that is unambiguous)."""
    buckets: dict[str, list[sqlite3.Row]] = {}
    for row in rows:
        key = deck_printing_match_key(row["variant_name"], grader=row["grader"], grade=row["grade"])
        buckets.setdefault(key, []).append(row)
    printing_less = buckets.pop("", [])
    if printing_less:
        target_key: str | None = None
        if buckets:
            profile = card_main_printing_profile(connection, str(rows[0]["card_id"]))
            matching = [key for key in buckets if printing_less_holding_matches(key, profile)]
            if len(matching) == 1:
                target_key = matching[0]
        if target_key is not None:
            buckets[target_key].extend(printing_less)
        else:
            buckets[""] = printing_less
    return [cluster for cluster in buckets.values() if len(cluster) > 1]


def merge_duplicate_deck_entries(
    connection: sqlite3.Connection,
    *,
    owner_user_id: str | None = None,
    dry_run: bool = True,
    now: str | None = None,
    max_reported_merges: int = 200,
) -> dict[str, Any]:
    """Fold duplicate holdings — rows that `find_equivalent_deck_entry` would
    treat as the same holding — into one row per owner + collection.

    Only ACTIVE rows (quantity > 0) merge; sold-out rows are history. The
    survivor is the earliest-added row: it keeps its id, added_at and "since you
    added it" baseline; quantity and cost_basis_total are summed; the per-unit
    cost_basis_cents becomes the quantity-weighted average over the copies that
    had one; the printing becomes the explicit one. Events, sales, scan rows and
    confirmations are re-pointed to the survivor before the others are deleted.

    A NULL collection_id counts as the owner's default collection (the lazy
    adoption would file it there on the next read anyway). Idempotent: a second
    run finds nothing. `owner_user_id` scopes the pass to one account; None
    walks every owner (each owner's rows only ever merge with their own).
    `dry_run` (the default) reports what would change and writes nothing."""
    if not _table_exists(connection, "deck_entries"):
        return {"dryRun": bool(dry_run), "ownersScanned": 0, "groupsMerged": 0, "rowsRemoved": 0, "merges": []}
    deck_columns = _table_columns(connection, "deck_entries")
    timestamp = now or utc_now()
    params: list[Any] = []
    owner_clause = ""
    normalized_owner = str(owner_user_id or "").strip()
    if normalized_owner:
        owner_clause = "AND owner_user_id = ?"
        params.append(normalized_owner)
    rows = connection.execute(
        f"""
        SELECT *
        FROM deck_entries
        WHERE quantity > 0
          AND owner_user_id IS NOT NULL AND TRIM(owner_user_id) != ''
          {owner_clause}
        ORDER BY owner_user_id, card_id, added_at, id
        """,
        params,
    ).fetchall()

    default_collection_by_owner: dict[str, str] = {}
    has_collections = _table_exists(connection, "collections")

    def default_collection_for(owner: str) -> str:
        if owner not in default_collection_by_owner:
            found = None
            if has_collections:
                found = connection.execute(
                    "SELECT id FROM collections WHERE owner_user_id = ? ORDER BY sort_order, created_at, id LIMIT 1",
                    (owner,),
                ).fetchone()
            default_collection_by_owner[owner] = str(found["id"] or "").strip() if found is not None else ""
        return default_collection_by_owner[owner]

    groups: dict[tuple[Any, ...], list[sqlite3.Row]] = {}
    owners: set[str] = set()
    for row in rows:
        owner = str(row["owner_user_id"]).strip()
        owners.add(owner)
        collection = (
            str(row["collection_id"] or "").strip() if "collection_id" in deck_columns else ""
        ) or default_collection_for(owner)
        kind = str(row["item_kind"] or "raw").strip() or "raw"
        if kind == "slab":
            discriminator: tuple[str, ...] = _deck_slab_fields_key((row["grader"], row["grade"], row["cert_number"]))
        else:
            discriminator = (_deck_condition_match_key(row["condition"]),)
        group_key = (owner, collection, str(row["card_id"]).strip(), kind, *discriminator)
        groups.setdefault(group_key, []).append(row)

    merges: list[dict[str, Any]] = []
    groups_merged = 0
    rows_removed = 0
    referencing_tables = [
        table
        for table in _DECK_ENTRY_REFERENCING_TABLES
        if _table_exists(connection, table) and "deck_entry_id" in _table_columns(connection, table)
    ]
    try:
        for group_key, group_rows in groups.items():
            if len(group_rows) < 2:
                continue
            owner, collection = group_key[0], group_key[1]
            for cluster in _deck_duplicate_clusters(connection, group_rows):
                cluster = sorted(cluster, key=lambda row: (str(row["added_at"] or ""), str(row["id"])))
                survivor, losers = cluster[0], cluster[1:]
                merged = _merged_deck_entry_values(cluster, deck_columns)
                merged["collection_id"] = collection or None
                merged["identity_key"] = deck_entry_storage_key(
                    card_id=str(survivor["card_id"]),
                    grader=survivor["grader"],
                    grade=survivor["grade"],
                    cert_number=survivor["cert_number"],
                    variant_name=merged["variant_name"],
                    condition=merged["condition"],
                )
                groups_merged += 1
                rows_removed += len(losers)
                if len(merges) < max_reported_merges:
                    merges.append(
                        {
                            "ownerUserID": owner,
                            "collectionID": collection or None,
                            "cardID": str(survivor["card_id"]),
                            "survivorID": str(survivor["id"]),
                            "mergedIDs": [str(row["id"]) for row in losers],
                            "variantName": merged["variant_name"],
                            "condition": merged["condition"],
                            "quantity": merged["quantity"],
                        }
                    )
                if dry_run:
                    continue
                loser_ids = [str(row["id"]) for row in losers]
                placeholders = ",".join("?" for _ in loser_ids)
                for table in referencing_tables:
                    connection.execute(
                        f"UPDATE {table} SET deck_entry_id = ? WHERE deck_entry_id IN ({placeholders})",
                        [str(survivor["id"]), *loser_ids],
                    )
                # Losers go first: the survivor's new identity_key may be a loser's.
                connection.execute(
                    f"DELETE FROM deck_entries WHERE owner_user_id = ? AND id IN ({placeholders})",
                    [owner, *loser_ids],
                )
                assignments = {key: value for key, value in merged.items() if key in deck_columns}
                # A sold-out (quantity 0) row outside the merge can already hold
                # the target key; fall back rather than violate the unique index.
                survivor_key = str(survivor["identity_key"] or "").strip()
                survivor_collection = (
                    str(survivor["collection_id"] or "").strip() or None if "collection_id" in deck_columns else None
                )
                for candidate_key, candidate_collection, candidate_variant in (
                    (merged["identity_key"], merged["collection_id"], merged["variant_name"]),
                    (survivor_key, merged["collection_id"], survivor["variant_name"]),
                    (survivor_key, survivor_collection, survivor["variant_name"]),
                ):
                    taken = connection.execute(
                        "SELECT 1 FROM deck_entries WHERE owner_user_id = ? AND identity_key = ? "
                        "AND collection_id IS ? AND id != ? LIMIT 1",
                        (owner, candidate_key, candidate_collection, str(survivor["id"])),
                    ).fetchone()
                    if taken is None:
                        assignments["identity_key"] = candidate_key
                        assignments["variant_name"] = candidate_variant
                        if "collection_id" in assignments:
                            assignments["collection_id"] = candidate_collection
                        break
                else:
                    assignments.pop("identity_key", None)
                    assignments.pop("variant_name", None)
                    assignments.pop("collection_id", None)
                assignments["updated_at"] = max(
                    [str(row["updated_at"] or "") for row in cluster] + [timestamp]
                )
                set_clause = ", ".join(f"{column} = ?" for column in assignments)
                connection.execute(
                    f"UPDATE deck_entries SET {set_clause} WHERE id = ? AND owner_user_id = ?",
                    [*assignments.values(), str(survivor["id"]), owner],
                )
        if not dry_run:
            connection.commit()
    except Exception:
        if not dry_run:
            connection.rollback()
        raise
    return {
        "dryRun": bool(dry_run),
        "ownersScanned": len(owners),
        "groupsMerged": groups_merged,
        "rowsRemoved": rows_removed,
        "merges": merges,
    }


def _merged_deck_entry_values(cluster: list[sqlite3.Row], deck_columns: set[str]) -> dict[str, Any]:
    """Column values for the surviving row of one duplicate cluster (oldest first)."""
    survivor = cluster[0]

    def first_present(column: str) -> Any:
        if column not in deck_columns:
            return None
        for row in cluster:
            value = row[column]
            if value is not None and str(value).strip() != "":
                return value
        return None

    explicit_variant = next(
        (
            str(row["variant_name"]).strip()
            for row in cluster
            if deck_printing_match_key(row["variant_name"], grader=row["grader"], grade=row["grade"])
        ),
        None,
    )
    quantity = sum(max(0, int(row["quantity"] or 0)) for row in cluster)
    values: dict[str, Any] = {
        "variant_name": explicit_variant,
        "condition": first_present("condition"),
        "quantity": quantity,
        "cost_basis_total": round(sum(float(row["cost_basis_total"] or 0.0) for row in cluster), 2),
        "cost_basis_currency_code": first_present("cost_basis_currency_code"),
        "added_at": min(str(row["added_at"] or "") for row in cluster) or survivor["added_at"],
        "source_scan_id": first_present("source_scan_id"),
        "source_confirmation_id": first_present("source_confirmation_id"),
    }
    if "cost_basis_cents" in deck_columns:
        priced = [row for row in cluster if row["cost_basis_cents"] is not None]
        priced_quantity = sum(max(0, int(row["quantity"] or 0)) for row in priced)
        values["cost_basis_cents"] = (
            int(round(sum(int(row["cost_basis_cents"]) * max(0, int(row["quantity"] or 0)) for row in priced) / priced_quantity))
            if priced_quantity > 0
            else None
        )
    if "added_market_price" in deck_columns:
        # The baseline travels with the add date it was captured for.
        baseline_row = next((row for row in cluster if row["added_market_price"] is not None), None)
        values["added_market_price"] = baseline_row["added_market_price"] if baseline_row is not None else None
        values["added_market_date"] = baseline_row["added_market_date"] if baseline_row is not None else None
    if "listing_url" in deck_columns:
        listing_row = next((row for row in cluster if str(row["listing_url"] or "").strip()), None)
        values["listing_url"] = listing_row["listing_url"] if listing_row is not None else None
        values["listing_price_cents"] = listing_row["listing_price_cents"] if listing_row is not None else None
        values["listed_at"] = listing_row["listed_at"] if listing_row is not None else None
    return values


def upsert_scan_confirmation(
    connection: sqlite3.Connection,
    *,
    scan_id: str,
    owner_user_id: str | None = None,
    confirmed_card_id: str,
    confirmation_source: str,
    selected_rank: int | None = None,
    was_top_prediction: bool = False,
    deck_entry_id: str | None = None,
    created_at: str | None = None,
) -> str:
    confirmation_id = scan_id
    connection.execute(
        """
        INSERT INTO scan_confirmations (
            id, scan_id, owner_user_id, confirmed_card_id, confirmation_source,
            selected_rank, was_top_prediction, deck_entry_id, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            owner_user_id=COALESCE(excluded.owner_user_id, scan_confirmations.owner_user_id),
            confirmed_card_id=excluded.confirmed_card_id,
            confirmation_source=excluded.confirmation_source,
            selected_rank=excluded.selected_rank,
            was_top_prediction=excluded.was_top_prediction,
            deck_entry_id=excluded.deck_entry_id,
            created_at=excluded.created_at
        """,
        (
            confirmation_id,
            scan_id,
            owner_user_id,
            confirmed_card_id,
            confirmation_source,
            selected_rank,
            1 if was_top_prediction else 0,
            deck_entry_id,
            created_at or utc_now(),
        ),
    )
    return confirmation_id


def upsert_catalog_card(
    connection: sqlite3.Connection,
    card: dict[str, Any],
    repo_root: Path,
    imported_at: str,
    refresh_embeddings: bool = False,
) -> None:
    del repo_root, imported_at, refresh_embeddings
    upsert_card(
        connection,
        card_id=str(card["id"]),
        name=str(card.get("name") or ""),
        set_name=str(card.get("set_name") or card.get("setName") or ""),
        number=str(card.get("number") or ""),
        rarity=str(card.get("rarity") or "Unknown"),
        variant=str(card.get("variant") or "Raw"),
        language=str(card.get("language") or "English"),
        # The mapper stamps this; absent (every Pokémon mapper) normalizes to
        # 'pokemon', so existing callers are unchanged.
        game=normalize_game(card.get("game")),
        source_provider=card.get("source") or card.get("sourceProvider"),
        source_record_id=card.get("source_record_id") or card.get("sourceRecordID"),
        set_id=card.get("set_id") or card.get("setID"),
        set_series=card.get("set_series") or card.get("setSeries"),
        set_ptcgo_code=card.get("set_ptcgo_code") or card.get("setPtcgoCode"),
        set_release_date=card.get("set_release_date") or card.get("setReleaseDate"),
        supertype=card.get("supertype"),
        subtypes=list(card.get("subtypes") or []),
        types=list(card.get("types") or []),
        artist=card.get("artist"),
        regulation_mark=card.get("regulation_mark") or card.get("regulationMark"),
        national_pokedex_numbers=list(card.get("national_pokedex_numbers") or card.get("nationalPokedexNumbers") or []),
        image_url=card.get("reference_image_url") or card.get("imageURL"),
        image_small_url=card.get("reference_image_small_url") or card.get("imageSmallURL"),
        source_payload=card.get("source_payload") or card.get("sourcePayload") or {},
    )

    tcgplayer = card.get("tcgplayer") or {}
    prices = (tcgplayer.get("prices") or {}) if isinstance(tcgplayer, dict) else {}
    if prices:
        variant, price_payload = next(iter(prices.items()))
        if isinstance(price_payload, dict):
            upsert_card_price_summary(
                connection,
                card_id=str(card["id"]),
                source="tcgplayer",
                currency_code="USD",
                variant=variant,
                low_price=price_payload.get("low"),
                market_price=price_payload.get("market"),
                mid_price=price_payload.get("mid"),
                high_price=price_payload.get("high"),
                direct_low_price=price_payload.get("directLow"),
                trend_price=price_payload.get("trend"),
                source_updated_at=tcgplayer.get("updatedAt"),
                source_url=tcgplayer.get("url"),
                payload={
                    "provider": str(card.get("source") or card.get("sourceProvider") or "scrydex"),
                    "priceSource": "tcgplayer",
                },
            )


def load_index(connection: sqlite3.Connection) -> CatalogIndex:
    rows = connection.execute(
        """
        SELECT id, name, set_name, number, rarity, variant, language, set_id, set_ptcgo_code
        FROM cards
        ORDER BY updated_at DESC, name, number
        """
    ).fetchall()
    cards = tuple(
        IndexedCard(
            id=row["id"],
            name=row["name"],
            set_name=row["set_name"],
            number=row["number"],
            rarity=row["rarity"],
            variant=row["variant"],
            language=row["language"],
            set_id=row["set_id"],
            set_ptcgo_code=row["set_ptcgo_code"],
        )
        for row in rows
    )
    return CatalogIndex(cards=cards)


def _candidate_from_card(card: dict[str, Any], route: str, score_hint: float, *, cache_presence: bool = True) -> dict[str, Any]:
    return {
        "id": card["id"],
        "name": card["name"],
        "setName": card["setName"],
        "number": card["number"],
        "rarity": card["rarity"],
        "variant": card["variant"],
        "language": card["language"],
        "sourceProvider": card.get("sourceProvider"),
        "sourceRecordID": card.get("sourceRecordID"),
        "setID": card.get("setID"),
        "setSeries": card.get("setSeries"),
        "setPtcgoCode": card.get("setPtcgoCode"),
        "imageURL": card.get("imageURL"),
        "imageSmallURL": card.get("imageSmallURL"),
        "sourcePayload": card.get("sourcePayload") or {},
        "_cachePresence": cache_presence,
        "_retrievalScoreHint": round(score_hint, 4),
        "_retrievalRoutes": [route],
    }


def _candidate_title_values(card: dict[str, Any]) -> tuple[str, ...]:
    values: list[str] = []
    seen: set[str] = set()

    def add(value: object) -> None:
        text = str(value or "").strip()
        if not text or text in seen:
            return
        seen.add(text)
        values.append(text)

    add(card.get("name"))
    for alias in card.get("titleAliases") or []:
        add(alias)
    source_payload = card.get("sourcePayload") or {}
    if isinstance(source_payload, dict):
        add(source_payload.get("name"))
        translation = source_payload.get("translation")
        if isinstance(translation, dict):
            for translation_payload in translation.values():
                if isinstance(translation_payload, dict):
                    add(translation_payload.get("name"))

    return tuple(values)


def _candidate_source_expansion_values(card: dict[str, Any]) -> tuple[str, ...]:
    source_payload = card.get("sourcePayload") or {}
    if not isinstance(source_payload, dict):
        return tuple()
    expansion = source_payload.get("expansion")
    if not isinstance(expansion, dict):
        return tuple()
    return tuple(
        str(value).strip()
        for value in [
            expansion.get("name"),
            expansion.get("series"),
            expansion.get("id"),
            expansion.get("code"),
        ]
        if str(value or "").strip()
    )


def _title_overlap(card: dict[str, Any], evidence: RawEvidence) -> float:
    query_tokens = set(tokenize(" ".join(filter(None, [evidence.title_text_primary, evidence.title_text_secondary]))))
    if not query_tokens:
        return _japanese_title_fuzzy_overlap(card, evidence)
    candidate_tokens: set[str] = set()
    for value in _candidate_title_values(card):
        candidate_tokens.update(tokenize(value))
    exact_overlap = len(query_tokens & candidate_tokens) / max(1, len(query_tokens))
    if exact_overlap > 0.0:
        return exact_overlap
    return _japanese_title_fuzzy_overlap(card, evidence)


def _set_overlap(card: dict[str, Any], evidence: RawEvidence) -> float:
    query_tokens = set(evidence.trusted_set_hint_tokens or evidence.set_hint_tokens)
    if not query_tokens:
        return 0.0
    # Bare set id: OCR reads the code PRINTED on the card ("EB01"), so comparing
    # it against a stored "gundam~EB01" would never hit exactly and this game's
    # set evidence would silently stop scoring.
    exact_candidate_tokens = {
        bare_catalog_id(card.get("setID")).lower(),
        str(card.get("setPtcgoCode") or "").lower(),
    }
    source_payload = card.get("sourcePayload") or {}
    if isinstance(source_payload, dict):
        expansion = source_payload.get("expansion")
        if isinstance(expansion, dict):
            exact_candidate_tokens.update({
                str(expansion.get("id") or "").lower(),
                str(expansion.get("code") or "").lower(),
            })
    candidate_tokens = set(
        tokenize(
            " ".join(
                part
                for part in [
                    card.get("setName") or "",
                    card.get("setSeries") or "",
                    bare_catalog_id(card.get("setID")),
                    card.get("setPtcgoCode") or "",
                    *(_candidate_source_expansion_values(card)),
                ]
                if part
            )
        )
    )
    overlap = len(query_tokens & candidate_tokens)
    if any(token in exact_candidate_tokens for token in query_tokens):
        overlap += 1
    return overlap / max(1, len(query_tokens))


def _collector_match(card_number: str, evidence: RawEvidence) -> tuple[float, float, float]:
    normalized = canonicalize_collector_number(card_number)
    exact = 0.0
    partial = 0.0
    denominator = 0.0
    if evidence.collector_number_exact:
        expected = canonicalize_collector_number(evidence.collector_number_exact)
        if normalized == expected:
            exact = 1.0
        elif evidence.collector_number_query_values and evidence.collector_number_query_values[0] in normalized:
            partial = 0.6
    elif evidence.collector_number_partial:
        expected = canonicalize_collector_number(evidence.collector_number_partial)
        if normalized == expected:
            partial = 1.0
        elif evidence.collector_number_query_values and evidence.collector_number_query_values[0] in normalized:
            partial = 0.6
    if evidence.collector_number_printed_total is not None and f"/{evidence.collector_number_printed_total}" in normalized:
        denominator = 1.0
    return exact, partial, denominator


def _raw_local_number_query_parts(evidence: RawEvidence) -> tuple[str, ...]:
    parts: list[str] = []
    seen: set[str] = set()
    for value in (
        evidence.collector_number_exact,
        evidence.collector_number_partial,
        *(evidence.collector_number_query_values or ()),
    ):
        cleaned = str(value or "").strip()
        normalized = canonicalize_collector_number(cleaned)
        if not cleaned or not normalized or normalized in seen:
            continue
        seen.add(normalized)
        parts.append(cleaned)
    return tuple(parts)


def _raw_local_shortlist_query(*parts: object) -> str:
    query_parts: list[str] = []
    seen: set[str] = set()
    for part in parts:
        cleaned = str(part or "").strip()
        normalized = cleaned.lower()
        if not cleaned or normalized in seen:
            continue
        seen.add(normalized)
        query_parts.append(cleaned)
    return " ".join(query_parts)


def _raw_local_shortlisted_cards(
    connection: sqlite3.Connection,
    *,
    game: str,
    query: str,
    limit: int,
) -> list[dict[str, Any]]:
    """Shared text shortlist behind the raw OCR retrieval routes.

    `game` is required all the way down this chain because these routes are the
    scanner's fallback: the visual index is already per-game, so an unscoped
    text search here is the one way a One Piece scan could still surface a
    Pokémon card — the exact contamination the per-game index was built to
    prevent, re-introduced one layer below it.
    """
    normalized_query = str(query or "").strip()
    if not normalized_query:
        return []
    shortlist_limit = min(max(int(limit) * 6, 48), 120)
    return search_cards(connection, normalized_query, limit=shortlist_limit, game=game)


def search_cards_local_title_set(
    connection: sqlite3.Connection, evidence: RawEvidence, limit: int = 12, *, game: str
) -> list[dict[str, Any]]:
    scored = []
    set_tokens = evidence.trusted_set_hint_tokens or evidence.set_hint_tokens
    shortlist = _raw_local_shortlisted_cards(
        connection,
        game=game,
        query=_raw_local_shortlist_query(
            evidence.title_text_primary,
            evidence.title_text_secondary,
            *set_tokens,
        ),
        limit=limit,
    )
    for card in shortlist:
        title_score = _title_overlap(card, evidence)
        set_score = _set_overlap(card, evidence)
        if title_score <= 0 or set_score <= 0:
            continue
        score = (title_score * 70.0) + (set_score * 30.0)
        scored.append((score, _candidate_from_card(card, RAW_ROUTE_TITLE_SET_PRIMARY, score)))
    scored.sort(key=lambda item: (-item[0], item[1]["name"], item[1]["number"]))
    return [candidate for _, candidate in scored[:limit]]


def search_cards_local_title_only(
    connection: sqlite3.Connection, evidence: RawEvidence, limit: int = 12, *, game: str
) -> list[dict[str, Any]]:
    scored = []
    shortlist = _raw_local_shortlisted_cards(
        connection,
        game=game,
        query=_raw_local_shortlist_query(
            evidence.title_text_primary,
            evidence.title_text_secondary,
        ),
        limit=limit,
    )
    for card in shortlist:
        title_score = _title_overlap(card, evidence)
        if title_score <= 0:
            continue
        score = title_score * 75.0
        scored.append((score, _candidate_from_card(card, RAW_ROUTE_TITLE_ONLY, score)))
    scored.sort(key=lambda item: (-item[0], item[1]["name"], item[1]["number"]))
    return [candidate for _, candidate in scored[:limit]]


def search_cards_local_collector_set(
    connection: sqlite3.Connection, evidence: RawEvidence, limit: int = 12, *, game: str
) -> list[dict[str, Any]]:
    scored = []
    set_tokens = evidence.trusted_set_hint_tokens or evidence.set_hint_tokens
    shortlist = _raw_local_shortlisted_cards(
        connection,
        game=game,
        query=_raw_local_shortlist_query(
            *_raw_local_number_query_parts(evidence),
            *set_tokens,
        ),
        limit=limit,
    )
    for card in shortlist:
        exact, partial, denominator = _collector_match(card["number"], evidence)
        set_score = _set_overlap(card, evidence)
        if max(exact, partial) <= 0 or set_score <= 0:
            continue
        score = (exact * 80.0) + (partial * 55.0) + (denominator * 10.0) + (set_score * 20.0)
        scored.append((score, _candidate_from_card(card, RAW_ROUTE_COLLECTOR_SET_EXACT, score)))
    scored.sort(key=lambda item: (-item[0], item[1]["name"], item[1]["number"]))
    return [candidate for _, candidate in scored[:limit]]


def search_cards_local_collector_only(
    connection: sqlite3.Connection, evidence: RawEvidence, limit: int = 12, *, game: str
) -> list[dict[str, Any]]:
    scored = []
    shortlist = _raw_local_shortlisted_cards(
        connection,
        game=game,
        query=_raw_local_shortlist_query(*_raw_local_number_query_parts(evidence)),
        limit=limit,
    )
    for card in shortlist:
        exact, partial, denominator = _collector_match(card["number"], evidence)
        if max(exact, partial, denominator) <= 0:
            continue
        score = (exact * 85.0) + (partial * 60.0) + (denominator * 10.0)
        scored.append((score, _candidate_from_card(card, RAW_ROUTE_COLLECTOR_ONLY, score)))
    scored.sort(key=lambda item: (-item[0], item[1]["name"], item[1]["number"]))
    return [candidate for _, candidate in scored[:limit]]


def merge_raw_candidate_pools(pools: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    for pool in pools:
        for candidate in pool:
            card_id = str(candidate.get("id") or "")
            if not card_id:
                continue
            existing = merged.get(card_id)
            if existing is None:
                merged[card_id] = dict(candidate)
                merged[card_id]["_retrievalRoutes"] = list(candidate.get("_retrievalRoutes") or [])
                continue
            if float(candidate.get("_retrievalScoreHint") or 0.0) > float(existing.get("_retrievalScoreHint") or 0.0):
                existing.update({k: v for k, v in candidate.items() if not k.startswith("_")})
                existing["_retrievalScoreHint"] = candidate.get("_retrievalScoreHint")
            existing["_cachePresence"] = bool(existing.get("_cachePresence")) or bool(candidate.get("_cachePresence"))
            existing["_retrievalRoutes"] = list(
                dict.fromkeys([*(existing.get("_retrievalRoutes") or []), *(candidate.get("_retrievalRoutes") or [])])
            )
    return sorted(
        merged.values(),
        key=lambda candidate: (
            -float(candidate.get("_retrievalScoreHint") or 0.0),
            str(candidate.get("name") or ""),
            str(candidate.get("number") or ""),
        ),
    )


def score_raw_candidate_retrieval(candidate: dict[str, Any], evidence: RawEvidence, signals: RawSignalScores) -> float:
    title_score = _title_overlap(candidate, evidence) * min(35.0, signals.title_signal * 0.40)
    set_score = _set_overlap(candidate, evidence) * min(20.0, signals.set_signal * 0.30)
    exact, partial, denominator = _collector_match(str(candidate.get("number") or ""), evidence)
    collector_score = max(exact * 30.0, partial * 20.0, denominator * 8.0)
    footer_bonus = 10.0 if evidence.footer_band_text and evidence.collector_number_exact and exact > 0 else 0.0
    return round(title_score + set_score + collector_score + footer_bonus, 4)


def score_raw_candidate_resolution(candidate: dict[str, Any], evidence: RawEvidence) -> tuple[float, RawCandidateScoreBreakdown, tuple[str, ...]]:
    title_overlap_score = _title_overlap(candidate, evidence) * 35.0
    set_overlap_score = _set_overlap(candidate, evidence) * 20.0
    set_badge_image_score = 0.0
    exact, partial, denominator = _collector_match(str(candidate.get("number") or ""), evidence)
    collector_exact_score = exact * 30.0
    collector_partial_score = partial * 18.0
    collector_denominator_score = denominator * 8.0
    footer_text_support_score = 0.0
    if evidence.footer_band_text and evidence.collector_number_query_values:
        footer_text_support_score = 7.0 if any(
            query_value in canonicalize_collector_number(evidence.footer_band_text)
            for query_value in evidence.collector_number_query_values
        ) else 0.0
    promo_support_score = 5.0 if evidence.promo_code_hint and evidence.promo_code_hint.lower() in tokenize(str(candidate.get("number") or "")) else 0.0
    cache_presence_score = 0.0
    contradiction_penalty = 0.0
    reasons: list[str] = []

    if title_overlap_score:
        reasons.append("title_overlap")
    if set_overlap_score:
        reasons.append("set_overlap")
    if collector_exact_score:
        reasons.append("collector_exact")
    elif collector_partial_score:
        reasons.append("collector_partial")
    if collector_denominator_score:
        reasons.append("collector_denominator")
    if footer_text_support_score:
        reasons.append("footer_support")

    if evidence.collector_number_exact and not (collector_exact_score or collector_partial_score):
        contradiction_penalty += 10.0
        reasons.append("collector_mismatch")
    if evidence.trusted_set_hint_tokens and set_overlap_score == 0:
        contradiction_penalty += 8.0
        reasons.append("set_mismatch")

    retrieval_total = float(candidate.get("_retrievalScoreHint") or 0.0)
    resolution_total = (
        title_overlap_score
        + set_overlap_score
        + set_badge_image_score
        + collector_exact_score
        + collector_partial_score
        + collector_denominator_score
        + footer_text_support_score
        + promo_support_score
        + cache_presence_score
        - contradiction_penalty
    )
    final_total = max(0.0, round((retrieval_total * 0.55) + (resolution_total * 0.45), 4))
    breakdown = RawCandidateScoreBreakdown(
        title_overlap_score=round(title_overlap_score, 4),
        set_overlap_score=round(set_overlap_score, 4),
        set_badge_image_score=round(set_badge_image_score, 4),
        collector_exact_score=round(collector_exact_score, 4),
        collector_partial_score=round(collector_partial_score, 4),
        collector_denominator_score=round(collector_denominator_score, 4),
        footer_text_support_score=round(footer_text_support_score, 4),
        promo_support_score=round(promo_support_score, 4),
        cache_presence_score=round(cache_presence_score, 4),
        contradiction_penalty=round(contradiction_penalty, 4),
        retrieval_total=round(retrieval_total, 4),
        resolution_total=round(resolution_total, 4),
        final_total=round(final_total, 4),
    )
    return round(resolution_total, 4), breakdown, tuple(reasons)


def rank_raw_candidates(
    candidates: list[dict[str, Any]],
    evidence: RawEvidence,
    signals: RawSignalScores,
) -> list[RawCandidateMatch]:
    ranked: list[RawCandidateMatch] = []
    for candidate in candidates:
        retrieval_score = score_raw_candidate_retrieval(candidate, evidence, signals)
        resolution_score, breakdown, reasons = score_raw_candidate_resolution(candidate, evidence)
        final_total = round((retrieval_score * 0.55) + (resolution_score * 0.45), 4)
        ranked.append(
            RawCandidateMatch(
                card=candidate,
                retrieval_score=retrieval_score,
                resolution_score=resolution_score,
                final_total=final_total,
                breakdown=RawCandidateScoreBreakdown(
                    title_overlap_score=breakdown.title_overlap_score,
                    set_overlap_score=breakdown.set_overlap_score,
                    set_badge_image_score=breakdown.set_badge_image_score,
                    collector_exact_score=breakdown.collector_exact_score,
                    collector_partial_score=breakdown.collector_partial_score,
                    collector_denominator_score=breakdown.collector_denominator_score,
                    footer_text_support_score=breakdown.footer_text_support_score,
                    promo_support_score=breakdown.promo_support_score,
                    cache_presence_score=breakdown.cache_presence_score,
                    contradiction_penalty=breakdown.contradiction_penalty,
                    retrieval_total=retrieval_score,
                    resolution_total=resolution_score,
                    final_total=final_total,
                ),
                reasons=reasons,
            )
        )
    ranked.sort(key=lambda match: (-match.final_total, match.card["name"], match.card["number"]))
    return ranked


def visual_hybrid_weights(signals: RawSignalScores) -> tuple[float, float]:
    ocr_weight = 0.12
    if signals.collector_signal >= 95:
        ocr_weight += 0.08
    elif signals.collector_signal >= 60:
        ocr_weight += 0.05
    if signals.set_signal >= 75:
        ocr_weight += 0.05
    elif signals.set_signal >= 65:
        ocr_weight += 0.03
    if signals.title_signal >= 80:
        ocr_weight += 0.05
    elif signals.title_signal >= 35:
        ocr_weight += 0.02

    ocr_weight = min(0.30, max(0.12, ocr_weight))
    visual_weight = round(1.0 - ocr_weight, 4)
    return visual_weight, round(ocr_weight, 4)


def _hybrid_visual_leader_state(candidates: list[dict[str, Any]]) -> tuple[str | None, float, float, bool]:
    if not candidates:
        return None, 0.0, 0.0, False
    ranked = sorted(
        candidates,
        key=lambda candidate: -float(candidate.get("_visualSimilarity") or 0.0),
    )
    leader = ranked[0]
    leader_id = str(leader.get("id") or "")
    leader_similarity = float(leader.get("_visualSimilarity") or 0.0)
    runner_up_similarity = float(ranked[1].get("_visualSimilarity") or 0.0) if len(ranked) > 1 else 0.0
    leader_margin = max(0.0, leader_similarity - runner_up_similarity)
    is_protected = leader_similarity >= 0.80 and leader_margin >= 0.01
    return leader_id or None, leader_similarity, leader_margin, is_protected


def _has_strong_hybrid_corroboration(breakdown: RawCandidateScoreBreakdown) -> bool:
    if breakdown.collector_exact_score > 0.0:
        return True
    if breakdown.title_overlap_score > 0.0 and (
        breakdown.collector_partial_score > 0.0
        or breakdown.footer_text_support_score > 0.0
    ):
        return True
    return False


def _local_ocr_rescue_visual_score_cap(
    candidate: dict[str, Any],
    breakdown: RawCandidateScoreBreakdown,
    signals: RawSignalScores,
) -> float | None:
    if str(candidate.get("_visualSimilaritySource") or "") != "local_ocr_rescue":
        return None
    if signals.title_signal < 35:
        return None
    if breakdown.title_overlap_score > 0.0 or breakdown.set_overlap_score > 0.0:
        return None
    if breakdown.collector_exact_score > 0.0 and breakdown.footer_text_support_score <= 0.0:
        return 55.0
    if breakdown.collector_partial_score > 0.0:
        return 45.0
    return None


def _language_mismatch_visual_score_cap(
    candidate: dict[str, Any],
    breakdown: RawCandidateScoreBreakdown,
    evidence: RawEvidence,
) -> float | None:
    if not _raw_evidence_looks_japanese(evidence):
        return None
    if _candidate_looks_japanese(candidate):
        return None
    if any(
        [
            breakdown.title_overlap_score > 0.0,
            breakdown.set_overlap_score > 0.0,
            breakdown.collector_exact_score > 0.0,
            breakdown.collector_partial_score > 0.0,
            breakdown.footer_text_support_score > 0.0,
        ]
    ):
        return None
    return 45.0


def _cap_hybrid_resolution_breakdown(
    breakdown: RawCandidateScoreBreakdown,
    retrieval_total: float,
    resolution_total: float,
    final_total: float,
    cap: float,
) -> RawCandidateScoreBreakdown:
    if resolution_total <= cap or resolution_total <= 0.0:
        return RawCandidateScoreBreakdown(
            title_overlap_score=breakdown.title_overlap_score,
            set_overlap_score=breakdown.set_overlap_score,
            set_badge_image_score=breakdown.set_badge_image_score,
            collector_exact_score=breakdown.collector_exact_score,
            collector_partial_score=breakdown.collector_partial_score,
            collector_denominator_score=breakdown.collector_denominator_score,
            footer_text_support_score=breakdown.footer_text_support_score,
            promo_support_score=breakdown.promo_support_score,
            cache_presence_score=breakdown.cache_presence_score,
            contradiction_penalty=breakdown.contradiction_penalty,
            retrieval_total=round(retrieval_total, 4),
            resolution_total=round(resolution_total, 4),
            final_total=round(final_total, 4),
        )

    factor = cap / max(resolution_total, 0.0001)
    return RawCandidateScoreBreakdown(
        title_overlap_score=round(breakdown.title_overlap_score * factor, 4),
        set_overlap_score=round(breakdown.set_overlap_score * factor, 4),
        set_badge_image_score=round(breakdown.set_badge_image_score * factor, 4),
        collector_exact_score=round(breakdown.collector_exact_score * factor, 4),
        collector_partial_score=round(breakdown.collector_partial_score * factor, 4),
        collector_denominator_score=round(breakdown.collector_denominator_score * factor, 4),
        footer_text_support_score=round(breakdown.footer_text_support_score * factor, 4),
        promo_support_score=round(breakdown.promo_support_score * factor, 4),
        cache_presence_score=round(breakdown.cache_presence_score * factor, 4),
        contradiction_penalty=round(breakdown.contradiction_penalty * factor, 4),
        retrieval_total=round(retrieval_total, 4),
        resolution_total=round(cap, 4),
        final_total=round(final_total, 4),
    )


def _hybrid_set_confidence_multiplier(evidence: RawEvidence, breakdown: RawCandidateScoreBreakdown) -> float:
    if breakdown.set_overlap_score <= 0.0:
        return 1.0
    if evidence.set_confidence_score <= 0.30:
        return 0.25
    if evidence.set_confidence_score < 0.48:
        return 0.60
    return 1.0


def _apply_hybrid_set_confidence(
    breakdown: RawCandidateScoreBreakdown,
    resolution_total: float,
    evidence: RawEvidence,
) -> tuple[RawCandidateScoreBreakdown, float, float]:
    multiplier = _hybrid_set_confidence_multiplier(evidence, breakdown)
    if abs(multiplier - 1.0) < 0.0001:
        return breakdown, resolution_total, 1.0

    adjusted_set_overlap = round(breakdown.set_overlap_score * multiplier, 4)
    adjusted_resolution_total = round(
        resolution_total - breakdown.set_overlap_score + adjusted_set_overlap,
        4,
    )
    return (
        RawCandidateScoreBreakdown(
            title_overlap_score=breakdown.title_overlap_score,
            set_overlap_score=adjusted_set_overlap,
            set_badge_image_score=breakdown.set_badge_image_score,
            collector_exact_score=breakdown.collector_exact_score,
            collector_partial_score=breakdown.collector_partial_score,
            collector_denominator_score=breakdown.collector_denominator_score,
            footer_text_support_score=breakdown.footer_text_support_score,
            promo_support_score=breakdown.promo_support_score,
            cache_presence_score=breakdown.cache_presence_score,
            contradiction_penalty=breakdown.contradiction_penalty,
            retrieval_total=breakdown.retrieval_total,
            resolution_total=adjusted_resolution_total,
            final_total=breakdown.final_total,
        ),
        adjusted_resolution_total,
        multiplier,
    )


def rank_visual_hybrid_candidates(
    candidates: list[dict[str, Any]],
    evidence: RawEvidence,
    signals: RawSignalScores,
) -> tuple[list[RawCandidateMatch], dict[str, float]]:
    visual_weight, ocr_weight = visual_hybrid_weights(signals)
    visual_leader_id, visual_leader_similarity, visual_leader_margin, leader_protection_active = _hybrid_visual_leader_state(candidates)
    ranked: list[RawCandidateMatch] = []
    protected_candidate_cap = 12.0

    for candidate in candidates:
        visual_similarity = float(candidate.get("_visualSimilarity") or 0.0)
        visual_score = max(0.0, min(100.0, round(visual_similarity * 100.0, 4)))
        resolution_score, breakdown, reasons = score_raw_candidate_resolution(candidate, evidence)
        breakdown, resolution_score, set_confidence_multiplier = _apply_hybrid_set_confidence(
            breakdown,
            resolution_score,
            evidence,
        )
        local_rescue_visual_cap = _local_ocr_rescue_visual_score_cap(candidate, breakdown, signals)
        if local_rescue_visual_cap is not None:
            visual_score = min(visual_score, local_rescue_visual_cap)
        language_mismatch_visual_cap = _language_mismatch_visual_score_cap(candidate, breakdown, evidence)
        if language_mismatch_visual_cap is not None:
            visual_score = min(visual_score, language_mismatch_visual_cap)
        protection_applied = False
        if (
            leader_protection_active
            and str(candidate.get("id") or "") != visual_leader_id
            and not _has_strong_hybrid_corroboration(breakdown)
            and resolution_score > protected_candidate_cap
        ):
            resolution_score = protected_candidate_cap
            protection_applied = True
        final_total = max(
            0.0,
            min(
                100.0,
                round((visual_score * visual_weight) + (resolution_score * ocr_weight), 4),
            ),
        )
        adjusted_breakdown = _cap_hybrid_resolution_breakdown(
            breakdown,
            retrieval_total=visual_score,
            resolution_total=resolution_score,
            final_total=final_total,
            cap=protected_candidate_cap if protection_applied else resolution_score,
        )
        reason_tokens = ["visual_similarity", *reasons]
        if set_confidence_multiplier < 1.0:
            reason_tokens.append("set_confidence_dampened")
        if local_rescue_visual_cap is not None:
            reason_tokens.append("local_ocr_rescue_dampened")
        if language_mismatch_visual_cap is not None:
            reason_tokens.append("language_mismatch_dampened")
        if protection_applied:
            reason_tokens.append("visual_leader_protected")
        ranked.append(
            RawCandidateMatch(
                card=candidate,
                retrieval_score=visual_score,
                resolution_score=round(resolution_score, 4),
                final_total=final_total,
                breakdown=adjusted_breakdown,
                reasons=tuple(dict.fromkeys(reason_tokens)),
            )
        )

    ranked.sort(key=lambda match: (-match.final_total, match.card["name"], match.card["number"]))
    return ranked, {
        "visualWeight": visual_weight,
        "ocrWeight": ocr_weight,
        "visualLeaderProtectionActive": 1.0 if leader_protection_active else 0.0,
        "visualLeaderSimilarity": round(visual_leader_similarity, 6),
        "visualLeaderMargin": round(visual_leader_margin, 6),
        "setConfidenceMultiplier": _hybrid_set_confidence_multiplier(
            evidence,
            RawCandidateScoreBreakdown(
                title_overlap_score=0.0,
                set_overlap_score=1.0,
                set_badge_image_score=0.0,
                collector_exact_score=0.0,
                collector_partial_score=0.0,
                collector_denominator_score=0.0,
                footer_text_support_score=0.0,
                promo_support_score=0.0,
                cache_presence_score=0.0,
                contradiction_penalty=0.0,
                retrieval_total=0.0,
                resolution_total=0.0,
                final_total=0.0,
            ),
        ),
    }


def compute_raw_confidence(matches: list[RawCandidateMatch], signals: RawSignalScores) -> tuple[str, float, tuple[str, ...], str | None]:
    if not matches:
        return "low", 0.0, ("No candidates were available.",), "no_candidates"
    top_match = matches[0]
    runner_up_score = matches[1].final_total if len(matches) > 1 else 0.0
    support_percent = min(100.0, top_match.final_total)
    margin_percent = max(0.0, min(100.0, (top_match.final_total - runner_up_score) * 4.0))
    completeness_percent = min(
        100.0,
        (signals.title_signal * 0.40) + (signals.collector_signal * 0.40) + (signals.set_signal * 0.20),
    )
    penalty_percent = min(25.0, top_match.breakdown.contradiction_penalty)
    confidence_percent = max(
        0.0,
        min(
            100.0,
            (support_percent * 0.60)
            + (margin_percent * 0.25)
            + (completeness_percent * 0.15)
            - penalty_percent,
        ),
    )
    ambiguity_flags: list[str] = []
    fallback_reason: str | None = None
    if len(matches) > 1 and (top_match.final_total - runner_up_score) < 8.0:
        ambiguity_flags.append("Top matches are close together")
    if signals.collector_signal < 45:
        ambiguity_flags.append("Footer collector OCR is weak")
        fallback_reason = fallback_reason or "weak_footer"
    if signals.set_signal < 45:
        ambiguity_flags.append("Set hints are weak")
        fallback_reason = fallback_reason or "weak_set"

    if confidence_percent >= 85.0:
        confidence = "high"
    elif confidence_percent >= 65.0:
        confidence = "medium"
    else:
        confidence = "low"

    return confidence, round(confidence_percent, 2), tuple(ambiguity_flags), fallback_reason


def finalize_raw_decision(
    matches: list[RawCandidateMatch],
    evidence: RawEvidence,
    signals: RawSignalScores,
) -> RawDecisionResult:
    if not matches and _raw_has_no_readable_signal(evidence, signals):
        return RawDecisionResult(
            matches=tuple(),
            top_candidates=tuple(),
            confidence="low",
            confidence_percent=0.0,
            ambiguity_flags=(
                "Footer collector OCR is weak",
                "Set hints are weak",
                "No readable OCR signal was found",
            ),
            resolver_path="visual_fallback",
            review_disposition="unsupported",
            review_reason="No readable card signal was found. Try again with a sharper, closer scan.",
            fallback_reason="no_signal",
            selected_card_id=None,
            debug_payload={},
        )

    if not matches and _raw_looks_like_japanese_provider_gap(evidence):
        return RawDecisionResult(
            matches=tuple(),
            top_candidates=tuple(),
            confidence="low",
            confidence_percent=0.0,
            ambiguity_flags=(
                "No candidates were available.",
                "Japanese raw cards are not currently supported by the active provider.",
            ),
            resolver_path="visual_fallback",
            review_disposition="unsupported",
            review_reason="Japanese raw cards are not currently supported by the active raw provider.",
            fallback_reason="provider_unsupported_japanese",
            selected_card_id=None,
            debug_payload={},
        )

    confidence, confidence_percent, ambiguity_flags, fallback_reason = compute_raw_confidence(matches, signals)
    ambiguity_flag_list = list(ambiguity_flags)
    ambiguity_context = (
        _raw_same_exact_number_ambiguity(matches, evidence)
        or _raw_minimal_signal_ambiguity(matches, evidence, signals)
    )
    if ambiguity_context is not None:
        kind = str(ambiguity_context.get("kind") or "")
        if kind == "same_exact_number_without_disambiguator":
            ambiguity_flag_list.append("Best guess is arbitrary among same-number matches")
        elif kind == "arbitrary_best_guess_minimal_signal":
            ambiguity_flag_list.append("Best guess is arbitrary because OCR evidence is minimal")
    top_candidates = tuple(matches[:10])
    selected_card_id = top_candidates[0].card.get("id") if top_candidates else None
    review_disposition = "ready" if confidence != "low" else "needs_review"
    review_reason = None if review_disposition == "ready" else "Review the best guess before relying on the card result."
    return RawDecisionResult(
        matches=tuple(matches),
        top_candidates=top_candidates,
        confidence=confidence,
        confidence_percent=confidence_percent,
        ambiguity_flags=tuple(dict.fromkeys(ambiguity_flag_list)),
        resolver_path="visual_fallback",
        review_disposition=review_disposition,
        review_reason=review_reason,
        fallback_reason=fallback_reason,
        selected_card_id=selected_card_id,
        debug_payload={},
    )


def raw_debug_payload(
    evidence: RawEvidence,
    signals: RawSignalScores,
    plan: RawRetrievalPlan,
    matches: list[RawCandidateMatch],
    decision: RawDecisionResult,
    *,
    remote_debug: dict[str, Any] | None = None,
) -> dict[str, Any]:
    ambiguity_context = (
        _raw_same_exact_number_ambiguity(matches, evidence)
        or _raw_minimal_signal_ambiguity(matches, evidence, signals)
    )
    return {
        "evidence": {
            "titleTextPrimary": evidence.title_text_primary,
            "titleTextSecondary": evidence.title_text_secondary,
            "footerBandText": evidence.footer_band_text,
            "collectorNumberExact": evidence.collector_number_exact,
            "collectorNumberPartial": evidence.collector_number_partial,
            "setBadgeHintKind": evidence.set_badge_hint_kind,
            "setBadgeHintSource": evidence.set_badge_hint_source,
            "setBadgeHintRawValue": evidence.set_badge_hint_raw_value,
            "setHintTokens": list(evidence.set_hint_tokens),
            "trustedSetHintTokens": list(evidence.trusted_set_hint_tokens),
            "promoCodeHint": evidence.promo_code_hint,
            "cropConfidence": evidence.crop_confidence,
            "titleConfidenceScore": evidence.title_confidence_score,
            "collectorConfidenceScore": evidence.collector_confidence_score,
            "setConfidenceScore": evidence.set_confidence_score,
            "usedFallbackNormalization": evidence.used_fallback_normalization,
            "targetQualityScore": evidence.target_quality_score,
        },
        "signals": {
            "title": signals.title_signal,
            "collector": signals.collector_signal,
            "set": signals.set_signal,
            "footer": signals.footer_signal,
            "overall": signals.overall_signal,
        },
        "retrievalPlan": {
            "routes": list(plan.routes),
            "shouldQueryRemote": plan.should_query_remote,
        },
        "remote": remote_debug or {},
        "ambiguity": ambiguity_context,
        "topMatches": [
            {
                "id": match.card.get("id"),
                "name": match.card.get("name"),
                "number": match.card.get("number"),
                "retrievalScore": match.retrieval_score,
                "resolutionScore": match.resolution_score,
                "finalScore": match.final_total,
                "reasons": list(match.reasons),
                "breakdown": {
                    "titleOverlap": match.breakdown.title_overlap_score,
                    "setOverlap": match.breakdown.set_overlap_score,
                    "setBadgeImage": match.breakdown.set_badge_image_score,
                    "collectorExact": match.breakdown.collector_exact_score,
                    "collectorPartial": match.breakdown.collector_partial_score,
                    "collectorDenominator": match.breakdown.collector_denominator_score,
                    "footerSupport": match.breakdown.footer_text_support_score,
                    "promoSupport": match.breakdown.promo_support_score,
                    "cachePresence": match.breakdown.cache_presence_score,
                    "contradictionPenalty": match.breakdown.contradiction_penalty,
                },
            }
            for match in matches[:10]
        ],
        "decision": {
            "confidence": decision.confidence,
            "confidencePercent": decision.confidence_percent,
            "ambiguityFlags": list(decision.ambiguity_flags),
            "reviewDisposition": decision.review_disposition,
            "fallbackReason": decision.fallback_reason,
            "selectedCardID": decision.selected_card_id,
        },
    }


def resolver_mode_for_payload(payload: dict[str, Any]) -> str:
    hint = str(payload.get("resolverModeHint") or "").strip().lower()
    if hint in {"psa_slab", "slab", "slab_card"}:
        return "psa_slab"
    # An explicit raw hint from the client (scanner "Scanning for" → Ungraded) is
    # authoritative. Trust it and skip the OCR-evidence promotion below, so a
    # stray slab token in OCR can't bounce a user-chosen raw scan into the slab
    # lane. The OCR fallback remains for older clients that send no hint.
    if hint in {"raw_card", "raw", "card"}:
        return "raw_card"
    ocr_analysis = payload.get("ocrAnalysis") or {}
    slab_evidence = (ocr_analysis.get("slabEvidence") or {}) if isinstance(ocr_analysis, dict) else {}
    if any([
        payload.get("slabGrader"),
        payload.get("slabGrade"),
        slab_evidence.get("titleTextPrimary"),
        slab_evidence.get("grader"),
        slab_evidence.get("grade"),
        slab_evidence.get("cert"),
    ]):
        return "psa_slab"
    return "raw_card"
