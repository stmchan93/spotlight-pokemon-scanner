PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    -- Which TCG this card belongs to ('pokemon', 'onepiece'). Everything
    -- predating multi-game is Pokémon, hence the default: the column exists to
    -- ROUTE (which catalog search, which visual index, which price provider),
    -- not to identify — card ids are already namespaced per game.
    game TEXT NOT NULL DEFAULT 'pokemon',
    name TEXT NOT NULL,
    set_name TEXT NOT NULL,
    number TEXT NOT NULL,
    rarity TEXT NOT NULL,
    variant TEXT NOT NULL,
    language TEXT NOT NULL,
    source_provider TEXT,
    source_record_id TEXT,
    set_id TEXT,
    set_series TEXT,
    set_ptcgo_code TEXT,
    set_release_date TEXT,
    supertype TEXT,
    subtypes_json TEXT NOT NULL DEFAULT '[]',
    types_json TEXT NOT NULL DEFAULT '[]',
    artist TEXT,
    regulation_mark TEXT,
    national_pokedex_numbers_json TEXT NOT NULL DEFAULT '[]',
    image_url TEXT,
    image_small_url TEXT,
    tcgplayer_id TEXT,
    source_payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cards_tcgplayer_id ON cards(tcgplayer_id);
CREATE INDEX IF NOT EXISTS idx_cards_game ON cards(game);

CREATE TABLE IF NOT EXISTS expansions (
    id TEXT PRIMARY KEY,
    -- Which TCG this set belongs to, same shape and default as `cards.game`:
    -- everything predating multi-game is Pokémon. Without it `/expansions`
    -- hands a One Piece lane 449 Pokémon sets.
    --
    -- Deliberately NOT indexed — see `list_persisted_expansions` for the
    -- measured reason (an index here flips the listing's query plan).
    game TEXT NOT NULL DEFAULT 'pokemon',
    name TEXT NOT NULL,
    series TEXT,
    code TEXT,
    language TEXT,
    release_date TEXT,
    logo_url TEXT,
    symbol_url TEXT,
    image_url TEXT,
    source_provider TEXT,
    source_payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expansions_release_date ON expansions(release_date);
CREATE INDEX IF NOT EXISTS idx_expansions_series ON expansions(series);

CREATE TABLE IF NOT EXISTS card_name_aliases (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    alias TEXT NOT NULL,
    normalized_alias TEXT NOT NULL,
    alias_language TEXT,
    alias_kind TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (card_id, normalized_alias, alias_kind)
);

-- Searchable illustrator/artist tokens: one row per normalized token of a card's
-- artist (plus the full normalized name), so a single typed token ("sugimori")
-- matches a multi-word artist ("Ken Sugimori"). Mirrors card_name_aliases but is
-- scored below name/set in search so artist hits never bury name hits.
CREATE TABLE IF NOT EXISTS card_artist_aliases (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    artist_token TEXT NOT NULL,
    normalized_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (card_id, normalized_token)
);

-- Derived index of every TCGplayer product id a card's Scrydex payload claims:
-- one row per (card, payload variant), in payload order. It exists so nothing at
-- serve time has to json.loads the whole cards table to find product ids — that
-- scan is 45,844 cards / 398 MB on staging and was burning ~89% of a 2-vCPU box,
-- with concurrent requests each building their own copy. upsert_card keeps this
-- current; apply_schema builds it once when it is missing.
CREATE TABLE IF NOT EXISTS card_tcgplayer_products (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    variant_label TEXT NOT NULL,
    PRIMARY KEY (card_id, ordinal)
);

-- TCGplayer products no catalog card claims, sorted by tcgplayer_only_catalog.py
-- (docs/tcgplayer-only-catalog-plan-2026-09-29.md). Deliberately NOT keyed to
-- cards(id): shadow rows point at cards that do not exist yet. shadow_* statuses
-- are audit-only; nothing downstream may act on them.
CREATE TABLE IF NOT EXISTS tcgplayer_product_classifications (
    product_id TEXT PRIMARY KEY,
    category_id INTEGER NOT NULL,
    group_id INTEGER,
    game TEXT NOT NULL,
    -- linked | created | review | ignored | superseded | shadow_missing | shadow_linked
    status TEXT NOT NULL,
    card_id TEXT,
    proposed_card_id TEXT,
    version_label TEXT,
    evidence_json TEXT NOT NULL DEFAULT '{}',
    first_seen_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS card_price_snapshots (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    display_currency_code TEXT NOT NULL,
    default_raw_variant TEXT,
    default_raw_condition TEXT,
    default_raw_low_price REAL,
    default_raw_market_price REAL,
    default_raw_mid_price REAL,
    default_raw_high_price REAL,
    default_raw_direct_low_price REAL,
    default_raw_trend_price REAL,
    raw_contexts_json TEXT NOT NULL DEFAULT '{}',
    graded_contexts_json TEXT NOT NULL DEFAULT '{}',
    -- Unused: former GemRate population overlay (removed 2026-10). Kept so existing DBs need no migration.
    population_json TEXT NOT NULL DEFAULT '{}',
    -- "Main lane": the raw headline price from TCGCSV (TCGplayer marketPrice),
    -- written only by sync_tcgcsv_prices. NULL = no TCGCSV price -> the read path
    -- falls through to the Scrydex default_raw_* chain. Deliberately NOT in the
    -- startup rebuild-guard's required set (extra columns are safe, required ones
    -- nuke the table on older DBs).
    main_raw_market_price REAL,
    main_raw_low_price REAL,
    main_raw_mid_price REAL,
    main_raw_high_price REAL,
    main_raw_direct_low_price REAL,
    main_raw_variant TEXT,
    main_raw_updated_at TEXT,
    -- Per-printing TCGCSV rows, keyed by Scrydex variant label ("Normal"/"Holofoil"/
    -- "Reverse Holofoil"/"First Edition"/"Unlimited"): {"<label>": {"subTypeName",
    -- "market", "low", "mid", "high", "directLow"}}. Only printings with their own
    -- TCGplayer marketPrice appear; freshness rides main_raw_updated_at.
    main_raw_printings_json TEXT NOT NULL DEFAULT '{}',
    source_url TEXT,
    source_updated_at TEXT,
    source_payload_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS card_price_history_daily (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    price_date TEXT NOT NULL,
    display_currency_code TEXT NOT NULL,
    default_raw_variant TEXT,
    default_raw_condition TEXT,
    default_raw_low_price REAL,
    default_raw_market_price REAL,
    default_raw_mid_price REAL,
    default_raw_high_price REAL,
    default_raw_direct_low_price REAL,
    default_raw_trend_price REAL,
    -- NOTE: these 3 JSON blob columns are still CREATEd (fresh installs + JSON-mode
    -- back-compat rely on them), but they are NOT in required_history_columns in
    -- catalog_tools.py — so a PROD DB that has had them dropped (Phase-5 slim-table
    -- migration) passes the startup guard without a rebuild. source_url stays.
    raw_contexts_json TEXT NOT NULL DEFAULT '{}',
    graded_contexts_json TEXT NOT NULL DEFAULT '{}',
    -- Main-lane daily value (TCGCSV); same non-required-column rule as the snapshot.
    main_raw_market_price REAL,
    main_raw_variant TEXT,
    source_url TEXT,
    source_payload_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (card_id, price_date)
);

CREATE TABLE IF NOT EXISTS fx_rate_snapshots (
    id TEXT PRIMARY KEY,
    base_currency TEXT NOT NULL,
    quote_currency TEXT NOT NULL,
    rate REAL NOT NULL,
    source TEXT NOT NULL,
    effective_at TEXT,
    source_url TEXT,
    source_payload_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);

-- Unused: former PPT graded trust signals (removed 2026-10). No reader or writer.
CREATE TABLE IF NOT EXISTS ppt_graded_signals (
    card_id TEXT NOT NULL,
    grader TEXT NOT NULL,
    grade TEXT NOT NULL,
    confidence TEXT,
    count INTEGER,
    smart REAL,
    source TEXT,
    median REAL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (card_id, grader, grade)
);

-- Unused: former PPT eBay-ungraded liquidity signals (removed 2026-10). No reader or writer.
CREATE TABLE IF NOT EXISTS ppt_ungraded_signals (
    card_id TEXT PRIMARY KEY,
    tcgplayer_id TEXT,
    sales_count INTEGER,
    median_price REAL,
    sales_velocity_weekly REAL,
    smart_market_price REAL,
    smart_market_confidence TEXT,
    market_price_7day REAL,
    price_date TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scan_events (
    scan_id TEXT PRIMARY KEY,
    owner_user_id TEXT,
    created_at TEXT NOT NULL,
    resolver_mode TEXT,
    resolver_path TEXT,
    request_json TEXT NOT NULL,
    response_json TEXT NOT NULL,
    matcher_source TEXT,
    matcher_version TEXT,
    predicted_card_id TEXT,
    selected_card_id TEXT,
    selected_rank INTEGER,
    was_top_prediction INTEGER,
    selection_source TEXT,
    confirmed_card_id TEXT,
    confirmation_source TEXT,
    deck_entry_id TEXT,
    confidence TEXT,
    review_disposition TEXT,
    correction_type TEXT,
    completed_at TEXT,
    confirmed_at TEXT
);

CREATE TABLE IF NOT EXISTS scan_artifacts (
    scan_id TEXT PRIMARY KEY REFERENCES scan_events(scan_id) ON DELETE CASCADE,
    owner_user_id TEXT,
    -- Nullable: a scan may persist only the normalized_target (the training image)
    -- when the optional source_capture base64 is unavailable, or neither when an
    -- upload is attempted-but-failed (upload_status='failed'). See store_scan_artifacts.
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
);

CREATE TABLE IF NOT EXISTS labeling_sessions (
    session_id TEXT PRIMARY KEY,
    labeler_user_id TEXT,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    provider_card_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('capturing', 'completed', 'aborted')),
    tier_assignment TEXT CHECK(tier_assignment IN ('tier2', 'tier3')),
    routed_batch_id TEXT,
    first_capture_scan_id TEXT REFERENCES scan_events(scan_id),
    selected_card_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT,
    aborted_at TEXT,
    abort_reason TEXT
);

CREATE TABLE IF NOT EXISTS labeling_session_artifacts (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES labeling_sessions(session_id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    scan_id TEXT REFERENCES scan_events(scan_id) ON DELETE CASCADE,
    angle_index INTEGER NOT NULL,
    angle_label TEXT NOT NULL,
    dataset_role TEXT CHECK(dataset_role IN ('tier2', 'tier3')),
    source_object_path TEXT NOT NULL,
    normalized_object_path TEXT NOT NULL,
    source_width INTEGER,
    source_height INTEGER,
    normalized_width INTEGER,
    normalized_height INTEGER,
    native_metadata_json TEXT NOT NULL DEFAULT '{}',
    crop_metadata_json TEXT NOT NULL DEFAULT '{}',
    normalization_metadata_json TEXT NOT NULL DEFAULT '{}',
    source_branch TEXT,
    pixels_per_card_height REAL,
    processing_ms REAL,
    scanner_front_half_version TEXT,
    submitted_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(session_id, angle_index)
);

CREATE TABLE IF NOT EXISTS scan_prediction_candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id TEXT NOT NULL REFERENCES scan_events(scan_id) ON DELETE CASCADE,
    rank INTEGER NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    final_score REAL,
    candidate_json TEXT NOT NULL,
    UNIQUE(scan_id, rank)
);

CREATE TABLE IF NOT EXISTS scan_price_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id TEXT NOT NULL REFERENCES scan_events(scan_id) ON DELETE CASCADE,
    rank INTEGER NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    pricing_source TEXT,
    pricing_mode TEXT,
    grader TEXT,
    grade TEXT,
    variant TEXT,
    currency_code TEXT,
    low_price REAL,
    market_price REAL,
    mid_price REAL,
    high_price REAL,
    trend_price REAL,
    source_updated_at TEXT,
    snapshot_updated_at TEXT,
    observed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scan_confirmations (
    id TEXT PRIMARY KEY,
    scan_id TEXT NOT NULL REFERENCES scan_events(scan_id) ON DELETE CASCADE,
    owner_user_id TEXT,
    confirmed_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    confirmation_source TEXT NOT NULL,
    selected_rank INTEGER,
    was_top_prediction INTEGER NOT NULL,
    deck_entry_id TEXT,
    created_at TEXT NOT NULL
);

-- The watchlist. One row per WATCH = (user, card, printing). `variant_key` is
-- the TCGplayer printing label used by card_price_history_cell lane 'raw_main'
-- ("Holofoil", "Reverse Holofoil", ...); '' = the card's main printing (sealed
-- product and every pre-2026-09-24 row). Older databases are rebuilt onto this
-- key by watch_printings.migrate_card_favorites_per_printing at startup.
CREATE TABLE IF NOT EXISTS card_favorites (
    owner_user_id TEXT NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    variant_key TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (owner_user_id, card_id, variant_key)
);

-- "Like" (PDP heart) — a public social signal, DISTINCT from the wishlist
-- (card_favorites). One row per (user, card); the heart's count is COUNT(*) here.
CREATE TABLE IF NOT EXISTS card_likes (
    owner_user_id TEXT NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (owner_user_id, card_id)
);

-- Passive "people watching" signal. One row per (user, card, UTC day) so a
-- viewer is counted at most once per day no matter how often they reopen the
-- card. `viewed_at` is the full timestamp, used for the rolling-window count
-- ("N watching" = distinct viewers in the last few days) and for pruning old
-- rows. Logged server-side on card-detail GET; never user-facing membership.
CREATE TABLE IF NOT EXISTS card_views (
    owner_user_id TEXT NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    viewed_on TEXT NOT NULL,
    viewed_at TEXT NOT NULL,
    PRIMARY KEY (owner_user_id, card_id, viewed_on)
);

-- EN↔JP counterpart links. One directed row per card (PK card_id) pointing at
-- the same illustration's card in the other language, so the PDP language toggle
-- can switch to a distinct product (its own set/image/pricing). Built offline by
-- tools/build_card_language_links.py: prune by english name + artist (+ pokedex/
-- regulation_mark), then pick the best artwork-embedding match above a cosine
-- floor; cards with no confident match get NO row and the toggle stays hidden.
CREATE TABLE IF NOT EXISTS card_language_links (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    counterpart_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    counterpart_language TEXT NOT NULL,
    match_score REAL,
    match_method TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- Named collections a holding can belong to. Every owner has at least one
-- ("Main Collection"), created on demand rather than at signup so accounts that
-- predate multi-collection get one the first time they look.
CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    -- Excluded from un-scoped holdings reads (the "All Collection" total, the
    -- ledger's inventory value, exports). The collection is still viewable.
    hidden INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_collections_owner_user_id
ON collections(owner_user_id, sort_order, created_at);

CREATE TABLE IF NOT EXISTS deck_entries (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT,
    identity_key TEXT,
    item_kind TEXT NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    grader TEXT,
    grade TEXT,
    cert_number TEXT,
    variant_name TEXT,
    condition TEXT,
    quantity INTEGER NOT NULL DEFAULT 1,
    cost_basis_total REAL NOT NULL DEFAULT 0,
    cost_basis_currency_code TEXT,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    source_scan_id TEXT REFERENCES scan_events(scan_id),
    source_confirmation_id TEXT REFERENCES scan_confirmations(id),
    -- Per-unit cost basis in cents, captured at add-to-collection time (optional).
    -- When set, this is the authoritative cost basis for Insights aggregates;
    -- the legacy `cost_basis_total` (REAL dollars) is maintained in parallel for
    -- backward compatibility.
    cost_basis_cents BIGINT,
    -- Lightweight "Mark as Listed" tagging (no live eBay API). When listingUrl
    -- is set, the inventory tile shows the "Live on eBay" footer. Auto-cleared
    -- on sale with a snapshot copied into `sale_events.last_listing_snapshot`.
    listing_url TEXT,
    listing_price_cents BIGINT,
    listed_at TIMESTAMPTZ,
    -- "Since you added it" baseline: the market price the app displayed for
    -- this entry's context on the day it was added (uniform baseline; NOT cost
    -- basis) plus that price's date. Written on insert; historical rows are
    -- filled once by /api/v1/ops/backfill-added-baselines. NULL = no baseline
    -- (unpriced card at add time) and the UI renders nothing.
    added_market_price REAL,
    added_market_date TEXT,
    -- Which named collection this holding belongs to (multi-collection v1).
    -- NULL on rows written before collections existed; the owner's default
    -- collection adopts them lazily on their first collections read.
    collection_id TEXT REFERENCES collections(id)
);

CREATE TABLE IF NOT EXISTS sale_events (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT,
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
    paid_at TEXT,
    voided_at TEXT,
    source_scan_id TEXT REFERENCES scan_events(scan_id),
    source_confirmation_id TEXT REFERENCES scan_confirmations(id),
    created_at TEXT NOT NULL,
    -- Cost-basis snapshot captured at sell-time (per-unit cents). Sourced from
    -- the inventory row's `cost_basis_cents` at the moment of sale so it stays
    -- stable even if the inventory row is later edited or deleted.
    cost_basis_per_unit_cents BIGINT,
    -- Derived profit in cents = (unit_price_cents − cost_basis_per_unit_cents) × quantity.
    -- Null when cost_basis_per_unit_cents is null.
    profit_cents BIGINT,
    -- Snapshot of the inventory row's active listing fields at the moment of
    -- sale, preserved for the Sales/Insights surfaces. JSON with keys:
    --   listing_url, listing_price_cents, listed_at
    last_listing_snapshot JSONB
);

-- Standalone "memory bank" transaction ledger. Decoupled from inventory: no
-- card_id/deck_entry_id, no profit/cost-basis. A single user-captured photo
-- lives on the row (private, served via an auth-gated proxy), mirroring the
-- scan_artifacts *_object_path / upload_status semantics.
CREATE TABLE IF NOT EXISTS card_transactions (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('bought','sold','traded')),
    amount_cents BIGINT,                    -- cents (nullable); matches profit_cents/cost_basis_*_cents convention
    item_count INTEGER NOT NULL DEFAULT 1,  -- number of items in the lot
    currency_code TEXT NOT NULL DEFAULT 'USD',
    note TEXT,
    photo_object_path TEXT,                 -- object path in the artifact store (GCS / filesystem)
    photo_upload_status TEXT,               -- 'uploaded' | 'failed' | NULL
    photo_uploaded_at TEXT,
    photo_width INTEGER,
    photo_height INTEGER,
    image_url TEXT,                         -- optional absolute catalog image URL for the card
    occurred_at TEXT NOT NULL,              -- the day it happened (client-supplied ISO)
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_transactions_owner_occurred
    ON card_transactions (owner_user_id, occurred_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS deck_entry_events (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT,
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
);

CREATE TABLE IF NOT EXISTS slab_recent_sales_cache (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    grader TEXT NOT NULL,
    grade TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('available', 'no_results')),
    result_count INTEGER NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL,
    source_url TEXT,
    source_payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (card_id, grader, grade, source)
);

-- eBay listing photos, kept FOREVER, keyed by eBay item id.
--
-- eBay's Browse `getItem` only answers for ~90 days after a listing ends, but
-- the image CDN serves the photo long after that (verified 2026-09-15: June
-- comps still 200 with full bytes). The sold-comp cache is rebuilt from
-- scratch every RECENT_SALES_FRESHNESS_HOURS, so a row photographed at day 30
-- had its URL overwritten with NULL the day the listing crossed 90 — we were
-- discarding images we already held. This table is the durable side: written
-- whenever Browse hands us an image, read as the fallback when it no longer
-- will. Item id (not card id) is the key, so one row serves every card,
-- grader, grade and variant that cites the same listing.
CREATE TABLE IF NOT EXISTS ebay_listing_images (
    item_id TEXT PRIMARY KEY,
    image_url TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
);

-- Cheapest ACTIVE eBay listings ("Lowest Listed"), cached as the whole response
-- blob keyed by card+grader+grade+variant (edition-scoped). eBay Browse is a free
-- rate-limited token (not Scrydex credits), so this is a short-TTL cache (see
-- EBAY_LISTINGS_FRESHNESS_HOURS) that mostly spares the daily call limit on
-- repeatedly-viewed cards. `variant` is '' when the card has no edition split.
CREATE TABLE IF NOT EXISTS card_ebay_listings_cache (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    grader TEXT NOT NULL,
    grade TEXT NOT NULL,
    variant TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    status_reason TEXT,
    result_count INTEGER NOT NULL DEFAULT 0,
    fetched_at TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (card_id, grader, grade, variant)
);

CREATE TABLE IF NOT EXISTS slab_recent_sales (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL,
    grader TEXT NOT NULL,
    grade TEXT NOT NULL,
    source TEXT NOT NULL,
    source_sale_id TEXT,
    rank INTEGER NOT NULL,
    title TEXT,
    sold_at TEXT,
    price REAL,
    currency_code TEXT,
    listing_url TEXT,
    variant TEXT,
    source_payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (card_id, grader, grade, source)
        REFERENCES slab_recent_sales_cache(card_id, grader, grade, source)
        ON DELETE CASCADE,
    UNIQUE(card_id, grader, grade, source, rank),
    UNIQUE(card_id, grader, grade, source, source_sale_id)
);

CREATE TABLE IF NOT EXISTS provider_sync_runs (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    sync_scope TEXT NOT NULL,
    status TEXT NOT NULL,
    scheduled_for TEXT,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    page_size INTEGER NOT NULL,
    pages_fetched INTEGER NOT NULL DEFAULT 0,
    cards_seen INTEGER NOT NULL DEFAULT 0,
    cards_upserted INTEGER NOT NULL DEFAULT 0,
    raw_snapshots_upserted INTEGER NOT NULL DEFAULT 0,
    graded_snapshots_upserted INTEGER NOT NULL DEFAULT 0,
    estimated_credits_used INTEGER,
    usage_before_json TEXT NOT NULL DEFAULT '{}',
    usage_after_json TEXT NOT NULL DEFAULT '{}',
    error_text TEXT,
    notes_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS runtime_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_import_jobs (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT,
    source_type TEXT NOT NULL,
    status TEXT NOT NULL,
    source_file_name TEXT,
    source_sha256 TEXT NOT NULL,
    row_count INTEGER NOT NULL DEFAULT 0,
    matched_count INTEGER NOT NULL DEFAULT 0,
    ambiguous_count INTEGER NOT NULL DEFAULT 0,
    unresolved_count INTEGER NOT NULL DEFAULT 0,
    unsupported_count INTEGER NOT NULL DEFAULT 0,
    committed_count INTEGER NOT NULL DEFAULT 0,
    skipped_count INTEGER NOT NULL DEFAULT 0,
    summary_json TEXT NOT NULL DEFAULT '{}',
    error_text TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    committed_at TEXT
);

CREATE TABLE IF NOT EXISTS portfolio_import_rows (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES portfolio_import_jobs(id) ON DELETE CASCADE,
    row_index INTEGER NOT NULL,
    source_collection_name TEXT,
    raw_row_json TEXT NOT NULL DEFAULT '{}',
    normalized_row_json TEXT NOT NULL DEFAULT '{}',
    match_status TEXT NOT NULL,
    matched_card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    match_strategy TEXT,
    candidate_card_ids_json TEXT NOT NULL DEFAULT '[]',
    quantity INTEGER,
    condition TEXT,
    variant_name TEXT,
    currency_code TEXT,
    acquisition_unit_price REAL,
    acquisition_total_price REAL,
    market_unit_price REAL,
    commit_action TEXT,
    commit_result_json TEXT,
    error_text TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(job_id, row_index)
);

CREATE TABLE IF NOT EXISTS card_external_refs (
    provider TEXT NOT NULL,
    external_id TEXT NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (provider, external_id)
);

CREATE INDEX IF NOT EXISTS idx_cards_name_set_number
    ON cards(name, set_name, number);

CREATE INDEX IF NOT EXISTS idx_cards_set_name
    ON cards(set_name);

CREATE INDEX IF NOT EXISTS idx_cards_number
    ON cards(number);

CREATE INDEX IF NOT EXISTS idx_cards_number_upper
    ON cards(UPPER(number), language, set_release_date, id);

-- Manual search compares `number = ? COLLATE NOCASE` (promo codes are stored
-- uppercase, typed lowercase). A BINARY index cannot serve a NOCASE comparison,
-- so without this every one of those tiers was a full scan of `cards` (~140ms
-- each, three per phrase; "umbreon vmax" = nine scans ≈ 1.3s of a 1.5s search).
-- Builds in ~55ms on 54k rows.
CREATE INDEX IF NOT EXISTS idx_cards_number_nocase
    ON cards(number COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_cards_set_id
    ON cards(set_id);

CREATE INDEX IF NOT EXISTS idx_cards_set_ptcgo_code
    ON cards(set_ptcgo_code);

CREATE INDEX IF NOT EXISTS idx_card_name_aliases_normalized_alias
    ON card_name_aliases(normalized_alias);

CREATE INDEX IF NOT EXISTS idx_card_name_aliases_card_id
    ON card_name_aliases(card_id);

CREATE INDEX IF NOT EXISTS idx_card_artist_aliases_normalized_token
    ON card_artist_aliases(normalized_token);

CREATE INDEX IF NOT EXISTS idx_card_artist_aliases_card_id
    ON card_artist_aliases(card_id);

CREATE INDEX IF NOT EXISTS idx_card_tcgplayer_products_product_id
    ON card_tcgplayer_products(product_id);

CREATE INDEX IF NOT EXISTS idx_tcgplayer_product_classifications_status
    ON tcgplayer_product_classifications(game, status);

CREATE INDEX IF NOT EXISTS idx_card_price_snapshots_lookup
    ON card_price_snapshots(card_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_card_price_snapshots_provider_updated_at
    ON card_price_snapshots(provider, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_card_price_history_daily_lookup
    ON card_price_history_daily(card_id, price_date DESC);

CREATE INDEX IF NOT EXISTS idx_card_price_history_daily_card_provider_lookup
    ON card_price_history_daily(card_id, provider, price_date DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_card_price_history_daily_date
    ON card_price_history_daily(price_date DESC, card_id, updated_at DESC);

-- COVERING index for the batched Insights (portfolio performance) daily read:
-- `WHERE provider = ? AND card_id IN (...) ORDER BY card_id, price_date DESC`
-- projected to (price_date, display_currency_code, source_url, updated_at). The
-- leading (card_id, provider, price_date DESC) satisfies the WHERE + ORDER, and
-- the trailing columns supply every projected field so the read is served
-- index-only — avoiding the scattered cold table-row fetches (and, in cells
-- mode, skipping the fat context-JSON overflow pages entirely) that dominate the
-- portfolio's first Insights load. Mirrors the PDP `idx_cell_trend_market` fix.
-- NOTE: build offline on existing DBs (see the one-off SQL in the PR notes); do
-- NOT create at server startup (large-index-at-boot has crash-looped before).
CREATE INDEX IF NOT EXISTS idx_card_price_history_daily_portfolio_cover
    ON card_price_history_daily(
        card_id, provider, price_date DESC,
        display_currency_code, source_url, updated_at
    );

CREATE INDEX IF NOT EXISTS idx_fx_rate_snapshots_lookup
    ON fx_rate_snapshots(base_currency, quote_currency, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_scan_events_created_at
    ON scan_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_events_resolver_mode
    ON scan_events(resolver_mode, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_events_owner_user_id
    ON scan_events(owner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scan_events_selected_card_id
    ON scan_events(selected_card_id);

CREATE INDEX IF NOT EXISTS idx_scan_events_predicted_card_id
    ON scan_events(predicted_card_id);

CREATE INDEX IF NOT EXISTS idx_scan_events_confirmed_card_id
    ON scan_events(confirmed_card_id);

CREATE INDEX IF NOT EXISTS idx_scan_events_deck_entry_id
    ON scan_events(deck_entry_id);

CREATE INDEX IF NOT EXISTS idx_labeling_sessions_card_status
    ON labeling_sessions(card_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_labeling_sessions_provider_card
    ON labeling_sessions(provider_card_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_labeling_session_artifacts_session_angle
    ON labeling_session_artifacts(session_id, angle_index);

CREATE INDEX IF NOT EXISTS idx_labeling_session_artifacts_card
    ON labeling_session_artifacts(card_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_labeling_session_artifacts_scan_id
    ON labeling_session_artifacts(scan_id);

CREATE INDEX IF NOT EXISTS idx_scan_prediction_candidates_scan_rank
    ON scan_prediction_candidates(scan_id, rank);

CREATE INDEX IF NOT EXISTS idx_scan_price_observations_scan_rank
    ON scan_price_observations(scan_id, rank);

CREATE INDEX IF NOT EXISTS idx_scan_confirmations_scan_id
    ON scan_confirmations(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_confirmations_owner_user_id
    ON scan_confirmations(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_artifacts_owner_user_id
    ON scan_artifacts(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_card_favorites_owner_user_id
    ON card_favorites(owner_user_id, created_at DESC, card_id);
CREATE INDEX IF NOT EXISTS idx_card_favorites_card_id
    ON card_favorites(card_id, created_at DESC);

-- Covering index for the rolling-window watcher count
-- (COUNT(DISTINCT owner_user_id) WHERE card_id = ? AND viewed_at >= cutoff)
-- and for pruning old rows by viewed_at.
CREATE INDEX IF NOT EXISTS idx_card_views_card_id
    ON card_views(card_id, viewed_at, owner_user_id);

CREATE INDEX IF NOT EXISTS idx_deck_entries_card_id
    ON deck_entries(card_id);
CREATE INDEX IF NOT EXISTS idx_deck_entries_owner_user_id
    ON deck_entries(owner_user_id, added_at DESC, id DESC);
-- Holding identity is unique per COLLECTION, not per owner: the same card may be
-- held in more than one collection. Databases created before multi-collection
-- carry the older (owner_user_id, identity_key) index; the runtime patch in
-- server.py replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_deck_entries_owner_identity_collection
    ON deck_entries(owner_user_id, identity_key, collection_id);

CREATE INDEX IF NOT EXISTS idx_deck_entries_added_at
    ON deck_entries(added_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_deck_entries_quantity
    ON deck_entries(quantity, added_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_sale_events_deck_entry_id
    ON sale_events(deck_entry_id, sold_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sale_events_owner_user_id
    ON sale_events(owner_user_id, sold_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sale_events_sold_at
    ON sale_events(sold_at DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deck_entry_events_deck_entry_id
    ON deck_entry_events(deck_entry_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_deck_entry_events_owner_user_id
    ON deck_entry_events(owner_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_deck_entry_events_created_at
    ON deck_entry_events(created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_slab_recent_sales_context
    ON slab_recent_sales(card_id, grader, grade, source, rank);

CREATE INDEX IF NOT EXISTS idx_slab_recent_sales_cache_fetched_at
    ON slab_recent_sales_cache(fetched_at DESC);

CREATE INDEX IF NOT EXISTS idx_provider_sync_runs_provider_scope_started
    ON provider_sync_runs(provider, sync_scope, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_runtime_settings_updated_at
    ON runtime_settings(updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_portfolio_import_jobs_created_at
    ON portfolio_import_jobs(created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_portfolio_import_jobs_status
    ON portfolio_import_jobs(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_portfolio_import_jobs_owner_user_id
    ON portfolio_import_jobs(owner_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_portfolio_import_rows_job_row
    ON portfolio_import_rows(job_id, row_index ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_portfolio_import_rows_job_status
    ON portfolio_import_rows(job_id, match_status, row_index ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_portfolio_import_rows_job_committed
    ON portfolio_import_rows(job_id, commit_result_json, row_index ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_card_external_refs_card_id
    ON card_external_refs(card_id);

-- Friend-reviewer labels for the reviewer-gated "label unlabeled scans" web
-- surface. These are not deck events: a trusted reviewer labels someone else's
-- scan without creating a deck entry. See
-- docs/scan-data-labeling-pipeline-spec-2026-04-23.md.
CREATE TABLE IF NOT EXISTS scan_labeling_reviews (
    id TEXT PRIMARY KEY,
    scan_id TEXT NOT NULL,
    reviewer_user_id TEXT NOT NULL,
    reviewer_role TEXT NOT NULL,
    labeled_card_id TEXT,
    label_disposition TEXT NOT NULL,
    selected_rank INTEGER,
    was_top_prediction INTEGER,
    notes TEXT,
    queue_id TEXT,
    created_at TEXT NOT NULL,
    labeled_variant TEXT,
    UNIQUE(scan_id, reviewer_user_id)
);

CREATE INDEX IF NOT EXISTS idx_scan_labeling_reviews_scan_id
    ON scan_labeling_reviews(scan_id, label_disposition);

CREATE INDEX IF NOT EXISTS idx_scan_labeling_reviews_reviewer
    ON scan_labeling_reviews(reviewer_user_id, created_at DESC);

-- Public App Store ACCESS GATE. When the card-show gate is CLOSED, only allowed
-- users may use the protected backend. ``access_grants`` persists a redeemed
-- invite-code grant per account; ``access_waitlist`` captures early-access email
-- sign-ups from blocked users. Both are additive and reversible (DROP TABLE).
CREATE TABLE IF NOT EXISTS access_grants (
    user_id TEXT PRIMARY KEY,
    email TEXT,
    granted_via TEXT,
    granted_at TEXT
);

CREATE TABLE IF NOT EXISTS access_waitlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT,
    user_id TEXT,
    created_at TEXT
);

-- Local mirror of Supabase user emails (we only receive them live from the JWT),
-- captured on access checks + backfilled from auth.users via the admin sync.
CREATE TABLE IF NOT EXISTS user_emails (
    user_id TEXT PRIMARY KEY,
    email TEXT,
    updated_at TEXT
);

-- Watchlist deal radar. The signal engine lives in watch_signals.py and the
-- eBay fetch/validation in ebay_listings.py. Its four tables — `deal_alerts`,
-- `ebay_usage_daily`, `watch_budget_daily`, `ops_alerts` — and the additive
-- `card_favorites` target columns (target_price_cents / target_currency /
-- target_set_at / target_triggered_at / fast_lane) are created by
-- `server._apply_watch_deal_radar_schema_patch`, which runs on EVERY service
-- start and is idempotent (CREATE TABLE/INDEX IF NOT EXISTS + ALTER ADD COLUMN
-- guarded by PRAGMA table_info). They are deliberately NOT duplicated here:
-- the same arrangement as `card_favorites.added_market_price`, and it keeps a
-- fresh schema.sql database free to define `deal_alerts` for itself (which
-- tests/test_watch_signals.py does, to prove the engine tolerates the table
-- arriving late).

-- Push delivery for that radar (transport lives in expo_push.py). The same
-- patch creates `user_push_tokens` + `user_notification_prefs` and the additive
-- ticket columns (`deal_alerts.push_ticket_id` / `push_tickets_json`,
-- `ops_alerts.sent_ticket_id` / `sent_tickets_json`). Also deliberately NOT
-- duplicated here. Contract worth repeating: an ABSENT `user_notification_prefs`
-- row means ON, so nothing writes a row just to record the default and no read
-- may turn a missing row into "off".

-- Card art knowledge graph, Phase 1 (art_groups.py groups, tools/tag_card_art.py
-- tags, art_search.py reads). One vision-tagged row per ILLUSTRATION: EN/JP
-- counterparts and conservative same-art reprints share a group. Membership is
-- only written together with the group's tags (same transaction), so untagged
-- groups have no rows here at all; there are no placeholder groups.
CREATE TABLE IF NOT EXISTS card_art_groups (
    art_group_id TEXT PRIMARY KEY,          -- canonical (usually EN) card_id
    representative_card_id TEXT NOT NULL REFERENCES cards(id),
    tags_json TEXT NOT NULL,
    alt_text TEXT,
    tagger_model TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    vocab_version TEXT NOT NULL,
    review_state TEXT NOT NULL DEFAULT 'auto', -- auto | human_ok | human_fixed
    tagged_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS card_art_group_members (
    card_id TEXT PRIMARY KEY REFERENCES cards(id),
    art_group_id TEXT NOT NULL REFERENCES card_art_groups(art_group_id),
    link_source TEXT NOT NULL               -- self | language_link | reprint_similar
);

CREATE INDEX IF NOT EXISTS idx_art_members_group ON card_art_group_members(art_group_id);

-- Flattened tags. confidence < art_search.MIN_CONFIDENCE is kept for review but
-- ignored by search. facet 'pokemon' stores the national dex number as value.
CREATE TABLE IF NOT EXISTS card_art_tags (
    art_group_id TEXT NOT NULL REFERENCES card_art_groups(art_group_id),
    facet TEXT NOT NULL,
    value TEXT NOT NULL,
    role TEXT,
    confidence REAL NOT NULL DEFAULT 1.0,
    PRIMARY KEY (art_group_id, facet, value)
);

CREATE INDEX IF NOT EXISTS idx_art_tags_facet_value ON card_art_tags(facet, value, art_group_id);

CREATE TABLE IF NOT EXISTS art_themes (
    theme TEXT NOT NULL,
    facet TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (theme, facet, value)
);

-- p2-describe pass (tools/tag_card_art.py --prompt p2-describe): per art group,
-- a short factual description + one row per notable subject. Never touches the
-- p1 tables. multiple_forms = model flag OR two subjects of one species in
-- different forms/shininess; shiny_in_art = a NON-main subject flagged shiny.
-- Same DDL as art_search.DESCRIBE_TABLES_SQL; reads tolerate it being absent.
CREATE TABLE IF NOT EXISTS card_art_descriptions (
    art_group_id TEXT PRIMARY KEY REFERENCES card_art_groups(art_group_id),
    description TEXT,
    same_species_multiple_forms INTEGER NOT NULL DEFAULT 0,
    multiple_forms INTEGER NOT NULL DEFAULT 0,
    shiny_in_art INTEGER NOT NULL DEFAULT 0,
    subjects_json TEXT NOT NULL DEFAULT '[]',
    tagger_model TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    described_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS card_art_subjects (
    art_group_id TEXT NOT NULL REFERENCES card_art_groups(art_group_id),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,               -- pokemon | person | other
    dex INTEGER,                      -- resolved national dex, NULL if unresolved
    role TEXT NOT NULL,               -- main | secondary | background | cameo
    shiny TEXT NOT NULL,              -- true | false | unknown
    form TEXT,
    pose TEXT,
    holding_doing TEXT,
    PRIMARY KEY (art_group_id, position)
);

CREATE INDEX IF NOT EXISTS idx_art_subjects_dex ON card_art_subjects(dex, art_group_id);

-- In-app AI chat ("Ask Ekalight", mcp_server/assistant). Owner-scoped; the
-- MCP process also creates these at startup. Account deletion clears all of them.
CREATE TABLE IF NOT EXISTS assistant_threads (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    game TEXT
);
CREATE INDEX IF NOT EXISTS idx_assistant_threads_owner ON assistant_threads(owner_user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS assistant_messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    text TEXT NOT NULL,
    cards_json TEXT,
    actions_json TEXT,
    status TEXT NOT NULL DEFAULT 'ok',
    client_message_id TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd REAL,
    tools_used TEXT,
    created_at TEXT NOT NULL,
    suggestions_json TEXT,
    tool_calls_json TEXT,
    charts_json TEXT,
    flags_json TEXT,
    cards_label TEXT,
    cards_view_all_json TEXT,
    cache_read_tokens INTEGER,
    cache_write_tokens INTEGER,
    cached INTEGER,
    sets_json TEXT,
    choice_json TEXT,
    verdicts_json TEXT,
    context_cards_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_thread ON assistant_messages(thread_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_assistant_messages_client
    ON assistant_messages(owner_user_id, client_message_id) WHERE client_message_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS assistant_usage (
    owner_user_id TEXT NOT NULL,
    day TEXT NOT NULL,
    questions INTEGER NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_user_id, day)
);
-- 👍/👎 on assistant answers (one row per assistant message; cleared = deleted).
CREATE TABLE IF NOT EXISTS assistant_feedback (
    message_id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    rating TEXT NOT NULL,
    reason TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_feedback_owner ON assistant_feedback(owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_assistant_feedback_rating ON assistant_feedback(rating, updated_at DESC);
-- Photos attached in the AI chat, kept privately for 90 days so a bad read can be
-- looked at (server.py _save_chat_photo). Kept apart from scan_artifacts so they
-- never reach training exports or labeling queues.
CREATE TABLE IF NOT EXISTS assistant_chat_photos (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    object_path TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    card_count INTEGER NOT NULL,
    boxes_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_chat_photos_owner ON assistant_chat_photos(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_assistant_chat_photos_expires ON assistant_chat_photos(expires_at, id);
-- What the AI photo reader cost (photo_card_reader.py), per UTC day. Apart from the
-- chat's own spend in assistant_usage.
CREATE TABLE IF NOT EXISTS assistant_photo_reads (
    day TEXT NOT NULL,
    model TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    calls INTEGER NOT NULL DEFAULT 0,
    usd REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (day, model, owner_user_id)
);
-- Photos the AI read when they were attached. `calls` above goes up only when the photo is
-- sent with a question (photo_card_reader.mark_sent). A hash and a count, never what was read.
CREATE TABLE IF NOT EXISTS assistant_photo_attachments (
    owner_user_id TEXT NOT NULL,
    photo_hash TEXT NOT NULL,
    day TEXT NOT NULL,
    model TEXT NOT NULL,
    card_count INTEGER NOT NULL DEFAULT 0,
    attached_at TEXT NOT NULL,
    sent_at TEXT,
    PRIMARY KEY (owner_user_id, photo_hash)
);
-- The user's last photo was not read by the AI because a limit was reached (user_limit |
-- month_limit | daily_cap | attach_limit); the chat says so. The next photo that is read removes it.
CREATE TABLE IF NOT EXISTS assistant_photo_limits (
    owner_user_id TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- Removal batches the assistant asked the user to confirm ("Type okay to continue"); one per thread, short-lived.
CREATE TABLE IF NOT EXISTS assistant_pending_removals (
    owner_user_id TEXT NOT NULL, thread_id TEXT NOT NULL, payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, thread_id)
);
-- Market-wide assistant answers replayed across users (mcp_server/assistant/shared_answers.py).
-- Not owner-scoped: rows hold only user-neutral answers, keyed by question + price data version.
CREATE TABLE IF NOT EXISTS assistant_shared_answers (
    key TEXT PRIMARY KEY,
    question_norm TEXT NOT NULL,
    version TEXT NOT NULL,
    reply_json TEXT NOT NULL,
    hits INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_shared_answers_expires ON assistant_shared_answers(expires_at);

-- Seed themes. INSERT OR IGNORE: restarts never duplicate or undo hand edits.
INSERT OR IGNORE INTO art_themes (theme, facet, value) VALUES
    ('beach_day', 'scene', 'beach'),
    ('beach_day', 'scene', 'ocean_underwater'),
    ('rainy_day', 'weather_time', 'rain'),
    ('rainy_day', 'objects', 'umbrella'),
    ('cozy_home', 'scene', 'indoor_home'),
    ('cozy_home', 'scene', 'bedroom'),
    ('cozy_home', 'mood', 'cozy'),
    ('food', 'scene', 'kitchen_food'),
    ('food', 'scene', 'restaurant_cafe'),
    ('food', 'activity', 'eating'),
    ('food', 'activity', 'cooking'),
    ('food', 'objects', 'food'),
    ('food', 'objects', 'sweets'),
    ('night_sky', 'weather_time', 'night'),
    ('night_sky', 'scene', 'space_stars'),
    ('festival', 'scene', 'festival_fair'),
    ('festival', 'mood', 'festive'),
    ('festival', 'activity', 'celebrating'),
    ('festival', 'objects', 'lanterns'),
    ('festival', 'objects', 'balloons'),
    ('snow_day', 'weather_time', 'snow'),
    ('snow_day', 'scene', 'snow_ice'),
    ('sleepy', 'activity', 'sleeping'),
    ('sleepy', 'activity', 'resting'),
    ('sleepy', 'objects', 'bed_pillow');

-- "Let AI assistants edit my collection" (absent row = off). DDL is shared
-- verbatim with backend/user_ai_settings.py and the chat backend.
CREATE TABLE IF NOT EXISTS user_ai_settings (
  owner_user_id TEXT PRIMARY KEY, allow_mcp_edits INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);

-- MCP write-tool idempotency (request_id per owner); see backend/user_ai_settings.py.
CREATE TABLE IF NOT EXISTS mcp_write_requests (
  owner_user_id TEXT NOT NULL, request_id TEXT NOT NULL, tool TEXT NOT NULL,
  response_json TEXT, created_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, request_id)
);

-- Cards near their price lows (assistant/MCP find_price_lows). Small result
-- tables written by the daily job in backend/price_lows.py; DDL mirrors
-- price_lows.ensure_schema.
CREATE TABLE IF NOT EXISTS price_lows (
    window_days INTEGER NOT NULL,
    card_id TEXT NOT NULL,
    game TEXT NOT NULL,
    source TEXT NOT NULL,
    variant TEXT,
    price_usd REAL NOT NULL,
    low_usd REAL NOT NULL,
    high_usd REAL NOT NULL,
    pct_below_high REAL NOT NULL,
    pct_above_low REAL NOT NULL,
    days_covered INTEGER NOT NULL,
    at_window_low INTEGER NOT NULL,
    rank INTEGER NOT NULL,
    as_of_date TEXT NOT NULL,
    PRIMARY KEY (window_days, card_id)
);
CREATE INDEX IF NOT EXISTS idx_price_lows_rank ON price_lows(window_days, game, rank);
CREATE TABLE IF NOT EXISTS price_lows_runs (
    window_days INTEGER PRIMARY KEY,
    version TEXT NOT NULL,
    as_of_date TEXT,
    computed_at TEXT NOT NULL,
    stored_count INTEGER NOT NULL,
    elapsed_ms REAL NOT NULL
);
-- Cards hitting new highs (find_new_highs); same job and scan as price_lows.
CREATE TABLE IF NOT EXISTS price_highs (
    window_days INTEGER NOT NULL,
    card_id TEXT NOT NULL,
    game TEXT NOT NULL,
    source TEXT NOT NULL,
    variant TEXT,
    sealed INTEGER NOT NULL DEFAULT 0,
    price_usd REAL NOT NULL,
    high_usd REAL NOT NULL,
    high_date TEXT NOT NULL,
    low_usd REAL NOT NULL,
    pct_above_low REAL NOT NULL,
    days_covered INTEGER NOT NULL,
    rank INTEGER NOT NULL,
    as_of_date TEXT NOT NULL,
    PRIMARY KEY (window_days, card_id)
);
CREATE INDEX IF NOT EXISTS idx_price_highs_rank ON price_highs(window_days, game, rank);
CREATE TABLE IF NOT EXISTS price_highs_runs (
    window_days INTEGER PRIMARY KEY,
    version TEXT NOT NULL,
    as_of_date TEXT,
    computed_at TEXT NOT NULL,
    stored_count INTEGER NOT NULL,
    elapsed_ms REAL NOT NULL
);

-- Home "For you" suggestions (for_you.py; docs/for-you-card-suggestions-plan-2026-12-06.md).
-- Per-owner rows rebuilt nightly by run_for_you_vm.sh and inline when the owner's
-- collection/watchlist changed; feedback = shown days + "Not interested".
-- DDL mirrors for_you.ensure_schema.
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
