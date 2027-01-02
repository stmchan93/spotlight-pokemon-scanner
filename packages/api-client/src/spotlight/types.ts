export const historyRanges = ['1W', '1M', '3M', 'YTD', '1Y', 'ALL'] as const;

export type PortfolioHistoryRange = (typeof historyRanges)[number];

export type ChartMode = 'portfolio' | 'sales';
export type ScannerMode = 'raw' | 'slabs';
export type ScannerCardLanguage = 'english' | 'japanese';

export type ScannerImagePayload = {
  /**
   * Inline base64 JPEG bytes. Optional: the default scan transport is
   * multipart/form-data where the image travels as a native file part
   * (`fileUri`), so base64 is only materialized for the JSON fallback.
   */
  jpegBase64?: string | null;
  /**
   * Local file URI (file:// or content://) for the JPEG. When present, the
   * repository streams it as a multipart file part so the bytes never cross
   * the JS thread as a base64 string.
   */
  fileUri?: string | null;
  width: number;
  height: number;
};

export type ScannerSlabRecommendedLookupPath = 'psa_cert' | 'label_text_search' | 'needs_review';

export type ScannerSlabAnalysisPayload = {
  slabGrader: string | null;
  slabGrade: string | null;
  slabCertNumber: string | null;
  slabBarcodePayloads: string[];
  slabParsedLabelText: string[];
  slabCardNumberRaw: string | null;
  slabGraderConfidence: number | null;
  slabGradeConfidence: number | null;
  slabCertConfidence: number | null;
  slabClassifierReasons: string[];
  slabRecommendedLookupPath: ScannerSlabRecommendedLookupPath | null;
  ocrAnalysis: Record<string, unknown> | null;
};

export type ScannerCapturePayload = ScannerImagePayload & {
  mode: ScannerMode;
  /**
   * Which TCG the user is scanning for — the scanner's active lane. The backend
   * resolves a SEPARATE visual index per game from this field
   * (`RawVisualMatcher.game_for_payload`), so omitting it silently matches the
   * capture against the Pokémon catalog. Omitted/null is read as Pokémon, which
   * is exactly what every pre-multi-game client sends.
   */
  game?: CardGame | null;
  /**
   * Explicit card language chosen by the user via the scanner's "Scanning for"
   * toggle. Sent to the backend as an authoritative `preferred_language` hint so
   * it can skip OCR-based language detection. Defaults to English when omitted.
   */
  cardLanguage?: ScannerCardLanguage | null;
  captureSource?: 'camera' | 'smoke_fixture' | string | null;
  /**
   * Nominal camera zoom factor used for this capture (1, 1.5, or 2). Persisted
   * to `scan_artifacts.camera_zoom_factor` so accuracy can be compared by zoom.
   */
  cameraZoomFactor?: number | null;
  normalizedImage?: ScannerImagePayload | null;
  slabAnalysis?: ScannerSlabAnalysisPayload | null;
  sourceImage?: ScannerImagePayload | null;
  submittedAt?: string | null;
  /**
   * Phase 2 collector-number tiebreak (raw lane only). Optional on-device OCR
   * evidence forwarded as a SECONDARY verification signal. The backend reads
   * `ocrAnalysis.rawEvidence.collectorNumberExact`; it is never a primary
   * identifier and never a hard filter. Null/omitted for slab captures (those
   * carry their OCR evidence inside `slabAnalysis.ocrAnalysis`).
   */
  ocrAnalysis?: ScannerOcrAnalysisPayload | null;
  /**
   * Binder-page streamed lane: reference a pocket of a page the backend already
   * stored via `prepareBinderPage`. When set, the match request carries NO image
   * bytes — the server injects the stored pocket crop — and any local
   * `fileUri`/`normalizedImage` on the payload feeds ONLY the deferred
   * training-artifact upload, never the match request itself.
   */
  binderPage?: { pageToken: string; pocketIndex: number } | null;
  /**
   * Lazily reads a local scan file as base64. Supplied by the app shell (which
   * owns the filesystem APIs) so the repository can materialize the JSON+base64
   * fallback body ONLY when the multipart transport is unavailable. Resolves to
   * null when the read fails; never throws into the scan flow.
   */
  readFileAsBase64?: ((fileUri: string) => Promise<string | null>) | null;
};

export type ScannerOcrAnalysisPayload = {
  rawEvidence?: {
    collectorNumberExact?: string | null;
  } | null;
};

export type ScannerArtifactUploadResult = {
  status: 'uploaded' | 'skipped' | 'failed';
  reason?: string | null;
  storage?: string | null;
  uploadedAt?: string | null;
  sourceObjectPath?: string | null;
  normalizedObjectPath?: string | null;
  requestAttemptCount?: number | null;
  requestUrl?: string | null;
  roundTripMs?: number | null;
  errorKind?: string | null;
  errorMessage?: string | null;
};

export type ScanFeedbackPayload = {
  scanID: string;
  selectedCardID?: string | null;
  correctionType: string;
  submittedAt: string;
  selectionSource?: 'top' | 'alternate' | 'manual_search' | 'abandoned' | 'unknown' | null;
  selectedRank?: number | null;
  wasTopPrediction?: boolean | null;
};

/**
 * Set when the backend's visual language probe is confident the scanned card is
 * a different language than the user's selected toggle (e.g. a Japanese card
 * scanned with English selected). Drives the "wrong toggle" warning.
 */
export type ScannerTargetLanguageMismatch = {
  selected: ScannerCardLanguage;
  detected: ScannerCardLanguage;
  confidence: number;
};

export type ScannerMatchResult = {
  scanID: string | null;
  candidates: CatalogSearchResult[];
  /** Total candidates available for this scan on the backend (≤30). Drives "load more". */
  candidatePoolSize?: number;
  endpointPath?: string;
  resolverMode?: string | null;
  reviewDisposition?: string | null;
  reviewReason?: string | null;
  roundTripMs?: number | null;
  serverProcessingMs?: number | null;
  requestUrl?: string | null;
  requestAttemptCount?: number | null;
  slabContext?: SlabContext | null;
  targetLanguageMismatch?: ScannerTargetLanguageMismatch | null;
  /** Backend confidence in the top candidate. Null when the server omits it. */
  confidence?: ScannerMatchConfidence | null;
  /**
   * Binder pages only: the backend judged this pocket to hold no card (weak
   * best match on the page's flattest crop). The client drops the row.
   */
  emptyPocket?: boolean;
};

export type ScannerMatchConfidence = 'high' | 'medium' | 'low';

/**
 * Binder-page batch: the single page image (the reticle crop) sent INSTEAD of
 * nine pocket JPEGs — a third of the upload bytes. The server splits it into
 * pockets with the same thirds-plus-inset math the client uses.
 */
/**
 * How a binder page is gridded for server-side cropping. Mirrors the app's
 * `BinderPageLayout`; omitted = the original 3×3 upright page.
 * `cropRotationDegrees` 90 = the cards lie sideways (tops to the left) and
 * each pocket crop is rotated clockwise to upright before matching.
 */
export type BinderPageLayoutSpec = {
  columns: number;
  rows: number;
  cropRotationDegrees: 0 | 90;
};

export type ScannerBatchPageImage = {
  fileUri?: string | null;
  jpegBase64?: string | null;
  width: number;
  height: number;
  layout?: BinderPageLayoutSpec | null;
  /**
   * Chat photos: the backend finds the cards itself (any layout) instead of
   * cutting a fixed grid; the result's `cards` maps each card to its pockets.
   */
  detectCards?: boolean;
};

export type ScannerMatchOptions = {
  onArtifactUploadComplete?: (result: ScannerArtifactUploadResult | null) => void;
};

/**
 * One pocket's outcome from a binder-page batch match. `result` carries the
 * exact per-scan shape the single `matchScannerCapture` resolves, so tray rows
 * can reuse their existing handling; `errorMessage` is set instead when that
 * pocket failed server-side (the batch itself still succeeds).
 */
export type ScannerMatchBatchItemResult = {
  pocketIndex: number;
  result: ScannerMatchResult | null;
  errorMessage: string | null;
};

export type ScannerMatchBatchResult = {
  results: ScannerMatchBatchItemResult[];
};

export type ScannerMatchBatchOptions = {
  /** Page-image mode: upload ONE page JPEG; the server crops the nine pockets. */
  pageImage?: ScannerBatchPageImage | null;
  /**
   * Page-image mode: the pocket crops may still be rendering when the match
   * returns. Resolves to per-pocket payloads (with fileUris) once they exist;
   * the deferred artifact uploads wait on it. Null skips the page's artifacts.
   */
  artifactItems?: Promise<ScannerCapturePayload[] | null> | null;
  onArtifactUploadComplete?: (
    pocketIndex: number,
    result: ScannerArtifactUploadResult | null,
  ) => void;
};

/**
 * Result of `prepareBinderPage`: the backend stored the page image, cropped it
 * into pockets, and handed back a short-lived token that per-pocket
 * `matchScannerCapture` calls reference via `ScannerCapturePayload.binderPage`.
 */
export type BinderPagePrepareResult = {
  pageToken: string;
  pocketCount: number;
  expiresInSeconds: number;
  /**
   * Pockets the backend judged to hold no card (a flat crop: empty sleeve,
   * page background). The client skips them — no tray row, no match call.
   * Empty on older backends.
   */
  emptyPocketIndexes: number[];
  /** Only with `detectCards`: the cards found, in reading order. */
  cards?: PhotoCardBox[];
};

/**
 * One card the backend found in a full photo. A sideways card has two pockets
 * (both upright guesses): match both and keep the better one. `inferred` cells
 * came from the photo's grid, not a visible edge; the match marks an empty one
 * `emptyPocket`.
 */
export type PhotoCardBox = {
  pocketIndexes: number[];
  /** [x0, y0, x1, y1] as fractions of the photo. */
  box: [number, number, number, number];
  inferred: boolean;
};

export type BinderPagePrepareOptions = {
  /**
   * Lazily reads the page file as base64 for the JSON fallback body — only
   * used when the multipart transport is unavailable (same contract as
   * `ScannerCapturePayload.readFileAsBase64`).
   */
  readFileAsBase64?: ((fileUri: string) => Promise<string | null>) | null;
  timeoutMs?: number;
};

/** One "Who's That Pokémon" selfie-match candidate returned by the backend. */
export type WhosThatPokemonMatch = {
  /** Display species name, e.g. "Pikachu". */
  species: string;
  /** National Pokédex number — also keys the official artwork URL. */
  pokedexId: number;
  /** Normalized match confidence in [0, 1]. */
  confidence: number;
  /** Playful one-liner explaining the match. */
  reason: string;
};

/** Axis-aligned box normalized to 0..1 against some reference image. */
export type NormalizedBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Point normalized to 0..1 against some reference image. */
export type NormalizedPoint = { x: number; y: number };

export type WhosThatPokemonResult = {
  /** Top matches, best first (the backend returns exactly 3). */
  matches: WhosThatPokemonMatch[];
  /**
   * Data URI (image/png) of the person cutout — the selfie with the
   * background removed, so the morph can grab the user's actual outline.
   * Null when server-side segmentation was unavailable (morph falls back to
   * the plain crossfade).
   */
  personCutoutUri: string | null;
  /**
   * Person bounding box, normalized 0..1 against the ORIGINAL SELFIE.
   * Absent/null whenever segmentation was unavailable.
   */
  personBounds?: NormalizedBox | null;
  /**
   * Head bounding box, normalized 0..1 against the ORIGINAL SELFIE. Drives the
   * reveal's face-analysis overlay; absent/null → the overlay falls back to a
   * proportional head box.
   */
  headBox?: NormalizedBox | null;
  /**
   * Ordered outline of the top match's official artwork (~48 points), each
   * normalized 0..1 against the ARTWORK IMAGE — a different space from the
   * boxes above. Absent/null → the lock-on points scatter instead of settling
   * into the species shape.
   */
  speciesOutline?: NormalizedPoint[] | null;
  /**
   * Ordered outline of YOUR silhouette (~48 points), each normalized 0..1
   * against the PERSON CUTOUT PNG — a third space again. Produced by the same
   * tracer, point count and angular order (clockwise from 3 o'clock) as
   * `speciesOutline`, so index i is the same bearing on both shapes and the
   * client can interpolate them point-for-point instead of crossfading.
   * Absent/null whenever segmentation was unavailable → the reveal falls back
   * to the species silhouette rising on its own.
   */
  personOutline?: NormalizedPoint[] | null;
};

export type WhosThatPokemonPayload = {
  /** Inline base64 JPEG bytes of the selfie. Never persisted server-side. */
  jpegBase64: string;
  width: number;
  height: number;
  /** Optional dominant-color hexes extracted on-device from the selfie. */
  palette?: string[] | null;
};

export type WhosThatShareCardPayload = {
  /** Inline base64 JPEG bytes of the selfie used for the match. */
  jpegBase64: string;
  species: string;
  pokedexId: number;
  reason: string;
  /** Normalized match confidence in [0, 1]. */
  confidence: number;
};

export type WhosThatShareCardResult = {
  /** Server-composed share card as base64 PNG bytes. */
  pngBase64: string;
};

export const spotlightRepositoryLoadStates = ['success', 'empty', 'not_found', 'error'] as const;

export type SpotlightRepositoryLoadState = (typeof spotlightRepositoryLoadStates)[number];

export type SpotlightRepositoryLoadResult<T> = {
  state: SpotlightRepositoryLoadState;
  data: T | null;
  errorMessage: string | null;
};

export const labelingSessionAngleLabels = [
  'front',
  'tilt_left',
  'tilt_right',
  'tilt_forward',
] as const;

export type LabelingSessionAngleLabel = (typeof labelingSessionAngleLabels)[number];

export type LabelingSessionCreatePayload = {
  sessionID?: string | null;
  cardID: string;
  cardName?: string | null;
  cardNumber?: string | null;
  setName?: string | null;
  isPromo?: boolean | null;
  createdAt?: string | null;
};

export type LabelingSessionRecord = {
  sessionID: string;
  cardID: string;
  status: 'capturing' | 'completed' | 'aborted';
  createdAt: string;
  completedAt?: string | null;
  abortedAt?: string | null;
  artifactCount?: number;
};

export type LabelingSessionArtifactUploadPayload = {
  sessionID: string;
  angleIndex: number;
  angleLabel: LabelingSessionAngleLabel;
  submittedAt: string;
  sourceImage: {
    jpegBase64: string;
    width: number;
    height: number;
  };
  normalizedImage: {
    jpegBase64: string;
    width: number;
    height: number;
  };
  nativeSourceWidth: number;
  nativeSourceHeight: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  normalizationRotationDegrees: number;
  normalizationReason: string;
  scannerFrontHalfVersion: string;
  sourceBranch?: string | null;
  pixelsPerCardHeight?: number | null;
  processingMs?: number | null;
};

export type LabelingSessionArtifactRecord = {
  artifactID: string;
  sessionID: string;
  angleIndex: number;
  angleLabel: LabelingSessionAngleLabel;
  sourceObjectPath?: string | null;
  normalizedObjectPath?: string | null;
  uploadedAt?: string | null;
};

export type InventorySortOption = 'recent' | 'value' | 'a-z';
export type InventoryFilterOption = 'all' | 'raw' | 'graded' | 'favorite';

/**
 * The art of the printing a row is about (an owned copy's or a watched
 * printing's), set only when that printing is an alt-art version whose art
 * differs from the card image; absent → show the card image. TCGplayer
 * product images (large 1000px, small 400w).
 */
export type PrintingImageFields = {
  printingImageUrl?: string;
  printingImageSmallUrl?: string;
};

export type SlabContext = {
  grader: string;
  grade?: string | null;
  certNumber?: string | null;
  variantName?: string | null;
};

export type DeckConditionCode =
  | 'near_mint'
  | 'lightly_played'
  | 'moderately_played'
  | 'heavily_played'
  | 'damaged';

export type DeckConditionOption = {
  code: DeckConditionCode;
  label: string;
  shortLabel: string;
};

export const deckConditionOptions: readonly DeckConditionOption[] = [
  { code: 'near_mint', label: 'Near Mint', shortLabel: 'NM' },
  { code: 'lightly_played', label: 'Lightly Played', shortLabel: 'LP' },
  { code: 'moderately_played', label: 'Moderately Played', shortLabel: 'MP' },
  { code: 'heavily_played', label: 'Heavily Played', shortLabel: 'HP' },
  { code: 'damaged', label: 'Damaged', shortLabel: 'DMG' },
] as const;

export type PortfolioSummary = {
  currentValue: number;
  changeAmount: number;
  changePercent: number;
  asOfLabel: string;
};

export type PortfolioChartPoint = {
  isoDate: string;
  shortLabel: string;
  value: number;
  salesCount?: number;
  /** Cards added (add/buy events) on this point's day — drives the chart's buy markers. */
  addedCount?: number;
  /** Total market value (dollars) of the cards added on this point's day. */
  addedValue?: number;
  axisLabel?: string;
  rangeEndISO?: string;
};

/**
 * The headline numbers for ONE chart range.
 *
 * Each range carries its own, because the balance header's change reads the
 * range the user is looking at. It used to read the 1W slot unconditionally,
 * so switching to 1M or 1Y left the same change on screen and every range
 * appeared to have moved by the same amount (user, 2026-09-11).
 */
export type PortfolioRangeSummary = {
  currentValue: number;
  /** Value on the range's first plotted day — the baseline the change is against. */
  startValue: number;
  changeAmount: number;
  /**
   * Null when the baseline is too near zero for a ratio to mean anything (an
   * account worth $1.68 on its first priced day reported +743,353%). The
   * dollar change is still honest and still shown.
   */
  changePercent: number | null;
};

export type RangeChartData = {
  portfolio: PortfolioChartPoint[];
  sales: PortfolioChartPoint[];
  /** Absent on a range the client fetched before summaries existed. */
  summary?: PortfolioRangeSummary | null;
};

/**
 * Why the server withheld a holding's price (backend price_quality): 'stale' =
 * no price observation in 14 days, 'untrusted' = a raw price above the card's
 * own PSA 10. The holding shows no price and is left out of totals.
 */
export type PriceWithheldStatus = 'stale' | 'untrusted';

export type InventoryCardEntry = {
  id: string;
  cardId: string;
  name: string;
  cardNumber: string;
  setName: string;
  imageUrl: string;
  smallImageUrl?: string | null;
  largeImageUrl?: string | null;
  marketPrice: number;
  hasMarketPrice: boolean;
  /** Set when the server withheld the price (`hasMarketPrice` is false). */
  priceStatus?: PriceWithheldStatus | null;
  currencyCode: string;
  quantity: number;
  addedAt: string;
  kind: 'raw' | 'graded';
  variantName?: string | null;
  conditionCode?: DeckConditionCode | null;
  conditionLabel?: string | null;
  conditionShortLabel?: string | null;
  slabContext?: SlabContext | null;
  /** Server-computed rarity bucket; undefined on older cached payloads. */
  rarityBucket?: RarityBucket;
  /** Which TCG this card is from; undefined on older payloads means Pokémon. */
  game?: CardGame;
  /** Catalog source; undefined on older payloads means `'scrydex'`. */
  catalogSource?: CardCatalogSource;
  // Owning collection, for unscoped (cross-collection) reads. Absent/null on
  // servers that predate collection tagging.
  collectionId?: string | null;
  collectionName?: string | null;
  costBasisPerUnit?: number | null;
  costBasisTotal?: number | null;
  isFavorite?: boolean;
  /** ISO timestamp the card was favorited; drives the Favorites recency sort. */
  favoritedAt?: string | null;
  // Day-over-day change in marketPrice computed from the previous day's price
  // history snapshot. Both fields are null when no yesterday snapshot exists,
  // and dayChangePercent is also null when yesterday's price was 0.
  dayChangeAmount?: number | null;
  dayChangePercent?: number | null;
  // "Since you added it" — change in marketPrice versus the market price
  // snapshotted when the entry was added (`added_market_price`). All null when
  // no baseline could be resolved. `sinceAddedBaselineDate` is the date the
  // baseline price actually comes from; it can be LATER than `addedAt` for
  // entries added before price tracking began (earliest-tracked fallback), so
  // the UI can label the span truthfully.
  sinceAddedChangeAmount?: number | null;
  sinceAddedChangePercent?: number | null;
  sinceAddedBaselineDate?: string | null;
  // Row sparkline — last-30-days market series (oldest → newest, downsampled
  // server-side) + its own 30d percent direction for tinting. Null when the
  // backend omits or truncates sparklines for the page.
  sparkPoints?: number[] | null;
  sparkTrendPct?: number | null;
  /** Market series from the add date to today (oldest → newest). */
  sinceAddedPoints?: number[] | null;
  /** The price `sinceAddedChange*` is measured from (the dashed baseline). */
  sinceAddedBaselinePrice?: number | null;
  // Listing fields — populated when the user has marked the entry as listed
  // on an external marketplace (eBay). Drives the "Live on eBay" tile footer.
  listingUrl?: string | null;
  listingPriceCents?: number | null;
  listedAt?: string | null;
} & PrintingImageFields;

export type PortfolioInventoryItem = InventoryCardEntry;

// One row of the "2026 Performance Tracker" (Insights page): per-card current
// value, cost basis, a year-start (Jan 1) baseline, YTD gain/loss, and a
// downsampled yearly price sparkline. Backed by GET /api/v1/portfolio/performance.
export type PortfolioPerformanceRow = {
  entryId: string;
  cardId: string;
  name: string;
  cardNumber: string;
  setName: string;
  imageUrl: string | null;
  /** Small image variant for list thumbnails (imageUrl is the full-size scan). */
  smallImageUrl: string | null;
  quantity: number;
  kind: 'raw' | 'graded';
  grade: string | null;
  variantName: string | null; // printing/variant (e.g. "Reverse Holofoil"); null when raw/Normal
  condition: string | null; // condition label (e.g. "Near Mint") for raw; null for graded
  currentPrice: number | null;
  /** Set when `currentPrice` was withheld (stale / untrusted). */
  priceStatus?: PriceWithheldStatus | null;
  currentValue: number | null;
  costBasisTotal: number | null; // null when the user hasn't entered cost basis
  jan1Price: number | null;
  yearStartValue: number | null;
  ytdGainDollar: number | null;
  ytdGainPercent: number | null;
  todayGainDollar: number | null; // vs the latest daily point strictly before today
  todayGainPercent: number | null;
  monthGainDollar: number | null; // vs the latest daily point ~30 days before today (× quantity)
  monthGainPercent: number | null; // per-unit % change over ~30 days
  isFavorite: boolean; // wishlist heart — drives the Insights "Likes" chip
  sparkline: number[]; // oldest → newest; [] when no history
  /**
   * Which TCG this row is from — drives the Insights game switcher. Always set
   * by the repository mappers (from the wire field when the server sends one,
   * else from the card id's game namespace); optional only so older cached
   * payloads still type-check. Undefined means Pokémon.
   */
  game?: CardGame;
} & PrintingImageFields;

export type PortfolioPerformance = {
  itemCount: number;
  currencyCode: string;
  refreshedAt: string;
  rows: PortfolioPerformanceRow[];
};


export type RecentTransactionKind = 'sold' | 'traded';

export type RecentSaleRecord = {
  id: string;
  cardId: string;
  kind: RecentTransactionKind;
  name: string;
  cardNumber: string;
  setName: string;
  soldPrice: number;
  currencyCode: string;
  soldAtLabel: string;
  soldAtISO: string;
  imageUrl: string;
  smallImageUrl?: string | null;
  largeImageUrl?: string | null;
  /**
   * Pre-formatted quality label for display on Recent Sales cards.
   * Raw: condition like "Near Mint". Slab: "<Grader> <Grade>"
   * such as "PSA 10". Null when the backend hasn't surfaced it.
   */
  qualityLabel?: string | null;
  /** Quantity sold or traded in this transaction. Null when not surfaced. */
  quantity?: number | null;
  /** Payment method used for this sale (e.g. "cash", "venmo"). Null when not surfaced. */
  paymentMethod?: string | null;
  /** ISO timestamp when the sale was marked paid. Null when pending or not surfaced. */
  paidAt?: string | null;
  /** Payment status: paid, pending, or voided. Null when not surfaced. */
  status?: SaleStatus | null;
  /**
   * Cost-basis snapshot per unit captured at sell-time. Null when the
   * inventory row had no cost basis at the moment of sale. Stays stable
   * even if the original inventory entry is later deleted or edited.
   */
  costBasisPerUnit?: number | null;
  /**
   * Derived profit for this sale ((soldPrice − costBasisPerUnit) × quantity)
   * computed and snapshotted server-side. Null when costBasisPerUnit is null.
   */
  profit?: number | null;
} & PrintingImageFields;

/**
 * Aggregated portfolio + sales metrics used by the Insights screen
 * (Collections tab redesign, Frame 5). All money values are dollars (floats).
 * Optional/nullable to keep older clients backwards-compatible.
 */
export type PortfolioInsights = {
  // Inventory / collection-health aggregates
  totalCostBasis: number;
  unrealizedGain: number;
  trackedInventoryCount: number;
  inventoryAddedThisMonth: number;
  activeListings: number;
  unlistedInventory: number;
  listingRate: number;
  avgListingValue?: number | null;
  // Monthly sales aggregates (current calendar month)
  monthlyRevenue: number;
  monthlyProfit: number;
  monthlyExpense: number;
  monthlyMargin?: number | null;
  /** MoM change as a fraction (0.12 = +12%); null when prior month had no activity. */
  monthlyRevenueChangePercent?: number | null;
  monthlyProfitChangePercent?: number | null;
  numSales: number;
  avgSalesPrice?: number | null;
  avgDaysToSell?: number | null;
  unsoldListings: number;
  // All-time sales aggregates
  totalSales: number;
  totalRevenue: number;
  totalExpense: number;
  totalProfit: number;
  overallROI?: number | null;
  // Featured sales
  bestReturnOfAllTime?: RecentSaleRecord | null;
  topSellersThisMonth: RecentSaleRecord[];
  refreshedAt?: string | null;
};

/** Per-kind tally for the simplified, transaction-log-only Insights page. */
export type TransactionKindStat = {
  /** Number of cards (sum of itemCount). */
  count: number;
  /** Total dollars in cents. */
  amountCents: number;
};

export type TransactionKindStats = {
  sold: TransactionKindStat;
  bought: TransactionKindStat;
  traded: TransactionKindStat;
};

/**
 * Simple vendor-facing analytics derived purely from the transaction memory log
 * (no cost basis / profit / inventory state): per-kind counts + dollar totals
 * for this month and all time, the top sales this month, and the biggest sale.
 */
export type InsightGrowthCard = {
  cardId: string;
  name: string;
  setName: string | null;
  cardNumber: string | null;
  imageUrl: string | null;
  currencyCode: string;
  changeAmountCents: number;
  changePct: number;
};

export type TransactionInsights = {
  currencyCode: string;
  thisMonth: TransactionKindStats;
  allTime: TransactionKindStats;
  biggestSale: CardTransactionRecord | null;
  topSalesThisMonth: CardTransactionRecord[];
  totalPortfolioValueCents: number;
  scannedCount: number;
  wishlistedCount: number;
  biggestPurchase: CardTransactionRecord | null;
  topGrowth: InsightGrowthCard[];
  refreshedAt?: string | null;
};

/**
 * A named collection holdings can belong to. Every owner has at least one
 * ("Main Collection"); it is created on demand the first time they read their
 * collections, which is also when pre-multi-collection holdings are adopted.
 */
export type Collection = {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  cardCount: number;
  totalValue: number;
  /** The collection that receives adds when no specific one is active. */
  isDefault: boolean;
  /**
   * Excluded from every un-scoped holdings read — the "All Collections" total,
   * the ledger's inventory value, exports. The collection itself stays readable,
   * so hiding is reversible; it means "don't count this", not "hide it away".
   */
  hidden: boolean;
  /** Small image of the most valuable holding; null when empty or on older servers. */
  coverImageUrl?: string | null;
};

export type CollectionsSnapshot = {
  collections: Collection[];
  defaultCollectionID: string;
  /**
   * The "All Collections" row — the un-scoped totals. Deliberately read from the
   * server rather than summed on the client, so it stays right even if a holding
   * is briefly missing a collection.
   */
  all: { cardCount: number; totalValue: number };
};

/**
 * The pseudo-id for "All Collections". Not a real collection row — it means "do
 * not scope this read", which is also what the backend does with no id at all.
 */
export const ALL_COLLECTIONS_ID = 'all';

/**
 * Which TCG a card belongs to. Absent on payloads from a backend that predates
 * multi-game, which is why every consumer must treat undefined as Pokémon
 * rather than as "unknown".
 */
export type CardGame = 'pokemon' | 'onepiece' | 'lorcana' | 'riftbound' | 'gundam';

export const DEFAULT_CARD_GAME: CardGame = 'pokemon';

/**
 * Every game, in the order they should be offered in a picker. Pokémon first
 * (it is the default lane and the only one with a language split); the rest in
 * the same order as the backend's `GAMES` table.
 *
 * Exported as an ordered LIST rather than leaving callers to walk
 * `Object.keys(CARD_GAME_CAPABILITIES)`, so display order is a stated decision
 * instead of an accident of object-literal ordering.
 */
export const CARD_GAMES: readonly CardGame[] = [
  'pokemon',
  'onepiece',
  'lorcana',
  'riftbound',
  'gundam',
];

/**
 * Non-Pokémon catalog ids are namespaced `<game>~<provider id>` (backend
 * `catalog_tools.namespaced_catalog_id`); Pokémon ids carry no prefix. Longest
 * prefix first, mirroring `_GAME_ID_NAMESPACE_PREFIXES`, so a future game id
 * that prefixes another can never shadow it.
 */
const CARD_ID_GAME_PREFIXES: readonly (readonly [string, CardGame])[] = CARD_GAMES
  .filter((game) => game !== DEFAULT_CARD_GAME)
  .map((game) => [`${game}~`, game] as const)
  .sort((a, b) => b[0].length - a[0].length);

/**
 * Which game a stored catalog id belongs to — the client half of the backend's
 * `game_for_catalog_id`. Unnamespaced ids are Pokémon's by construction, so
 * this answers for payloads that predate a per-record `game` field without a
 * round trip.
 */
export function gameForCardId(cardId: string | null | undefined): CardGame {
  const text = (cardId ?? '').trim();
  for (const [prefix, game] of CARD_ID_GAME_PREFIXES) {
    if (text.startsWith(prefix)) {
      return game;
    }
  }
  return DEFAULT_CARD_GAME;
}

/**
 * What a game HAS — the client-side half of the backend's game descriptor table
 * (`GAMES` in backend/catalog_tools.py). Only the fields the UI actually needs
 * are mirrored; the Scrydex path segments, rarity ladders and sync labels stay
 * server-side.
 *
 * The rule this table exists to enforce: UI code asks a CAPABILITY, never
 * `game === 'pokemon'`. A screen that compares game names has to be revisited
 * for every new game; a screen that asks "does this have graded data?" does not.
 *
 * The flags are statements about the DATA WE CAN GET, not about the games. One
 * Piece slabs exist in the world; what does not exist is a source we integrate
 * that serves their prices or sold comps. Established by probing
 * the live Scrydex API on 2026-08-13/14 (mirrors the backend `GAMES` registry,
 * which is the source of truth):
 *
 *   - graded prices exist for Pokémon AND Lorcana, and for nobody else
 *   - `/onepiece/v1/cards/{id}/listings` returns ZERO rows, so recent sales /
 *     lowest listed have nothing to show; the same endpoint returned a REAL
 *     eBay sold row for Lorcana (measured 2026-08-14 via
 *     tools/probe_scrydex_lorcana_listings.py), and is unmeasured for
 *     Riftbound and Gundam — which therefore claim nothing
 *
 * `marketplaceKeyword` is the word a person puts in a TCGplayer search box to
 * scope it to this game — it is what keeps a One Piece card from searching
 * TCGplayer for "pokemon OP16-001".
 *
 * `ebayKeyword` is the same word for eBay, or `null` to add nothing. It is a
 * separate field because eBay AND-requires every keyword, so a token is not
 * free: Pokémon's queries are tuned and shipped (name + set + grade already pin
 * the card, and vintage solds are sparse enough that one more required word can
 * zero the page), so Pokémon declares `null` and its URLs stay byte-identical.
 * Every other game needs the word — "Ace", "Nami", "Elsa" are not searches,
 * they are collisions.
 */
export type CardGameCapabilities = {
  displayName: string;
  marketplaceKeyword: string;
  ebayKeyword: string | null;
  hasGradedData: boolean;
  hasListingsData: boolean;
  /**
   * Whether this game's catalog is split BY LANGUAGE — the client half of the
   * backend descriptor's `has_language_paths` (only Pokémon has
   * `/pokemon/v1/ja/cards`; every other game carries language as a card field
   * and we sync English only).
   *
   * This is what decides whether a surface may offer an EN/JP choice. The
   * scanner's "Scanning for" sheet asks it rather than testing for Pokémon, so
   * a game with no Japanese catalog is never offered a Japanese lane that would
   * scan against an index that does not exist.
   */
  hasLanguageLanes: boolean;
  /**
   * For a game WITHOUT language lanes whose index is single-language: the tag
   * the scanner label wears anyway (e.g. One Piece's EN-only index shows
   * "One Piece EN" so a JP card's failure reads as "wrong language", not
   * "broken scanner"). Omit for games with lanes (the lane carries the tag)
   * and for games where no tag is wanted.
   */
  singleLanguageTag?: 'EN' | 'JP';
  /**
   * Grading lanes this game has priced data for, 'Raw' first and then by how
   * much data each company actually has. Per game rather than one shared
   * constant: PSA/BGS/CGC is a POKÉMON fact, and Lorcana's priced slabs span
   * eight companies. Games with no graded data carry `['Raw']` — the card is
   * still ownable, it just cannot claim a grade.
   */
  graders: readonly GraderOption[];
};

export const CARD_GAME_CAPABILITIES: Record<CardGame, CardGameCapabilities> = {
  pokemon: {
    displayName: 'Pokémon',
    marketplaceKeyword: 'pokemon',
    ebayKeyword: null,
    hasGradedData: true,
    hasListingsData: true,
    hasLanguageLanes: true,
    graders: ['Raw', 'PSA', 'BGS', 'CGC'],
  },
  onepiece: {
    displayName: 'One Piece',
    marketplaceKeyword: 'one piece',
    ebayKeyword: 'one piece',
    hasGradedData: false,
    hasListingsData: false,
    hasLanguageLanes: false,
    // The index is English-only; the scanner label says so.
    singleLanguageTag: 'EN',
    graders: ['Raw'],
  },
  lorcana: {
    displayName: 'Disney Lorcana',
    marketplaceKeyword: 'lorcana',
    ebayKeyword: 'lorcana',
    // Lorcana DOES have graded pricing — measured, not assumed: 1,525 of 3,170
    // priced cards carry graded contexts (e.g. AOTV-224 PSA 10 Holofoil at $140
    // market).
    hasGradedData: true,
    // MEASURED, 2026-08-14 (tools/probe_scrydex_lorcana_listings.py): the
    // broadest query for AOTV-224 returned one real eBay sold row, so the
    // sold-comps drawer under Lorcana's graded lanes has something to show.
    // Flipped from the earlier "no evidence" default, which was a guess, not a
    // measurement — the backend descriptor flipped with the probe and this
    // client half has to match it.
    hasListingsData: true,
    // English-only catalog: Lorcana ships in several languages, but Scrydex
    // serves it under one path and we sync EN.
    hasLanguageLanes: false,
    singleLanguageTag: 'EN',
    // Ordered by real coverage: PSA 1,488 cards, CGC 770, SGC 267, BGS 232,
    // TAG 202, ACE 82, AGS 11, CCIC 6.
    graders: ['Raw', 'PSA', 'CGC', 'SGC', 'BGS', 'TAG', 'ACE', 'AGS', 'CCIC'],
  },
  riftbound: {
    displayName: 'Riftbound',
    marketplaceKeyword: 'riftbound',
    ebayKeyword: 'riftbound',
    hasGradedData: false,
    hasListingsData: false,
    hasLanguageLanes: false,
    // English-only index, same as One Piece: the scanner label says so.
    singleLanguageTag: 'EN',
    graders: ['Raw'],
  },
  gundam: {
    displayName: 'Gundam',
    marketplaceKeyword: 'gundam',
    ebayKeyword: 'gundam',
    hasGradedData: false,
    hasListingsData: false,
    hasLanguageLanes: false,
    // English-only index, same as One Piece: the scanner label says so.
    singleLanguageTag: 'EN',
    graders: ['Raw'],
  },
};

/**
 * Capabilities for a game, tolerating both `undefined` (payloads from a backend
 * that predates multi-game) and an id this build has never heard of (a newer
 * backend than this app). BOTH fall back to Pokémon: absent means Pokémon
 * everywhere, and treating it as "unknown" would strip PSA pricing off every
 * Pokémon card in the collection.
 */
export function cardGameCapabilities(game: CardGame | undefined): CardGameCapabilities {
  return CARD_GAME_CAPABILITIES[game as CardGame] ?? CARD_GAME_CAPABILITIES[DEFAULT_CARD_GAME];
}

/**
 * Whether this game has graded pricing data behind it. The
 * detail screen uses this to HIDE those sections rather than render them empty,
 * which would read as broken.
 */
export function gameHasGradedData(game: CardGame | undefined): boolean {
  return cardGameCapabilities(game).hasGradedData;
}

/**
 * Whether a sold-comps / active-listings surface has anything to show. Separate
 * from {@link gameHasGradedData} on purpose: they happen to agree today, but
 * "we can price a slab" and "eBay comps exist for it" are different claims, and
 * a game could gain one without the other.
 */
export function gameHasListingsData(game: CardGame | undefined): boolean {
  return cardGameCapabilities(game).hasListingsData;
}

/**
 * Whether this game has a per-language catalog — i.e. whether an EN/JP choice
 * is meaningful for it. Only Pokémon does. Ask this instead of comparing game
 * ids: a JP lane offered for a game with no Japanese catalog would scan against
 * an index that does not exist.
 */
export function gameHasLanguageLanes(game: CardGame | undefined): boolean {
  return cardGameCapabilities(game).hasLanguageLanes;
}

/**
 * The user-facing name of a game ("Pokémon", "One Piece"). The client mirror of
 * the backend's `game_display_name`; UI must read it from here rather than
 * hardcoding a string per game.
 */
export function gameSingleLanguageTag(game: CardGame | undefined): 'EN' | 'JP' | undefined {
  if (!game) {
    return undefined;
  }
  return CARD_GAME_CAPABILITIES[game]?.singleLanguageTag;
}

export function gameDisplayName(game: CardGame | undefined): string {
  return cardGameCapabilities(game).displayName;
}

/**
 * The grading lanes this game can offer, 'Raw' first. Use this instead of the
 * `graderOptions` constant anywhere a game is in hand.
 */
export function gradersForGame(game: CardGame | undefined): readonly GraderOption[] {
  return cardGameCapabilities(game).graders;
}

/** The search keyword that scopes a TCGplayer query to this game. */
export function marketplaceKeywordForGame(game: CardGame | undefined): string {
  return cardGameCapabilities(game).marketplaceKeyword;
}

/**
 * Where a card's catalog row comes from. `'scrydex'` is the normal catalog;
 * `'tcgplayer'` is a card Scrydex does not list that we carry from TCGplayer
 * alone (raw TCGplayer pricing only — no graded pricing or
 * per-condition prices). Absent on older servers → treat as `'scrydex'`.
 */
export type CardCatalogSource = 'scrydex' | 'tcgplayer';

type CatalogSourced = {
  catalogSource?: CardCatalogSource | null;
} | null | undefined;

/** True for a TCGplayer-only card (no graded data behind it, whatever its game). */
export function isTcgplayerOnlyCard(card: CatalogSourced): boolean {
  return card?.catalogSource === 'tcgplayer';
}

/**
 * Graded pricing exists for THIS card: the game must have it and the
 * card must come from the Scrydex catalog. A TCGplayer-only Pokémon card would
 * otherwise inherit Pokémon's PSA/BGS/CGC lanes and show empty charts.
 */
export function cardHasGradedData(game: CardGame | undefined, catalogSource?: CardCatalogSource | null): boolean {
  return catalogSource !== 'tcgplayer' && gameHasGradedData(game);
}

const RAW_ONLY_GRADERS: readonly GraderOption[] = ['Raw'];

/**
 * The grading lanes a card PAGE can price. Same as {@link gradersForGame} except
 * a TCGplayer-only card gets `['Raw']`. Use `gradersForGame` where the user
 * CLAIMS a grade (add to collection) — a slab of it is still ownable.
 */
export function pricedGradersForCard(
  game: CardGame | undefined,
  catalogSource?: CardCatalogSource | null,
): readonly GraderOption[] {
  return catalogSource === 'tcgplayer' ? RAW_ONLY_GRADERS : gradersForGame(game);
}

/** The keyword that scopes an eBay query to this game, or null to add nothing. */
export function ebayKeywordForGame(game: CardGame | undefined): string | null {
  return cardGameCapabilities(game).ebayKeyword;
}

export type PortfolioDashboard = {
  summary: PortfolioSummary;
  inventoryCount: number;
  inventoryItems: InventoryCardEntry[];
  recentSales: RecentSaleRecord[];
  ranges: Record<PortfolioHistoryRange, RangeChartData>;
  /**
   * Insights aggregates surfaced by the backend `/api/v1/portfolio/insights`
   * endpoint. Optional so older clients can continue to consume the dashboard
   * without breakage.
   */
  insights?: PortfolioInsights | null;
};

/**
 * Server-computed rarity bucket served on every card payload. The backend owns
 * the rarity→bucket mapping; clients only read the field. Older cached
 * payloads may omit it — such cards simply match no rarity filter chip.
 */
export type RarityBucket =
  | 'sir'
  | 'illustration'
  | 'ultra'
  | 'secret'
  | 'shiny'
  | 'promo'
  | 'standard'
  | 'other';

/** Every valid `rarityBucket` value — used to validate served payloads. */
export const RARITY_BUCKET_VALUES: readonly RarityBucket[] = [
  'sir',
  'illustration',
  'ultra',
  'secret',
  'shiny',
  'promo',
  'standard',
  'other',
];

/** The buckets that surface as filter chips (promo/standard/other get none). */
export type RarityFilterBucket = 'sir' | 'illustration' | 'ultra' | 'secret' | 'shiny';

/** Chip order shared by the Collection/Wishlist/Catalog rarity chip rows. */
export const RARITY_FILTER_BUCKETS: readonly RarityFilterBucket[] = [
  'sir',
  'illustration',
  'ultra',
  'secret',
  'shiny',
];

/**
 * User-facing chip labels for the filterable buckets. This map (and the set
 * page's `SET_RARITY_CHIP_LABELS` below) is the ONLY client home for these labels —
 * never restate them in screens.
 */
export const RARITY_BUCKET_LABELS: Record<RarityFilterBucket, string> = {
  sir: 'SIR',
  illustration: 'Illus. Rare',
  ultra: 'Full Art',
  secret: 'Secret',
  shiny: 'Shiny',
};

/**
 * The set page's rarity chips (Figma 6425:3296: ALL, HR, SIR, IR, ULTRA RARE…),
 * in chip order, with per-game labels. The set page shows only the buckets
 * present in that set's cards. Separate from `RARITY_BUCKET_LABELS` because
 * the set page speaks each game's printed-rarity shorthand, while the
 * Collection/Watchlist chips keep their longer names. `standard` and `other`
 * never get a chip. Adjust labels/order HERE only.
 *
 * Bucket meaning per game (backend `catalog_tools`): Pokémon secret = Hyper
 * Rare ("HR"); One Piece secret = Secret + Treasure Rare, illustration = Manga
 * Rare, ultra = Super Rare / Special Card; Lorcana illustration = Enchanted,
 * secret = Iconic, ultra = Super Rare / Legendary / Epic.
 */
export const SET_RARITY_CHIP_ORDER: readonly RarityBucket[] = [
  'secret',
  'sir',
  'illustration',
  'ultra',
  'shiny',
  'promo',
];

const SET_RARITY_CHIP_LABELS_DEFAULT: Partial<Record<RarityBucket, string>> = {
  secret: 'HR',
  sir: 'SIR',
  illustration: 'IR',
  ultra: 'ULTRA RARE',
  shiny: 'SHINY',
  promo: 'PROMO',
};

export const SET_RARITY_CHIP_LABELS: Partial<Record<CardGame, Partial<Record<RarityBucket, string>>>> = {
  pokemon: SET_RARITY_CHIP_LABELS_DEFAULT,
  onepiece: { ...SET_RARITY_CHIP_LABELS_DEFAULT, secret: 'SEC', illustration: 'MANGA', ultra: 'SUPER RARE' },
  lorcana: { ...SET_RARITY_CHIP_LABELS_DEFAULT, secret: 'ICONIC', illustration: 'ENCHANTED', ultra: 'SUPER RARE' },
};

/** The set page's chips for one game, in chip order (unlisted games use the Pokémon labels). */
export function setRarityChipsForGame(game?: CardGame | null): { bucket: RarityBucket; label: string }[] {
  const labels = (game && SET_RARITY_CHIP_LABELS[game]) || SET_RARITY_CHIP_LABELS_DEFAULT;
  return SET_RARITY_CHIP_ORDER.flatMap((bucket) => (labels[bucket] ? [{ bucket, label: labels[bucket] as string }] : []));
}

export type ProductKind = 'card' | 'sealed';

/** A smart-search row's move over the ranking window (present only on change sorts). */
export type CatalogSearchTrend = {
  window: MarketWindow;
  changePct: number;
  priceThenUsd: number | null;
  priceNowUsd: number | null;
  /** That card's price over the window, oldest first; absent/[] from older servers. */
  spark?: number[];
};

export type CatalogSearchResult = {
  id: string;
  cardId: string;
  /** Smart search change sorts only ("top charizard gainers 90d"); absent otherwise. */
  trend?: CatalogSearchTrend;
  /** `'sealed'` for sealed product results (`kind: 'sealed'` searches). */
  productKind?: ProductKind;
  /** Sealed product type ("Elite Trainer Box", …); null for cards. */
  sealedProductType?: string | null;
  /** Sealed only: the set's short code ("OP19"), drawn on the no-photo tile. */
  sealedSetCode?: string | null;
  /** Sealed only: release date 'YYYY-MM-DD'; a future one marks a PRE-ORDER. */
  sealedReleaseDate?: string | null;
  name: string;
  cardNumber: string;
  setName: string;
  subtitle?: string | null;
  imageUrl: string;
  /** Small/thumbnail-resolution image URL when the source provides one; null otherwise. */
  smallImageUrl?: string | null;
  /** Large/full-resolution image URL when the source provides one; null otherwise. */
  largeImageUrl?: string | null;
  marketPrice?: number | null;
  currencyCode?: string | null;
  ownedQuantity?: number;
  isFavorite?: boolean;
  /** Normalized match confidence in [0, 1] for scanner candidates; null/undefined for catalog search. */
  matchScore?: number | null;
  /** Server-computed rarity bucket; undefined on older cached payloads. */
  rarityBucket?: RarityBucket;
  /** Which TCG this card is from; undefined on older payloads means Pokémon. */
  game?: CardGame;
  /** Catalog source; undefined on older payloads means `'scrydex'`. */
  catalogSource?: CardCatalogSource;
  /**
   * The Scrydex card that superseded this TCGplayer-only card, when Scrydex
   * later added it. Null/absent otherwise.
   */
  canonicalCardId?: string | null;
  /** Legacy, only on saved tray rows: `marketPrice` was a slab's. Never show it. */
  priceIsGradedReference?: boolean;
  /**
   * The printing the backend priced `marketPrice` from (its default raw
   * variant, e.g. "Holofoil", "Unlimited"). The scanner shows it on the tray
   * row so a guessed printing is visible — the #1 complaint across card
   * scanners is a card silently landing on 1st Edition / non-holo. Undefined
   * on older payloads and on catalog search.
   */
  defaultVariantLabel?: string | null;
  /**
   * Scanner only: the alt-art printing the photo matched (a TCGplayer
   * reference image of this card). The tray defaults its printing to `label`
   * when the card's pricing matrix has it. Absent on older payloads and when
   * the photo matched the card's base art.
   */
  matchedVariant?: ScanMatchedVariant | null;
  /**
   * Scanner only: the card's art-changing printings (alt arts…) with their
   * art, so the tray's printing chip can switch the thumb. Absent when the card
   * has none; base/finish printings keep the card image.
   */
  printingImages?: CardPrintingImage[];
  /**
   * The card's main TCGplayer product id, for the "View on TCGplayer" link.
   * Absent on older payloads and when the card has no TCGplayer product.
   */
  tcgPlayerProductId?: string | null;
  /**
   * Catalog search only: the price the server matched against the search's
   * condition / grade filters ("PSA 10" $1,450, "NEAR MINT" $10.56). Undefined
   * from a backend that predates search filters; show `marketPrice` then.
   */
  displayPrice?: CatalogSearchDisplayPrice | null;
};

/** Search sort orders. `relevance` is the server default and is never sent. */
export type CatalogSearchSort = 'relevance' | 'price_asc' | 'price_desc' | 'trending' | 'newest';
/** Which lane of prices a search matches: any, raw only, or slabs only. */
export type CatalogConditionMode = 'all' | 'ungraded' | 'graded';
/** Card language filter: `en` = English printings, `ja` = Japanese. Absent = every language. */
export type CatalogSearchLanguage = 'en' | 'ja';
/** Raw condition codes, the order the filter sheet lists them. */
export const CATALOG_RAW_CONDITIONS = ['NM', 'LP', 'MP', 'HP', 'DMG'] as const;
export type CatalogRawCondition = (typeof CATALOG_RAW_CONDITIONS)[number];
/** Graders the search filter offers (TAG is deliberately not offered). */
export const CATALOG_SEARCH_GRADERS = ['PSA', 'CGC', 'BGS'] as const;
export type CatalogSearchGrader = (typeof CATALOG_SEARCH_GRADERS)[number];
/** Grade buckets; `7-` is "7 or lower". */
export const CATALOG_SEARCH_GRADES = ['10', '9.5', '9', '8.5', '8', '7-'] as const;
export type CatalogSearchGrade = (typeof CATALOG_SEARCH_GRADES)[number];
export type CatalogGradeFilter = { grader: CatalogSearchGrader; grade: CatalogSearchGrade };

/** The price a catalog search matched, always USD. */
export type CatalogSearchDisplayPrice = {
  amountUsd: number;
  /** What the price is for: "PSA 10", "NEAR MINT". */
  label: string;
  kind: 'raw' | 'graded';
  condition: string | null;
  grader: string | null;
  grade: string | null;
};

/** One art-changing printing's art (a TCGplayer product image). */
export type CardPrintingImage = {
  /** Printing name as the raw pricing matrix spells it ("Alt Art"). */
  label: string;
  imageUrl: string;
  smallImageUrl: string | null;
};

/** The printing a scan photo matched, from the scan response's `matchedVariant`. */
export type ScanMatchedVariant = {
  /** Same printing names as the raw pricing matrix ("Manga Alt Art", "Enchanted"). */
  label: string;
  tcgplayerProductId: string | null;
  /** Reference art for that printing. Not shown by default (image rights). */
  imageUrl: string | null;
  source: string | null;
};

export type ExpansionRecord = {
  id: string;
  name: string;
  series: string | null;
  code: string | null;
  /**
   * "English" / "Japanese" — the set browser tabs by it within a game. Null on
   * older payloads and on games that carry a single language; the tab row only
   * renders when a game's sets actually span more than one.
   */
  language?: string | null;
  releaseDate: string | null;
  imageUrl: string | null;
  /**
   * Every card in the set, secret rares included — the "of Y" on the sets list
   * and set page. Absent on older backends: completion is then unknown and the
   * UI hides it rather than guessing.
   */
  cardCount?: number;
  /**
   * What the WHOLE set is worth (each card's served NM default-printing price,
   * USD). Null when nothing is priced; absent on older backends. Hidden either way.
   */
  setValue?: number | null;
  /**
   * The era heading the sets list groups this set under (Scrydex series, e.g.
   * "Scarlet & Violet"; series-less sets are assigned one by release date).
   * Null for games with no series data; absent on older backends — the list is
   * then flat.
   */
  era?: string | null;
  /** Promo set (TCGplayer-only group in an era'd game, or a promo name): listed after its era's main sets. */
  isPromo?: boolean;
};

/** One set the signed-in user owns at least one card of. */
export type SetProgressEntry = {
  expansionId: string;
  /** Distinct cards owned in this set (any printing, raw or graded). */
  ownedCount: number;
};

/**
 * `GET /api/v1/collection/set-progress?game=` — owner-scoped. Only sets with
 * `ownedCount > 0` are listed; a set that is missing is at 0.
 */
export type SetProgress = {
  game: string;
  sets: SetProgressEntry[];
};

export type MarketHistoryOption = {
  id: string;
  label: string;
  currentPrice?: number | null;
  /**
   * Other names for this printing: TCGplayer's "Normal" when the chip is
   * Scrydex's "Unlimited" for the same product. A copy or route saved under an
   * alias selects this chip. Absent on older backends.
   */
  aliases?: string[];
};

export type CardMarketInsight = {
  id: 'week' | 'twoWeeks' | 'month';
  label: string;
  deltaAmount?: number | null;
  deltaPercent?: number | null;
};

export type RawPricingMatrixConditionRow = {
  code: string;
  label: string;
  low?: number | null;
  mid?: number | null;
  market?: number | null;
  high?: number | null;
};

export type RawPricingMatrixVariant = {
  variant: string;
  variantKey: string;
  conditions: RawPricingMatrixConditionRow[];
};

export type RawPricingMatrix = {
  cardID: string;
  currencyCode: string;
  variants: RawPricingMatrixVariant[];
};

export type CardMarketHistoryRecord = {
  currencyCode: string;
  currentPrice?: number | null;
  points: PortfolioChartPoint[];
  availableVariants: MarketHistoryOption[];
  availableConditions: MarketHistoryOption[];
  selectedVariant?: string | null;
  selectedCondition?: string | null;
  insights: CardMarketInsight[];
  volumeLevel?: 'low' | 'normal' | 'unknown';
  refreshedAt?: string | null;
};

export type CardEbayListingRecord = {
  id: string;
  title: string;
  saleType?: string | null;
  listingDate?: string | null;
  priceAmount?: number | null;
  currencyCode: string;
  listingUrl?: string | null;
  /** The listing's primary eBay photo (Browse item summary), when present. */
  imageUrl?: string | null;
};

export type CardEbayListingsRecord = {
  status: 'available' | 'unavailable';
  statusReason?: string | null;
  unavailableReason?: string | null;
  searchUrl?: string | null;
  listingCount: number;
  listings: CardEbayListingRecord[];
};

export type CardRecentSaleSource = 'ebay';

export type CardRecentSaleRecord = {
  id: string;
  title: string;
  soldAt?: string | null;
  priceAmount?: number | null;
  currencyCode: string;
  saleUrl?: string | null;
  /** The listing's primary eBay photo (Browse getItem), when captured. */
  imageUrl?: string | null;
};

/**
 * Mean of the newest verified USD sales (up to 3) inside the backend's
 * recency window. Null when nothing recent sold, so callers fall back to the
 * provider's graded price.
 */
export type CardRecentSalesAverage = {
  amount: number;
  currencyCode: string;
  sampleSize: number;
  windowDays?: number | null;
  latestSoldAt?: string | null;
  oldestSoldAt?: string | null;
};

export type CardRecentSalesRecord = {
  source: CardRecentSaleSource;
  status: 'available' | 'unavailable';
  statusReason?: string | null;
  unavailableReason?: string | null;
  fetchedAt?: string | null;
  canRefresh: boolean;
  saleCount: number;
  recentAverage?: CardRecentSalesAverage | null;
  sales: CardRecentSaleRecord[];
};

export type CardPricingTrendsPct = {
  days7: number | null;
  days30: number | null;
  days90: number | null;
};

/**
 * The requesting user's wishlist baseline for a card on the PDP. Mirrors the
 * inventory-entry `sinceAdded*` fields but keyed off the favorite ("wishlist")
 * row instead of an owned entry: `sinceAdded*` arithmetic is null when the
 * backend captured no baseline price on the favorite day, and
 * `sinceAddedBaselineDate` may postdate `favoritedAt` when the card predates
 * price tracking (earliest-tracked fallback).
 */
export type CardFavoriteContext = {
  favoritedAt: string | null;
  sinceAddedChangeAmount: number | null;
  sinceAddedChangePercent: number | null;
  sinceAddedBaselineDate: string | null;
};

/**
 * The headline graded lane for a graded-only card (no raw price). Names the
 * grader/grade the PDP should open on plus its market price, so the page shows a
 * chart instead of a blank raw lane.
 */
export type CardDetailGradedReference = {
  grader: string;
  grade: string | null;
  market: number | null;
  currencyCode: string | null;
  label: string;
};

export type CardDetailRecord = {
  cardId: string;
  /** Which TCG this card is from; undefined on older payloads means Pokémon. */
  game?: CardGame;
  /**
   * `'tcgplayer'` for a card Scrydex does not list (raw TCGplayer pricing only:
   * the page hides graded lanes). Undefined = `'scrydex'`.
   */
  catalogSource?: CardCatalogSource;
  /**
   * Set when this TCGplayer-only card has been superseded by a Scrydex card;
   * the page redirects there. Null/absent otherwise.
   */
  canonicalCardId?: string | null;
  /**
   * `'sealed'` for sealed product (booster box, ETB, tin…): the card page shows
   * no number, condition, grade or printing. Undefined on older payloads = card.
   */
  productKind?: ProductKind;
  /** Sealed product type ("Elite Trainer Box", "Booster Box", …); null for cards. */
  sealedProductType?: string | null;
  name: string;
  cardNumber: string;
  setName: string;
  /** The set page's id (`/catalog/expansion/[expansionId]`); absent on older backends. */
  setId?: string | null;
  imageUrl: string;
  largeImageUrl?: string | null;
  marketPrice: number | null;
  /** Set when the server withheld the headline price (stale / untrusted). */
  priceStatus?: PriceWithheldStatus | null;
  currencyCode: string;
  marketplaceLabel: string;
  marketplaceUrl?: string | null;
  marketHistory: CardMarketHistoryRecord;
  ebayListings?: CardEbayListingsRecord | null;
  ownedEntries: InventoryCardEntry[];
  variantOptions: MarketHistoryOption[];
  isFavorite?: boolean;
  favoritedAt?: string | null;
  /**
   * The requester's wishlist baseline for this card, or null when they have
   * not wishlisted it. Drives the PDP "since wishlisted" position line for
   * cards the user does not own (an OWNED entry's since-added fields always
   * take precedence).
   */
  favoriteContext?: CardFavoriteContext | null;
  /**
   * The requester's watch target for this card in USD CENTS, or null when the
   * card is unwatched or has no target. Rides on the detail payload so the PDP
   * control can render its state without fetching the whole watchlist.
   * With per-printing watches this is the MAIN printing's target; see
   * `watchTargetsCents` for the rest.
   */
  targetPriceCents?: number | null;
  /**
   * The printings of this card the requester watches ('' = the card's main
   * printing, i.e. a legacy/sealed watch). Undefined on older payloads — the
   * PDP then falls back to `isFavorite` as a main-printing watch.
   */
  watchedVariants?: string[];
  /**
   * Target per watched printing, USD CENTS, keyed like `watchedVariants`.
   * Optional: absent → only `targetPriceCents` (main printing) is known.
   */
  watchTargetsCents?: Record<string, number | null>;
  /**
   * Current market (USD) per watched PRINTING, keyed like `watchedVariants`
   * ('' omitted: the main printing's price is `marketPrice`).
   */
  watchMarketPrices?: Record<string, number | null>;
  /**
   * Picker label per watched printing key ("1st Edition" -> "First Edition"):
   * the PDP picker speaks Scrydex labels, watches are stored under TCGplayer's.
   */
  watchPrintingLabels?: Record<string, string>;
  /** Whether THIS user has liked the card (the PDP heart). Distinct from the
   *  wishlist (isFavorite). Absent on list/preview payloads. */
  isLiked?: boolean;
  likedAt?: string | null;
  /**
   * Public like count == number of users who LIKED this card (the PDP heart),
   * distinct from the wishlist. Surfaced as social proof next to the heart.
   * Absent on list/preview payloads.
   */
  likeCount?: number;
  /**
   * eBay-style "people watching" count == distinct viewers of this card within
   * the backend's rolling watcher window. Absent on list/preview payloads.
   */
  watcherCount?: number;
  /** This card's language ('english' | 'japanese'), used to orient the PDP EN/JP toggle. */
  language?: ScannerCardLanguage | null;
  /**
   * The other-language counterpart card id (same illustration), or null when no
   * confident EN↔JP link exists. When null the PDP hides the language toggle.
   */
  counterpartCardId?: string | null;
  /** Language of {@link counterpartCardId} ('english' | 'japanese'), or null. */
  counterpartLanguage?: ScannerCardLanguage | null;
  /**
   * Art per art-changing printing (alt arts…) so the PDP header follows the
   * printing picker. Base/finish printings are absent (they keep the card image).
   */
  printingImages?: CardPrintingImage[];
  /**
   * Scrydex percent-change trends for the active pricing context's resolved
   * condition. Values are nullable when the upstream provider omits a bucket.
   * Null at the top level when the snapshot has no trend data at all.
   */
  trendsPct?: CardPricingTrendsPct | null;
  /**
   * Card rules text for the "Product Details" block, extracted from the catalog
   * payload. Null for non-Pokémon or when the source payload lacks it.
   */
  cardText?: CardText | null;
  /**
   * Per-variant TCGplayer product ids sourced from the Scrydex `sourcePayload`
   * (`variants[].marketplaces[name=='tcgplayer'].product_id`). Used to deep-link
   * "View on TCGplayer" to the exact product page for the selected printing.
   * Empty/absent when the upstream payload carries no variant marketplace ids.
   */
  tcgPlayerVariants?: TcgPlayerVariantMarketplace[] | null;
  /**
   * The card's main TCGplayer product id (the product its price comes from).
   * The link fallback when the selected printing has no id of its own. Null
   * when unknown or on older payloads.
   */
  tcgPlayerProductId?: string | null;
  /**
   * Set ONLY for graded-only cards (no raw/ungraded price but graded pricing):
   * the headline graded lane the PDP should default to so a chart shows instead
   * of a blank raw lane. Null for normal (raw-priced) cards.
   */
  gradedReference?: CardDetailGradedReference | null;
  /** Illustrator/artist credit (e.g. "Yuka Morii"). */
  artist?: string | null;
  /** Catalog set release date string (e.g. "2000/06/10"); formatted for display. */
  releaseDate?: string | null;
};

/**
 * Minimal client-facing view of a Scrydex `sourcePayload` variant, carrying only
 * the printing name and its marketplace ids. Defensive/untyped upstream JSON, so
 * every field is optional.
 */
export type TcgPlayerVariantMarketplace = {
  name?: string | null;
  marketplaces?: Array<{
    name?: string | null;
    product_id?: string | number | null;
  } | null> | null;
};

// --- Product Details (card rules text) — sourced from the catalog payload ---
export type CardTextAttack = {
  name: string;
  /** Energy types making up the attack cost, e.g. ["Grass","Colorless"]. */
  cost: string[];
  /** Printed damage, e.g. "120" / "120+". Null for no-damage attacks. */
  damage?: string | null;
  text?: string | null;
};

export type CardTextAbility = {
  name: string;
  /** Ability kind label, e.g. "Ability" / "Poké-Power". */
  type?: string | null;
  text?: string | null;
};

export type CardTextTypeValue = {
  /** Energy type, e.g. "Fire". */
  type: string;
  /** Multiplier/modifier, e.g. "×2" / "-20". */
  value: string;
};

export type CardText = {
  number?: string | null;
  rarity?: string | null;
  /** Pokémon energy types, e.g. ["Grass"]. */
  types: string[];
  hp?: string | null;
  /** Evolution stage from subtypes, e.g. "Basic" / "Stage 2". Null when n/a. */
  stage?: string | null;
  abilities: CardTextAbility[];
  attacks: CardTextAttack[];
  weaknesses: CardTextTypeValue[];
  resistances: CardTextTypeValue[];
  /** Energy types in the retreat cost, e.g. ["Colorless"]. */
  retreatCost: string[];
};

// --- Price Trend list (per-condition for raw, per-grade for graded) ---
export type CardPriceTrendMode = 'raw' | 'graded';

export type CardPriceTrendRow = {
  /** Display label: condition ("Near Mint") for raw, grade ("PSA 10") for graded. */
  label: string;
  /** Stable key: condition code (raw) or "<grader> <grade>" (graded). */
  key: string;
  currentPrice: number | null;
  currencyCode: string;
  /** Market-price series, oldest → newest, for the sparkline. */
  points: number[];
  /** Percent change across the series; drives the up/down tint. */
  trendPct?: number | null;
  /** Server-built one-liner for this row ("Up 18% in 30 days · near its 90-day high"); null when nothing is notable. */
  insight?: CardPriceInsight | null;
};

export type CardPriceInsightFactKind = 'change_30d' | 'high_90d' | 'low_90d' | 'sales_30d';

export type CardPriceInsightFact = {
  kind: CardPriceInsightFactKind;
  /** change_30d: signed whole %; high_90d/low_90d: the 90-day USD extreme; sales_30d: sale count. */
  value: number;
};

export type CardPriceInsight = {
  text: string;
  facts: CardPriceInsightFact[];
};

export type CardPriceTrendList = {
  mode: CardPriceTrendMode;
  /** Branding shown next to the list: TCGplayer for raw, eBay for graded. */
  provider: 'tcgplayer' | 'ebay';
  rows: CardPriceTrendRow[];
};

// --- Market top movers (home "Top trends" rail) ---
export type TopMoverItem = {
  cardId: string;
  game: CardGame;
  name: string;
  number: string | null;
  setCode: string | null;
  setName: string | null;
  language: string | null;
  imageUrl: string | null;
  /** Latest market price in `currencyCode`. */
  priceNow: number;
  /** Market price `windowDays` ago. */
  priceThen: number;
  /** Signed percent change from `priceThen` to `priceNow`. */
  changePercent: number;
  currencyCode: string;
  /** Market-price series, oldest → newest, for the sparkline. */
  sparkPoints: number[];
};

export type TopMoversGame = {
  game: CardGame;
  items: TopMoverItem[];
};

export type TopMovers = {
  windowDays: number;
  computedAt: string;
  asOfDate: string | null;
  games: TopMoversGame[];
};

// --- Trending cards (GET /api/v1/market/trending) ---
export type TrendingDirection = 'rising' | 'falling';
export type TrendingWindow = '1d' | '7d' | '30d';

export type TrendingCard = {
  cardId: string;
  game: CardGame;
  name: string;
  number: string | null;
  setName: string | null;
  imageUrl: string | null;
  /** Raw NM main price now, USD. */
  priceNow: number;
  /** Raw NM main price at the start of the window, USD. */
  pricePrev: number;
  /** Signed percent, e.g. 18.4 or -12.1. */
  changePercent: number;
  currencyCode: 'USD';
  /** YYYY-MM-DD, or null when the set's release date is unknown. */
  setReleaseDate: string | null;
};

export type TrendingCardsPayload = {
  computedAt: string;
  window: TrendingWindow;
  direction: TrendingDirection;
  /** A game id, or 'all'. */
  game: string;
  items: TrendingCard[];
};

export type TrendingCardsParams = {
  direction?: TrendingDirection;
  window?: TrendingWindow;
  game?: string;
  limit?: number;
};

// Meta feed blocks — contract in docs/meta-feed-api-contracts-2026-09-23.md.
export type MetaLane = 'raw' | 'graded';
export type MetaLaneFilter = 'all' | MetaLane;

export type MetaCard = {
  cardId: string;
  game: CardGame;
  name: string;
  number: string | null;
  setName: string | null;
  imageUrl: string | null;
  lane: MetaLane;
  grader: string | null;        // 'PSA' | 'CGC' | 'BGS' ... (graded only)
  grade: string | null;         // '10', '9.5' ... (graded only)
  priceNow: number;
  priceThen: number;
  changePercent: number;
  currencyCode: string;
};

export type MetaGroup = {
  groupKey: string;             // stable id, e.g. 'vintage:graded:psa10'
  label: string;                // 'Vintage PSA 10'
  lane: MetaLane;
  description: string;          // 'pre-2003 · 1,840 cards'
  medianChangePercent: number;  // median over cards whose price moved in the window
  valueNow: number;             // sum of market prices now
  valueThen: number;
  valueChangeUsd: number;
  cardCount: number;            // cards in the group with a price at both ends
  movedCardCount: number;       // of those, how many actually changed price
  sparkPoints: number[];        // group value index, oldest → newest, ≤ 30 points
  topCards: MetaCard[];         // ≤ 5 biggest contributors, same direction as the group
  releaseDate?: string | null;  // sets only: 'YYYY-MM-DD' of the set's release
};

export type MetaLadderRung = { label: string; lane: MetaLane; medianChangePercent: number };
export type MetaLadder = { title: string; rungs: MetaLadderRung[] };  // e.g. 'Vintage: raw vs graded'

export type MetaPulse = {
  game: CardGame;
  windowDays: number;           // 7 | 30 | 90
  lane: MetaLaneFilter;
  availableWindows: number[];   // windows with enough history
  availableGames: CardGame[];
  computedAt: string;
  asOfDate: string | null;
  headline: { title: string; body: string };   // filled from a template, no LLM
  summary: {
    rawValueChangePercent: number | null;
    rawValueChangeUsd: number | null;
    gradedValueChangePercent: number | null;   // null when no graded history (e.g. staging before graded writes)
    gradedValueChangeUsd: number | null;
    risingCount: number;
    coolingCount: number;
  };
  groups: MetaGroup[];          // sorted by medianChangePercent desc (risers first, then coolers)
  ladders: MetaLadder[];
};

export type HotCard = {
  cardId: string;
  game: CardGame;
  name: string;
  number: string | null;
  setName: string | null;
  imageUrl: string | null;
  distinctUsers: number;        // distinct signed-in users who viewed or scanned it in the window
  baselineRatio: number;        // window rate / trailing baseline rate, e.g. 4.2
  priceNow: number | null;
  changePercent7d: number | null;
  currencyCode: string;
  /** What `priceNow` prices: raw + condition ("NM"), or slab + grader/grade. Null on older backends. */
  priceKind?: 'raw' | 'slab' | null;
  condition?: string | null;
  grader?: string | null;
  grade?: string | null;
};

export type HotCards = {
  computedAt: string;
  windowHours: number;          // 24
  minDistinctUsers: number;
  eligible: boolean;            // false → not enough traffic; items is []
  items: HotCard[];             // ≤ 10
};

export type SetSpotlightCard = {
  cardId: string;
  name: string;
  number: string | null;
  imageUrl: string | null;
  lane: MetaLane;
  grader: string | null;
  grade: string | null;
  priceNow: number;
  changePercent7d: number | null;
  currencyCode: string;
};

export type SetSpotlight = {
  computedAt: string;
  set: {
    setId: string;
    game: CardGame;
    name: string;
    code: string | null;
    series: string | null;
    releaseDate: string | null;
    logoUrl: string | null;
    cardCount: number;
    valueNow: number;                    // sum of raw NM market prices
    valueChangePercent7d: number | null;
    psa10ValueNow: number | null;        // sum of PSA 10 prices where known
    psa10ChangePercent7d: number | null;
    collectorsCount: number;             // distinct users with a card from the set in their collection
  };
  topByPrice: SetSpotlightCard[];        // ≤ 10, raw
  topMovers: SetSpotlightCard[];         // ≤ 10, raw, by |changePercent7d|
  topPsa10: SetSpotlightCard[];          // ≤ 10, graded PSA 10
  callout: { cardId: string; title: string; body: string } | null;   // "Umbreon ☆ PSA 10 is up 14% this week"
  videos: NewsItem[];                    // kind 'video', tagged to this set (may be [])
  news: NewsItem[];                      // non-video items tagged to this set (may be [])
};

export type NewsKind = 'news' | 'market' | 'video' | 'community';

export type NewsItem = {
  id: string;
  kind: NewsKind;
  source: string;               // 'PokéBeach', 'onepiece.gg', 'TCGplayer Seller Blog', 'YouTube · PokeRev'
  title: string;
  url: string;                  // link-out target
  imageUrl: string | null;
  publishedAt: string;
  game: CardGame | null;
  setId: string | null;
  cardIds: string[];
  tags: string[];               // 'Set reveal', 'Ban list', 'Market', ...
  video: { channelTitle: string; durationSeconds: number | null; viewCount: number | null } | null;
};

export type NewsFeed = { items: NewsItem[]; nextCursor: string | null };

// Repository query shapes for the meta feed reads. Omitted fields fall back to
// the server defaults in the contract doc.
/** 'groups' = card types (Vintage, SIRs…); 'sets' = individual sets (Market Watch). */
export type MetaPulseKind = 'groups' | 'sets';

export type MetaPulseQuery = {
  game?: CardGame;
  windowDays?: number;
  lane?: MetaLaneFilter;
  /** Omitted = 'groups'. */
  kind?: MetaPulseKind;
};

/** A query people searched often lately (`GET /api/v1/search/trending`). */
export type TrendingSearch = { query: string; count: number };

export type HotCardsQuery = {
  /** Omitted = all games. */
  game?: CardGame | null;
};

export type SetSpotlightQuery = {
  /** Omitted = this week's pick. */
  setId?: string | null;
};

export type NewsFeedQuery = {
  game?: CardGame | null;
  kind?: NewsKind | null;
  setId?: string | null;
  cardId?: string | null;
  limit?: number;
  cursor?: string | null;
};

// PDP "More like this" — GET /api/v1/cards/{cardId}/similar (backend/similar_cards.py).
export type SimilarCard = {
  cardId: string;
  name: string;
  setName: string | null;
  number: string | null;
  language: string | null;
  imageUrl: string | null;
  priceNow: number | null;      // raw NM main price; null = unpriced
  currencyCode: string;
};

export type SimilarCards = {
  cardId: string;
  /** Normalised base name ("Latios" for "Latios ☆"); null when no rows. */
  baseName: string | null;
  goesWith: SimilarCard | null;       // its same-set pair, e.g. Latias ☆
  sameName: SimilarCard[];            // ≤ 10, other printings of the same base name
  sameLookCheaper: SimilarCard[];     // ≤ 10, visually close and cheaper
};

// Meta feed v2 — contract in docs/meta-feed-v2-contracts-2026-09-24.md.
export type MetaGroupDetail = {
  game: CardGame;
  windowDays: number;
  group: MetaGroup;              // same shape, topCards up to 20, sorted by changePercent (desc for risers, asc for coolers)
  asOfDate: string | null;
};

// Computed on request from the caller's collection (deck_entries) — never global.
export type MetaExposure = {
  game: CardGame;
  windowDays: number;
  callout: {                     // null when the user owns nothing in a group that moved
    title: string;               // "Your vintage is up +$312 this week"
    body: string;                // "4 PSA 10s and 11 raw cards in rising groups"
    valueChangeUsd: number;
    imageUrls: string[];         // ≤ 2 of the user's cards, for the fanned thumbnails
    groupKey: string | null;     // the group the title is about; tapping opens it
  } | null;
  groups: Record<string, {       // keyed by groupKey; only groups where the user owns ≥ 1 card
    ownedCount: number;          // distinct priced cards: ownedCards.length unless over the cap
    valueChangeUsd: number;      // change in the user's holdings in this group over the window
    ownedCards: MetaCard[];      // ≤ 50, for "Your cards in this group" on the group page
  }>;
};

export type CalendarEventKind = 'release' | 'ban_list' | 'reveal' | 'event';
export type CalendarEvent = {
  id: string;
  date: string;                  // YYYY-MM-DD
  kind: CalendarEventKind;
  game: CardGame;
  title: string;                 // "Delta Reign (English)"
  subtitle: string | null;       // one short line
  setId: string | null;
  url: string | null;            // official source, link-out
  logoUrl: string | null;        // set logo (https), releases only
};
export type CalendarFeed = { items: CalendarEvent[] };   // upcoming only (date >= today), ascending

// Repository query shapes for the meta feed v2 reads.
export type MetaGroupDetailQuery = {
  groupKey: string;
  game?: CardGame;
  windowDays?: number;
  lane?: MetaLaneFilter;
};

/** Market Watch price-trend search (GET /api/v1/market/meta/search). */
export type MetaTrendSearchQuery = {
  query: string;
  game?: CardGame;
  windowDays?: number;
};
export type MetaTrendSearch = {
  game: CardGame;
  windowDays: number;
  query: string;
  asOfDate: string | null;
  /** Card groups first ("Vintage"), then sets oldest-first. Flat sets included. */
  groups: MetaGroup[];
};

export type MetaExposureQuery = {
  game?: CardGame;
  windowDays?: number;
};

export type CalendarQuery = {
  /** Omitted = all games. */
  game?: CardGame | null;
  limit?: number;
};

export type CardPriceTrendsQuery = {
  cardId: string;
  mode: CardPriceTrendMode;
  /** Optional variant filter (raw mode), e.g. "Holofoil". */
  variant?: string | null;
  /** Optional grader filter (graded mode), e.g. "PSA". */
  grader?: string | null;
};

// --- Price history by condition / grade ---
// Raw lane: one series per (variant, condition), e.g. "Holofoil · NM".
// Graded lane: one series per (grader, grade, variant), e.g. "PSA 10 · Holofoil".
export type CardConditionHistoryLane = 'raw' | 'graded';

export type CardConditionHistoryPoint = {
  date: string;
  market: number | null;
  low: number | null;
  mid: number | null;
  high: number | null;
};

export type CardConditionHistorySource = 'scrydex' | 'tcgcsv';

export type CardConditionHistorySeries = {
  /** Stable key: "<variant>|<condition>" (raw) or "<grader>|<grade>|<variant>" (graded). */
  key: string;
  /** Display label, e.g. "Holofoil · NM" (raw) or "PSA 10 · Holofoil" (graded). */
  label: string;
  /** Raw lane variant key, e.g. "holofoil"; may be set on the graded lane too. */
  variantKey: string | null;
  /** Raw lane condition code, e.g. "NM"; null on the graded lane. */
  condition: string | null;
  /** Graded lane grader, e.g. "PSA"; null on the raw lane. */
  grader: string | null;
  /** Graded lane grade, e.g. "10"; null on the raw lane. */
  grade: string | null;
  /**
   * Raw lane: the price source that drew this line. "tcgcsv" = TCGplayer
   * market, the headline's own source (NM of a TCGplayer-priced printing).
   * Absent from older backends and on the graded lane.
   */
  source?: CardConditionHistorySource | null;
  /** Market-price history, oldest → newest. */
  points: CardConditionHistoryPoint[];
};

export type CardConditionHistory = {
  cardId: string;
  /** Echoes the requested lane. */
  lane: CardConditionHistoryLane;
  currencyCode: string;
  series: CardConditionHistorySeries[];
};

export type CardConditionHistoryQuery = {
  cardId: string;
  lane: CardConditionHistoryLane;
  /** Lookback window in days; defaults to 365. */
  days?: number;
};

export type InventoryEntriesQuery = {
  favoritesOnly?: boolean;
  includeInactive?: boolean;
  /**
   * Scope the read to one collection. Omitted — or `ALL_COLLECTIONS_ID` — reads
   * every collection, which is what clients that predate multi-collection get.
   */
  collectionID?: string | null;
};

/**
 * Pagination for another user's public holdings
 * (`GET /api/v1/profiles/{userId}/deck/entries`).
 */
export type ProfileDeckEntriesQuery = {
  limit?: number;
  offset?: number;
};

/**
 * Public portfolio headline for another user
 * (`GET /api/v1/profiles/{userId}/portfolio/summary`).
 *
 * Total value + card count only — the owner-only dashboard (price history,
 * ranges, insights) is deliberately not part of the public read path.
 */
export type ProfilePortfolioSummary = {
  userId: string;
  totalValue: number;
  cardCount: number;
  currency: string;
};

/**
 * One collector's MOST VALUABLE holdings (`GET /api/v1/profiles/top-holdings`),
 * for Search's PEOPLE cards. Entries are priced in USD, best first; withheld
 * (stale / untrusted) prices never appear. `available: false` = the backend
 * could not read this collector right now — distinct from "owns nothing priced".
 */
export type ProfileTopHoldings = {
  userId: string;
  entries: InventoryCardEntry[];
  available: boolean;
};

/**
 * Result of uploading the caller's own profile avatar
 * (`POST /api/v1/profile/avatar`). The backend stores the JPEG in the public
 * avatar bucket and returns the public object URL. The caller adds its own
 * cache-buster to the URL before persisting it to the profile.
 */
export type ProfileAvatarUploadResult = {
  avatarUrl: string;
};

/**
 * Result of uploading the caller's own profile COVER photo
 * (`POST /api/v1/profile/cover`). Same lane as the avatar — the public profile
 * bucket, owner-scoped object path derived from the authenticated identity —
 * but a wide banner object rather than the square avatar.
 */
export type ProfileCoverUploadResult = {
  coverUrl: string;
};

/**
 * Result of uploading one image for a post (`POST /api/v1/post-media?postId=`).
 * The client has already created the `posts` row (client-direct) and passes its
 * id; the backend INSERTs the `post_media` row as the caller (Supabase RLS is
 * the authorization: only the post's author may attach media), uploads the JPEG
 * to the private post-media bucket, and returns the new media id. The image is
 * `pending` moderation and invisible to others until a worker approves it.
 */
export type PostMediaUploadResult = {
  mediaId: string;
};

export type CardFavoriteRecord = {
  cardId: string;
  isFavorite: boolean;
  favoritedAt?: string | null;
  /** The printing this write acted on; null = the card's main printing. */
  watchVariant?: string | null;
  /** That printing's current market (USD); null for the main printing. */
  watchMarketPrice?: number | null;
  /** Picker label per watched printing key, as on the card detail. */
  watchPrintingLabels?: Record<string, string>;
};

/** Which printing a watch write targets. Omitted/null = the main printing. */
export type CardWatchOptions = {
  variant?: string | null;
};

export type CardLikeRecord = {
  cardId: string;
  isLiked: boolean;
  likedAt?: string | null;
};

export type CardFavoriteEntry = {
  cardId: string;
  /**
   * The watched printing (TCGplayer label, e.g. 'Reverse Holofoil'); null =
   * the card's main printing (sealed products and pre-printing watches).
   */
  watchVariant: string | null;
  /** `${cardId}|${watchVariant ?? ''}` — one watchlist row per watch. */
  watchKey: string;
  name: string;
  cardNumber: string;
  setName: string;
  imageUrl: string;
  smallImageUrl?: string | null;
  largeImageUrl?: string | null;
  marketPrice: number | null;
  /** Set when the server withheld the price (stale / untrusted). */
  priceStatus?: PriceWithheldStatus | null;
  currencyCode: string;
  favoritedAt: string | null;
  isOwned: boolean;
  /** Owned-copy lane: 'graded' when the user owns a slab, otherwise 'raw'. */
  kind?: 'raw' | 'graded' | null;
  /** Owned copy's print variant (e.g. 'Holofoil'); null for unowned favorites. */
  variantName?: string | null;
  /** Full condition label for owned raw copies (e.g. 'Near Mint'). */
  conditionLabel?: string | null;
  /** Short condition label for owned raw copies (e.g. 'NM'). */
  conditionShortLabel?: string | null;
  /** Grader/grade for owned graded copies; null for raw or unowned favorites. */
  slabContext?: SlabContext | null;
  /** Server-computed rarity bucket; undefined on older cached payloads. */
  rarityBucket?: RarityBucket;
  /** Which TCG this card is from; undefined on older payloads means Pokémon. */
  game?: CardGame;
  /** Catalog source; undefined on older payloads means `'scrydex'`. */
  catalogSource?: CardCatalogSource;
  /** Day-over-day market price change for the owned/raw lane, in `currencyCode`. */
  dayChangeAmount?: number | null;
  dayChangePercent?: number | null;
  // "Since you added it" (favorited) — change in marketPrice versus the market
  // price snapshotted when the card was favorited. All null when no baseline
  // could be resolved; `sinceAddedBaselineDate` reflects the earliest-tracked
  // fallback when the favorite predates price tracking.
  sinceAddedChangeAmount?: number | null;
  sinceAddedChangePercent?: number | null;
  sinceAddedBaselineDate?: string | null;
  /** Last-30-days market series (oldest → newest) for the row sparkline. */
  sparkPoints?: number[] | null;
  /** Percent change across `sparkPoints`; drives the sparkline tint. */
  sparkTrendPct?: number | null;
  /** Market series from the watch date to today (oldest → newest). */
  sinceWatchedPoints?: number[] | null;
  /**
   * % change over the last 7 days / across the 30-day `sparkPoints` window
   * (the Watchlist price pill). null = not enough history; undefined = older
   * server.
   */
  change7dPct?: number | null;
  change30dPct?: number | null;
  /** The price `sinceAddedChange*` is measured from (the dashed baseline). */
  sinceAddedBaselinePrice?: number | null;
  /**
   * The watchlist target price, in USD CENTS (not the dollars used by
   * `marketPrice`). null/undefined = no target set. Written through
   * `setCardFavoriteTarget`; the deal radar's `target_hit` signal reads the
   * same column.
   */
  targetPriceCents?: number | null;
  /** When the current target was set (ISO); undefined = not served. */
  targetSetAt?: string | null;
  /**
   * Server read of the target (docs/watchlist-price-targets-plan-2026-11-28.md).
   * DOLLARS, unlike `targetPriceCents`. undefined = older server: the client
   * derives state/distance itself and has no momentum, listing or suggestions.
   */
  target?: WatchTarget | null;
  /**
   * Ekalight Pro (docs/ekalight-pro-revenuecat-plan-2026-11-29.md): true when
   * the paywall is on and this card is past the free price-alert cards, so its
   * target and price-move alerts don't fire. Absent = alerts work.
   */
  alertsLocked?: boolean;
} & PrintingImageFields;

/** `none` = no target set (the entry still carries suggestions). */
export type WatchTargetState = 'hit' | 'close' | 'far' | 'none';

/**
 * Where the target sat versus the market price when it was set: `up` = above
 * it (hits when the price rises to it), `down` = at/below it (hits when the
 * price falls to it).
 */
export type WatchTargetDirection = 'up' | 'down';

/** Server-owned vocabulary; an unknown kind still renders with a generic label. */
export type WatchTargetSuggestionKind = 'low_30d' | 'under_market_10' | (string & {});

export type WatchTargetSuggestion = {
  kind: WatchTargetSuggestionKind;
  priceUsd: number;
};

export type WatchTargetListing = {
  priceUsd: number;
  url: string;
  source: string;
  seenAt: string | null;
};

export type WatchTarget = {
  state: WatchTargetState;
  /** What reached the target: the market price or a live listing. */
  hitBy: 'market' | 'listing' | null;
  /** undefined = older server (the client derives it from today's price). */
  direction?: WatchTargetDirection;
  /**
   * The target (USD cents) this read was computed for. undefined = older
   * server; a mismatch with the entry's `targetPriceCents` = a stale read.
   */
  targetPriceCents?: number | null;
  /**
   * How far the price still has to move toward the target, in the target's
   * direction; <= 0 = there. null when there is no price.
   */
  distanceUsd: number | null;
  distancePct: number | null;
  /** Price when watched — the bar's left end. */
  startPriceUsd: number | null;
  /** 30-day PRICE change: closer when it moves in the target's direction. */
  momentum30dUsd: number | null;
  suggestions: WatchTargetSuggestion[];
  cheapestListing: WatchTargetListing | null;
};

export type CardFavoritesQuery = {
  limit?: number;
  offset?: number;
};

/**
 * A card the caller scanned recently but neither owns nor watches — the
 * Watchlist empty state's "Suggest cards to watch" (GET
 * /api/v1/watchlist/suggestions, backend/watchlist_suggestions.py).
 */
export type WatchlistSuggestion = {
  cardId: string;
  name: string;
  cardNumber: string;
  setName: string;
  imageUrl: string | null;
  game?: CardGame;
  language: string | null;
  /** Raw main market price in `currencyCode`; null = unpriced. */
  marketPrice: number | null;
  currencyCode: string;
  lastScannedAt: string | null;
};

export type CollectionVariantOption = {
  id: string;
  label: string;
};

/**
 * A grading lane the configurator can offer. The union spans every company we
 * have priced data for in ANY game — which one a given card may offer comes
 * from its game's capability entry, not from this list.
 */
export type GraderOption =
  | 'Raw'
  | 'PSA'
  | 'BGS'
  | 'CGC'
  | 'SGC'
  | 'TAG'
  | 'ACE'
  | 'AGS'
  | 'CCIC';

/**
 * Pokémon's grader lanes.
 *
 * Kept exported and unchanged because it IS the Pokémon list and plenty of code
 * still reads it directly. For anything game-aware, call `gradersForGame` —
 * Lorcana's priced slabs span eight companies, and handing it this four-entry
 * Pokémon-shaped list would hide most of its real data.
 */
export const graderOptions: readonly GraderOption[] = ['Raw', 'PSA', 'BGS', 'CGC'] as const;

export type AddToCollectionOptions = {
  variants: CollectionVariantOption[];
  defaultVariant?: string | null;
  defaultPrice?: number;
};

export type PortfolioBuyRequestPayload = {
  cardID: string;
  slabContext: SlabContext | null;
  variantName?: string | null;
  condition: DeckConditionCode | null;
  quantity: number;
  unitPrice: number;
  currencyCode: string;
  paymentMethod: string | null;
  boughtAt: string;
  sourceScanID: string | null;
};

export type PortfolioBuyResponsePayload = {
  deckEntryID: string;
  cardID: string;
  inserted: boolean;
  quantityAdded: number;
  totalSpend: number;
  boughtAt: string;
};

export type InventoryEntryCreateRequestPayload = {
  cardID: string;
  slabContext: SlabContext | null;
  variantName?: string | null;
  condition: DeckConditionCode | null;
  quantity?: number;
  sourceScanID: string | null;
  /** 'assistant' = confirmed from an Ask Ekalight proposed action (backend maps it to `add_assistant`). */
  selectionSource?: 'top' | 'alternate' | 'manual_search' | 'assistant' | 'unknown';
  selectedRank?: number | null;
  wasTopPrediction?: boolean | null;
  addedAt: string;
  /**
   * Optional per-unit cost basis in dollars. When set, backend stores it on
   * the inventory row's `cost_basis_cents` column for Insights aggregates.
   */
  costBasisPerUnit?: number | null;
  /**
   * Which collection the card joins. Omitted (or the "All Collections" pseudo-id)
   * files it into the owner's default collection — the backend never takes this
   * id on trust, so one belonging to another account is ignored rather than
   * honoured.
   */
  collectionID?: string | null;
};

export type InventoryEntryCreateResponsePayload = {
  deckEntryID: string;
  cardID: string;
  variantName?: string | null;
  condition?: DeckConditionCode | null;
  confirmationID?: string | null;
  sourceScanID?: string | null;
  addedAt: string;
};

/**
 * One entry's outcome from `POST /api/v1/deck/entries/create-bulk`. Success
 * rows carry the single-create response fields; failures carry `error` and the
 * batch still commits the rest.
 */
export type InventoryEntryBulkCreateResultEntry = {
  index: number;
  deckEntryID?: string;
  cardID?: string;
  variantName?: string | null;
  condition?: DeckConditionCode | null;
  confirmationID?: string | null;
  sourceScanID?: string | null;
  addedAt?: string;
  error?: string | null;
  errorType?: string | null;
};

export type InventoryEntryBulkCreateResponsePayload = {
  results: InventoryEntryBulkCreateResultEntry[];
  createdCount: number;
  failedCount: number;
};

export type PortfolioEntryReplaceRequestPayload = {
  deckEntryID: string;
  cardID: string;
  slabContext: SlabContext | null;
  variantName?: string | null;
  condition: DeckConditionCode | null;
  quantity: number;
  unitPrice: number | null;
  currencyCode: string;
  updatedAt: string;
};

export type PortfolioEntryReplaceResponsePayload = {
  previousDeckEntryID: string;
  deckEntryID: string;
  cardID: string;
  quantity: number;
  unitPrice: number | null;
  updatedAt: string;
  // Market price of the NEW identity, computed server-side with the same logic
  // as the inventory list, so the client's optimistic Collection row shows the
  // correct price immediately after a grade/variant/condition change instead of
  // reusing the card's base price. Optional: older backends omit these.
  marketPrice?: number | null;
  hasMarketPrice?: boolean;
  currencyCode?: string | null;
};

export type PortfolioEntryDeleteRequestPayload = {
  deckEntryID: string;
};

export type PortfolioEntryDeleteResponsePayload = {
  deckEntryID: string;
  cardID: string;
};

/** POST /api/v1/deck/entries/move: some or all copies into another collection. */
export type MovePortfolioEntryRequestPayload = {
  deckEntryID: string;
  collectionID: string;
  /** Copies to move; null/omitted = all. */
  quantity?: number | null;
};

export type MovePortfolioEntryResponsePayload = {
  /** The holding now in the target collection (a merge or a split may change the id). */
  deckEntryID: string;
  sourceDeckEntryID: string;
  cardID: string;
  collectionID: string;
  movedQuantity: number;
};

export type PortfolioEntryBulkDeleteRequestPayload = {
  deckEntryIDs: string[];
};

export type PortfolioEntryBulkDeleteResponsePayload = {
  deletedDeckEntryIDs: string[];
  deletedCount: number;
};

export type AccountDeleteResponsePayload = {
  deleted: boolean;
  authUserDeleted?: boolean;
};

export type SetPortfolioEntryQuantityRequestPayload = {
  deckEntryID: string;
  quantity: number;
};

export type SetPortfolioEntryQuantityResponsePayload = {
  deckEntryID: string;
  cardID: string;
  quantity: number;
  deleted: boolean;
};

export type UpdateDeckEntryCostBasisRequestPayload = {
  deckEntryID: string;
  /** Per-unit cost basis in dollars. Pass null to clear it. */
  costBasisPerUnit: number | null;
};

export type UpdateDeckEntryCostBasisResponsePayload = {
  deckEntryID: string;
  cardID: string;
  costBasisPerUnit: number | null;
  costBasisPerUnitCents: number | null;
  currencyCode: string;
  updatedAt: string;
};

export type PortfolioSaleRequestPayload = {
  deckEntryID?: string | null;
  cardID: string;
  slabContext: SlabContext | null;
  quantity: number;
  unitPrice: number;
  currencyCode: string;
  paymentMethod: string | null;
  soldAt: string;
  saleSource?: string | null;
  showSessionID: string | null;
  note: string | null;
  sourceScanID: string | null;
};

export type CardTransactionKind = 'bought' | 'sold' | 'traded';

export type CardTransactionPhotoUpload = { jpegBase64: string; width: number; height: number };

export type CreateCardTransactionPayload = {
  kind: CardTransactionKind;
  amountCents: number | null;
  currencyCode: string;
  occurredAt: string;
  note: string | null;
  itemCount: number;
  photo: CardTransactionPhotoUpload | null;
  /** Absolute card image URL carried from the source card (e.g. Sell Now). */
  imageUrl?: string | null;
  /** How the money changed hands; surfaced in the transaction row subtitle. */
  paymentMethod?: PaymentMethod | null;
};

export type CardTransactionRecord = {
  id: string;
  kind: CardTransactionKind;
  amountCents: number | null;
  currencyCode: string;
  occurredAt: string;
  occurredAtLabel?: string | null;
  note: string | null;
  itemCount: number;
  photoUrl: string | null;
  /** Absolute card image URL from the source card; falls back when no photoUrl. */
  imageUrl?: string | null;
  createdAt?: string | null;
  /** How the money changed hands (cash/venmo/…); null when unspecified. */
  paymentMethod?: PaymentMethod | null;
};

export type SaleStatus = 'paid' | 'pending' | 'voided';

export type PaymentMethod = 'cash' | 'venmo' | 'cashapp' | 'paypal' | 'zelle' | 'other';

export type PortfolioSaleResponsePayload = {
  saleID: string;
  deckEntryID: string;
  remainingQuantity: number;
  grossTotal: number;
  soldAt: string;
  paidAt: string | null;
  status: SaleStatus;
  showSessionID: string | null;
};

export type SaleLifecycleResponsePayload = {
  saleID: string;
  paidAt: string | null;
  voidedAt: string | null;
  status: SaleStatus;
  remainingQuantity?: number;
};

export type VendorWalletHandles = {
  venmoHandle: string | null;
  cashappHandle: string | null;
  paypalMeSlug: string | null;
  zelleEmailOrPhone: string | null;
  updatedAt: string | null;
};

export type VendorWalletHandlesUpdate = Partial<Omit<VendorWalletHandles, 'updatedAt'>>;

export type BulkSellDraftLine = {
  entryId: string;
  cardId: string;
  name: string;
  cardNumber: string;
  setName: string;
  imageUrl: string;
  quantityLimit: number;
  quantity: number;
  marketPrice: number;
  boughtPrice?: number | null;
  soldPrice?: string;
  offerPrice?: string;
  yourPrice?: string;
  currencyCode: string;
  conditionLabel?: string | null;
  slabContext?: SlabContext | null;
};

export type SearchCatalogCardsParams = {
  query: string;
  limit?: number;
};

export type CardDetailQuery = {
  cardId: string;
  slabContext?: SlabContext | null;
};

export type CardDetailLoadOptions = {
  /**
   * When `false`, skip the heavy full-collection inventory fetch on the detail
   * load critical path. `ownedEntries` is returned empty so the caller can
   * source owned context from an already-loaded inventory cache instead. The
   * product detail page (PDP) uses this so the card image + variants render as
   * soon as card + market-history resolve, without waiting on the collection.
   * Defaults to `true` (owned entries included).
   */
  includeOwnedEntries?: boolean;
};

export type CardRecentSalesQuery = CardDetailQuery & {
  source?: CardRecentSaleSource;
  limit?: number;
  refresh?: boolean;
};

// --- Access gate (public-launch gating) ---
// When the backend "access gate" is CLOSED, only allowed users (admin,
// whitelisted emails, or anyone who redeemed an invite code) get the full app;
// everyone else is held on the "between shows" screen.
export type AccessShowMode = {
  /** Whether card-show mode is currently active (gate open for everyone). */
  active: boolean;
  /** ISO timestamp the show window ends, or null when not time-bounded. */
  until?: string | null;
  /** Seconds remaining in the active show window; 0 when inactive. */
  remainingSeconds?: number;
};

export type AccessStatus = {
  /** Whether the access gate is open for everyone (e.g. card-show mode on). */
  accessOpen: boolean;
  /** Whether THIS user may enter the app (admin / whitelisted / redeemed / open). */
  allowed: boolean;
  /** Whether this user is the admin (drives the show-mode toggle). */
  isAdmin: boolean;
  /** Current card-show mode window. */
  showMode: AccessShowMode;
  /**
   * Whether signed-in users must claim an @handle before using the app.
   * Server-side kill switch for the blocking claim screen: absent/false (or any
   * fetch failure) means no gate, so a backend blip can never trap users.
   */
  handleClaimRequired: boolean;
  /**
   * Whether the watchlist deal radar is on for this user. FAILS OPEN: an older
   * backend that never sends the field — and any fetch failure — reads as
   * `true`, so a server blip hides the feature from nobody. (This is the
   * opposite direction from `handleClaimRequired`, which fails open to `false`
   * because it GATES the app.)
   */
  watchDealRadarEnabled: boolean;
};

export type AccessRedeemResult = {
  redeemed: boolean;
  allowed: boolean;
};

export type AccessWaitlistResult = {
  ok: boolean;
};

export type CardShowModeResult = {
  accessOpen: boolean;
};

export type AccessWhitelist = {
  emails: string[];
};


// --- Watchlist deal radar -------------------------------------------------
// The radar watches the raw eBay lane for the cards on a user's watchlist and
// files an alert when a listing is cheap against some baseline. Units are
// mixed on purpose and the field names say which is which: alert money is
// integer USD CENTS (server-computed), listing money is DOLLARS (floats, eBay's
// own units). Never add one to the other without converting.

/**
 * Why the radar fired. Server-owned vocabulary:
 * - `under_added`   — listed under what the card cost when it was watchlisted
 * - `trailing_low`  — under the trailing low
 * - `drawdown_30d`  — a 30-day drawdown
 * - `since_watched` — moved since it was watchlisted
 * - `target_hit`    — crossed the user's own `targetPriceCents`
 * An unrecognized kind normalizes to `under_added` rather than dropping the
 * alert, so a new server signal still renders.
 */
export type DealAlertKind =
  | 'under_added'
  | 'trailing_low'
  | 'drawdown_30d'
  | 'since_watched'
  | 'target_hit'
  | 'new_low';

/**
 * How liquid the watched printing's market is. Drives how loud a deal may be:
 * `none` never carries a percent, `fewer`/`rarely` show `tierLabel`.
 * Older payloads (no tier) normalize to `often`.
 */
export type DealLiquidityTier = 'often' | 'fewer' | 'rarely' | 'none';

/**
 * How confidently a raw eBay listing was matched to the card. Only these three
 * tiers are servable — the backend never emits `unverified` to a client.
 */
export type RawEbayVerificationTier = 'scrydex' | 'aspects' | 'title';

/** Fixed price, or an auction inside its final window (PDP panel only; deals are fixed price). */
export type RawEbayBuyingOption = 'fixed_price' | 'auction';

/** What a deal's baseline is: market price, recent sales, or the added price. */
export type DealBaselineSource = 'market' | 'sales' | 'added';

export type DealAlert = {
  /** Server alert id (hex). Pass this to `markDealAlertSeen` / `...Tapped`. */
  id: string;
  cardId: string;
  /**
   * Card name and thumbnail ride on the alert so it is self-describing — a deal
   * for a card that has since left the watchlist still renders. Both are null
   * when the server could not resolve them.
   */
  cardName: string | null;
  imageUrl: string | null;
  /** The eBay listing this alert points at; opaque, for dedupe/analytics only. */
  listingId: string;
  /** The watched printing this deal was judged against; null = main printing. */
  variantKey: string | null;
  kind: DealAlertKind;
  tier: DealLiquidityTier;
  /** Server copy for the tier ("Few sales"); null for `often`. */
  tierLabel: string | null;
  /**
   * `new_low` only: the lowest price seen before this listing, USD CENTS
   * ("usually $129+"). null elsewhere.
   */
  lowestSeenCents: number | null;
  /** Shipping-inclusive listing total, USD CENTS. The deal math uses this. */
  totalCents: number;
  /** The listing's item price excl. shipping, USD CENTS; null on older alerts. */
  priceCents?: number | null;
  /** Shipping on top of `priceCents`, USD CENTS (0 = free); null when unknown. */
  shippingCents?: number | null;
  /** What `totalCents` was judged against, USD CENTS. */
  baselineCents: number;
  /**
   * Which number `baselineCents` is: the printing's `market`, recent eBay
   * `sales` (median), or the price when the user `added` the watch. null on
   * older alerts and on `new_low`.
   */
  baselineSource?: DealBaselineSource | null;
  /** When the eBay listing ends (ISO); null when unknown. */
  listingEndsAt?: string | null;
  /** Set once the server found the listing dead (ended, sold, removed…). */
  expiredAt?: string | null;
  /** Market price at alert time, USD CENTS; null when none could be resolved. */
  marketCents: number | null;
  /** Percent below the baseline (e.g. 22.22), or null. */
  discountPct: number | null;
  /** `baselineCents - totalCents`, USD CENTS, or null. */
  savingsCents: number | null;
  /** The eBay item URL to open on tap; null when the server had none. */
  url: string | null;
  verificationTier: RawEbayVerificationTier | null;
  createdAt: string | null;
  /** Stamped ONCE by `markDealAlertSeen`; a second call never moves it. */
  seenAt: string | null;
  /** Stamped ONCE by `markDealAlertTapped`; a second call never moves it. */
  tappedAt: string | null;
};

export type DealAlertsPage = {
  /** Newest first. */
  alerts: DealAlert[];
  /** The limit the server actually applied (it clamps to 1..200). */
  limit: number;
  /**
   * The owner's ALL-TIME unseen alert count — NOT the number of unseen rows in
   * `alerts`. This is the badge number; do not recompute it from the page.
   */
  unseenCount: number;
};

/** Which store the Expo push token was minted against. */
export type PushTokenPlatform = 'ios' | 'android' | 'web';

/**
 * One device's Expo push token, as handed to the backend.
 *
 * `expoPushToken` is the `ExponentPushToken[...]` string — never a raw APNs or
 * FCM token. The backend fans out through Expo's push service, so that is the
 * only form it can send to.
 */
export type PushTokenRegistration = {
  expoPushToken: string;
  platform: PushTokenPlatform;
  /**
   * A stable per-INSTALL id, so the backend can replace this device's previous
   * token instead of accumulating dead ones. Not a hardware identifier.
   */
  deviceId?: string | null;
  /** App version the token was minted under, for triaging delivery reports. */
  appVersion?: string | null;
  /** Device IANA timezone, so market alerts respect local quiet hours. */
  timezone?: string | null;
};

/**
 * Per-owner push preferences. BOTH DEFAULT TRUE, on the server and here: a read
 * that fails must not read as "the user turned notifications off", or a flaky
 * request would silently opt someone out.
 */
export type NotificationPrefs = {
  dealAlertsEnabled: boolean;
  targetHitsEnabled: boolean;
};

/**
 * Outcome of a prefs WRITE. Non-throwing, and deliberately not just
 * `NotificationPrefs`: an optimistic toggle has to be able to tell "the server
 * agreed" from "the request died", so it knows whether to revert.
 */
export type NotificationPrefsResult =
  | { status: 'ok'; prefs: NotificationPrefs }
  | { status: 'failed'; prefs: null };

/**
 * "Use with AI" settings. `allowMcpEdits` = "Let AI assistants edit my
 * collection": off by default; when on, the Claude/ChatGPT connector may add
 * cards, change quantity/condition and watch cards (never delete).
 */
export type AiSettings = {
  allowMcpEdits: boolean;
};

/** Non-throwing write outcome, so an optimistic Switch knows whether to revert. */
export type AiSettingsResult =
  | { status: 'ok'; settings: AiSettings }
  | { status: 'failed'; settings: null };

/**
 * The Alerts screen's three switches. ALL DEFAULT TRUE (server + here).
 * `dealAlertsEnabled` is the same server flag as `NotificationPrefs`'.
 */
export type AlertPreferences = {
  priceMovesEnabled: boolean;
  weeklySummaryEnabled: boolean;
  dealAlertsEnabled: boolean;
  /** Collection value milestone pushes ($100 ... $1M). */
  milestoneAlertsEnabled: boolean;
};

/** A partial write; `timezone` (IANA) rides along so local-time windows work. */
export type AlertPreferencesPatch = Partial<AlertPreferences> & { timezone?: string | null };

export type AlertPreferencesResult =
  | { status: 'ok'; prefs: AlertPreferences }
  | { status: 'failed'; prefs: null };

/** The watchlist target row for one card, as returned by the target write. */
export type CardFavoriteTarget = {
  cardId: string;
  /** The printing the target belongs to; null = the main printing. */
  watchVariant?: string | null;
  /** USD CENTS, or null when the target was cleared. */
  targetPriceCents: number | null;
  /** 'USD' while a target is set; null once it is cleared. */
  targetCurrency: string | null;
  targetSetAt: string | null;
  /**
   * When the target last fired. Changing the target CLEARS this (the re-arm
   * clock belongs to the old price); re-sending the same value preserves it.
   */
  targetTriggeredAt: string | null;
};

/**
 * Outcome of a target write. Non-throwing so the UI can branch instead of
 * try/catch — `not_watchlisted` is the server's 404 and means the card has to be
 * favorited first.
 */
export type CardFavoriteTargetResult =
  | { status: 'ok'; target: CardFavoriteTarget }
  | { status: 'not_watchlisted'; target: null }
  | { status: 'failed'; target: null };

/**
 * One validated raw eBay listing. MONEY HERE IS DOLLARS (floats) — eBay's own
 * units — unlike the integer cents used by `DealAlert` and `targetPriceCents`.
 * The `...Dollars` suffixes are there so the two can never be mixed silently.
 */
export type RawEbayListingCandidate = {
  itemId: string | null;
  title: string;
  itemUrl: string | null;
  imageUrl: string | null;
  /** Item price, DOLLARS. */
  priceDollars: number | null;
  /** Shipping, DOLLARS; null when eBay did not report it. */
  shippingDollars: number | null;
  /**
   * Whether shipping was actually known. When false, `totalDollars` is the item
   * price alone and must not be presented as a shipping-inclusive total.
   */
  shippingKnown: boolean;
  /** Shipping-inclusive total, DOLLARS. This is the server's sort key. */
  totalDollars: number | null;
  currencyCode: string;
  buyingOption: RawEbayBuyingOption;
  /** ISO end time for auctions; null for fixed price. */
  auctionEndAt: string | null;
  /** Minutes left on an auction (may be fractional); null for fixed price. */
  auctionMinutesRemaining: number | null;
  verification: RawEbayVerificationTier | null;
  /** Always false — graded listings are rejected before they reach a candidate. */
  isGraded: boolean;
};

/**
 * The raw eBay lowest-listed panel payload.
 *
 * RENDER `candidates`. The wire also carries a `listings` array — the raw,
 * UNVALIDATED page straight off eBay, in no useful order — and it is
 * deliberately NOT exposed on this type. `candidates` is the validated,
 * cheapest-shipping-inclusive-first, limit-capped list, and it is the only one
 * safe to show a user.
 *
 * `status: 'unavailable'` means eBay is off or unreachable. Show NOTHING, not an
 * error — this panel is always optional.
 */
export type RawEbayListingsResponse = {
  cardId: string;
  status: 'available' | 'unavailable';
  /** e.g. 'no_results'; null when a page came back. */
  statusReason: string | null;
  /** Why the lane is off/unreachable; only set when status is 'unavailable'. */
  unavailableReason: string | null;
  /** Whether the page was served from the per-card cache (no eBay call). */
  cached: boolean;
  /** The printing filter that was applied to the response, if any. */
  variant: string | null;
  /** THE ONE TO RENDER. Cheapest shipping-inclusive first, already limit-capped. */
  candidates: RawEbayListingCandidate[];
  candidateCount: number;
  /** Size of the unvalidated `listings` page. Diagnostics only — never render it. */
  listingCount: number;
};

export type RawEbayListingsQuery = {
  cardId: string;
  /** Server clamps this; defaults to the backend's panel limit. */
  limit?: number;
  /** Printing filter (e.g. '1st Edition'). Shapes the response only. */
  variant?: string | null;
};

/*
  Ask Ekalight (in-app AI chat). Wire contract:
  docs/ai-chat-contracts-2026-11-17.md — snake_case on the wire, normalized to
  these camelCase shapes by `assistant-wire.ts`.
*/
export type AssistantContextSource = 'home' | 'scanner';

/** The screen the floating Ekalight bubble opened the chat from (contract: `context.page`). */
export type AssistantPageKind =
  | 'home'
  | 'collection'
  | 'watchlist'
  | 'search'
  | 'card'
  | 'set'
  | 'scanner'
  | 'events'
  | 'event'
  | 'social'
  | 'post'
  | 'profile'
  | 'news'
  | 'insights'
  | 'other';

export type AssistantPageContext = {
  kind: AssistantPageKind;
  /** Short human label ("Charizard ex · 151"); shown in the chat's context chip. */
  label: string | null;
  /**
   * snake_case keys the server knows: card_id, set_id, game, query, tab, handle,
   * collection, filter, condition, grader, grade, variant, event_id, post_id, sort, view.
   * Others are dropped server-side. Values ≤120 chars.
   */
  params: Record<string, string>;
};

export type AssistantContext = {
  source: AssistantContextSource;
  /** Scanner tray card ids (≤20); omitted from Home. */
  cardIds?: string[];
  /**
   * Cards the user attached to THIS message (≤5), e.g. a chat photo the
   * scanner identified. Allowed on any turn; never the image itself.
   */
  attachedCardIds?: string[];
  /**
   * The game of the screen the chat was opened from (Home's market picker, the
   * scanner's "Scanning for" lane). The server scopes market-wide rankings to it
   * unless the question or the thread names another; omitted = server falls back
   * to the collection's main game.
   */
  game?: CardGame;
  /** The page the chat was opened from (floating bubble). Sent on every turn of that thread. */
  page?: AssistantPageContext;
  /**
   * The live scan tray's rows (≤20), sent every turn of a chat opened from the
   * scanner: what the tray actions (add / swap / remove) act on, by row.
   */
  trayRows?: AssistantTrayRow[];
};

/** One scan tray row as the chat sees it: the row's matched card, filed as the row's dropdowns say. */
export type AssistantTrayRow = {
  /** Opaque client id of the row (the capture id). */
  rowRef: string;
  cardId: string;
  /** Raw condition; null for a graded row. */
  condition: AssistantConditionCode | null;
  grader: string | null;
  grade: string | null;
  quantity: number;
  /** The printing the row shows (raw rows). */
  variant: string | null;
};

export type AssistantUsage = {
  /** null = unlimited (server allowlist). */
  limit: number | null;
  usedToday: number;
  /** null = unlimited. */
  remainingToday: number | null;
  /** ISO-8601 UTC midnight when the count resets. */
  resetsAt: string | null;
  isGuest: boolean;
};

export type AssistantThreadSummary = {
  id: string;
  title: string;
  updatedAt: string;
  lastMessagePreview: string;
};

export type AssistantThreadsPage = {
  threads: AssistantThreadSummary[];
  nextCursor: string | null;
};

/** A card the assistant looked up — built server-side from TOOL RESULTS, never parsed from text. */
export type AssistantCardRef = {
  cardId: string;
  name: string;
  setName: string;
  number: string;
  language: string | null;
  imageSmallUrl: string | null;
  /** USD only; null = Ekalight has no price. */
  priceUsd: number | null;
  variant: string | null;
  grader: string | null;
  grade: string | null;
  quantityOwned: number | null;
  /** Collections holding the owned copies, largest first; only sent when the user has 2+ collections. */
  collections?: AssistantCardCollection[];
  appUrl: string | null;
  /** Small stored-history series on "near lows"/"new highs" tiles; null otherwise. */
  sparkline?: AssistantCardSparkline | null;
};

export type AssistantCardCollection = {
  id: string;
  name: string;
  quantity: number;
};

export type AssistantCardSparkline = {
  range: AssistantChartRange;
  /** USD, oldest → newest, at most 30 points. */
  points: number[];
  changePct: number | null;
};

/** Set-trend window a set tile's change covers. */
export type AssistantSetWindow = '7d' | '30d' | '90d';

/**
 * A set tile under a set-level answer ("which sets are doing well?"): logo,
 * name, the set's % move. Tap opens the set page (`setId` + `game`).
 */
export type AssistantSetRef = {
  setId: string;
  name: string;
  /** null = an unknown game from a newer server; the set page falls back to the current lane. */
  game: CardGame | null;
  logoUrl: string | null;
  symbolUrl: string | null;
  /** Basket % change over `window`; null = not known. */
  changePct: number | null;
  window: AssistantSetWindow | null;
  releaseYear: string | null;
};

/** "View all N" under a capped tile preview (only the Watchlist today). */
export type AssistantCardsViewAll = {
  screen: 'watchlist';
  total: number;
};

export type AssistantConditionCode = 'NM' | 'LP' | 'MP' | 'HP' | 'DMG';
export type AssistantActionType =
  | 'add_to_collection'
  | 'update_holding'
  | 'watch_card'
  | 'remove_holding'
  | 'move_holding'
  | 'create_collection'
  | 'add_tray_to_collection'
  | 'swap_tray_card'
  | 'remove_tray_card'
  | 'add_batch'
  | 'remove_batch';
/** `done` / `undone`: an add the server already made (direct add); the rest are proposals. */
export type AssistantActionState = 'proposed' | 'confirmed' | 'dismissed' | 'done' | 'undone';

/**
 * Present on a server-executed add: Undo takes back exactly `quantityAdded` copies.
 * A batch add (`add_batch`) has no single holding: `deckEntryId` is null and
 * `quantityAdded` is the number of cards; the server keeps the per-card details.
 */
export type AssistantActionUndo = {
  deckEntryId: string | null;
  quantityAdded: number;
  /** ISO-8601; Undo is refused after this. */
  expiresAt: string | null;
};

export type AssistantAddToCollectionParams = {
  cardId: string;
  quantity: number;
  /** null for slabs. */
  condition: AssistantConditionCode | null;
  variantName: string | null;
  grader: string | null;
  grade: string | null;
  collectionId: string | null;
};

export type AssistantUpdateHoldingParams = {
  /** Deck entry id. */
  holdingId: string;
  quantity: number | null;
  condition: AssistantConditionCode | null;
};

export type AssistantWatchCardParams = {
  cardId: string;
  variant: string | null;
  targetPriceUsd: number | null;
};

export type AssistantRemoveHoldingParams = {
  holdingId: string;
  cardId: string | null;
  /** Copies to remove (≥1). */
  quantity: number;
  /** Every copy goes: delete the holding. */
  removeAll: boolean;
  /** Copies left after a partial remove. */
  remainingQuantity: number;
};

export type AssistantMoveHoldingParams = {
  holdingId: string;
  cardId: string | null;
  collectionId: string;
  collectionName: string | null;
  /** Copies to move; null = all. */
  quantity: number | null;
};

export type AssistantCreateCollectionParams = {
  name: string;
  /** Whole holdings to move into it once created. */
  holdingIds: string[];
};

/** One scan tray row to file, exactly as the tray showed it when proposed. */
export type AssistantTrayAddRow = {
  /** 1-based row number the model used. */
  row: number;
  rowRef: string;
  cardId: string;
  quantity: number;
  condition: AssistantConditionCode | null;
  variantName: string | null;
  grader: string | null;
  grade: string | null;
};

/** Client-side: the app files these scan tray rows with the scanner's own add path. */
export type AssistantTrayAddParams = {
  rows: AssistantTrayAddRow[];
};

/** Client-side: change one scan tray row's matched card (candidates are kept). */
export type AssistantSwapTrayCardParams = {
  row: number;
  rowRef: string;
  fromCardId: string;
  toCardId: string;
  /** The target card's tile details, so the row can show it before a refetch. */
  toCard: AssistantCardRef | null;
};

/** Client-side: drop one row from the scan tray (not the collection). */
export type AssistantRemoveTrayCardParams = {
  row: number;
  rowRef: string;
  cardId: string;
};

/**
 * A whole batch the server already ran (bulk_actions capability): "Added 29 Stunfisk to
 * your Watchlist" with one Undo, or "Removed 12 cards from your Collection" after the
 * user typed okay. Never proposed, never confirmed.
 */
export type AssistantBatchParams = {
  target: 'collection' | 'watchlist';
  cardIds: string[];
  count: number;
};

/**
 * Link actions (chat support answers): nothing to confirm or undo, the app just
 * renders a button. The wire's `state` is "ready"; it parses as `proposed`.
 */
export type AssistantOpenSettingsParams = {
  /** Button label ("Open Settings"). */
  label: string;
};

/** A ready-to-paste marketplace listing ("where do I sell my raw card?"). USD. */
export type AssistantCopyListingParams = {
  cardId: string | null;
  title: string;
  description: string;
  priceUsd: number | null;
  marketplaceUrl: string | null;
};

/** A public link to share (e.g. the user's collection page). */
export type AssistantShareLinkParams = {
  url: string;
  label: string;
};

export type AssistantLinkActionType = 'open_settings' | 'copy_listing' | 'share_link';

type AssistantProposedActionBase = {
  id: string;
  /** Server-built, shown on the confirm card. */
  summary: string;
  state: AssistantActionState;
  undo?: AssistantActionUndo | null;
};

export type AssistantProposedAction =
  | (AssistantProposedActionBase & { type: 'add_to_collection'; params: AssistantAddToCollectionParams })
  | (AssistantProposedActionBase & { type: 'update_holding'; params: AssistantUpdateHoldingParams })
  | (AssistantProposedActionBase & { type: 'watch_card'; params: AssistantWatchCardParams })
  | (AssistantProposedActionBase & { type: 'remove_holding'; params: AssistantRemoveHoldingParams })
  | (AssistantProposedActionBase & { type: 'move_holding'; params: AssistantMoveHoldingParams })
  | (AssistantProposedActionBase & { type: 'create_collection'; params: AssistantCreateCollectionParams })
  | (AssistantProposedActionBase & { type: 'add_tray_to_collection'; params: AssistantTrayAddParams })
  | (AssistantProposedActionBase & { type: 'swap_tray_card'; params: AssistantSwapTrayCardParams })
  | (AssistantProposedActionBase & { type: 'remove_tray_card'; params: AssistantRemoveTrayCardParams })
  | (AssistantProposedActionBase & { type: 'add_batch' | 'remove_batch'; params: AssistantBatchParams })
  | (AssistantProposedActionBase & { type: 'open_settings'; params: AssistantOpenSettingsParams })
  | (AssistantProposedActionBase & { type: 'copy_listing'; params: AssistantCopyListingParams })
  | (AssistantProposedActionBase & { type: 'share_link'; params: AssistantShareLinkParams });

/** One card in a deal or trade verdict card. All prices USD. */
export type AssistantVerdictItem = {
  cardId: string;
  name: string;
  setName: string;
  number: string;
  imageSmallUrl: string | null;
  variant: string | null;
  condition: AssistantConditionCode | null;
  /** NM was assumed, not stated. */
  conditionAssumed: boolean;
  grader: string | null;
  grade: string | null;
  quantity: number;
  /** One copy; null = no current USD price. */
  priceUsd: number | null;
  marketTotalUsd: number | null;
  askingUsd: number | null;
  pctOfMarket: number | null;
  change30dPct: number | null;
  priceAsOf: string | null;
  /** Cached graded sold comps (slabs only). */
  solds: { count: number; averageUsd: number | null; latestSoldAt: string | null } | null;
};

export type AssistantDealVerdictCode =
  | 'good_buy'
  | 'fair'
  | 'above_market'
  | 'strong_offer'
  | 'typical_offer'
  | 'low_offer'
  | 'unknown';

/** "Is this a good deal?" (check_deal). */
export type AssistantDealVerdict = {
  kind: 'deal';
  verdict: AssistantDealVerdictCode;
  label: string;
  side: 'buying' | 'selling';
  askingUsd: number | null;
  marketUsd: number | null;
  pctOfMarket: number | null;
  diffUsd: number | null;
  items: AssistantVerdictItem[];
  unpricedCount: number;
};

export type AssistantTradeSide = {
  label: string;
  totalUsd: number | null;
  unpricedCount: number;
  items: AssistantVerdictItem[];
};

/** Trade checker (compare_trade). sideA = the user gives, sideB = the user gets. */
export type AssistantTradeVerdict = {
  kind: 'trade';
  verdict: 'fair' | 'slightly_uneven' | 'uneven' | 'unknown';
  label: string;
  sideA: AssistantTradeSide;
  sideB: AssistantTradeSide;
  gapUsd: number | null;
  gapPct: number | null;
  /** 'you' = the user gets more; 'them' = the user gives more. */
  favors: 'you' | 'them' | null;
  balance: { whoAdds: 'you' | 'them'; cashUsd: number } | null;
};

export type AssistantGradingScenario = {
  grader: string;
  grade: string;
  compPriceUsd: number | null;
  feeUsd: number | null;
  shippingUsd: number | null;
  /** comp - raw - fee - shipping; null = no comp. */
  netUsd: number | null;
};

export type AssistantGradingRecommendation =
  | 'worth_grading'
  | 'grade_if_confident_10'
  | 'not_worth_it'
  | 'no_comps'
  | 'no_raw_price';

/** "Should I grade this?" (grading_upside scenarios). */
export type AssistantGradingVerdict = {
  kind: 'grading';
  cards: {
    cardId: string;
    name: string;
    setName: string;
    number: string;
    imageSmallUrl: string | null;
    rawPriceUsd: number | null;
    recommendation: AssistantGradingRecommendation | null;
    /** grader -> lowest grade that still profits (null = none). */
    breakEven: Record<string, string | null>;
    scenarios: AssistantGradingScenario[];
  }[];
  fees: { asOf: string | null; placeholder: boolean; shippingUsd: number | null };
};

/** "Which of my cards are worth grading?": every raw card that gains at its best PSA grade, best first. */
export type AssistantGradingListVerdict = {
  kind: 'grading_list';
  count: number;
  cards: {
    cardId: string;
    name: string;
    setName: string;
    number: string;
    imageSmallUrl: string | null;
    rawPriceUsd: number;
    /** "PSA 10" */
    bestGrade: string;
    bestGradePriceUsd: number;
    /** best grade's price - raw - PSA fee - shipping (the card page's math). */
    gainVsRawUsd: number;
    nextGrade: string | null;
    nextGradeGainVsRawUsd: number | null;
    gradingCostUsd: number;
  }[];
  /** Ekalight Pro: the cards past the free rows (only for a free caller with the paywall on). */
  locked?: { count: number; gainVsRawUsd: number | null } | null;
};

export type AssistantVerdict =
  | AssistantDealVerdict
  | AssistantTradeVerdict
  | AssistantGradingVerdict
  | AssistantGradingListVerdict;

export type AssistantPrintingChoice = {
  kind: 'pick_printing';
  /** pick: any other "which one do you mean?" (trade, value, compare…); the tap just names the card. */
  intent: 'add' | 'update' | 'pick';
  /** add: defaults 1; update: null = not changing it. */
  quantity: number | null;
  /** add: defaults NM (null for a slab); update: null = not changing it. */
  condition: AssistantConditionCode | null;
  grader: string | null;
  grade: string | null;
  quantityStated: boolean;
  conditionStated: boolean;
};

export type AssistantMessage = {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  /** Plain text; light markdown only (**bold**, "- " bullets). */
  text: string;
  cards: AssistantCardRef[];
  /** Section header above the tiles (e.g. "Top holdings by value"); optional on older servers. */
  cardsLabel?: string | null;
  cardsViewAll?: AssistantCardsViewAll | null;
  actions: AssistantProposedAction[];
  createdAt: string;
  status: 'ok' | 'error';
  /**
   * 0-3 short follow-up prompts the app shows as tappable chips under the
   * LATEST assistant reply. Optional: older servers don't send it.
   */
  suggestions?: string[];
  /**
   * 0-2 price charts the server built from get_price_history tool results.
   * Optional: older servers and older rows don't send it.
   */
  charts?: AssistantPriceChart[];
  /**
   * Set tiles for set-level answers (shown instead of card tiles). Optional:
   * older servers and older rows don't send it.
   */
  sets?: AssistantSetRef[];
  /**
   * The tiles are tap-to-pick printings for an ambiguous add/update ("Add
   * Charizard ex" matched several printings). Null/absent = ordinary tiles.
   */
  choice?: AssistantPrintingChoice | null;
  /** The user's 👍/👎 on an assistant reply; null/absent = not rated (or an older server). */
  feedback?: AssistantFeedback | null;
  /** Deal / trade / grading cards under the reply. Optional: older servers and rows don't send it. */
  verdicts?: AssistantVerdict[];
  /**
   * User messages only: how many cards the chat photo sent with this question
   * held. The image itself is never stored server-side, so a reloaded thread
   * draws a placeholder. Absent = no photo (or an older server).
   */
  photoCardCount?: number;
};

export type AssistantFeedbackRating = 'up' | 'down';
export type AssistantFeedbackReason = 'wrong' | 'not_helpful' | 'too_long' | 'wrong_cards' | 'other';

export type AssistantFeedback = {
  rating: AssistantFeedbackRating;
  reason: AssistantFeedbackReason | null;
  note: string | null;
  updatedAt: string | null;
};

/** `rating: null` clears the feedback. */
export type AssistantFeedbackInput = {
  rating: AssistantFeedbackRating | null;
  reason?: AssistantFeedbackReason | null;
  /** ≤500 chars. */
  note?: string | null;
};

export type AssistantChartRange = '30d' | '90d' | '1y';

/** One printing's daily USD price series, as of the turn that drew it. */
export type AssistantPriceChart = {
  cardId: string;
  name: string;
  variant: string | null;
  /** Raw condition; null for a graded series. */
  condition: AssistantConditionCode | null;
  grader: string | null;
  grade: string | null;
  range: AssistantChartRange;
  /** Oldest first; `date` is "YYYY-MM-DD". USD only. */
  points: { date: string; usd: number }[];
  source: 'tcgplayer' | 'scrydex' | null;
};

export type AssistantSendPayload = {
  /** null starts a new thread. */
  threadId: string | null;
  /** Idempotency key: a retry MUST reuse it (same id → same answer, no double charge). */
  clientMessageId: string;
  text: string;
  context?: AssistantContext | null;
  /**
   * Who wrote `text`: `typed` = the user, `app_prompt` = the app (a starter or
   * follow-up chip, the card page's grading button). Analytics only; older
   * servers ignore it.
   */
  origin?: AssistantMessageOrigin;
};

export type AssistantMessageOrigin = 'typed' | 'app_prompt';

export type AssistantSendResult = {
  threadId: string;
  userMessage: AssistantMessage;
  message: AssistantMessage;
  usage: AssistantUsage;
};

export type AssistantErrorCode =
  | 'invalid_request'
  | 'unauthenticated'
  | 'daily_limit'
  | 'assistant_disabled'
  | 'assistant_busy'
  | 'assistant_failed'
  /** Undo refusals (409): not a server-made add / past 24h / holding already gone. */
  | 'not_undoable'
  | 'undo_expired'
  | 'cannot_undo'
  | 'not_found'
  | 'network'
  | 'unknown';

/*
  Market Analytics tab (docs/market-analytics-2026-11-23.md). All prices USD.
  `windowLabel` is the honest name of the window ("past 30 days", or
  "recently" when stored history doesn't cover it): never show how much
  history exists. No field predicts or recommends a buy.
*/
export type MarketWindow = '7d' | '30d' | '90d' | '1y';

export const MARKET_WINDOWS: readonly MarketWindow[] = ['7d', '30d', '90d', '1y'];

export type MarketCardTile = {
  cardId: string;
  name: string;
  setName: string | null;
  number: string | null;
  imageUrl: string | null;
  game: CardGame;
  /** Printing (e.g. "Holofoil") when the price is printing-specific. */
  variant?: string | null;
};

export type MarketSetTile = {
  setId: string;
  name: string;
  logoUrl: string | null;
  game: CardGame;
};

export type MarketPoint = {
  date: string;
  value: number;
};

export type MarketBreadth = {
  up: number;
  down: number;
  flat: number;
  /** null when no card qualified. */
  upPct: number | null;
};

/**
 * The per-game Market Index (backend/market_index.py): equal-weighted top-100
 * English raw singles, basket fixed per calendar month, chain-linked, base 100.
 * `value` and points are index levels, not dollars.
 */
export type MarketIndex = {
  /** "Pokémon Market Index". */
  name: string;
  points: MarketPoint[];
  value: number;
  /** Last vs first point of the window. */
  changePct: number | null;
  rangeLow: number;
  rangeHigh: number;
  basketSize: number;
  /** ISO date the current basket was picked. */
  rebalancedOn: string | null;
};

export type MarketPulse = {
  /** Legacy dollar basket's change over the window; null when the game has no data. */
  changePct: number | null;
  indexValueUsd: number | null;
  breadth: MarketBreadth;
  sparkline: MarketPoint[];
  /** Null from older backends or before the index has history. */
  index: MarketIndex | null;
};

export type MarketYou = {
  /** Market move of the cards you hold (buys/sells excluded); null without history. */
  changePct: number | null;
  valueUsd: number;
  marketChangePct: number | null;
  beatsMarket: boolean | null;
};

export type MarketHeatmapTile = MarketSetTile & {
  totalValueUsd: number;
  changePct: number | null;
  cardCount: number;
};

export type MarketPricePositionRange = {
  lowUsd: number;
  highUsd: number;
  /** 0 = at the range low, 100 = at the range high. */
  percentile: number;
};

export type MarketBargain = MarketCardTile & {
  priceUsd: number;
  changePct: number | null;
  position: MarketPricePositionRange;
};

export type MarketBreakout = MarketCardTile & {
  priceUsd: number;
  changePct: number | null;
  previousHighUsd: number | null;
  sparkline: MarketPoint[];
};

/**
 * A set's full-set value and its move over the window (same basket as
 * /performance). Values are null when the server didn't send them (older
 * backends) or had no comparable start; `spark` is [] then.
 */
export type MarketSetStats = {
  fullSetValueUsd: number | null;
  fullSetChangeUsd: number | null;
  fullSetChangePct: number | null;
  /** Full-set value over the window, oldest first (≤ 30 points). */
  spark: number[];
};

/** Ranked by `changePct`, the typical (median) card's move. */
export type MarketSetMove = MarketSetTile & Partial<MarketSetStats> & {
  changePct: number;
};

/**
 * GET /api/v1/market/sets/search: a set named like the text, with its stats
 * over the window. Stats are null (spark []) when the set has no priced basket.
 */
export type MarketSetSearchHit = MarketSetTile & MarketSetStats & {
  releaseDate: string | null;
  cardCount: number | null;
  typicalChangePct: number | null;
};

export type MarketSetSearchQuery = {
  query: string;
  window: MarketWindow;
  /** The tab's game: its sets come first. */
  game: CardGame;
};

export type MarketSetSearchResult = {
  window: MarketWindow;
  /** ≤ 20, the asked game first. */
  sets: MarketSetSearchHit[];
};

export type MarketGradingPick = MarketCardTile & {
  rawUsd: number;
  psa10Usd: number;
  feeUsd: number;
  netGainUsd: number;
  owned: boolean;
};

/** One card's move over the window (cardsRising / cardsFalling). */
export type MarketCardMove = MarketCardTile & {
  priceUsd: number;
  thenPriceUsd: number;
  changePct: number;
  changeUsd: number;
};

/** One of the caller's holdings that moved; `changeUsd` is the whole holding (x quantity). */
export type MarketYourMover = MarketCardTile & {
  quantity: number;
  priceUsd: number | null;
  changeUsd: number;
  changePct: number | null;
};

export type MarketYourMovers = {
  gainers: MarketYourMover[];
  losers: MarketYourMover[];
};

export type MarketAnalytics = {
  game: CardGame;
  window: MarketWindow;
  windowLabel: string;
  asOf: string | null;
  pulse: MarketPulse;
  /** Null for guests and empty collections. */
  you: MarketYou | null;
  heatmap: MarketHeatmapTile[];
  bargains: MarketBargain[];
  breakingOut: MarketBreakout[];
  setsRising: MarketSetMove[];
  setsFalling: MarketSetMove[];
  /** Biggest single-card moves (up to 20 each); [] from older backends. */
  cardsRising: MarketCardMove[];
  cardsFalling: MarketCardMove[];
  /** The caller's biggest moves in this game; null for guests, older backends, or nothing moved. */
  yourMovers: MarketYourMovers | null;
  grading: MarketGradingPick[];
};

export type MarketAnalyticsQuery = {
  game: CardGame;
  window: MarketWindow;
};

export type MarketHeatmapSetCard = MarketCardTile & {
  priceUsd: number;
  changePct: number | null;
};

export type MarketHeatmapSet = {
  setId: string;
  name: string;
  window: MarketWindow;
  windowLabel: string;
  cards: MarketHeatmapSetCard[];
};

export type MarketHeatmapSetQuery = {
  game: CardGame;
  setId: string;
  window: MarketWindow;
};

/*
  Set performance (GET /api/v1/market/sets/{setId}/performance). The chart is
  the full-set value; sets are RANKED by the typical (median) card's change.
*/
export type MarketSetPerformance = {
  setId: string;
  game: CardGame;
  name: string;
  logoUrl: string | null;
  window: MarketWindow;
  windowLabel: string;
  asOf: string | null;
  /** Sum of current raw NM prices, one per card; null when nothing is priced. */
  fullSetValueUsd: number | null;
  /** Null without a comparable start. */
  fullSetChangePct: number | null;
  /** Median per-card change; null when too few cards qualify. */
  typicalChangePct: number | null;
  pricedCardCount: number;
  cardCount: number;
  /** Full-set value, oldest first (`value` is USD). */
  series: MarketPoint[];
  risers: MarketCardMove[];
  fallers: MarketCardMove[];
};

export type MarketSetPerformanceQuery = {
  setId: string;
  window: MarketWindow;
  /** Sent when known; set ids are unique only within a game. */
  game?: CardGame | null;
};

/*
  Every card in a set (GET /api/v1/market/sets/{setId}/cards): the set page's
  full list, sorted and searched client-side. Prices are raw NM USD; a card
  without a price at both ends of the window has a null change.
*/
export type MarketSetCard = MarketCardTile & {
  rarity: string | null;
  priceUsd: number | null;
  thenPriceUsd: number | null;
  changePct: number | null;
  changeUsd: number | null;
};

export type MarketSetCards = {
  setId: string;
  game: CardGame;
  window: MarketWindow;
  asOf: string | null;
  cards: MarketSetCard[];
};

export type MarketSetCardsQuery = {
  setId: string;
  window: MarketWindow;
  game?: CardGame | null;
};

export type CardPricePosition = {
  currentUsd: number;
  lowUsd: number;
  highUsd: number;
  percentile: number;
  windowLabel: string;
};

export type CardPricePositionQuery = {
  cardId: string;
  variant?: string | null;
  condition?: string | null;
  grader?: string | null;
  grade?: string | null;
};

/*
  "Worth grading?" (GET /api/v1/cards/{id}/grading-analysis). USD only; no
  selling fees. Outcomes arrive best grade first.
*/
export type CardGradingVerdict = 'worth_it' | 'only_at_10' | 'not_worth_it';

export type CardGradingTier = {
  name: string;
  feeUsd: number;
  valueCapUsd: number | null;
  turnaroundText: string | null;
};

export type CardGradingOutcome = {
  grade: string;
  priceUsd: number;
  netUsd: number;
  gainVsRawUsd: number;
  worthIt: boolean;
};

export type CardGradingAnalysis = {
  cardId: string;
  grader: 'PSA';
  variant: string | null;
  currencyCode: 'USD';
  rawPriceUsd: number;
  tier: CardGradingTier;
  shippingUsd: number;
  totalCostUsd: number;
  outcomes: CardGradingOutcome[];
  breakEvenGrade: string | null;
  verdict: CardGradingVerdict;
  summary: string;
  summarySource: 'ai' | 'rules';
  pricesAsOf: string | null;
  feesAsOf: string | null;
  feesSourceUrl: string | null;
};

export type CardGradingAnalysisQuery = {
  cardId: string;
  variant?: string | null;
  grader: 'PSA';
};

/*
  Grading agent (docs/grading-agent-plan-2026-11-29.md). USD only. Facts come
  from the server's data; the app never computes a verdict.
*/
export type GradingAction = 'grade' | 'sell_raw' | 'hold' | 'skip';

export const GRADING_ACTIONS: readonly GradingAction[] = ['grade', 'sell_raw', 'hold', 'skip'];

/** v1.1: PSA-first by default; 'best' = best value across graders. */
export type GradingPrefer = 'psa' | 'best';

export type CardGradingPlanVerdict = {
  action: GradingAction;
  grader: string | null;
  tier: string | null;
  headline: string;
  reason: string;
  breakEvenGrade: string | null;
  source: 'ai' | 'rules';
  /** Facts the verdict used, when the server lists them. */
  facts: string[];
  /** PSA mode, but the card has no PSA prices: the verdict uses another grader. */
  fallbackFromPsa?: boolean;
};

/** Another grader that clearly beats the verdict's (PSA mode only). */
export type CardGradingPlanAlternative = {
  grader: string;
  tier: string;
  tierLabel: string;
  waitText: string | null;
  netUsd: number | null;
  extraNetUsd: number | null;
  fasterBusinessDays: number | null;
  kind: 'more' | 'faster' | 'both';
  /** Server-written hint ("CGC: +$180 more, back ~6 weeks sooner"); preferred over app text. */
  line?: string | null;
};

/** Net after fee + shipping + the raw value given up, at the best grader. */
export type CardGradingPlanOutcome = {
  grade: string;
  priceUsd: number;
  netUsd: number;
};

export type CardGradingPlanGrader = {
  grader: string;
  tier: string;
  tierLabel: string;
  feeUsd: number;
  waitText: string | null;
  netAt10Usd: number | null;
  netAt9Usd: number | null;
  best: boolean;
  shippingUsd?: number | null;
  breakEvenGrade?: string | null;
  /** Graded sales in 90 days for this grader. */
  sales90d?: number | null;
  /** Upper bound of the turnaround range. */
  waitBusinessDays?: number | null;
};

export type CardGradingPlanMarket = {
  trend90dPct: number | null;
  /** Highest grade first. */
  salesByGrade90d: { grade: string; count: number }[];
  /** Graded 10 price ÷ raw price. */
  gapRatio10: number | null;
  /** Whose graded sales these are. */
  grader?: string | null;
};

export type CardGradingPlan = {
  cardId: string;
  variant: string | null;
  rawPriceUsd: number;
  asOf: string | null;
  verdict: CardGradingPlanVerdict;
  /** Best grade first. */
  outcomes: CardGradingPlanOutcome[];
  graders: CardGradingPlanGrader[];
  market: CardGradingPlanMarket | null;
  checklist: string[];
  feesAsOf: string | null;
  pricesAsOf?: string | null;
  owned: boolean | null;
  /** Echo of the mode the server answered in (absent on older servers). */
  prefer?: GradingPrefer | null;
  alternative?: CardGradingPlanAlternative | null;
  /** Pro gate: `graders` was cut to the verdict's grader (Compare graders is Pro). */
  gradersLocked?: boolean;
  /** Pro gate: Best Value Grader was asked for but answered as PSA. */
  preferLocked?: boolean;
  /** Every PSA grade and the fees the app can switch between. Missing on older servers. */
  sheet?: GradingSheet | null;
};

export type GradingSheetGrade = {
  grade: string;
  /** null = no sales found. */
  priceUsd: number | null;
  /** The price rests on too few sales to lean on. */
  fewSales: boolean;
};

export type GradingSheetService = {
  id: string;
  name: string;
  feeUsd: number;
  /** The most a card may be worth in this service; null = no limit. */
  valueCapUsd: number | null;
  waitText: string;
};

/** The grader's return fee by package size, for a package insured up to `valueCapUsd`. */
export type GradingSheetReturnFee = {
  valueCapUsd: number | null;
  upTo4Usd: number | null;
  upTo9Usd: number | null;
  upTo19Usd: number | null;
  extraCardUsd: number | null;
};

export type GradingSheet = {
  grader: string;
  /** No firm answer: too few sales, or prices that look wrong. */
  unsure: boolean;
  /** Best grade first. */
  grades: GradingSheetGrade[];
  /** Cheapest first. */
  services: GradingSheetService[];
  shipping: { inboundUsd: number; returnFees: GradingSheetReturnFee[] };
};

export type CardGradingPlanQuery = {
  cardId: string;
  variant?: string | null;
  /** Omitted = the server default (PSA). */
  prefer?: GradingPrefer;
};

export type CollectionGradingPlanQuery = {
  prefer?: GradingPrefer;
};

export type CollectionGradingPlanRow = {
  cardId: string;
  variant: string | null;
  name: string;
  setName: string;
  number: string;
  imageUrl: string | null;
  rawPriceUsd: number | null;
  action: GradingAction;
  grader: string | null;
  tier: string | null;
  breakEvenGrade: string | null;
  netAt10Usd: number | null;
  netAt9Usd: number | null;
  reason: string;
  /** "CGC: +$180 more, back ~6 weeks sooner" (PSA mode, when the hint rule fires). */
  alternativeLine?: string | null;
  /** The grade 9 price rests on few sales, so `netAt9Usd` isn't exact. Missing = false. */
  nineIsThin?: boolean;
};

export type CollectionGradingPlanSummary = {
  gradeCount: number;
  sellRawCount: number;
  holdCount: number;
  skipCount: number;
  /** Σ GRADE rows' net at the hoped grade, minus one package's shipping per grader. */
  expectedProfitUsd: number | null;
  /** Set when every GRADE row uses one grader. */
  grader: string | null;
};

export type CollectionGradingPlan = {
  asOf: string | null;
  checkedCount: number;
  /** Raw cards left out because no grader prices them yet (e.g. most Gundam cards). */
  noGradingDataCount?: number;
  /** Describes the whole GRADE group (v1.1). */
  headline: string;
  groups: Record<GradingAction, CollectionGradingPlanRow[]>;
  prefer?: GradingPrefer | null;
  summary?: CollectionGradingPlanSummary | null;
  /** Pro gate: GRADE rows held back past the free ones (null/absent = the full plan). */
  locked?: CollectionGradingPlanLocked | null;
  /** Pro gate: Best Value Grader was asked for but answered as PSA. */
  preferLocked?: boolean;
  suggestedSubmission: {
    grader: string;
    tier: string;
    cardIds: string[];
    expectedProfitUsd: number | null;
    tierLabel?: string | null;
    waitText?: string | null;
    hopedGrade?: string | null;
  } | null;
};

export type CollectionGradingPlanLocked = {
  /** GRADE rows not shown. */
  count: number;
  /** What those rows would add, USD; null when the server didn't say. */
  expectedProfitUsd: number | null;
};

/** `queued`: waiting for the server's one grading runner (older servers never send it). */
export type CollectionGradingPlanJobStatus = 'queued' | 'running' | 'done' | 'failed';

/** POST /api/v1/collection/grading-plan/jobs and GET …/jobs/{jobId}: a background plan run. */
export type CollectionGradingPlanJob = {
  jobId: string;
  status: CollectionGradingPlanJobStatus;
  /** Cards checked so far, of `total` (the owner's raw singles, most valuable first). */
  checked: number;
  total: number;
  /** The partial plan while running, the final plan when done; null before the first chunk. */
  plan: CollectionGradingPlan | null;
  error?: string | null;
  /** 1-based place in line while `queued`; null otherwise. */
  queuePosition?: number | null;
  /** Pro gate (job start only): Best Value Grader was asked for but the job runs as PSA. */
  preferLocked?: boolean;
  /**
   * Daily cap (job start only): today's plan run was already used, so this is the
   * last plan from earlier today. `message` is the server's copy.
   */
  dailyLimit?: { message: string | null; resetsAt: string | null } | null;
};

/*
  Cards to check (docs/grading-gems-plan-2026-12-29.md §10). USD only. The server
  never says anything about an unchecked card beyond its raw price; totals are
  collection-wide.
*/
export type GradingCandidatesHeadlineKind = 'money' | 'single' | 'scan_more' | 'caught_up';

export type GradingCandidatesHeadline = {
  /** `money` always carries a positive `totalUpToUsd`. */
  kind: GradingCandidatesHeadlineKind;
  count: number;
  /** Whole dollars, "up to". Null = show the count wording, never a number. */
  totalUpToUsd: number | null;
  bestBetCount: number | null;
  /** Null when the server didn't say. */
  foundUsd: number | null;
  bestBetsFound: number;
  /** Null when the server didn't say. */
  avoidedUsd: number | null;
  leftToCheck: number;
};

export type GradingCheckResult = 'grade' | 'only_at_top' | 'keep_raw' | 'could_be';
export type GradingCheckSelfCondition = 'perfect' | 'flaws';

export type GradingCheckAnswer = {
  result: GradingCheckResult;
  /** Always null for `could_be`. */
  netUsd: number | null;
  avoidedUsd: number | null;
};

/** One (card, printing) the owner holds raw. */
export type GradingCandidateRef = {
  cardId: string;
  variant: string | null;
};

export type GradingCandidate = GradingCandidateRef & {
  name: string;
  setName: string;
  number: string;
  imageUrl: string | null;
  rawPriceUsd: number | null;
  quantity: number;
  /** Null until this card has been checked. */
  answer: GradingCheckAnswer | null;
};

/** This month's free checks. `limit` null = no limit applies (Pro, or the paywall is off). */
export type GradingChecks = {
  used: number;
  limit: number | null;
};

/** The pinned card: the full row on current servers, only the id + printing on older ones. */
export type GradingTryFirst = GradingCandidateRef & Partial<Omit<GradingCandidate, keyof GradingCandidateRef>>;

export type GradingCandidates = {
  headline: GradingCandidatesHeadline;
  /** Pin this one; it also stays in its normal place in `candidates`. */
  tryFirst: GradingTryFirst | null;
  /** This page, raw price high to low. */
  candidates: GradingCandidate[];
  /** All pages. */
  total: number;
  checks: GradingChecks;
  /** The server is still working some cards out; reload later for more. */
  pending: boolean;
  /** Null on older servers and when it can't be worked out. Only the first page carries it. */
  collection: GradingCollection | null;
};

/** One owned card in the "whole collection" answer. Prices are for one copy. */
export type GradingCollectionCard = GradingCandidateRef & {
  name: string;
  setName: string;
  number: string;
  imageUrl: string | null;
  rawPriceUsd: number;
  nineUsd: number;
  quantity: number;
};

/** Which cards are which. Lists can be capped; the counts in `GradingCollection` are not. */
export type GradingCollectionPlan = {
  /** Worth grading at a PSA 9. */
  worth: GradingCollectionCard[];
  /** Only pay off at a PSA 10. */
  tenOnly: GradingCollectionCard[];
  notWorth: GradingCollectionCard[];
  /** The rest is about the `worth` cards only, as one PSA package. */
  todayUsd: number;
  sellForUsd: number;
  feesUsd: number;
  shippingUsd: number;
  keepUsd: number;
};

/** Sell everything, grade everything, or grade only the cards worth it. Counts are copies. */
export type GradingCollection = {
  cardCount: number;
  /** Copies without dependable prices; in no dollar figure. */
  leftOutCount: number;
  worthCount: number;
  tenOnlyCount: number;
  notWorthCount: number;
  sellAllUsd: number;
  /** Can be negative. */
  gradeAllUsd: number;
  bestUsd: number;
  /** Null for free people: the server doesn't say which cards. */
  plan: GradingCollectionPlan | null;
};

export type GradingCandidatesQuery = {
  limit?: number;
  offset?: number;
};

export type GradingCheckAnswerRequest = GradingCandidateRef & {
  /** Null when the question wasn't asked (a 400 if the server needed it). */
  selfCondition: GradingCheckSelfCondition | null;
};

export type GradingCheckAnswerResponse = {
  answer: GradingCheckAnswer;
  checks: GradingChecks;
};

/*
  Natural-language search (POST /api/v1/assistant/search). `search` = the
  server turned the text into a filter and ran it; `question` = advice the chat
  should answer; `plain` = use the normal catalog search.
*/
export type SmartSearchIntent = 'search' | 'question' | 'plain';
export type SmartSearchOwned = 'any' | 'owned' | 'not_owned';
/**
 * Over `window`: `change_desc` = gainers, `change_asc` = losers,
 * `change_movers` = every card with a move, biggest gain first, biggest loss last.
 */
export type SmartSearchSort =
  | 'relevance'
  | 'price_asc'
  | 'price_desc'
  | 'newest'
  | 'change_desc'
  | 'change_asc'
  | 'change_movers';

/** The sorts that rank by % change (rows carry `trend`). */
export type SmartSearchChangeSort = 'change_desc' | 'change_asc' | 'change_movers';

/** Opaque to the app except for chip removal: sent back as-is to page or re-run without the model. */
export type SmartSearchInterpretation = {
  filter: Record<string, unknown>;
  owned: SmartSearchOwned;
  sort: SmartSearchSort;
  /** Change sorts only; the server defaults to 30d. */
  window?: MarketWindow;
  /** "Top N" (1..100): the app stops paging at N. */
  count?: number;
};

/** One removable filter chip; `field` is the filter key (or `owned` / `sort`). */
export type SmartSearchChip = {
  id: string;
  label: string;
  field: string;
};

export type SmartSearchRequest = {
  game: CardGame | 'all';
  limit?: number;
  cursor?: string | null;
} & ({ query: string; interpretation?: undefined } | { interpretation: SmartSearchInterpretation; query?: undefined });

export type SmartSearchResult = {
  intent: SmartSearchIntent;
  interpretation: SmartSearchInterpretation | null;
  chips: SmartSearchChip[];
  results: CatalogSearchResult[];
  nextCursor: string | null;
  /**
   * Set when the server found nothing for the filter as read and loosened it
   * ("No Pikachu over $10,000, showing the closest matches."). Null otherwise.
   */
  relaxedMessage?: string | null;
};

/*
  Ekalight Pro (docs/ekalight-pro-revenuecat-plan-2026-11-29.md).
  GET /api/v1/me/entitlements. `paywallEnabled` false = today's behaviour for
  everyone (no limits, no paywall). Guests get pro false + the flag.
*/
export type ProEntitlementSource = 'revenuecat' | 'grant';

export type ProEntitlementLimits = {
  chatPerDay: number | null;
  priceAlertCards: number | null;
  gradingPlanFreeRows: number | null;
  /** Absent on servers before 2026-12-26. */
  gradingChecksPerMonth?: number | null;
  photosPerDay?: number | null;
  binderScansPerMonth?: number | null;
};

export type ProEntitlementUsage = {
  chatToday: number | null;
  priceAlertCards: number | null;
  gradingChecksThisMonth?: number | null;
  photosToday?: number | null;
  binderScansThisMonth?: number | null;
};

export type ProEntitlements = {
  pro: boolean;
  source: ProEntitlementSource | null;
  expiresAt: string | null;
  paywallEnabled: boolean;
  limits: ProEntitlementLimits;
  usage: ProEntitlementUsage;
};
