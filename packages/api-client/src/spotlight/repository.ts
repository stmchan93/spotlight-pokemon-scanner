import {
  appendMockBuy,
  buildMockRecentTrade,
  buildMockDashboard,
  getMockCardDetail,
  seedMockCardDetails,
  seedMockCardTransactions,
  seedMockCatalogResults,
  seedMockInventoryEntries,
  seedMockSealedCatalogResults,
  seedMockRecentSales,
  seedMockScannerCandidates,
  updateInventoryForSale,
} from './mock-data';
import {
  MOCK_ASSISTANT_DAILY_LIMIT,
  buildMockAssistantReply,
  mockAssistantUsage,
  MOCK_ASSISTANT_SLAB_THREAD_ID,
  seedMockAssistantSlabThread,
  seedMockAssistantThread,
} from './assistant-mock-data';
import {
  AssistantRequestError,
  assistantErrorFromResponse,
  buildAssistantFeedbackBody,
  buildAssistantSendBody,
  parseAssistantAction,
  parseAssistantFeedback,
  parseAssistantMessages,
  parseAssistantSendResult,
  parseAssistantThreadsPage,
  parseAssistantUsage,
} from './assistant-wire';
import {
  mockCalendarFeed,
  mockHotCards,
  mockMetaExposure,
  mockMetaGroupDetail,
  mockMetaPulse,
  mockNewsFeed,
  mockSetSpotlight,
} from './meta-feed-mock-data';
import {
  mockCardPricePosition,
  mockMarketAnalytics,
  mockMarketHeatmapSet,
  mockMarketSetCards,
  mockMarketSetPerformance,
  mockMarketSetSearchHit,
} from './market-analytics-mock-data';
import {
  parseCardPricePositionPayload,
  parseMarketAnalyticsPayload,
  parseMarketHeatmapSetPayload,
  parseMarketSetCardsPayload,
  parseMarketSetPerformancePayload,
  parseMarketSetSearchPayload,
} from './market-analytics-wire';
import { mockTrendingCardsPayload, normalizeTrendingCardsParams, parseTrendingCardsPayload } from './trending-cards-wire';
import {
  disabledForYouPayload,
  mockForYouPayload,
  normalizeForYouParams,
  parseForYouPayload,
  type ForYouParams,
  type ForYouPayload,
} from './for-you-wire';
import {
  mockCardGradingAnalysis,
  mockCardGradingAnalysisOnlyAt10,
} from './grading-analysis-mock-data';
import { parseCardGradingAnalysisPayload } from './grading-analysis-wire';
import {
  mockCardGradingPlanAlternative,
  mockCardGradingPlanAlternativeBest,
  mockCardGradingPlanGrade,
  mockCardGradingPlanSellRaw,
  mockCollectionGradingPlan,
  mockCollectionGradingPlanBestValue,
} from './grading-plan-mock-data';
import {
  parseCardGradingPlanPayload,
  parseCollectionGradingPlanJobPayload,
  parseCollectionGradingPlanPayload,
} from './grading-plan-wire';
import {
  buildMockGradingCandidates,
  mockCardGradingPlanForCandidate,
  mockGradingAnswer,
  mockGradingCandidatesFixtures,
  type MockGradingCandidatesFixture,
  type MockGradingCandidatesFixtureName,
} from './grading-candidates-mock-data';
import {
  gradingCandidateKey,
  parseGradingCandidatesPayload,
  parseGradingCheckAnswerPayload,
} from './grading-candidates-wire';
import {
  mockSpotlightEventMap,
  mockSpotlightEventsFeed,
  parseSpotlightEventMap,
  parseSpotlightEventsPayload,
  type SpotlightEventMap,
  type SpotlightEventsFeed,
} from './spotlight-events';
import {
  parseCalendarPayload,
  parseHotCardsPayload,
  parseMetaExposurePayload,
  parseMetaGroupDetailPayload,
  parseMetaTrendSearchPayload,
  parseMetaPulsePayload,
  parseNewsFeedPayload,
  parseSetSpotlightPayload,
} from './meta-feed-wire';
import { DEFAULT_PRO_ENTITLEMENTS, parseProEntitlementsPayload } from './entitlements-wire';
import { parseSimilarCardsPayload } from './similar-cards-wire';
import {
  buildSmartSearchBody,
  isChangeSort,
  parseSearchResultTrend,
  parseSmartSearchResponse,
} from './smart-search-wire';
import { parseWatchlistSuggestionsPayload } from './watchlist-suggestions-wire';
import {
  ALL_COLLECTIONS_ID,
  CARD_GAMES,
  DEFAULT_CARD_GAME,
  gameForCardId,
  labelingSessionAngleLabels,
  marketplaceKeywordForGame,
  RARITY_BUCKET_VALUES,
} from './types';
import type {
  PriceWithheldStatus,
  ProEntitlements,
  AccessRedeemResult,
  AccessStatus,
  AccessWaitlistResult,
  AccessWhitelist,
  AccountDeleteResponsePayload,
  AddToCollectionOptions,
  CardShowModeResult,
  CardFavoriteEntry,
  CardFavoriteRecord,
  WatchTarget,
  WatchTargetState,
  WatchTargetSuggestion,
  CardLikeRecord,
  CardFavoritesQuery,
  CardDetailLoadOptions,
  CardDetailQuery,
  CardDetailGradedReference,
  CardDetailRecord,
  CardFavoriteContext,
  CardFavoriteTarget,
  CardFavoriteTargetResult,
  CardWatchOptions,
  DealLiquidityTier,
  CardCatalogSource,
  CardGame,
  TcgPlayerVariantMarketplace,
  CardEbayListingRecord,
  CardEbayListingsRecord,
  CardConditionHistory,
  CardConditionHistoryLane,
  CardConditionHistoryPoint,
  CardConditionHistoryQuery,
  CardConditionHistorySeries,
  CardConditionHistorySource,
  CardMarketInsight,
  CardPriceInsight,
  CardPriceInsightFactKind,
  CardPriceTrendList,
  CardPriceTrendMode,
  CardPriceTrendRow,
  CardPriceTrendsQuery,
  CardRecentSaleRecord,
  CardRecentSalesQuery,
  CardRecentSalesAverage,
  CardRecentSalesRecord,
  CardText,
  CardTextAbility,
  CardTextAttack,
  CardTextTypeValue,
  CardTransactionRecord,
  CatalogConditionMode,
  CatalogGradeFilter,
  CatalogRawCondition,
  CatalogSearchDisplayPrice,
  CatalogSearchLanguage,
  CatalogSearchResult,
  CatalogSearchTrend,
  CatalogSearchSort,
  CreateCardTransactionPayload,
  DealAlert,
  DealAlertKind,
  DealAlertsPage,
  DealBaselineSource,
  ExpansionRecord,
  SetProgress,
  InventoryEntryBulkCreateResponsePayload,
  InventoryEntryBulkCreateResultEntry,
  InventoryEntryCreateRequestPayload,
  InventoryEntryCreateResponsePayload,
  InventoryCardEntry,
  InventoryEntriesQuery,
  Collection,
  CollectionsSnapshot,
  InsightGrowthCard,
  LabelingSessionArtifactRecord,
  LabelingSessionArtifactUploadPayload,
  LabelingSessionCreatePayload,
  LabelingSessionRecord,
  MarketHistoryOption,
  NormalizedBox,
  NormalizedPoint,
  NotificationPrefs,
  NotificationPrefsResult,
  AiSettings,
  AiSettingsResult,
  AlertPreferences,
  AlertPreferencesPatch,
  AlertPreferencesResult,
  PushTokenRegistration,
  PortfolioEntryBulkDeleteRequestPayload,
  PortfolioEntryBulkDeleteResponsePayload,
  PortfolioEntryDeleteRequestPayload,
  MovePortfolioEntryRequestPayload,
  MovePortfolioEntryResponsePayload,
  PortfolioEntryDeleteResponsePayload,
  PortfolioEntryReplaceRequestPayload,
  PortfolioEntryReplaceResponsePayload,
  SetPortfolioEntryQuantityRequestPayload,
  SetPortfolioEntryQuantityResponsePayload,
  UpdateDeckEntryCostBasisRequestPayload,
  UpdateDeckEntryCostBasisResponsePayload,
  PortfolioBuyRequestPayload,
  PortfolioBuyResponsePayload,
  PortfolioChartPoint,
  PortfolioRangeSummary,
  PortfolioDashboard,
  PortfolioInsights,
  PortfolioPerformance,
  TopMovers,
  TopMoversGame,
  TopMoverItem,
  TrendingCardsParams,
  TrendingCardsPayload,
  CardPricePosition,
  CardPricePositionQuery,
  CardGradingAnalysis,
  CardGradingAnalysisQuery,
  CardGradingPlan,
  CardGradingPlanQuery,
  GradingCandidateRef,
  GradingCandidates,
  GradingCandidatesQuery,
  GradingCheckAnswer,
  GradingCheckAnswerRequest,
  GradingCheckAnswerResponse,
  GradingChecks,
  CollectionGradingPlan,
  CollectionGradingPlanJob,
  CollectionGradingPlanQuery,
  MarketAnalytics,
  MarketAnalyticsQuery,
  MarketHeatmapSet,
  MarketHeatmapSetQuery,
  MarketSetCards,
  MarketSetCardsQuery,
  MarketSetPerformance,
  MarketSetPerformanceQuery,
  MarketSetSearchQuery,
  MarketSetSearchResult,
  HotCards,
  HotCardsQuery,
  TrendingSearch,
  MetaPulse,
  MetaPulseQuery,
  MetaGroupDetail,
  MetaGroupDetailQuery,
  MetaTrendSearch,
  MetaTrendSearchQuery,
  MetaExposure,
  MetaExposureQuery,
  CalendarFeed,
  CalendarQuery,
  NewsFeed,
  NewsFeedQuery,
  SetSpotlight,
  SetSpotlightQuery,
  SimilarCard,
  SimilarCards,
  WatchlistSuggestion,
  PortfolioPerformanceRow,
  TransactionInsights,
  PortfolioSaleRequestPayload,
  PortfolioSaleResponsePayload,
  ProfileAvatarUploadResult,
  ProductKind,
  ProfileCoverUploadResult,
  PostMediaUploadResult,
  ProfileDeckEntriesQuery,
  ProfilePortfolioSummary,
  ProfileTopHoldings,
  RawEbayBuyingOption,
  RawEbayListingCandidate,
  RawEbayListingsQuery,
  RawEbayListingsResponse,
  RawEbayVerificationTier,
  RawPricingMatrix,
  RawPricingMatrixConditionRow,
  RarityBucket,
  RecentSaleRecord,
  SaleLifecycleResponsePayload,
  SaleStatus,
  VendorWalletHandles,
  VendorWalletHandlesUpdate,
  ScannerArtifactUploadResult,
  ScannerCapturePayload,
  ScannerCardLanguage,
  ScannerImagePayload,
  ScanFeedbackPayload,
  BinderPagePrepareOptions,
  BinderPagePrepareResult,
  PhotoCardBox,
  ScannerMatchBatchItemResult,
  ScannerMatchBatchOptions,
  ScannerMatchBatchResult,
  ScannerMatchOptions,
  ScannerBatchPageImage,
  ScannerMatchConfidence,
  ScannerMatchResult,
  ScannerMode,
  ScannerTargetLanguageMismatch,
  ScanMatchedVariant,
  CardPrintingImage,
  PrintingImageFields,
  SlabContext,
  SpotlightRepositoryLoadResult,
  WhosThatPokemonMatch,
  WhosThatPokemonPayload,
  WhosThatPokemonResult,
  WhosThatShareCardPayload,
  WhosThatShareCardResult,
  AssistantFeedback,
  AssistantFeedbackInput,
  AssistantMessage,
  AssistantProposedAction,
  AssistantSendPayload,
  AssistantSendResult,
  AssistantThreadSummary,
  AssistantThreadsPage,
  AssistantUsage,
  SmartSearchRequest,
  SmartSearchResult,
} from './types';

/** Catalog search load result augmented with the pagination `hasMore` flag. */
export type CatalogSearchLoadResult = SpotlightRepositoryLoadResult<CatalogSearchResult[]> & {
  hasMore: boolean;
  /** Every match across pages, when the server counts it (sealed search). */
  total?: number;
  /** The server's price index is still building: filtered results are not ready yet. */
  priceIndexPending?: boolean;
};

/** One page of catalog search results (for infinite scroll). */
export type CatalogSearchPage = {
  cards: CatalogSearchResult[];
  hasMore: boolean;
  /** Every match across pages (sealed search: the SEALED count). Absent on older backends. */
  total?: number;
  /**
   * True while the server builds its first price index: a filtered search
   * comes back empty and should be retried, not read as "no results".
   */
  priceIndexPending?: boolean;
};

/** Optional server-side filters for catalog search. */
export type CatalogSearchOptions = {
  /** Rarity bucket filter — sent as the `rarityBucket` query-string param. */
  rarityBucket?: RarityBucket;
  /**
   * Which game's catalog to search. Omitted means Pokémon, because that is what
   * the backend's boundary already infers from an absent `game` — so a caller
   * that predates multi-game keeps its exact results.
   *
   * `'all'` searches EVERY game and interleaves them, and is what a TYPED query
   * should send: a person typing a card's name is naming the card, not the lane
   * their camera is in. Scoping typed queries to the scanner's lane is what
   * made "Darkrai" return nothing while the lane sat on One Piece, with nothing
   * on screen saying a filter was applied at all.
   *
   * Naming one game still scopes the query — the browse grid wants that, since
   * picking a set by game is the whole point there.
   */
  game?: CardGame | 'all';
  /**
   * `'sealed'` searches sealed product (booster boxes, ETBs, tins…) instead of
   * cards — sent as `kind=sealed`. Omitted or `'cards'` sends nothing.
   */
  kind?: 'cards' | 'sealed';
  /** Several games at once (`games=a,b`); `game` stays the single-game scope. */
  games?: readonly CardGame[];
  /** `relevance` (or absent) sends nothing. Price sorts order by `displayPrice`. */
  sort?: CatalogSearchSort;
  /** USD bounds on `displayPrice`, inclusive. */
  priceMin?: number | null;
  priceMax?: number | null;
  /** `all` (or absent) sends nothing. Cards only; sealed search ignores it. */
  condition?: CatalogConditionMode;
  /** Raw conditions (`conditions=NM,LP`), with `condition: 'ungraded'`. */
  conditions?: readonly CatalogRawCondition[];
  /** Grader + grade pairs (`grades=PSA:10,CGC:9.5,PSA:7-`), with `condition: 'graded'`. */
  grades?: readonly CatalogGradeFilter[];
  /** Card language (`language=en|ja`); absent = every language. Cards only; sealed search ignores it. */
  language?: CatalogSearchLanguage | null;
};

/**
 * Mirrors the server's filtered-search rule: games, a non-relevance sort, a
 * price bound or (cards only) a condition or language makes an empty query a valid browse.
 */
export function isFilteredCatalogSearch(options?: CatalogSearchOptions): boolean {
  if (!options) {
    return false;
  }
  const hasPrice = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;
  return (options.games?.length ?? 0) > 0
    || (options.sort != null && options.sort !== 'relevance')
    || hasPrice(options.priceMin)
    || hasPrice(options.priceMax)
    || (options.kind !== 'sealed' && options.condition != null && options.condition !== 'all')
    || (options.kind !== 'sealed' && options.language != null);
}

/**
 * The `/api/v1/cards/search` query string for one page. Absent filters send
 * nothing, so a search with none is byte-identical to the pre-filter request.
 */
export function buildCatalogSearchQueryParams(
  query: string,
  limit: number,
  offset: number,
  options?: CatalogSearchOptions,
): URLSearchParams {
  const normalized = query.trim();
  const sealed = options?.kind === 'sealed';
  const params = new URLSearchParams({
    limit: String(Math.max(1, Math.min(limit, 100))),
    offset: String(Math.max(0, offset)),
  });
  if (normalized.length > 0) {
    params.set('q', normalized);
  }
  if (options?.rarityBucket) {
    params.set('rarityBucket', options.rarityBucket);
  }
  // Only sent when the caller named a game. Omitting it entirely (rather than
  // sending 'pokemon') keeps the request byte-identical for pre-multi-game
  // callers, so nothing about the Pokémon lane changes.
  if (options?.game) {
    params.set('game', options.game);
  }
  if (options?.games && options.games.length > 0) {
    params.set('games', options.games.join(','));
  }
  if (sealed) {
    params.set('kind', 'sealed');
  }
  if (options?.sort && options.sort !== 'relevance') {
    params.set('sort', options.sort);
  }
  // The server 400s a negative, non-numeric or inverted range, so only a valid one is sent.
  const validPrice = (value: number | null | undefined): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;
  let priceMin = validPrice(options?.priceMin) ? options.priceMin : null;
  let priceMax = validPrice(options?.priceMax) ? options.priceMax : null;
  if (priceMin != null && priceMax != null && priceMin > priceMax) {
    [priceMin, priceMax] = [priceMax, priceMin];
  }
  if (priceMin != null) {
    params.set('priceMin', String(priceMin));
  }
  if (priceMax != null) {
    params.set('priceMax', String(priceMax));
  }
  // Sealed product has no condition, grade or language: the server supports price + sort only.
  if (!sealed) {
    if (options?.condition && options.condition !== 'all') {
      params.set('condition', options.condition);
    }
    if (options?.conditions && options.conditions.length > 0) {
      params.set('conditions', options.conditions.join(','));
    }
    if (options?.grades && options.grades.length > 0) {
      params.set('grades', options.grades.map(({ grader, grade }) => `${grader}:${grade}`).join(','));
    }
    if (options?.language) {
      params.set('language', options.language);
    }
  }
  return params;
}

/** A search result's `displayPrice`, or null when absent or malformed. USD only. */
export function normalizeCatalogSearchDisplayPrice(value: unknown): CatalogSearchDisplayPrice | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const amountUsd = normalizeNumber(record.amountUsd);
  const label = normalizeString(record.label);
  if (amountUsd == null || amountUsd < 0 || !label) {
    return null;
  }
  const grader = normalizeString(record.grader);
  const kind = record.kind === 'graded' || record.kind === 'raw' ? record.kind : grader ? 'graded' : 'raw';
  return {
    amountUsd,
    condition: normalizeString(record.condition),
    grade: normalizeString(record.grade) ?? (typeof record.grade === 'number' ? String(record.grade) : null),
    grader,
    kind,
    label,
  };
}

export interface SpotlightRepository {
  /** The owner's collections plus the "All Collections" totals. */
  listCollections(): Promise<CollectionsSnapshot>;
  /** Create a named collection. Returns it, empty. */
  createCollection(name: string): Promise<Collection>;
  /** Rename a collection and/or toggle whether it counts toward totals. */
  updateCollection(input: { collectionID: string; name?: string; hidden?: boolean }): Promise<void>;
  /** Delete a collection AND the holdings inside it. Returns how many went. */
  deleteCollection(collectionID: string): Promise<{ deletedEntryCount: number }>;
  loadPortfolioDashboard(options?: {
    range?: keyof PortfolioDashboard['ranges'];
    collectionID?: string | null;
  }): Promise<SpotlightRepositoryLoadResult<PortfolioDashboard>>;
  getPortfolioDashboard(): Promise<PortfolioDashboard>;
  getPortfolioRange(
    range: keyof PortfolioDashboard['ranges'],
    /** `signal` aborts the read (range/collection switched away, screen unmounted). */
    options?: { collectionID?: string | null; signal?: AbortSignal },
  ): Promise<PortfolioDashboard['ranges'][keyof PortfolioDashboard['ranges']]>;
  getPortfolioPerformance(): Promise<PortfolioPerformance>;
  loadInventoryEntries(query?: InventoryEntriesQuery): Promise<SpotlightRepositoryLoadResult<InventoryCardEntry[]>>;
  getInventoryEntries(query?: InventoryEntriesQuery): Promise<InventoryCardEntry[]>;
  /**
   * Another user's public holdings, for the public profile screen. Read-only and
   * scoped by an EXPLICIT `userID` at the call site — this never resolves the
   * owner from the caller's own session, and there is no matching write route.
   */
  getProfileDeckEntries(
    userID: string,
    query?: ProfileDeckEntriesQuery,
  ): Promise<InventoryCardEntry[]>;
  /**
   * Another user's public WISHLIST, for the public profile's Wishlist tab. Same
   * shape and the same explicit-`userID` contract as
   * {@link getProfileDeckEntries} — the backend serves it from the same read,
   * filtered to the owner's favorited cards.
   */
  getProfileWishlistEntries(
    userID: string,
    query?: ProfileDeckEntriesQuery,
  ): Promise<InventoryCardEntry[]>;
  /**
   * Another user's public portfolio headline (total value + card count). The
   * owner-only dashboard (chart/history/insights) stays off the public path.
   */
  getProfilePortfolioSummary(userID: string): Promise<ProfilePortfolioSummary>;
  /**
   * Several collectors' most valuable public holdings in ONE request (Search's
   * PEOPLE cards). Up to 20 ids; `limit` per collector (backend max 12). Same
   * explicit-owner, read-only contract as {@link getProfileDeckEntries}.
   */
  getProfilesTopHoldings(
    userIDs: readonly string[],
    options?: { limit?: number },
  ): Promise<ProfileTopHoldings[]>;
  /**
   * Upload the caller's own profile avatar (a resized JPEG) to the backend,
   * which stores it in the public avatar bucket and returns the public URL. The
   * object is owner-scoped by the authenticated identity, never by a
   * client-supplied id, so it can only ever replace the caller's own avatar.
   */
  uploadProfileAvatar(jpegBytes: ArrayBuffer | Uint8Array): Promise<ProfileAvatarUploadResult>;
  /**
   * Upload the caller's own profile COVER banner (a resized wide JPEG). Same
   * owner-scoping guarantee as `uploadProfileAvatar` — the object path comes
   * from the authenticated identity, so it can only replace the caller's own
   * cover — but a separate object, so changing one never clobbers the other.
   */
  uploadProfileCover(jpegBytes: ArrayBuffer | Uint8Array): Promise<ProfileCoverUploadResult>;
  /**
   * Upload one image for an already-created post; returns the new media id.
   * `position` orders a multi-photo post (0-3; the backend defaults to 0).
   */
  uploadPostMedia(
    postId: string,
    jpegBytes: ArrayBuffer | Uint8Array,
    options?: { position?: number },
  ): Promise<PostMediaUploadResult>;
  loadCatalogCards(query: string, limit?: number, offset?: number, options?: CatalogSearchOptions): Promise<CatalogSearchLoadResult>;
  searchCatalogCards(query: string, limit?: number): Promise<CatalogSearchResult[]>;
  /** Paginated catalog search for infinite scroll — returns a page + hasMore. */
  searchCatalogCardsPage(query: string, limit?: number, offset?: number, options?: CatalogSearchOptions): Promise<CatalogSearchPage>;
  matchScannerCapture(
    payload: ScannerCapturePayload,
    options?: ScannerMatchOptions,
  ): Promise<ScannerMatchResult>;
  /**
   * Binder-page lane: match up to nine pocket captures in ONE request that
   * holds a single backend inference slot (one batched encoder forward).
   * Resolves per-pocket results; a pocket-level failure lands in its item's
   * `errorMessage` instead of rejecting. Rejects only when the whole request
   * fails (e.g. an older backend without the endpoint answers 404 — callers
   * fall back to per-pocket `matchScannerCapture`).
   */
  matchScannerCaptureBatch(
    items: ScannerCapturePayload[],
    options?: ScannerMatchBatchOptions,
  ): Promise<ScannerMatchBatchResult>;
  /**
   * Binder-page streamed lane, step 1: upload the page image ONCE; the backend
   * crops and stores the pockets and returns a short-lived `pageToken`. Each
   * pocket then runs an ORDINARY `matchScannerCapture` whose payload carries
   * `binderPage: { pageToken, pocketIndex }` and no image bytes, so per-pocket
   * results stream as they land. Rejects (404/405 on older backends without the
   * endpoint) so callers can fall back to `matchScannerCaptureBatch`.
   */
  prepareBinderPage(
    pageImage: ScannerBatchPageImage,
    options?: BinderPagePrepareOptions,
  ): Promise<BinderPagePrepareResult>;
  fetchScanCandidates(
    scanId: string,
    offset: number,
    limit: number,
  ): Promise<{ candidates: CatalogSearchResult[]; total: number }>;
  getScannerCandidates(mode: ScannerMode, limit?: number): Promise<CatalogSearchResult[]>;
  submitScanFeedback(payload: ScanFeedbackPayload): Promise<void>;
  /**
   * "Who's That Pokémon" selfie match. Sends the selfie inline as JSON+base64
   * (plus optional on-device palette hexes) and resolves the backend's top-3
   * species matches. The image is analyzed in the moment and never stored.
   */
  whosThatPokemon(payload: WhosThatPokemonPayload): Promise<WhosThatPokemonResult>;
  /** Server-composed "Who's That Pokémon" share card (PNG, base64). */
  whosThatShareCard(payload: WhosThatShareCardPayload): Promise<WhosThatShareCardResult>;
  /*
    Ask Ekalight (docs/ai-chat-contracts-2026-11-17.md). Every method THROWS an
    `AssistantRequestError` on failure; its `code` is the contract's error
    (`daily_limit` carries `usage`). Proposals: `setAssistantActionState` only
    records what the user chose AFTER the app ran (or skipped) the real call.
    A fully specified add arrives already executed (state `done`) and
    `undoAssistantAction` reverses exactly that add server-side.
  */
  sendAssistantMessage(payload: AssistantSendPayload): Promise<AssistantSendResult>;
  getAssistantUsage(): Promise<AssistantUsage>;
  listAssistantThreads(options?: { limit?: number; cursor?: string | null }): Promise<AssistantThreadsPage>;
  /** Oldest → newest. */
  getAssistantThreadMessages(
    threadId: string,
    options?: { limit?: number; before?: string | null },
  ): Promise<AssistantMessage[]>;
  deleteAssistantThread(threadId: string): Promise<boolean>;
  /** Returns how many threads went. */
  deleteAllAssistantThreads(): Promise<number>;
  setAssistantActionState(
    actionId: string,
    state: 'confirmed' | 'dismissed',
  ): Promise<AssistantProposedAction>;
  /** Reverses a server-executed add; resolves to the action in state `undone`. */
  undoAssistantAction(actionId: string): Promise<AssistantProposedAction>;
  /** 👍/👎 on an assistant reply; resolves to the stored feedback (null once cleared). */
  setAssistantFeedback(messageId: string, input: AssistantFeedbackInput): Promise<AssistantFeedback | null>;
  /**
   * Natural-language catalog search. THROWS an `AssistantRequestError` on any
   * failure (404 = flag off); callers fall back to `searchCatalogCardsPage`.
   */
  smartSearchCatalog(request: SmartSearchRequest): Promise<SmartSearchResult>;
  createLabelingSession(payload: LabelingSessionCreatePayload): Promise<LabelingSessionRecord>;
  uploadLabelingSessionArtifact(payload: LabelingSessionArtifactUploadPayload): Promise<LabelingSessionArtifactRecord>;
  completeLabelingSession(
    sessionID: string,
    payload?: { completedAt?: string | null },
  ): Promise<LabelingSessionRecord>;
  abortLabelingSession(
    sessionID: string,
    payload?: { abortedAt?: string | null },
  ): Promise<LabelingSessionRecord>;
  loadCardDetail(query: CardDetailQuery, options?: CardDetailLoadOptions): Promise<SpotlightRepositoryLoadResult<CardDetailRecord | null>>;
  getCardDetail(query: CardDetailQuery, options?: CardDetailLoadOptions): Promise<CardDetailRecord | null>;
  getCardMarketHistory(query: CardDetailQuery & {
    condition?: string | null;
    days?: number;
    variant?: string | null;
  }): Promise<CardDetailRecord['marketHistory'] | null>;
  getCardPriceTrends(query: CardPriceTrendsQuery): Promise<CardPriceTrendList | null>;
  /**
   * Biggest market movers per game over `windowDays` (default 30) for the home
   * "Top trends" rail. THROWS on transport/HTTP failure so callers can keep a
   * last-good cache instead of flashing an empty rail.
   */
  getTopMovers(windowDays?: number): Promise<TopMovers>;
  /**
   * Biggest raw NM risers/fallers over a window (USD, >= $20). Defaults:
   * rising, 7d, pokemon, limit 50. THROWS on transport/HTTP failure (the
   * getTopMovers contract).
   */
  getTrendingCards(params?: TrendingCardsParams): Promise<TrendingCardsPayload>;
  /**
   * Home "For you": the caller's ranked suggestions (GET /api/v1/me/for-you).
   * Server flag off (404) resolves `enabled: false`; other failures THROW.
   */
  getForYouCards(params?: ForYouParams): Promise<ForYouPayload>;
  /** "Not interested" on one suggestion. THROWS on failure. */
  dismissForYouCard(cardId: string): Promise<void>;
  /*
    Market Analytics tab (docs/market-analytics-2026-11-23.md).
    getMarketAnalytics THROWS on transport/HTTP failure (keep a last-good
    payload, the getTopMovers contract); a game with thin data is a payload
    with empty lists, never an error. `you` is null for guests.
    getMarketHeatmapSet resolves null for a set with no stored zoom (404).
    getCardPricePosition resolves null when there is not enough trustworthy
    history (204) or the card is unknown (404); throws on other failures.
  */
  getMarketAnalytics(query: MarketAnalyticsQuery): Promise<MarketAnalytics>;
  getMarketHeatmapSet(query: MarketHeatmapSetQuery): Promise<MarketHeatmapSet | null>;
  /** Null for an unknown set (404); throws on transport/HTTP failure so the block can retry. */
  getMarketSetPerformance(query: MarketSetPerformanceQuery): Promise<MarketSetPerformance | null>;
  /**
   * Every card in the set with its price and window move. Null on 404 (an
   * unknown set, or a server that predates the route); throws on other failures.
   */
  getMarketSetCards(query: MarketSetCardsQuery): Promise<MarketSetCards | null>;
  /**
   * Sets named like the text (≤ 20, the game's first) with full-set stats.
   * No sets when the server predates the route (404); throws on other failures.
   */
  searchMarketSets(query: MarketSetSearchQuery): Promise<MarketSetSearchResult>;
  getCardPricePosition(query: CardPricePositionQuery): Promise<CardPricePosition | null>;
  /*
    "Worth grading?" (PSA). Resolves null when there are not enough sales
    (204), the card is unknown (404) or the payload is unusable/non-USD;
    throws on network/5xx so the sheet can offer a retry.
  */
  getCardGradingAnalysis(query: CardGradingAnalysisQuery): Promise<CardGradingAnalysis | null>;
  /*
    Grading agent (docs/grading-agent-plan-2026-11-29.md). The plan reads
    resolve NULL when the server predates the route (404) or the payload is
    unusable/empty (204), and THROW on other failures so screens can retry.
  */
  getCardGradingPlan(query: CardGradingPlanQuery): Promise<CardGradingPlan | null>;
  getCollectionGradingPlan(query?: CollectionGradingPlanQuery): Promise<CollectionGradingPlan | null>;
  /*
    Background plan run (big binders). start: starts or rejoins the owner's job;
    NULL = the server predates the job routes (404, use getCollectionGradingPlan);
    204 = a done job with no plan. get: NULL = unknown/expired job (start again).
    Both THROW on other failures.
  */
  startCollectionGradingPlanJob(query?: CollectionGradingPlanQuery): Promise<CollectionGradingPlanJob | null>;
  getCollectionGradingPlanJob(jobId: string): Promise<CollectionGradingPlanJob | null>;
  /*
    Cards to check (docs/grading-gems-plan-2026-12-29.md §10). get: NULL only when
    the server predates the route (404); everything else THROWS. answer: never
    charges; call getCardGradingPlan first (it counts the check and throws the 429,
    see isGradingMonthlyLimitError), else it throws a 409 (isGradingCheckRequiredError).
  */
  getGradingCandidates(query?: GradingCandidatesQuery): Promise<GradingCandidates | null>;
  answerGradingCheck(request: GradingCheckAnswerRequest): Promise<GradingCheckAnswerResponse>;
  dismissGradingCandidate(ref: GradingCandidateRef): Promise<void>;
  /*
    Social feed "meta" blocks (docs/meta-feed-api-contracts-2026-09-23.md).
    Each resolves NULL when the server reports the feature disabled (404) so
    the block hides, and THROWS on any other transport/HTTP failure so callers
    keep a last-good cache — the getTopMovers contract.
  */
  fetchMetaPulse(query?: MetaPulseQuery): Promise<MetaPulse | null>;
  fetchHotCards(query?: HotCardsQuery): Promise<HotCards | null>;
  /** Search's TRENDING SEARCHES: [] when the route is off or the read fails. */
  fetchTrendingSearches(game?: CardGame | null): Promise<TrendingSearch[]>;
  /** A settled search (submitted, suggestion tapped, result opened). Text + game only; never throws. */
  logSearchEvent(query: string, game?: CardGame | null): Promise<void>;
  /** This week's pick when `setId` is omitted. */
  fetchSetSpotlight(query?: SetSpotlightQuery): Promise<SetSpotlight | null>;
  fetchNewsFeed(query?: NewsFeedQuery): Promise<NewsFeed | null>;
  /** The post carrying an article's reactions, created on first use. Null on failure. */
  ensureNewsThread(newsId: string): Promise<string | null>;
  /**
   * PDP "More like this" rows. NULL when the server reports the feature
   * disabled (404); an unknown card is an empty payload, not null. Throws on
   * other transport/HTTP failures.
   */
  fetchSimilarCards(cardId: string): Promise<SimilarCards | null>;
  /*
    Meta feed v2 (docs/meta-feed-v2-contracts-2026-09-24.md), same null/throw
    contract. `fetchMetaExposure` is AUTHED and owner-scoped: it also resolves
    null on 401 (signed out), so callers must scope its cache by owner.
  */
  fetchMetaGroupDetail(query: MetaGroupDetailQuery): Promise<MetaGroupDetail | null>;
  /** Price trends matching a search (sets incl. flat ones, plus card groups). */
  searchMetaTrends(query: MetaTrendSearchQuery): Promise<MetaTrendSearch | null>;
  fetchMetaExposure(query?: MetaExposureQuery): Promise<MetaExposure | null>;
  fetchCalendar(query?: CalendarQuery): Promise<CalendarFeed | null>;
  /** Spotlight's own shows (Events tab). Null when the route is absent (old backend). */
  fetchSpotlightEvents(): Promise<SpotlightEventsFeed | null>;
  /** `url` is an event's absolute `floorMapUrl`. Null when the map is gone (404). */
  fetchSpotlightEventMap(url: string): Promise<SpotlightEventMap | null>;
  getCardConditionHistory(query: CardConditionHistoryQuery): Promise<CardConditionHistory | null>;
  getRawPricingMatrix(cardId: string): Promise<RawPricingMatrix>;
  getCardEbayListings(query: CardDetailQuery & {
    limit?: number;
  }): Promise<CardEbayListingsRecord | null>;
  getCardRecentSales(query: CardRecentSalesQuery): Promise<CardRecentSalesRecord | null>;
  /**
   * Watch/unwatch ONE printing of a card. `options.variant` omitted/null = the
   * card's main printing (sealed, legacy watches) — older servers ignore it.
   */
  setCardFavorite(
    cardId: string,
    isFavorite?: boolean | null,
    options?: CardWatchOptions,
  ): Promise<CardFavoriteRecord>;
  setCardLike(cardId: string, isLiked?: boolean | null): Promise<CardLikeRecord>;
  getCardFavorites(query?: CardFavoritesQuery): Promise<CardFavoriteEntry[]>;
  /**
   * Watchlist empty state: cards the caller scanned in the last 30 days that
   * they neither own nor watch, newest scan first (server default 6, max 12).
   * Throws on a failed read so the caller can tell "none" from "couldn't load".
   */
  getWatchlistSuggestions(limit?: number): Promise<WatchlistSuggestion[]>;
  /**
   * Set (or clear, with `null`) the watchlist target price for one card, in USD
   * CENTS. Never throws: the result's `status` distinguishes
   * `not_watchlisted` — the server's 404, meaning `setCardFavorite` has to run
   * first — from a plain `failed` request.
   */
  setCardFavoriteTarget(
    cardId: string,
    targetPriceCents: number | null,
    options?: CardWatchOptions,
  ): Promise<CardFavoriteTargetResult>;
  /**
   * The owner's deal-radar alerts, newest first. Never throws — a failure is an
   * empty page. `unseenCount` on the result is the ALL-TIME badge number, not a
   * count of this page.
   */
  listDealAlerts(limit?: number): Promise<DealAlertsPage>;
  /**
   * Stamp `seenAt` on one alert and return it. Idempotent server-side: a second
   * call never moves the first timestamp. null = unknown id (or another
   * owner's) / request failed.
   */
  markDealAlertSeen(alertId: string): Promise<DealAlert | null>;
  /**
   * Stamp `tappedAt` on one alert and return it. Same idempotency as
   * {@link markDealAlertSeen}. This timestamp is load-bearing for the
   * monetization read, so call it on every tap and let the server dedupe.
   */
  markDealAlertTapped(alertId: string): Promise<DealAlert | null>;
  /**
   * Hide one alert from the Deals band (swipe to dismiss). The server keeps
   * the row so the listing can't re-alert. Returns whether it took.
   */
  dismissDealAlert(alertId: string): Promise<boolean>;
  /**
   * Hand this device's Expo push token to the backend. Returns whether the
   * server took it; never throws, so a dead network is just `false` and the
   * caller can try again on the next app open.
   */
  registerPushToken(registration: PushTokenRegistration): Promise<boolean>;
  /**
   * Retire one Expo push token — on sign-out, so the next account on this
   * device cannot inherit the previous owner's alerts. Never throws.
   */
  revokePushToken(expoPushToken: string): Promise<boolean>;
  /**
   * The owner's push preferences. Never throws: an unreachable server reads as
   * the server-side DEFAULTS (both true), not as "switched off" — a failed read
   * must never be able to opt someone out on its own.
   */
  getNotificationPrefs(): Promise<NotificationPrefs>;
  /**
   * Partial write; the result carries the FULL object the server settled on.
   * Non-throwing, and `status` is what an optimistic toggle reverts on.
   */
  setNotificationPrefs(patch: Partial<NotificationPrefs>): Promise<NotificationPrefsResult>;
  /**
   * "Use with AI" settings. Never throws; null = couldn't load (the screen
   * must not show a guessed state for a permission toggle).
   */
  getAiSettings(): Promise<AiSettings | null>;
  /** Non-throwing; `status` is what an optimistic toggle reverts on. */
  setAiSettings(next: AiSettings): Promise<AiSettingsResult>;
  /**
   * The Alerts screen's three switches. Never throws: a failed read is the
   * server defaults (all on), never "off".
   */
  fetchAlertPreferences(): Promise<AlertPreferences>;
  /** Partial write (+ optional IANA timezone); non-throwing, revert on `failed`. */
  updateAlertPreferences(patch: AlertPreferencesPatch): Promise<AlertPreferencesResult>;
  /**
   * Validated raw eBay listings for the "lowest listed" panel.
   *
   * Render `result.candidates` — the wire's unvalidated `listings` array is not
   * exposed. Never throws: eBay being off/unreachable comes back as
   * `status: 'unavailable'` with an empty `candidates`, which the UI shows as
   * nothing rather than an error.
   */
  getRawEbayListingCandidates(query: RawEbayListingsQuery): Promise<RawEbayListingsResponse>;
  getAddToCollectionOptions(cardId: string): Promise<AddToCollectionOptions>;
  createInventoryEntry(payload: InventoryEntryCreateRequestPayload): Promise<InventoryEntryCreateResponsePayload>;
  /**
   * Binder-page "add all": create up to 50 holdings in ONE request/transaction.
   * Per-entry results carry either the single-create fields or an `error`.
   */
  createInventoryEntriesBulk(entries: InventoryEntryCreateRequestPayload[]): Promise<InventoryEntryBulkCreateResponsePayload>;
  createPortfolioBuy(payload: PortfolioBuyRequestPayload): Promise<PortfolioBuyResponsePayload>;
  replacePortfolioEntry(payload: PortfolioEntryReplaceRequestPayload): Promise<PortfolioEntryReplaceResponsePayload>;
  deletePortfolioEntry(payload: PortfolioEntryDeleteRequestPayload): Promise<PortfolioEntryDeleteResponsePayload>;
  deletePortfolioEntriesBulk(payload: PortfolioEntryBulkDeleteRequestPayload): Promise<PortfolioEntryBulkDeleteResponsePayload>;
  /** Move some or all copies of a holding into another of the owner's collections. */
  movePortfolioEntry(payload: MovePortfolioEntryRequestPayload): Promise<MovePortfolioEntryResponsePayload>;
  deleteAccount(): Promise<AccountDeleteResponsePayload>;
  /**
   * Export the requesting user's holdings (deck entries) as CSV text. Owner-scoped
   * server-side. Returns the raw CSV body (the response is text/csv, not JSON).
   */
  /** Owner-scoped CSV; `collectionId` exports just that collection, omitted = all. */
  exportDeckEntriesCsv(collectionId?: string | null): Promise<string>;
  setPortfolioEntryQuantity(payload: SetPortfolioEntryQuantityRequestPayload): Promise<SetPortfolioEntryQuantityResponsePayload>;
  updateDeckEntryCostBasis(payload: UpdateDeckEntryCostBasisRequestPayload): Promise<UpdateDeckEntryCostBasisResponsePayload>;
  createPortfolioSale(payload: PortfolioSaleRequestPayload): Promise<PortfolioSaleResponsePayload>;
  createPortfolioSalesBatch(payloads: PortfolioSaleRequestPayload[]): Promise<PortfolioSaleResponsePayload[]>;
  createCardTransaction(payload: CreateCardTransactionPayload): Promise<CardTransactionRecord>;
  listCardTransactions(): Promise<CardTransactionRecord[]>;
  loadTransactionInsights(): Promise<TransactionInsights>;
  markSalePaid(saleID: string): Promise<SaleLifecycleResponsePayload>;
  voidSale(saleID: string): Promise<SaleLifecycleResponsePayload>;
  getVendorWalletHandles(): Promise<VendorWalletHandles>;
  updateVendorWalletHandles(payload: VendorWalletHandlesUpdate): Promise<VendorWalletHandles>;
  /** `includeHidden`: also filler sets the sets list hides (a set page opened by link still needs its record). */
  listExpansions(game?: CardGame, options?: { includeHidden?: boolean }): Promise<ExpansionRecord[]>;
  listCardsInExpansion(
    expansionId: string,
    query?: string,
    limit?: number,
    game?: CardGame,
  ): Promise<CatalogSearchResult[]>;
  /**
   * A set's sealed products (`GET /api/v1/expansions/:id/sealed`), newest
   * first, `productKind: 'sealed'`. Never part of the set's card list or
   * completion. Never throws: a failed read, an unmatched set and an older
   * backend all come back empty (the set page then shows no SEALED).
   */
  listSealedInExpansion(expansionId: string, game?: CardGame): Promise<CatalogSearchResult[]>;
  /**
   * The signed-in user's owned-card count per set for one game
   * (`GET /api/v1/collection/set-progress`). Never throws: a failed read, a
   * signed-out caller and an older backend all come back as no sets (0%).
   */
  getSetProgress(game: CardGame): Promise<SetProgress>;
  getAccessStatus(): Promise<AccessStatus>;
  /**
   * Ekalight Pro (GET /api/v1/me/entitlements). Never throws: null = couldn't
   * load (offline, or a server without the route), which callers treat as
   * "paywall off" (today's behaviour) and never as Pro.
   * `purchasesAvailable`: this build can buy Pro; the server only limits owners it has
   * heard that from.
   */
  getEntitlements(options?: EntitlementsRequestOptions): Promise<ProEntitlements | null>;
  /**
   * POST /api/v1/me/entitlements/refresh: the server re-checks RevenueCat (right
   * after a purchase/restore, before the webhook lands; throttled 60s/user).
   * Same payload as getEntitlements; never throws (null = failed / older server).
   */
  refreshEntitlements(options?: EntitlementsRequestOptions): Promise<ProEntitlements | null>;
  redeemInviteCode(code: string): Promise<AccessRedeemResult>;
  joinAccessWaitlist(email: string): Promise<AccessWaitlistResult>;
  setCardShowMode(active: boolean, hours?: number): Promise<CardShowModeResult>;
  getAccessWhitelist(): Promise<AccessWhitelist>;
  addAccessWhitelistEmail(email: string): Promise<AccessWhitelist>;
  removeAccessWhitelistEmail(email: string): Promise<AccessWhitelist>;
}

type SpotlightRepositoryErrorKind = 'request_failed' | 'invalid_response' | 'not_found';

export class SpotlightRepositoryRequestError extends Error {
  constructor(
    message: string,
    readonly kind: SpotlightRepositoryErrorKind,
    readonly status?: number,
    /**
     * The backend's machine-readable `errorType` ("ServerBusy",
     * "BinderPageTokenUnknown", …) when the body carried one.
     *
     * A FIELD, not a substring of `message`: callers used to branch on
     * `message.includes('BinderPageTokenUnknown')`, which only worked because
     * the whole JSON envelope was the message — and that envelope was also
     * being shown to users verbatim. The two needs are separate now.
     */
    readonly errorType?: string,
  ) {
    super(message);
    this.name = 'SpotlightRepositoryRequestError';
  }

  /** How the request failed at the transport level (telemetry + retry policy). */
  failure?: SpotlightRequestFailure;
  /** Server-requested wait from a Retry-After header, in ms. */
  retryAfterMs?: number | null;
  /** The body's finer-grained `code` ("grading_monthly_limit"), when it carried one. */
  code?: string;
  /** The body said this limit is the free tier's, so the app can offer the paywall. */
  paywall?: boolean;
  /** Total HTTP sends made for this logical request (scan match retries). */
  attemptCount?: number;
}

export type SpotlightRequestFailure = 'timeout' | 'network' | 'http' | 'invalid_response';

export function isSpotlightRepositoryRequestError(
  error: unknown,
): error is SpotlightRepositoryRequestError {
  return error instanceof SpotlightRepositoryRequestError;
}

/** The device's IANA zone, sent on every request so daily caps reset at the user's midnight. */
export const CLIENT_TIMEZONE_HEADER = 'X-Client-Timezone';

export type EntitlementsRequestOptions = { purchasesAvailable?: boolean };

function purchasesHeader(options?: EntitlementsRequestOptions): Record<string, string> {
  return options?.purchasesAvailable ? { 'X-Purchases-Available': '1' } : {};
}

export function clientTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.trim() ? zone.trim() : null;
  } catch {
    return null;
  }
}

export type SpotlightDailyLimitKind = 'daily_limit' | 'collection_plan_daily_limit';

/**
 * A daily cap's 429 (backend grading_daily_caps.py): card grading checks share the
 * chat's `daily_limit`; "Grade my collection" has its own. Null for anything else.
 */
export function spotlightDailyLimitKind(error: unknown): SpotlightDailyLimitKind | null {
  if (!isSpotlightRepositoryRequestError(error) || error.status !== 429) {
    return null;
  }
  return error.errorType === 'daily_limit' || error.errorType === 'collection_plan_daily_limit'
    ? error.errorType
    : null;
}

/** The free month's grading checks are used up: offer the paywall (not "try again tomorrow"). */
export function isGradingMonthlyLimitError(error: unknown): boolean {
  return isSpotlightRepositoryRequestError(error) && error.status === 429 && error.code === 'grading_monthly_limit';
}

/** answerGradingCheck before this card's check was served by getCardGradingPlan. */
export function isGradingCheckRequiredError(error: unknown): boolean {
  return isSpotlightRepositoryRequestError(error)
    && error.status === 409
    && [error.errorType, error.code, error.message].includes('check_required');
}

type JsonRequestResult<T> =
  | { kind: 'success'; data: T | null; meta: JsonRequestMeta }
  | { kind: 'not_found'; error: SpotlightRepositoryRequestError; meta: JsonRequestMeta }
  | { kind: 'error'; error: SpotlightRepositoryRequestError; meta: JsonRequestMeta | null };

// 12s (was 6s): the portfolio dashboard fans out to ~14 heavy aggregation
// endpoints in parallel; on mobile networks / a busy backend, 6s false-failed
// slow-but-working requests and surfaced a spurious "couldn't refresh" banner.
const defaultHttpRequestTimeoutMs = 12000;

/**
 * Inventory page size. Matches the backend's own ceiling
 * (`safe_limit = max(0, min(int(limit), 1000))`), so asking for more would be
 * clamped and the short-page check would misread the clamp as the end of the list.
 */
const inventoryPageSize = 1000;
/**
 * Runaway guard, not a product limit: 20 pages is 20,000 cards. If a real
 * collection ever reaches it, the cap is the bug to fix, not the symptom.
 */
const inventoryMaxPages = 20;
const scanMatchRequestTimeoutMs = 20000;
// Raw visual matches return in <1s on a healthy network. Only RETRYABLE failures
// (timeout, network error, 502/503/504) are re-sent, so one stalled upload
// recovers instead of dead-ending to "matches could not load". Retrying is safe:
// the backend upserts by the client-generated scanID. Slabs are NOT retried and
// keep the single long timeout above (their matches take 40-50s).
//
// Budgets (Hawaii show 2026-10-24: congested cell, body read p50 4s / p90 28s;
// requests hung ~82s before failing):
// - Attempt 1 gets 20s: after a backend restart the first scan of a game can
//   build that game's visual index inside the request (12-16s measured). The
//   backend prewarms at startup now, so 20s is the cold-index belt plus ~4s of
//   congested upload — down from 30s, which mostly bought hang time.
// - Retries get 15s (was 10s, shorter than a congested upload, so retries were
//   near-certain to fail). Worst case ≈ 20 + 15 + 15 + backoff ≈ 55s, vs ~82s.
const rawMatchFirstAttemptTimeoutMs = 20000;
const rawMatchRetryTimeoutMs = 15000;
// A binder page is one request carrying nine images and one batched inference:
// upload on a slow uplink (~10s for 9 JPEGs) plus a small-VM batch encode (~7s
// measured on staging) can pass 20s legitimately. Timing out early creates a
// server-side zombie that 503s every follow-up for that page.
const batchMatchRequestTimeoutMs = 75000;
// Binder-page prepare uploads ONE page JPEG and the server only crops/stores
// pockets — no inference. ~1s typical; 20s covers a slow show-floor uplink.
const binderPagePrepareTimeoutMs = 20000;
const rawMatchAttempts = 3; // 1 initial attempt + up to 2 retries
const rawMatchRetryBaseBackoffMs = 600;
// A Retry-After longer than this is not worth holding a scan row for.
const rawMatchMaxRetryWaitMs = 5000;

/** Exponential backoff with jitter (50-100% of the step), honoring Retry-After. */
export function scanMatchRetryDelayMs(
  retryIndex: number,
  retryAfterMs?: number | null,
  random: () => number = Math.random,
) {
  const stepMs = rawMatchRetryBaseBackoffMs * 2 ** retryIndex;
  const jitteredMs = Math.round(stepMs * (0.5 + random() * 0.5));
  const serverMs = typeof retryAfterMs === 'number' && retryAfterMs > 0 ? retryAfterMs : 0;
  return Math.min(rawMatchMaxRetryWaitMs, Math.max(jitteredMs, serverMs));
}
// The artifact upload carries the full normalized (+ optional source) image as
// base64, so it's heavier than the match request and was being starved by the
// 12s default while match got 20s. Give it its own, longer budget.
const scanArtifactUploadTimeoutMs = 25000;
// "Who's That Pokémon" carries a full selfie as JSON+base64 and the backend runs
// a vision model over it (share-card composition renders a PNG server-side), so
// both calls get a longer budget than the 12s default.
const whosThatPokemonRequestTimeoutMs = 30000;
// One assistant question runs up to 4 LLM tool rounds server-side.
const assistantMessageRequestTimeoutMs = 60000;
// Smart search is one model call plus the catalog query; Search waits on it
// (no silent name-search swap), so give a slow model turn room before erroring.
const smartSearchRequestTimeoutMs = 15000;
// The consolidated dashboard endpoint computes every section server-side in one
// request, so it gets a longer budget than a single section. Raised to 30s so a
// cold-cache first load on the small VM (re-reading price history from disk) has
// room to *finish* — which warms the cache — instead of getting aborted at 20s and
// surfacing "couldn't refresh." Normal warm loads are sub-second, so this ceiling
// only ever applies to the rare cold path.
const dashboardRequestTimeoutMs = 30000;
// On-demand per-range history/ledger reads (the 7D→1M→3M→1Y/ALL toggle) hit a
// cold 27M-row cell table: a 3M/1Y window for a ~120-card portfolio reads ~160k
// scattered rows and measured ~5s cold (and the endpoint resolves+aggregates on
// top). At the 12s default a cold toggle could abort, return empty, and get the
// range cached as empty — so re-tapping that month did nothing ("can't toggle").
// Give these reads the same 30s budget as the consolidated dashboard so a cold
// toggle finishes (warming the cache) instead of false-failing.
const portfolioRangeRequestTimeoutMs = 30000;
// The watchlist is computed server-side from price history; after a backend
// restart the first load reads it cold (measured ~40s for 77 watches before the
// 2026-09-24 read fixes). 30s like the dashboard, so a cold load can finish and
// warm the cache instead of aborting at the 12s default.
const cardFavoritesRequestTimeoutMs = 30000;
// The first dashboard call after the backend's page cache goes cold can be slow
// enough to time out, but that attempt warms the cache, so a single short-backoff
// retry usually lands fast. Retry only on transport/timeout failures (never on a
// 404, which means the endpoint isn't deployed and should fall through to fanout).
//
// HEAVY READS (the dashboard and the per-range history/ledger) get ONE retry,
// not three. A 503 here means the backend is shedding load; it holds each
// request up to ~3s before giving up, so the old 4-attempt 400/900/1800ms chain
// cost ~15s of silent waiting per range tap. One retry after Retry-After (or a
// ~1.5s default) and then an honest "busy" beats that.
const heavyReadDefaultRetryBackoffMs = 1500;
/** What a still-busy dashboard read reports once its one retry is spent. */
const portfolioBusyMessage = 'The server is busy right now. Try again in a moment.';

function isCollectionScoped(collectionID: string | null | undefined) {
  const trimmed = collectionID?.trim();
  return !!trimmed && trimmed !== ALL_COLLECTIONS_ID;
}
// A Retry-After longer than this is not worth holding a range tap for.
const heavyReadMaxRetryWaitMs = 5000;

/** Wait before the single heavy-read retry: Retry-After when sent, else the default. */
export function heavyReadRetryDelayMs(retryAfterMs?: number | null) {
  const serverMs = typeof retryAfterMs === 'number' && retryAfterMs > 0 ? retryAfterMs : 0;
  return Math.min(heavyReadMaxRetryWaitMs, serverMs || heavyReadDefaultRetryBackoffMs);
}

/** A 503 from a read that shed load — the UI's "busy, try again" state. */
export function isServerBusyError(error: unknown) {
  return error instanceof SpotlightRepositoryRequestError && error.status === 503;
}

function requireGradingPlanJob(value: unknown): CollectionGradingPlanJob {
  const job = parseCollectionGradingPlanJobPayload(value);
  if (!job) {
    throw new SpotlightRepositoryRequestError('The grading plan job response was unusable.', 'request_failed');
  }
  return job;
}

/** Resolve after `ms`, or immediately when `signal` aborts. */
function waitUnlessAborted(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort);
  });
}

type JsonRequestMeta = {
  requestUrl: string;
  attemptCount: number;
};

type JsonRequestCandidateStrategy = 'all_candidates' | 'single_active';

type JsonRequestOptions = {
  allowNotFound?: boolean;
  candidateStrategy?: JsonRequestCandidateStrategy;
  requestLabel?: string;
  logTransport?: boolean;
  timeoutMs?: number;
  /** External abort (e.g. a queued artifact upload yielding to a scan match). */
  signal?: AbortSignal;
};

type RepositoryClientContext = {
  appVersion?: string | null;
  buildNumber?: string | null;
};

type CardPricingTrendsPctDTO = {
  days7?: number | null;
  days30?: number | null;
  days90?: number | null;
};

type CardPricingSummaryDTO = {
  currencyCode?: string;
  market?: number | null;
  variant?: string | null;
  trendsPct?: CardPricingTrendsPctDTO | null;
  payload?: {
    condition?: string | null;
  } | null;
  // When a card has no raw price, the server may return a graded slab comp as a
  // reference: pricingMode === 'graded_reference' and market is that graded
  // price. grader/grade describe the slab (e.g. "PSA"/"10").
  pricingMode?: string | null;
  grader?: string | null;
  grade?: string | null;
  // Set when the server withheld the price (market null): 'stale' = no
  // observation in 14 days, 'untrusted' = raw above the card's own PSA 10.
  priceStatus?: string | null;
  priceAsOf?: string | null;
};

type CardCandidateDTO = {
  /** Catalog search with filters: the matched price. Absent on older servers. */
  displayPrice?: unknown;
  /** Smart search change sorts: the row's move over the window. */
  trend?: unknown;
  id: string;
  /** Set-page rows carry their served price flat here instead of a `pricing` block. */
  marketPrice?: number | null;
  name: string;
  setName: string;
  number: string;
  imageSmallURL?: string | null;
  imageLargeURL?: string | null;
  pricing?: CardPricingSummaryDTO | null;
  isFavorite?: boolean | null;
  // Which TCG the card belongs to. Absent from a backend that predates
  // multi-game; validated client-side against the games this build knows.
  game?: string | null;
  // Server-computed rarity bucket; validated client-side against the known
  // bucket keys (the client never re-implements the rarity→bucket mapping).
  rarityBucket?: string | null;
  // Sealed search results carry supertype "Sealed" and the product type as the
  // first subtype; the card-detail payload says it directly via productKind.
  supertype?: string | null;
  subtypes?: Array<string | null> | null;
  productKind?: string | null;
  sealedProductType?: string | null;
  setPtcgoCode?: string | null;
  setReleaseDate?: string | null;
  // 'scrydex' | 'tcgplayer'. Absent on older servers → 'scrydex'.
  catalogSource?: string | null;
  // The Scrydex card that superseded a TCGplayer-only card; null otherwise.
  canonicalCardId?: string | null;
  // The card's main (priced) TCGplayer product id. Absent on older servers.
  tcgplayerProductId?: string | number | null;
  // Raw Scrydex catalog payload; we only read `variants[].marketplaces` to
  // surface per-printing TCGplayer product ids for deep links.
  sourcePayload?: {
    variants?: Array<{
      name?: string | null;
      marketplaces?: Array<{
        name?: string | null;
        product_id?: string | number | null;
      } | null> | null;
    } | null> | null;
  } | null;
};

type PrintingImageDTO = {
  printingImageUrl?: unknown;
  printingImageSmallUrl?: unknown;
};

type DeckEntryDTO = PrintingImageDTO & {
  id?: string;
  itemKind?: string | null;
  card: CardCandidateDTO;
  variantName?: string | null;
  slabContext?: {
    grader: string;
    grade?: string | null;
    certNumber?: string | null;
    variantName?: string | null;
  } | null;
  condition?: string | null;
  quantity: number;
  costBasisTotal?: number;
  costBasisCurrencyCode?: string | null;
  costBasisPerUnit?: number | null;
  costBasisCents?: number | null;
  listingUrl?: string | null;
  listingPriceCents?: number | null;
  listedAt?: string | null;
  addedAt?: string;
  collectionId?: string | null;
  collectionName?: string | null;
  isFavorite?: boolean | null;
  favoritedAt?: string | null;
  dayChangeAmount?: number | null;
  dayChangePercent?: number | null;
  sinceAddedChangeAmount?: number | null;
  sinceAddedChangePercent?: number | null;
  sinceAddedBaselineDate?: string | null;
  sparkPoints?: Array<number | null> | null;
  sparkTrendPct?: number | null;
  sinceAddedPoints?: Array<number | null> | null;
  sinceAddedBaselinePrice?: number | null;
};

type PortfolioHistoryDTO = {
  summary: {
    currentValue: number;
    /** The range's first plotted day — what the change is measured against. */
    startValue?: number | null;
    deltaValue: number;
    deltaPercent?: number | null;
  };
  currencyCode?: string;
  points: Array<{
    date: string;
    totalValue: number;
    /** Cards added (add/buy events) rolled up on this day. */
    addedCount?: number | null;
    /** Total market value (dollars) of the cards added on this day. */
    addedValue?: number | null;
  }>;
};

type PortfolioLedgerDTO = {
  transactions: Array<PrintingImageDTO & {
    id: string;
    kind: 'buy' | 'sell';
    card: CardCandidateDTO;
    quantity: number;
    unitPrice?: number | null;
    totalPrice: number;
    currencyCode: string;
    occurredAt: string;
    /**
     * Backend-supplied condition code (e.g. "near_mint", "NM", "lightly_played").
     * The client formats it via mapDeckCondition into a user-friendly label.
     */
    condition?: string | null;
    /**
     * Slab context with grader + grade for graded cards.
     */
    slabContext?: {
      grader?: string | null;
      grade?: string | null;
    } | null;
    paymentMethod?: string | null;
    paidAt?: string | null;
    status?: string | null;
    /** Per-unit cost basis snapshotted on the sale row (dollars). */
    costBasisPerUnit?: number | null;
    /** Derived profit on the sale row (dollars). */
    profit?: number | null;
  }>;
  dailySeries?: Array<{
    date: string;
    revenue: number;
    sellCount?: number | null;
  }>;
};

// Raw insights payload (bestReturn / topSellers come as ledger-style rows that
// the client maps to RecentSaleRecord, same as /api/v1/portfolio/insights).
type PortfolioInsightsDTO = Omit<PortfolioInsights, 'bestReturnOfAllTime' | 'topSellersThisMonth'> & {
  bestReturnOfAllTime?: PortfolioLedgerDTO['transactions'][number] | null;
  topSellersThisMonth?: PortfolioLedgerDTO['transactions'] | null;
};

// Response of the consolidated GET /api/v1/portfolio/dashboard endpoint, which
// bundles every section the screen needs into one request. `sections` carries a
// per-section "ok" / "error: ..." status so a slow slice degrades gracefully.
type PortfolioDashboardDTO = {
  currencyCode?: string;
  inventory?: { entries?: DeckEntryDTO[] } | null;
  insights?: PortfolioInsightsDTO | null;
  ranges?: Partial<Record<keyof PortfolioDashboard['ranges'], {
    history?: PortfolioHistoryDTO | null;
    ledger?: PortfolioLedgerDTO | null;
  }>>;
  sections?: Record<string, string>;
};

// Response of GET /api/v1/profiles/{userId}/portfolio/summary — the public
// (non-owner) portfolio headline. Values arrive untrusted and are normalized.
type ProfilePortfolioSummaryDTO = {
  userId?: unknown;
  totalValue?: unknown;
  cardCount?: unknown;
  currency?: unknown;
};

// Response of GET /api/v1/profiles/top-holdings — each collector's priciest
// public holdings, deck-entry shaped (owner-only fields already stripped).
type ProfileTopHoldingsResponseDTO = {
  profiles?: Array<{ userId?: unknown; entries?: DeckEntryDTO[]; available?: unknown }>;
};

// Response of POST /api/v1/profile/avatar — the public URL of the just-stored
// avatar. Value arrives untrusted and is normalized.
type ProfileAvatarUploadResponseDTO = {
  avatarUrl?: unknown;
};

// Response of POST /api/v1/profile/cover — the public URL of the just-stored
// cover banner. Value arrives untrusted and is normalized.
type ProfileCoverUploadResponseDTO = {
  coverUrl?: unknown;
};

// Response of POST /api/v1/post-media — the id of the just-inserted post_media
// row. Value arrives untrusted and is normalized.
type PostMediaUploadResponseDTO = {
  mediaId?: unknown;
};

type SearchResultsDTO = {
  results: CardCandidateDTO[];
  hasMore?: boolean;
  total?: number;
  priceIndexPending?: boolean;
};

type ScanMatchCandidateDTO = {
  rank?: number | null;
  candidate?: CardCandidateDTO | null;
  finalScore?: number | null;
  imageScore?: number | null;
  // Present only when the photo matched an alt-art reference image of the card.
  matchedVariant?: unknown;
  // The card's art-changing printings; absent when it has none.
  printingImages?: unknown;
};

type ScanMatchResponseDTO = {
  scanID?: string | null;
  emptyPocket?: boolean | null;
  topCandidates?: ScanMatchCandidateDTO[] | null;
  candidatePoolSize?: number | null;
  resolverMode?: string | null;
  slabContext?: DeckEntryDTO['slabContext'];
  reviewDisposition?: string | null;
  reviewReason?: string | null;
  confidence?: string | null;
  targetLanguageMismatch?: {
    selected?: string | null;
    detected?: string | null;
    confidence?: number | null;
  } | null;
  performance?: {
    serverProcessingMs?: number | null;
  } | null;
};

type ScanMatchBatchResponseDTO = {
  results?: Array<
    (ScanMatchResponseDTO & { pocketIndex?: number | null; error?: string | null })
  > | null;
  itemCount?: number | null;
};

// Response of POST /api/v1/scan/binder-page/prepare — the stored-page token the
// streamed binder lane's per-pocket matches reference. Values arrive untrusted
// and are normalized.
type BinderPagePrepareResponseDTO = {
  pageToken?: string | null;
  pocketCount?: number | null;
  emptyPocketIndexes?: unknown;
  expiresInSeconds?: number | null;
  cards?: unknown;
};

function normalizePhotoCardBoxes(value: unknown): PhotoCardBox[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): PhotoCardBox[] => {
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : null;
    const indexes = Array.isArray(record?.pocketIndexes)
      ? record.pocketIndexes.filter((index): index is number => Number.isInteger(index) && (index as number) >= 0)
      : [];
    const box = Array.isArray(record?.box) ? record.box.map((n) => Number(n)) : [];
    if (!indexes.length || box.length !== 4 || box.some((n) => !Number.isFinite(n))) {
      return [];
    }
    return [{ pocketIndexes: indexes, box: box as PhotoCardBox['box'], inferred: record?.inferred === true }];
  });
}

type ScanCandidatesResponseDTO = {
  candidates?: ScanMatchCandidateDTO[] | null;
  total?: number | null;
};

type ScanArtifactUploadResponseDTO = {
  enabled?: boolean | null;
  reason?: string | null;
  scanID?: string | null;
  skipped?: boolean | null;
  sourceObjectPath?: string | null;
  normalizedObjectPath?: string | null;
  storage?: string | null;
  uploadedAt?: string | null;
};

type CardTextDTO = {
  number?: string | null;
  rarity?: string | null;
  types?: Array<string | null> | null;
  hp?: string | null;
  stage?: string | null;
  abilities?: Array<{
    name?: string | null;
    type?: string | null;
    text?: string | null;
  }> | null;
  attacks?: Array<{
    name?: string | null;
    cost?: Array<string | null> | null;
    damage?: string | null;
    text?: string | null;
  }> | null;
  weaknesses?: Array<{ type?: string | null; value?: string | null }> | null;
  resistances?: Array<{ type?: string | null; value?: string | null }> | null;
  retreatCost?: Array<string | null> | null;
};

type CardDetailFavoriteContextDTO = {
  favoritedAt?: string | null;
  sinceAddedChangeAmount?: number | null;
  sinceAddedChangePercent?: number | null;
  sinceAddedBaselineDate?: string | null;
};

type CardDetailDTO = {
  card: CardCandidateDTO;
  imageSmallURL?: string | null;
  imageLargeURL?: string | null;
  isFavorite?: boolean | null;
  favoritedAt?: string | null;
  favoriteContext?: CardDetailFavoriteContextDTO | null;
  targetPriceCents?: number | null;
  watchedVariants?: unknown;
  watchTargetsCents?: unknown;
  watchMarketPrices?: unknown;
  watchPrintingLabels?: unknown;
  isLiked?: boolean | null;
  likedAt?: string | null;
  likeCount?: number | null;
  watcherCount?: number | null;
  language?: string | null;
  counterpartCardID?: string | null;
  counterpartLanguage?: string | null;
  printingImages?: unknown;
  cardText?: CardTextDTO | null;
  gradedReference?: unknown;
  artist?: string | null;
  setReleaseDate?: string | null;
};

type CardPriceTrendListDTO = {
  mode?: string | null;
  provider?: string | null;
  rows?: Array<{
    label?: string | null;
    key?: string | null;
    currentPrice?: number | null;
    currencyCode?: string | null;
    points?: Array<number | null> | null;
    trendPct?: number | null;
    insight?: {
      text?: string | null;
      facts?: Array<{ kind?: string | null; value?: number | null }> | null;
    } | null;
  }> | null;
};

type CardConditionHistoryPointDTO = {
  date?: string | null;
  market?: number | null;
  low?: number | null;
  mid?: number | null;
  high?: number | null;
};

type CardConditionHistorySeriesDTO = {
  key?: string | null;
  label?: string | null;
  variantKey?: string | null;
  condition?: string | null;
  grader?: string | null;
  grade?: string | null;
  source?: string | null;
  points?: Array<CardConditionHistoryPointDTO | null> | null;
};

type CardConditionHistoryDTO = {
  cardId?: string | null;
  lane?: string | null;
  currencyCode?: string | null;
  series?: Array<CardConditionHistorySeriesDTO | null> | null;
};

type CardFavoriteDTO = {
  cardID?: string | null;
  cardId?: string | null;
  isFavorite?: boolean | null;
  favoritedAt?: string | null;
  watchVariant?: string | null;
  watchMarketPrice?: unknown;
  watchPrintingLabels?: unknown;
};

type CardLikeDTO = {
  cardID?: string | null;
  cardId?: string | null;
  isLiked?: boolean | null;
  likedAt?: string | null;
};

type RawPricingMatrixDTO = {
  cardID?: string;
  currencyCode?: string;
  variants?: Array<{
    variant?: string;
    variantKey?: string;
    conditions?: Array<{
      code?: string;
      label?: string;
      low?: number | null;
      mid?: number | null;
      market?: number | null;
      high?: number | null;
    }>;
  }>;
};

type CardMarketHistoryDTO = {
  currencyCode: string;
  currentPrice?: number | null;
  points: Array<{
    date: string;
    market?: number | null;
    low?: number | null;
    mid?: number | null;
    high?: number | null;
  }>;
  availableVariants: Array<{
    id: string;
    label: string;
    currentPrice?: number | null;
    aliases?: unknown;
  }>;
  availableConditions: Array<{
    id: string;
    label: string;
    currentPrice?: number | null;
  }>;
  selectedVariant?: string | null;
  selectedCondition?: string | null;
  deltas?: {
    days7?: { priceChange?: number | null; percentChange?: number | null };
    days14?: { priceChange?: number | null; percentChange?: number | null };
    days30?: { priceChange?: number | null; percentChange?: number | null };
  };
  volumeLevel?: 'low' | 'normal' | 'unknown';
  refreshedAt?: string | null;
};

type EbayCompsPriceDTO = {
  amount?: number | null;
  currencyCode?: string | null;
  display?: string | null;
};

type EbayCompsTransactionDTO = {
  id?: string;
  title?: string;
  saleType?: string | null;
  soldAt?: string | null;
  listingDate?: string | null;
  price?: EbayCompsPriceDTO | null;
  currencyCode?: string | null;
  listingURL?: string | null;
  link?: string | null;
  imageURL?: string | null;
};

type EbayCompsDTO = {
  status?: string | null;
  statusReason?: string | null;
  unavailableReason?: string | null;
  transactionCount?: number | null;
  transactions?: EbayCompsTransactionDTO[] | null;
  currencyCode?: string | null;
  searchURL?: string | null;
};

type CardRecentSaleDTO = {
  id?: string | null;
  title?: string | null;
  soldAt?: string | null;
  price?: EbayCompsPriceDTO | null;
  currencyCode?: string | null;
  listingURL?: string | null;
  imageURL?: string | null;
};

type CardRecentSalesDTO = {
  source?: string | null;
  status?: string | null;
  statusReason?: string | null;
  unavailableReason?: string | null;
  fetchedAt?: string | null;
  canRefresh?: boolean | null;
  saleCount?: number | null;
  recentAverage?: {
    amount?: number | null;
    currencyCode?: string | null;
    sampleSize?: number | null;
    windowDays?: number | null;
    latestSoldAt?: string | null;
    oldestSoldAt?: string | null;
  } | null;
  sales?: CardRecentSaleDTO[] | null;
};

type NormalizedCardPricingTrendsPct = {
  days7: number | null;
  days30: number | null;
  days90: number | null;
};

type NormalizedCardCandidate = {
  id: string;
  name: string;
  setName: string;
  number: string;
  imageSmallURL: string;
  imageLargeURL: string;
  isFavorite: boolean;
  rarityBucket?: RarityBucket;
  game?: CardGame;
  catalogSource: CardCatalogSource;
  canonicalCardId: string | null;
  productKind: ProductKind;
  sealedProductType: string | null;
  pricing: {
    currencyCode: string;
    market: number | null;
    variant?: string | null;
    condition?: string | null;
    trendsPct?: NormalizedCardPricingTrendsPct | null;
    // 'graded_reference' when `market` is a graded slab comp shown in place of a
    // missing raw price; grader/grade describe that slab.
    pricingMode?: string | null;
    grader?: string | null;
    grade?: string | null;
    priceStatus?: PriceWithheldStatus | null;
    priceAsOf?: string | null;
  };
  tcgPlayerVariants: TcgPlayerVariantMarketplace[];
  tcgPlayerProductId: string | null;
};

function normalizePricingTrendsPct(
  value: { days7?: number | null; days30?: number | null; days90?: number | null } | null | undefined,
): NormalizedCardPricingTrendsPct | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const days7 = normalizeNumber(value.days7);
  const days30 = normalizeNumber(value.days30);
  const days90 = normalizeNumber(value.days90);
  if (days7 === null && days30 === null && days90 === null) {
    return null;
  }
  return { days7, days30, days90 };
}

function buildLoadResult<T>(
  state: SpotlightRepositoryLoadResult<T>['state'],
  data: T | null,
  errorMessage: string | null = null,
): SpotlightRepositoryLoadResult<T> {
  return {
    state,
    data,
    errorMessage,
  };
}

function buildSearchIndexText(entry: InventoryCardEntry) {
  return [
    entry.name,
    entry.setName,
    entry.cardNumber,
    entry.conditionLabel,
    entry.slabContext?.grader,
    entry.slabContext?.grade,
    entry.slabContext?.variantName,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function buildHistoryInsights(deltas?: CardMarketHistoryDTO['deltas']): CardMarketInsight[] {
  return [
    {
      id: 'week',
      label: 'this week',
      deltaAmount: deltas?.days7?.priceChange ?? null,
      deltaPercent: deltas?.days7?.percentChange ?? null,
    },
    {
      id: 'twoWeeks',
      label: 'last 2 weeks',
      deltaAmount: deltas?.days14?.priceChange ?? null,
      deltaPercent: deltas?.days14?.percentChange ?? null,
    },
    {
      id: 'month',
      label: 'last month',
      deltaAmount: deltas?.days30?.priceChange ?? null,
      deltaPercent: deltas?.days30?.percentChange ?? null,
    },
  ];
}

function mapDeckCondition(condition?: string | null) {
  switch (condition) {
    case 'near_mint':
      return { label: 'Near Mint', shortLabel: 'NM' };
    case 'lightly_played':
      return { label: 'Lightly Played', shortLabel: 'LP' };
    case 'moderately_played':
      return { label: 'Moderately Played', shortLabel: 'MP' };
    case 'heavily_played':
      return { label: 'Heavily Played', shortLabel: 'HP' };
    case 'damaged':
      return { label: 'Damaged', shortLabel: 'DMG' };
    default:
      return { label: undefined, shortLabel: undefined };
  }
}

function formatShortDate(isoDate: string) {
  const isDateOnly = !isoDate.includes('T');
  const date = new Date(isDateOnly ? `${isoDate}T12:00:00.000Z` : isoDate);
  if (Number.isNaN(date.valueOf())) {
    return 'Today';
  }

  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(isDateOnly ? { timeZone: 'UTC' } : {}),
  });
}

function parseDateOnly(isoDate: string) {
  const normalized = isoDate.includes('T') ? isoDate.slice(0, 10) : isoDate;
  const date = new Date(`${normalized}T12:00:00.000Z`);
  return Number.isNaN(date.valueOf()) ? null : date;
}

function formatMonthYearLabel(isoDate: string) {
  const date = parseDateOnly(isoDate);
  if (!date) {
    return formatShortDate(isoDate);
  }

  return date.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatRangeLabel(startISO: string, endISO: string) {
  const startLabel = formatShortDate(startISO);
  const endLabel = formatShortDate(endISO);
  return startLabel === endLabel ? startLabel : `${startLabel} - ${endLabel}`;
}

function startOfWeekMonday(date: Date) {
  const next = new Date(date);
  const day = next.getUTCDay();
  const delta = day === 0 ? -6 : 1 - day;
  next.setUTCDate(next.getUTCDate() + delta);
  return next;
}

function endOfWeekSunday(date: Date) {
  const next = startOfWeekMonday(date);
  next.setUTCDate(next.getUTCDate() + 6);
  return next;
}

function formatDateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function conditionCodeFromLabel(
  conditionLabel?: string | null,
): Exclude<InventoryCardEntry['conditionCode'], undefined> | null {
  switch ((conditionLabel ?? '').trim().toLowerCase()) {
    case 'near mint':
    case 'nm':
    case 'near_mint':
      return 'near_mint';
    case 'lightly played':
    case 'lp':
    case 'lightly_played':
      return 'lightly_played';
    case 'moderately played':
    case 'mp':
    case 'moderately_played':
      return 'moderately_played';
    case 'heavily played':
    case 'hp':
    case 'heavily_played':
      return 'heavily_played';
    case 'damaged':
    case 'dmg':
      return 'damaged';
    default:
      return null;
  }
}

function formatSoldAtLabel(isoDate: string) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.valueOf())) {
    return 'Sold recently';
  }

  return `Sold on ${date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })}`;
}

function formatTradedAtLabel(isoDate: string) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.valueOf())) {
    return 'Traded recently';
  }

  return `Traded on ${date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })}`;
}

function cleanedTcgPlayerToken(value?: string | null, gameKeyword = 'pokemon') {
  // Decompose accented chars (é→e), lowercase, keep apostrophes and slashes
  const normalized = (value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Strip a redundant game-name prefix so set names like "Pokémon Card 151" (or
  // "One Piece Card Game …") don't double up the keyword the query opens with.
  const cleaned = normalized
    .replace(/[^a-z0-9/' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const prefix = `${gameKeyword} `;
  return (cleaned.startsWith(prefix) ? cleaned.slice(prefix.length) : cleaned) || null;
}

function buildTcgPlayerSearchUrl(params: {
  name: string;
  cardNumber: string;
  setName: string;
  /** Absent means Pokémon — see `cardGameCapabilities`. */
  game?: CardGame;
}) {
  // The game's own word, not a hardcoded "pokemon": this URL is served as the
  // card detail's `marketplaceUrl`, and a One Piece card searching TCGplayer
  // for "pokemon OP16-001" finds nothing.
  const gameKeyword = marketplaceKeywordForGame(params.game);
  const query = [
    gameKeyword,
    cleanedTcgPlayerToken(params.setName, gameKeyword),
    cleanedTcgPlayerToken(params.name, gameKeyword),
    cleanedTcgPlayerToken(params.cardNumber.replace(/^#/, ''), gameKeyword),
  ]
    .filter(Boolean)
    .join(' ');

  if (!query || query === gameKeyword) {
    return null;
  }

  // Encode manually: spaces as "+", slashes and apostrophes unencoded (matches TCGPlayer's own format)
  const encodedQ = encodeURIComponent(query)
    .replace(/%20/g, '+')
    .replace(/%2F/g, '/')
    .replace(/%27/g, "'");
  return `https://www.tcgplayer.com/search/all/product?q=${encodedQ}&view=grid`;
}

function buildDetailQueryParams(query: CardDetailQuery) {
  const detailQuery = new URLSearchParams();
  if (query.slabContext?.grader) {
    detailQuery.set('grader', query.slabContext.grader);
  }
  if (query.slabContext?.grade) {
    detailQuery.set('grade', query.slabContext.grade);
  }
  if (query.slabContext?.certNumber) {
    detailQuery.set('cert', query.slabContext.certNumber);
  }
  if (query.slabContext?.variantName) {
    detailQuery.set('variant', query.slabContext.variantName);
  }

  return detailQuery;
}

function buildRawDefaultMarketHistoryQuery(query: CardDetailQuery) {
  const historyQuery = buildDetailQueryParams(query);
  historyQuery.set('days', '30');
  if (!query.slabContext?.grader && !query.slabContext?.grade) {
    historyQuery.set('condition', 'NM');
  }

  return historyQuery;
}

function buildInventoryEntriesQueryParams(query?: InventoryEntriesQuery) {
  const params = new URLSearchParams();
  if (query?.favoritesOnly) {
    params.set('favorites', '1');
  }
  if (query?.includeInactive) {
    params.set('includeInactive', '1');
  }
  // Left off entirely for "all", so the request is byte-identical to what a
  // pre-multi-collection client sends.
  const collectionID = query?.collectionID?.trim();
  if (collectionID && collectionID !== ALL_COLLECTIONS_ID) {
    params.set('collectionId', collectionID);
  }
  return params;
}

function buildProfileDeckEntriesQueryParams(query?: ProfileDeckEntriesQuery) {
  const params = new URLSearchParams();
  if (query?.limit != null) {
    params.set('limit', String(Math.max(1, Math.min(Math.trunc(query.limit), 200))));
  }
  if (query?.offset != null) {
    params.set('offset', String(Math.max(0, Math.trunc(query.offset))));
  }
  return params;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeString(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Optional alt-art printing image fields; absent/blank → omitted (the card image shows). */
function normalizePrintingImageFields(value: PrintingImageDTO | null | undefined): PrintingImageFields {
  const printingImageUrl = normalizeString(value?.printingImageUrl);
  const printingImageSmallUrl = normalizeString(value?.printingImageSmallUrl);
  return {
    ...(printingImageUrl ? { printingImageUrl } : {}),
    ...(printingImageSmallUrl ? { printingImageSmallUrl } : {}),
  };
}

function normalizeNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeBoolean(value: unknown) {
  return typeof value === 'boolean' ? value : null;
}

/**
 * A 0..1 normalized box, or null when the field is absent/malformed/degenerate.
 * Used by the "Who's That Pokémon" segmentation geometry, which is entirely
 * optional — every consumer must handle null.
 */
function normalizeNormalizedBox(value: unknown): NormalizedBox | null {
  if (!isRecord(value)) {
    return null;
  }
  const x = normalizeNumber(value.x);
  const y = normalizeNumber(value.y);
  const width = normalizeNumber(value.width);
  const height = normalizeNumber(value.height);
  if (x == null || y == null || width == null || height == null) {
    return null;
  }
  if (width <= 0 || height <= 0) {
    return null;
  }
  return { x, y, width, height };
}

/** Ordered 0..1 normalized outline points, or null when unusable. */
function normalizeNormalizedOutline(value: unknown): NormalizedPoint[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const points: NormalizedPoint[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const x = normalizeNumber(entry.x);
    const y = normalizeNumber(entry.y);
    if (x == null || y == null) {
      continue;
    }
    points.push({ x, y });
  }
  // Too few points to describe a shape — treat as absent.
  return points.length >= 8 ? points : null;
}

/** One collection row from the server, or null when it is unusable (no id/name). */
function mapCollection(value: unknown): Collection | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = normalizeString(value.id);
  if (!id) {
    return null;
  }
  return {
    id,
    name: normalizeString(value.name) ?? 'Collection',
    sortOrder: normalizeNumber(value.sortOrder) ?? 0,
    createdAt: normalizeString(value.createdAt) ?? '',
    cardCount: normalizeNumber(value.cardCount) ?? 0,
    totalValue: normalizeNumber(value.totalValue) ?? 0,
    isDefault: normalizeBoolean(value.isDefault) ?? false,
    hidden: normalizeBoolean(value.hidden) ?? false,
    coverImageUrl: normalizeString(value.coverImageUrl) ?? null,
  };
}

function mapCollectionsSnapshot(value: unknown): CollectionsSnapshot {
  const record = isRecord(value) ? value : {};
  const collections = Array.isArray(record.collections)
    ? record.collections.map(mapCollection).filter((entry): entry is Collection => entry !== null)
    : [];
  const allRecord = isRecord(record.all) ? record.all : {};
  return {
    collections,
    // Fall back to the first collection so the client always has a real target
    // for adds even if the server omits the field.
    defaultCollectionID:
      normalizeString(record.defaultCollectionID) ?? collections[0]?.id ?? '',
    all: {
      cardCount: normalizeNumber(allRecord.cardCount) ?? 0,
      totalValue: normalizeNumber(allRecord.totalValue) ?? 0,
    },
  };
}

// Row-sparkline series: an array of finite numbers, or null when the backend
// omitted/truncated the sparkline (or sent something malformed). Non-finite
// members are dropped rather than failing the whole series.
function normalizeSparkPoints(value: unknown): number[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const points = value.filter((point): point is number => typeof point === 'number' && Number.isFinite(point));
  return points.length > 0 ? points : null;
}

// --- Watchlist deal radar -------------------------------------------------
// Mirrors the backend's own clamp (server.py DEFAULT/MAX_DEAL_ALERT_LIMIT) so a
// caller's limit is already legal by the time it reaches the wire.
const DEFAULT_DEAL_ALERT_LIMIT = 50;
const MAX_DEAL_ALERT_LIMIT = 200;

// Every normalizer below degrades instead of throwing: a malformed row is
// dropped, a malformed field falls back, and a malformed page becomes an empty
// page. The radar is an optional surface — it must never be able to take a
// screen down.

/** Integer USD cents, or null when the field is absent/malformed. */
function normalizeCentsOrNull(value: unknown): number | null {
  const amount = normalizeNumber(value);
  return amount === null ? null : Math.round(amount);
}

const DEAL_ALERT_KIND_VALUES: readonly DealAlertKind[] = [
  'under_added',
  'trailing_low',
  'drawdown_30d',
  'since_watched',
  'target_hit',
  'new_low',
];

const DEAL_LIQUIDITY_TIERS: readonly DealLiquidityTier[] = ['often', 'fewer', 'rarely', 'none'];

// A missing tier is an older server, which only ever alerted liquid cards.
function normalizeDealLiquidityTier(value: unknown): DealLiquidityTier {
  const tier = normalizeString(value)?.toLowerCase();
  return DEAL_LIQUIDITY_TIERS.includes(tier as DealLiquidityTier)
    ? (tier as DealLiquidityTier)
    : 'often';
}

const WATCH_TARGET_STATES: readonly WatchTargetState[] = ['hit', 'close', 'far', 'none'];

/**
 * The favorites row's `target` read. undefined = the field is absent (older
 * server) so callers fall back to client math; a malformed object degrades to
 * the same undefined rather than a half-trusted read.
 */
export function normalizeWatchTarget(value: unknown): WatchTarget | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const rawState = normalizeString(value.state)?.toLowerCase();
  const servedDirection = value.direction === 'up' || value.direction === 'down' ? value.direction : undefined;
  /*
    A server from before up targets (2026-11-29) has no `direction`. Its
    'below' meant "set at/above the price": an up target, not yet reached. Its
    'hit' was only ever a downward one.
  */
  const legacyBelow = rawState === 'below' && !servedDirection;
  const state = (legacyBelow ? 'far' : rawState) as WatchTargetState | undefined;
  if (!state || !WATCH_TARGET_STATES.includes(state)) {
    return undefined;
  }
  const direction = servedDirection ?? (legacyBelow ? 'up' : state === 'hit' ? 'down' : undefined);
  const hitBy = value.hitBy === 'market' || value.hitBy === 'listing' ? value.hitBy : null;
  const suggestions: WatchTargetSuggestion[] = Array.isArray(value.suggestions)
    ? value.suggestions.flatMap((item) => {
        if (!isRecord(item)) {
          return [];
        }
        const kind = normalizeString(item.kind);
        const priceUsd = normalizeNumber(item.priceUsd);
        return kind && priceUsd !== null && priceUsd > 0 ? [{ kind, priceUsd }] : [];
      })
    : [];
  const listing = isRecord(value.cheapestListing) ? value.cheapestListing : null;
  const listingPrice = listing ? normalizeNumber(listing.priceUsd) : null;
  const listingUrl = listing ? normalizeString(listing.url) : null;
  const echoCents = normalizeNumber(value.targetPriceCents);
  return {
    state,
    hitBy,
    ...(direction ? { direction } : {}),
    ...(echoCents !== null && echoCents > 0 ? { targetPriceCents: Math.round(echoCents) } : {}),
    distanceUsd: normalizeNumber(value.distanceUsd),
    distancePct: normalizeNumber(value.distancePct),
    startPriceUsd: normalizeNumber(value.startPriceUsd),
    momentum30dUsd: normalizeNumber(value.momentum30dUsd),
    suggestions,
    // A listing nobody can open is not shown.
    cheapestListing: listing && listingPrice !== null && listingPrice > 0 && listingUrl
      ? {
          priceUsd: listingPrice,
          url: listingUrl,
          source: normalizeString(listing.source) ?? 'ebay',
          seenAt: normalizeString(listing.seenAt) ?? null,
        }
      : null,
  };
}

/** The watch's list key: one row per (card, printing); '' = main printing. */
export function buildWatchKey(cardId: string, watchVariant: string | null | undefined): string {
  return `${cardId}|${watchVariant ?? ''}`;
}

/** Wire printing → client: '' (main printing) and blanks become null. */
function normalizeWatchVariant(value: unknown): string | null {
  return normalizeString(value) ?? null;
}

/** The request field for a printing; main printing sends nothing (old-server safe). */
function watchVariantParam(options: CardWatchOptions | undefined): string | null {
  const variant = options?.variant?.trim();
  return variant ? variant : null;
}

function normalizeWatchedVariants(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  // '' is meaningful here (the main printing), so strings are kept verbatim.
  return Array.from(new Set(value.filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())));
}

function normalizeWatchTargets(value: unknown): Record<string, number | null> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const targets: Record<string, number | null> = {};
  for (const [key, cents] of Object.entries(value)) {
    targets[key.trim()] = normalizeCentsOrNull(cents);
  }
  return targets;
}

function normalizeWatchMarketPrices(value: unknown): Record<string, number | null> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const prices: Record<string, number | null> = {};
  for (const [key, price] of Object.entries(value)) {
    prices[key.trim()] = normalizeNumber(price) ?? null;
  }
  return prices;
}

function normalizeWatchPrintingLabels(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const labels: Record<string, string> = {};
  for (const [key, label] of Object.entries(value)) {
    const normalized = normalizeString(label);
    if (key.trim() && normalized) {
      labels[key.trim()] = normalized;
    }
  }
  return labels;
}

/**
 * An unknown kind falls back to `under_added` rather than dropping the alert: a
 * signal the server adds later should still render as a deal, just generically.
 */
function normalizeDealAlertKind(value: unknown): DealAlertKind {
  const kind = normalizeString(value)?.toLowerCase();
  return DEAL_ALERT_KIND_VALUES.includes(kind as DealAlertKind)
    ? (kind as DealAlertKind)
    : 'under_added';
}

const RAW_EBAY_VERIFICATION_TIERS: readonly RawEbayVerificationTier[] = [
  'scrydex',
  'aspects',
  'title',
];

function normalizeRawEbayVerificationTier(value: unknown): RawEbayVerificationTier | null {
  const tier = normalizeString(value)?.toLowerCase();
  return RAW_EBAY_VERIFICATION_TIERS.includes(tier as RawEbayVerificationTier)
    ? (tier as RawEbayVerificationTier)
    : null;
}

function normalizeRawEbayBuyingOption(value: unknown): RawEbayBuyingOption {
  return normalizeString(value)?.toLowerCase() === 'auction' ? 'auction' : 'fixed_price';
}

function normalizeDealBaselineSource(value: unknown): DealBaselineSource | null {
  return value === 'market' || value === 'sales' || value === 'added' ? value : null;
}

/** One deal-alert row, or null when it has no id (nothing can be stamped). */
function buildDealAlert(value: unknown): DealAlert | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = normalizeString(value.id);
  if (!id) {
    return null;
  }
  return {
    id,
    // The wire says cardID/listingID; the client type says cardId/listingId.
    cardId: normalizeString(value.cardID) ?? normalizeString(value.cardId) ?? '',
    cardName: normalizeString(value.cardName),
    imageUrl: normalizeString(value.imageUrl),
    listingId: normalizeString(value.listingID) ?? normalizeString(value.listingId) ?? '',
    variantKey: normalizeWatchVariant(value.variantKey),
    kind: normalizeDealAlertKind(value.kind),
    tier: normalizeDealLiquidityTier(value.tier),
    tierLabel: normalizeString(value.tierLabel),
    lowestSeenCents: normalizeCentsOrNull(value.lowestSeenCents),
    totalCents: normalizeCentsOrNull(value.totalCents) ?? 0,
    priceCents: normalizeCentsOrNull(value.priceCents),
    shippingCents: normalizeCentsOrNull(value.shippingCents),
    baselineCents: normalizeCentsOrNull(value.baselineCents) ?? 0,
    baselineSource: normalizeDealBaselineSource(value.baselineSource),
    listingEndsAt: normalizeString(value.listingEndsAt),
    expiredAt: normalizeString(value.expiredAt),
    marketCents: normalizeCentsOrNull(value.marketCents),
    discountPct: normalizeNumber(value.discountPct),
    savingsCents: normalizeCentsOrNull(value.savingsCents),
    url: normalizeString(value.url),
    verificationTier: normalizeRawEbayVerificationTier(value.verificationTier),
    createdAt: normalizeString(value.createdAt),
    seenAt: normalizeString(value.seenAt),
    tappedAt: normalizeString(value.tappedAt),
  };
}

const EMPTY_DEAL_ALERTS_PAGE: DealAlertsPage = { alerts: [], limit: 0, unseenCount: 0 };

function buildDealAlertsPage(value: unknown, requestedLimit: number): DealAlertsPage {
  if (!isRecord(value)) {
    return { ...EMPTY_DEAL_ALERTS_PAGE, limit: requestedLimit };
  }
  const alerts = Array.isArray(value.alerts)
    ? value.alerts.map(buildDealAlert).filter((alert): alert is DealAlert => alert !== null)
    : [];
  return {
    alerts,
    limit: normalizeInteger(value.limit, requestedLimit),
    // ALL-TIME unseen count, straight from the server. Never recomputed from
    // `alerts` — the page is capped and the badge is not.
    unseenCount: normalizeInteger(value.unseenCount, 0),
  };
}

/**
 * Push prefs from the wire. A missing or malformed flag falls back to TRUE —
 * the server's own default — so a partial payload can never be read as an
 * opt-out. There is no null/failed shape here on purpose: the callers that need
 * to distinguish a failed WRITE use `NotificationPrefsResult`.
 */
function buildNotificationPrefs(value: unknown): NotificationPrefs {
  if (!isRecord(value)) {
    return { dealAlertsEnabled: true, targetHitsEnabled: true };
  }
  return {
    dealAlertsEnabled: normalizeBoolean(value.dealAlertsEnabled) ?? true,
    targetHitsEnabled: normalizeBoolean(value.targetHitsEnabled) ?? true,
  };
}

/** AI settings from the wire (snake_case); anything malformed is null, not "off". */
function buildAiSettings(value: unknown): AiSettings | null {
  if (!isRecord(value)) {
    return null;
  }
  const allowMcpEdits = normalizeBoolean(value.allow_mcp_edits);
  return allowMcpEdits == null ? null : { allowMcpEdits };
}

/** Alert switches from the wire; a missing/malformed flag reads as ON (the server default). */
function buildAlertPreferences(value: unknown): AlertPreferences {
  const record = isRecord(value) ? value : {};
  return {
    dealAlertsEnabled: normalizeBoolean(record.dealAlertsEnabled) ?? true,
    priceMovesEnabled: normalizeBoolean(record.priceMovesEnabled) ?? true,
    weeklySummaryEnabled: normalizeBoolean(record.weeklySummaryEnabled) ?? true,
    milestoneAlertsEnabled: normalizeBoolean(record.milestoneAlertsEnabled) ?? true,
  };
}

function buildCardFavoriteTarget(value: unknown, fallbackCardId: string): CardFavoriteTarget | null {
  if (!isRecord(value)) {
    return null;
  }
  return {
    cardId:
      normalizeString(value.cardID) ?? normalizeString(value.cardId) ?? fallbackCardId,
    watchVariant: normalizeWatchVariant(value.watchVariant ?? value.variant),
    targetPriceCents: normalizeCentsOrNull(value.targetPriceCents),
    targetCurrency: normalizeString(value.targetCurrency),
    targetSetAt: normalizeString(value.targetSetAt),
    targetTriggeredAt: normalizeString(value.targetTriggeredAt),
  };
}

/** One validated raw eBay listing, or null when it has no title to render. */
function buildRawEbayListingCandidate(value: unknown): RawEbayListingCandidate | null {
  if (!isRecord(value)) {
    return null;
  }
  const title = normalizeString(value.title);
  if (!title) {
    return null;
  }
  return {
    itemId: normalizeString(value.itemID) ?? normalizeString(value.legacyItemID),
    title,
    itemUrl: normalizeString(value.itemURL),
    imageUrl: normalizeString(value.imageURL),
    // DOLLARS on this lane, not cents — see RawEbayListingCandidate.
    priceDollars: normalizeNumber(value.priceAmount),
    shippingDollars: normalizeNumber(value.shippingAmount),
    shippingKnown: normalizeBoolean(value.shippingKnown) ?? false,
    totalDollars: normalizeNumber(value.totalAmount),
    currencyCode: normalizeCurrencyCode(value.currencyCode),
    buyingOption: normalizeRawEbayBuyingOption(value.buyingOption),
    auctionEndAt: normalizeString(value.auctionEndAt),
    auctionMinutesRemaining: normalizeNumber(value.auctionMinutesRemaining),
    verification: normalizeRawEbayVerificationTier(value.verification),
    isGraded: normalizeBoolean(value.isGraded) ?? false,
  };
}

/**
 * The "eBay is off / unreachable" shape. Callers render nothing for this, which
 * is why a transport failure returns it instead of throwing.
 */
function unavailableRawEbayListings(
  cardId: string,
  unavailableReason: string,
  variant?: string | null,
): RawEbayListingsResponse {
  return {
    cardId,
    status: 'unavailable',
    statusReason: null,
    unavailableReason,
    cached: false,
    variant: normalizeString(variant),
    candidates: [],
    candidateCount: 0,
    listingCount: 0,
  };
}

function buildRawEbayListingsResponse(
  value: unknown,
  fallbackCardId: string,
): RawEbayListingsResponse {
  if (!isRecord(value)) {
    return unavailableRawEbayListings(fallbackCardId, 'invalid_response');
  }
  // `listings` (the unvalidated page) is read only for its COUNT. Consumers get
  // `candidates`, which is validated, cheapest-total-first and limit-capped.
  const candidates = Array.isArray(value.candidates)
    ? value.candidates
      .map(buildRawEbayListingCandidate)
      .filter((candidate): candidate is RawEbayListingCandidate => candidate !== null)
    : [];
  const status = normalizeString(value.status) === 'unavailable' ? 'unavailable' : 'available';
  return {
    cardId: normalizeString(value.cardID) ?? normalizeString(value.cardId) ?? fallbackCardId,
    status,
    statusReason: normalizeString(value.statusReason),
    unavailableReason: normalizeString(value.unavailableReason),
    cached: normalizeBoolean(value.cached) ?? false,
    variant: normalizeString(value.variant),
    candidates,
    candidateCount: normalizeInteger(value.candidateCount, candidates.length),
    listingCount: normalizeInteger(
      value.listingCount,
      Array.isArray(value.listings) ? value.listings.length : 0,
    ),
  };
}

function normalizeInteger(value: unknown, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.round(value))
    : fallback;
}

function normalizeCurrencyCode(value: unknown) {
  return normalizeString(value)?.toUpperCase() ?? 'USD';
}

// Backend sends 'English'/'Japanese'; the app uses lowercase ScannerCardLanguage.
function normalizeCardLanguage(value: unknown): ScannerCardLanguage | null {
  const text = normalizeString(value)?.toLowerCase();
  if (text === 'english' || text === 'japanese') {
    return text;
  }
  return null;
}

// The backend sends `gradedReference` ONLY for graded-only cards (no raw price):
// the headline graded lane the PDP should open on. Null/malformed → null so the
// PDP keeps the raw default.
function normalizeGradedReference(value: unknown): CardDetailGradedReference | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const grader = normalizeString(record.grader);
  if (!grader) {
    return null;
  }
  const grade = normalizeString(record.grade);
  return {
    grader,
    grade,
    market: normalizeNumber(record.market),
    currencyCode: normalizeCurrencyCode(record.currencyCode),
    label: normalizeString(record.label) ?? [grader, grade].filter(Boolean).join(' '),
  };
}

function normalizeConditionCode(condition?: string | null): InventoryCardEntry['conditionCode'] {
  switch (condition) {
    case 'near_mint':
    case 'lightly_played':
    case 'moderately_played':
    case 'heavily_played':
    case 'damaged':
      return condition;
    default:
      return null;
  }
}

export function toMarketHistoryConditionCode(condition?: string | null): string | null {
  const trimmed = condition?.trim();
  if (!trimmed) {
    return null;
  }
  switch (trimmed.toLowerCase()) {
    case 'nm':
    case 'near_mint':
    case 'near mint':
      return 'NM';
    case 'lp':
    case 'lightly_played':
    case 'lightly played':
      return 'LP';
    case 'mp':
    case 'moderately_played':
    case 'moderately played':
      return 'MP';
    case 'hp':
    case 'heavily_played':
    case 'heavily played':
      return 'HP';
    case 'dm':
    case 'dmg':
    case 'damaged':
      return 'DM';
    default:
      return trimmed.toUpperCase();
  }
}

function normalizeImageUrl(value: unknown, baseUrl?: string) {
  const trimmed = normalizeString(value);
  if (!trimmed) {
    return '';
  }

  if (/^(?:data|blob|file|content):/i.test(trimmed)) {
    return trimmed;
  }

  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      return /^(?:https?):$/i.test(url.protocol) ? url.toString() : '';
    } catch {
      return '';
    }
  }

  if (baseUrl && /^(?:\/|\.{1,2}\/)/.test(trimmed)) {
    try {
      return new URL(trimmed, baseUrl).toString();
    } catch {
      return '';
    }
  }

  return '';
}

function pickImageUrl(candidates: unknown[], baseUrl?: string) {
  for (const candidate of candidates) {
    const imageUrl = normalizeImageUrl(candidate, baseUrl);
    if (imageUrl) {
      return imageUrl;
    }
  }

  return '';
}

const NO_CARD_NUMBER = '--';

function normalizeCardNumber(value: unknown) {
  return normalizeString(value) ?? NO_CARD_NUMBER;
}

// '' for an unnumbered card (the '--' placeholder): display sites drop an empty
// number, whereas "#--" leaked into every row, share text and search query.
function withCardNumberPrefix(value: string) {
  if (!value.trim() || value.trim() === NO_CARD_NUMBER) {
    return '';
  }
  return value.startsWith('#') ? value : `#${value}`;
}

// The server owns the rarity→bucket mapping; the client only checks that a
// served value is one of the known bucket keys. Unknown/missing values map to
// undefined so the card simply matches no rarity filter chip (never crashes).
function normalizeRarityBucket(value: unknown): RarityBucket | undefined {
  return typeof value === 'string' && (RARITY_BUCKET_VALUES as readonly string[]).includes(value)
    ? (value as RarityBucket)
    : undefined;
}

// Which TCG a card belongs to, validated against the games THIS BUILD knows.
//
// Returns `undefined` for both an absent value (a backend predating multi-game)
// and a game shipped after this build (a newer backend than this app). Both
// collapse to undefined on purpose, because every capability helper already
// reads undefined as Pokémon — so an unrecognised game degrades to the default
// lane rather than crashing a lookup or blanking the card's pricing UI.
function normalizeCardGame(value: unknown): CardGame | undefined {
  return typeof value === 'string' && (CARD_GAMES as readonly string[]).includes(value)
    ? (value as CardGame)
    : undefined;
}

// TCGplayer-only card ids: `tcgplayer-<productId>` (Pokémon) or
// `<game>~tcgplayer-<productId>`. NOT `tcgp-` — that is Scrydex's TCG Pocket.
const TCGPLAYER_ONLY_CARD_ID_PATTERN = /(?:^|~)tcgplayer-\d+$/;

// Where the card's catalog row comes from. Anything but an explicit
// 'tcgplayer' is the normal Scrydex catalog — including an absent field (older
// server) and an unknown value (newer server). The id pattern is a fallback
// for payloads that dropped the field, so a TCGplayer-only card can never
// grow Pokémon's graded lanes.
function normalizeCatalogSource(value: unknown, cardId?: string | null): CardCatalogSource {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (raw === 'tcgplayer') {
    return 'tcgplayer';
  }
  if (!raw && cardId && TCGPLAYER_ONLY_CARD_ID_PATTERN.test(cardId)) {
    return 'tcgplayer';
  }
  return 'scrydex';
}

// Search results say "sealed" via supertype/subtypes; card detail says it via
// productKind/sealedProductType. Anything else is a card.
function normalizeProductKind(candidate: CardCandidateDTO | null | undefined): {
  productKind: ProductKind;
  sealedProductType: string | null;
} {
  const explicitKind = normalizeString(candidate?.productKind)?.toLowerCase();
  const isSealed = explicitKind
    ? explicitKind === 'sealed'
    : normalizeString(candidate?.supertype)?.toLowerCase() === 'sealed';
  if (!isSealed) {
    return { productKind: 'card', sealedProductType: null };
  }
  const firstSubtype = Array.isArray(candidate?.subtypes)
    ? candidate.subtypes.map((subtype) => normalizeString(subtype)).find(Boolean) ?? null
    : null;
  return {
    productKind: 'sealed',
    sealedProductType: normalizeString(candidate?.sealedProductType) ?? firstSubtype,
  };
}

export function normalizePriceWithheldStatus(value: unknown): PriceWithheldStatus | null {
  return value === 'stale' || value === 'untrusted' ? value : null;
}

function normalizeCardCandidate(candidate: CardCandidateDTO | null | undefined, baseUrl?: string) {
  const id = normalizeString(candidate?.id);
  const name = normalizeString(candidate?.name);
  const setName = normalizeString(candidate?.setName);
  // Unnumbered promos (e.g. JP Game Boy Dragonite, Ancient Mew) have a blank
  // collector number but are valid, selectable cards. Don't gate visibility on
  // `number` — default it to '--' so these don't silently drop out of scan
  // candidates. id + name + setName already identify the candidate.
  const number = normalizeCardNumber(candidate?.number);

  if (!id || !name || !setName) {
    return null;
  }

  return {
    id,
    name,
    setName,
    number,
    imageSmallURL: normalizeImageUrl(candidate?.imageSmallURL, baseUrl),
    imageLargeURL: normalizeImageUrl(candidate?.imageLargeURL, baseUrl),
    isFavorite: normalizeBoolean(candidate?.isFavorite) ?? false,
    rarityBucket: normalizeRarityBucket(candidate?.rarityBucket),
    // Read off the wire ONCE, here, because every card-shaped record in the app
    // (scan candidate, search result, collection entry, card detail) is built
    // from this normalizer. Dropping it here is what would leave the capability
    // helpers permanently answering "Pokémon" for a One Piece card.
    game: normalizeCardGame(candidate?.game),
    catalogSource: normalizeCatalogSource(candidate?.catalogSource, id),
    canonicalCardId: normalizeString(candidate?.canonicalCardId),
    ...normalizeProductKind(candidate),
    pricing: {
      currencyCode: normalizeCurrencyCode(candidate?.pricing?.currencyCode),
      market: normalizeNumber(candidate?.pricing?.market),
      variant: normalizeString(candidate?.pricing?.variant),
      condition: normalizeString(candidate?.pricing?.payload?.condition),
      trendsPct: normalizePricingTrendsPct(candidate?.pricing?.trendsPct ?? null),
      pricingMode: normalizeString(candidate?.pricing?.pricingMode),
      grader: normalizeString(candidate?.pricing?.grader),
      grade: normalizeString(candidate?.pricing?.grade),
      priceStatus: normalizePriceWithheldStatus(candidate?.pricing?.priceStatus),
      priceAsOf: normalizeString(candidate?.pricing?.priceAsOf),
    },
    tcgPlayerVariants: normalizeTcgPlayerVariants(candidate?.sourcePayload?.variants),
    tcgPlayerProductId: normalizeTcgPlayerProductId(candidate?.tcgplayerProductId),
  } satisfies NormalizedCardCandidate;
}

// A TCGplayer product id is all digits; anything else is treated as absent.
function normalizeTcgPlayerProductId(value: unknown): string | null {
  const text = typeof value === 'number' && Number.isFinite(value)
    ? String(Math.trunc(value))
    : normalizeString(value);
  return text && /^\d+$/.test(text) ? text : null;
}

// Carry only the printing name + marketplace ids from the Scrydex sourcePayload
// so the PDP can deep-link "View on TCGplayer" to the exact per-printing product
// page. Defensive against missing/oddly-shaped JSON.
function normalizeTcgPlayerVariants(
  variants: NonNullable<CardCandidateDTO['sourcePayload']>['variants'],
): TcgPlayerVariantMarketplace[] {
  if (!Array.isArray(variants)) {
    return [];
  }
  const normalized: TcgPlayerVariantMarketplace[] = [];
  for (const variant of variants) {
    if (!variant || typeof variant !== 'object') {
      continue;
    }
    const marketplaces = Array.isArray(variant.marketplaces)
      ? variant.marketplaces
          .filter(
            (entry): entry is NonNullable<typeof entry> => !!entry && typeof entry === 'object',
          )
          .map((entry) => ({ name: entry.name ?? null, product_id: entry.product_id ?? null }))
      : [];
    normalized.push({ name: variant.name ?? null, marketplaces });
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Multipart scan transport
//
// Scan images used to travel as ~150KB+ base64 strings inside JSON bodies,
// which burns JS-thread time on encode + GC (worst on budget Android phones).
// The default transport for POST /api/v1/scan/visual-match and
// POST /api/v1/scan-artifacts is now multipart/form-data:
//   - part `payload`: the same JSON body minus the base64 image field(s)
//   - part `normalized_image` (+ optional `source_image` for scan-artifacts):
//     JPEG file parts the OS streams natively from disk.
// Older backends without multipart answer 404/405/415 — and, critically, the
// CURRENTLY DEPLOYED backends answer 400 ("Invalid JSON body") because their
// JSON reader chokes on the multipart body. All four fall back to the
// JSON+base64 request for that call AND remember the failure for the rest of
// the app session so later scans go straight to JSON. A scan must never hard-
// fail just because multipart is unsupported. (A genuine post-upgrade 400
// costs one extra JSON attempt, which will surface the same 400 — correct,
// just slightly slower on a path that is already an error path.)
// ---------------------------------------------------------------------------

let scanMultipartUnsupportedThisSession = false;

export function __resetScanMultipartSupportForTests() {
  scanMultipartUnsupportedThisSession = false;
}

function canAttemptScanMultipart() {
  return !scanMultipartUnsupportedThisSession && typeof FormData === 'function';
}

function markScanMultipartUnsupported() {
  scanMultipartUnsupportedThisSession = true;
}

function isMultipartUnsupportedError(error: SpotlightRepositoryRequestError) {
  const status = error.status;
  // 404/405/415: standard "endpoint/method/media-type unsupported".
  if (status === 404 || status === 405 || status === 415) {
    return true;
  }
  // 400: pre-multipart backends answer "Invalid JSON body". A multipart-aware
  // backend's own 400s ("multipart body is malformed" = truncated upload on a
  // weak uplink) prove support, so they must not latch the bigger JSON body.
  // 502 is NOT here: under congestion it is a transient proxy error (retried).
  return status === 400 && !/multipart/i.test(error.message);
}

function scannerImageFileUri(
  image: { fileUri?: string | null } | null | undefined,
): string | null {
  return normalizeString(image?.fileUri);
}

// React Native's fetch uploads `{ uri, name, type }` FormData entries by
// streaming the file from disk natively; the DOM typings only know Blob, hence
// the cast.
function appendMultipartJpegPart(
  form: FormData,
  partName: string,
  fileUri: string,
  fileName: string,
) {
  form.append(partName, { uri: fileUri, name: fileName, type: 'image/jpeg' } as unknown as Blob);
}

/**
 * Width/height-only copy of an image payload for the multipart `payload` part —
 * the same JSON as the base64 body minus the inline image bytes (and minus the
 * client-local fileUri, which the backend has no use for).
 */
function multipartImageMetadata(image: ScannerImagePayload) {
  return { width: image.width, height: image.height };
}

/**
 * Materializes an image payload into the inline-base64 shape the JSON endpoints
 * expect. Uses inline bytes when already present; otherwise LAZILY reads the
 * file via the app-supplied reader. Returns null when neither is available —
 * callers decide whether that image was optional.
 */
async function materializeScannerImageForJson(
  image: ScannerImagePayload | null | undefined,
  readFileAsBase64: ScannerCapturePayload['readFileAsBase64'],
): Promise<{ jpegBase64: string; width: number; height: number } | null> {
  if (!image) {
    return null;
  }
  const inline = normalizeString(image.jpegBase64);
  if (inline) {
    return { jpegBase64: inline, width: image.width, height: image.height };
  }
  const fileUri = scannerImageFileUri(image);
  if (!fileUri || !readFileAsBase64) {
    return null;
  }
  try {
    const base64 = normalizeString(await readFileAsBase64(fileUri));
    return base64 ? { jpegBase64: base64, width: image.width, height: image.height } : null;
  } catch {
    return null;
  }
}

// NOTE: `image` is emitted WITHOUT jpegBase64 — this object doubles as the
// multipart `payload` part. The JSON transport adds `image.jpegBase64` at the
// call site (matchScannerCapture) right before serializing.
function createScannerMatchPayload(
  payload: ScannerCapturePayload,
  scanID: string,
  clientContext?: RepositoryClientContext,
): Record<string, unknown> {
  const locale = Intl.DateTimeFormat().resolvedOptions().locale || 'en_US';
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const appVersion = normalizeString(clientContext?.appVersion) || '0';
  const buildNumber = normalizeString(clientContext?.buildNumber) || '0';
  const slabAnalysis = payload.mode === 'slabs' ? (payload.slabAnalysis ?? null) : null;
  // Phase 2: raw lane forwards an optional on-device collector-number reading as
  // SECONDARY verification (server reads ocrAnalysis.rawEvidence.collectorNumberExact).
  // Slab captures keep carrying their OCR evidence inside slabAnalysis.ocrAnalysis.
  const rawCollectorNumberExact =
    payload.mode === 'raw'
      ? normalizeString(payload.ocrAnalysis?.rawEvidence?.collectorNumberExact)
      : null;
  const rawOcrAnalysis = rawCollectorNumberExact
    ? { rawEvidence: { collectorNumberExact: rawCollectorNumberExact } }
    : null;

  return {
    scanID,
    capturedAt: new Date().toISOString(),
    clientContext: {
      platform: 'react_native',
      appVersion,
      buildNumber,
      localeIdentifier: locale,
      timeZoneIdentifier: timeZone,
    },
    image: {
      width: Math.max(1, normalizeInteger(payload.width, 1)),
      height: Math.max(1, normalizeInteger(payload.height, 1)),
    },
    recognizedTokens: [],
    collectorNumber: rawCollectorNumberExact,
    setHintTokens: [],
    setBadgeHint: null,
    promoCodeHint: null,
    slabGrader: slabAnalysis?.slabGrader ?? null,
    slabGrade: slabAnalysis?.slabGrade ?? null,
    slabCertNumber: slabAnalysis?.slabCertNumber ?? null,
    slabBarcodePayloads: slabAnalysis?.slabBarcodePayloads ?? [],
    slabGraderConfidence: slabAnalysis?.slabGraderConfidence ?? null,
    slabGradeConfidence: slabAnalysis?.slabGradeConfidence ?? null,
    slabCertConfidence: slabAnalysis?.slabCertConfidence ?? null,
    slabCardNumberRaw: slabAnalysis?.slabCardNumberRaw ?? null,
    slabParsedLabelText: slabAnalysis?.slabParsedLabelText ?? [],
    slabClassifierReasons: slabAnalysis?.slabClassifierReasons ?? [],
    slabRecommendedLookupPath: slabAnalysis?.slabRecommendedLookupPath ?? null,
    resolverModeHint: payload.mode === 'slabs' ? 'psa_slab' : 'raw_card',
    rawResolverMode: payload.mode === 'raw' ? 'visual' : null,
    // Which per-game visual index the backend should search. Always explicit —
    // `'pokemon'` is what the backend already infers from an absent field, so
    // Pokémon scans keep resolving exactly as they did before multi-game.
    game: payload.game ?? DEFAULT_CARD_GAME,
    cardLanguage: payload.cardLanguage ?? null,
    cropConfidence: 1,
    warnings: [],
    ocrAnalysis: slabAnalysis?.ocrAnalysis ?? rawOcrAnalysis,
    // Binder-page streamed lane: reference to a server-stored pocket crop.
    // Present only when the caller prepared the page via prepareBinderPage.
    ...(payload.binderPage
      ? {
        binderPage: {
          pageToken: payload.binderPage.pageToken,
          pocketIndex: payload.binderPage.pocketIndex,
        },
      }
      : {}),
  };
}

function createScanArtifactUploadPayload(
  payload: ScannerCapturePayload,
  scanID: string,
): Record<string, unknown> | null {
  // normalizedImage is the training-critical image; sourceImage is optional
  // context that can drop under phone memory pressure. Upload whatever we have
  // as long as the normalized image is present — never discard it just because
  // the optional source is missing.
  if (!payload.normalizedImage) {
    return null;
  }
  if (payload.captureSource === 'smoke_fixture') {
    return null;
  }

  return {
    scanID,
    submittedAt: normalizeString(payload.submittedAt) ?? new Date().toISOString(),
    captureSource: normalizeString(payload.captureSource) ?? 'camera',
    sourceImage: payload.sourceImage ?? null,
    normalizedImage: payload.normalizedImage,
  };
}

function scannerMatchEndpointPath(payload: ScannerCapturePayload) {
  return payload.mode === 'raw'
    ? 'api/v1/scan/visual-match'
    : 'api/v1/scan/match';
}

function createPseudoUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === 'x' ? random : ((random & 0x3) | 0x8);
    return value.toString(16);
  });
}

function mapScannerMatchCandidates(
  response: ScanMatchResponseDTO | null | undefined,
  baseUrl?: string,
): CatalogSearchResult[] {
  const topCandidates = Array.isArray(response?.topCandidates) ? response.topCandidates : [];

  return topCandidates.flatMap((entry) => {
    const card = normalizeCardCandidate(entry?.candidate, baseUrl);
    if (!card) {
      return [];
    }

    const matchedVariant = normalizeScanMatchedVariant(entry?.matchedVariant);
    const printingImages = normalizePrintingImages(entry?.printingImages);
    // Older backends sent a slab's price for a card with no raw price. A raw
    // scan never shows one: no raw price means no price.
    const marketPrice = card.pricing.pricingMode === 'graded_reference' ? null : card.pricing.market;

    return [{
      id: card.id,
      cardId: card.id,
      name: card.name,
      cardNumber: withCardNumberPrefix(card.number),
      setName: card.setName,
      subtitle: null,
      imageUrl: pickImageUrl([card.imageLargeURL, card.imageSmallURL], baseUrl),
      smallImageUrl: pickImageUrl([card.imageSmallURL], baseUrl) || null,
      largeImageUrl: pickImageUrl([card.imageLargeURL], baseUrl) || null,
      marketPrice,
      currencyCode: card.pricing.currencyCode,
      // The printing the backend priced this candidate from — the tray chip
      // shows it so a guessed 1st Edition / non-holo is never silent.
      defaultVariantLabel: normalizeString(card.pricing.variant),
      ownedQuantity: 0,
      isFavorite: card.isFavorite,
      matchScore: normalizeNumber(entry?.finalScore) ?? normalizeNumber(entry?.imageScore),
      // Persisted tray rows keep their full candidates[] — carry the bucket so
      // rehydrated rows can still render/filter without a fresh search.
      rarityBucket: card.rarityBucket,
      game: card.game,
      catalogSource: card.catalogSource,
      canonicalCardId: card.canonicalCardId,
      // Only set when served, so candidates without one keep their old shape.
      ...(card.tcgPlayerProductId ? { tcgPlayerProductId: card.tcgPlayerProductId } : {}),
      ...(matchedVariant ? { matchedVariant } : {}),
      ...(printingImages.length > 0 ? { printingImages } : {}),
    }];
  });
}

/** Untrusted `printingImages` → entries with a label and an http(s) image. */
function normalizePrintingImages(value: unknown): CardPrintingImage[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') {
      return [];
    }
    const raw = item as Record<string, unknown>;
    const label = normalizeString(raw.label);
    const imageUrl = normalizeString(raw.imageUrl);
    if (!label || !imageUrl || !/^https?:\/\//i.test(imageUrl)) {
      return [];
    }
    const smallImageUrl = normalizeString(raw.smallImageUrl);
    return [{
      label,
      imageUrl,
      smallImageUrl: smallImageUrl && /^https?:\/\//i.test(smallImageUrl) ? smallImageUrl : null,
    }];
  });
}

/** Untrusted `matchedVariant` → the client shape, or null when absent/malformed. */
function normalizeScanMatchedVariant(value: unknown): ScanMatchedVariant | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const label = normalizeString(raw.label);
  if (!label) {
    return null;
  }
  const productId = typeof raw.tcgplayerProductId === 'number' && Number.isFinite(raw.tcgplayerProductId)
    ? String(Math.trunc(raw.tcgplayerProductId))
    : normalizeString(raw.tcgplayerProductId);
  const imageUrl = normalizeString(raw.imageUrl);
  return {
    label,
    tcgplayerProductId: productId,
    imageUrl: imageUrl && /^https?:\/\//i.test(imageUrl) ? imageUrl : null,
    source: normalizeString(raw.source),
  };
}

function normalizeSlabContext(value: DeckEntryDTO['slabContext']): SlabContext | null {
  const grader = normalizeString(value?.grader);
  if (!grader) {
    return null;
  }

  return {
    grader,
    grade: normalizeString(value?.grade),
    certNumber: normalizeString(value?.certNumber),
    variantName: normalizeString(value?.variantName),
  };
}

function isScannerCardLanguage(value: string | null | undefined): value is ScannerCardLanguage {
  return value === 'english' || value === 'japanese';
}

function normalizeScannerMatchConfidence(value: unknown): ScannerMatchConfidence | null {
  const raw = normalizeString(value)?.toLowerCase();
  return raw === 'high' || raw === 'medium' || raw === 'low' ? raw : null;
}

function normalizeTargetLanguageMismatch(
  value: ScanMatchResponseDTO['targetLanguageMismatch'],
): ScannerTargetLanguageMismatch | null {
  const selected = normalizeString(value?.selected);
  const detected = normalizeString(value?.detected);
  // Only trust a well-formed, genuinely-opposing pair; anything else is ignored
  // so a malformed payload can never wrongly reject a scan.
  if (!isScannerCardLanguage(selected) || !isScannerCardLanguage(detected) || selected === detected) {
    return null;
  }
  return {
    selected,
    detected,
    confidence: normalizeNumber(value?.confidence) ?? 0,
  };
}

function mapDeckEntry(entry: DeckEntryDTO, baseUrl?: string): InventoryCardEntry | null {
  const card = normalizeCardCandidate(entry.card, baseUrl);
  if (!card) {
    return null;
  }

  const slabContext = normalizeSlabContext(entry.slabContext);
  // Most raw entries have NO stored variant (variant persistence is recent and
  // scanner adds don't set one), but the backend RESOLVES a variant to price the
  // entry (card.pricing.variant, e.g. "Holofoil") — use it as the display
  // fallback so the variant line matches the price actually shown.
  const variantName = normalizeString(entry.variantName)
    ?? normalizeString(entry.slabContext?.variantName)
    ?? normalizeString(card.pricing.variant);
  const conditionCopy = mapDeckCondition(entry.condition);
  const requestedConditionCode = normalizeConditionCode(entry.condition);
  const quantity = Math.max(normalizeNumber(entry.quantity) ?? 0, 0);
  const costBasisTotal = normalizeNumber(entry.costBasisTotal);
  const itemKind = normalizeString(entry.itemKind);
  const pricingCondition = conditionCodeFromLabel(card.pricing.condition) ?? normalizeConditionCode(card.pricing.condition);
  const kind: InventoryCardEntry['kind'] =
    itemKind === 'slab' ? 'graded' : itemKind === 'raw' ? 'raw' : (slabContext ? 'graded' : 'raw');
  // A slab of a TCGplayer-only card has NO graded price; whatever the server
  // put in `pricing` is the raw TCGplayer price, which is not what the slab is
  // worth. Mark it unpriced so every surface shows "—" and totals skip it.
  const isUnpricedGradedHolding = kind === 'graded' && card.catalogSource === 'tcgplayer';
  const hasMarketPrice = !isUnpricedGradedHolding && card.pricing.market != null && (
    requestedConditionCode == null
    || pricingCondition == null
    || requestedConditionCode === pricingCondition
  );

  // Prefer the explicit `costBasisPerUnit` the backend now surfaces (sourced
  // from the new cost_basis_cents column); fall back to the legacy derivation
  // from total / quantity when older backends haven't started populating it.
  const explicitCostBasisPerUnit = normalizeNumber(entry.costBasisPerUnit);
  const derivedCostBasisPerUnit =
    costBasisTotal && quantity > 0
      ? Number((costBasisTotal / quantity).toFixed(2))
      : null;

  return {
    id: normalizeString(entry.id) ?? `entry-${card.id}`,
    cardId: card.id,
    name: card.name,
    cardNumber: withCardNumberPrefix(card.number),
    setName: card.setName,
    imageUrl: pickImageUrl([card.imageSmallURL, card.imageLargeURL], baseUrl),
    smallImageUrl: pickImageUrl([card.imageSmallURL], baseUrl) || null,
    largeImageUrl: pickImageUrl([card.imageLargeURL], baseUrl) || null,
    marketPrice: isUnpricedGradedHolding ? 0 : card.pricing.market ?? 0,
    hasMarketPrice,
    priceStatus: card.pricing.priceStatus ?? null,
    currencyCode: card.pricing.currencyCode,
    quantity,
    addedAt: normalizeString(entry.addedAt) ?? new Date().toISOString(),
    kind,
    variantName,
    conditionCode: normalizeConditionCode(entry.condition),
    conditionLabel: conditionCopy.label ?? null,
    conditionShortLabel: conditionCopy.shortLabel ?? null,
    slabContext,
    rarityBucket: card.rarityBucket,
    game: card.game,
    catalogSource: card.catalogSource,
    collectionId: normalizeString(entry.collectionId) ?? null,
    collectionName: normalizeString(entry.collectionName) ?? null,
    costBasisPerUnit: explicitCostBasisPerUnit ?? derivedCostBasisPerUnit,
    costBasisTotal: costBasisTotal ?? null,
    isFavorite: normalizeBoolean(entry.isFavorite) ?? card.isFavorite,
    favoritedAt: normalizeString(entry.favoritedAt) ?? null,
    // Unpriced slab (see above): any server-side trend would be the RAW
    // series, so drop it with the price.
    ...(isUnpricedGradedHolding
      ? {
          dayChangeAmount: null,
          dayChangePercent: null,
          sinceAddedChangeAmount: null,
          sinceAddedChangePercent: null,
          sinceAddedBaselineDate: null,
          sparkPoints: null,
          sinceAddedPoints: null,
          sinceAddedBaselinePrice: null,
          sparkTrendPct: null,
        }
      : {
          dayChangeAmount: normalizeNumber(entry.dayChangeAmount) ?? null,
          dayChangePercent: normalizeNumber(entry.dayChangePercent) ?? null,
          sinceAddedChangeAmount: normalizeNumber(entry.sinceAddedChangeAmount) ?? null,
          sinceAddedChangePercent: normalizeNumber(entry.sinceAddedChangePercent) ?? null,
          sinceAddedBaselineDate: normalizeString(entry.sinceAddedBaselineDate) ?? null,
          sparkPoints: normalizeSparkPoints(entry.sparkPoints),
          sinceAddedPoints: normalizeSparkPoints(entry.sinceAddedPoints),
          sinceAddedBaselinePrice: normalizeNumber(entry.sinceAddedBaselinePrice) ?? null,
          sparkTrendPct: normalizeNumber(entry.sparkTrendPct) ?? null,
        }),
    listingUrl: normalizeString(entry.listingUrl) ?? null,
    listingPriceCents: normalizeNumber(entry.listingPriceCents) ?? null,
    listedAt: normalizeString(entry.listedAt) ?? null,
    ...normalizePrintingImageFields(entry),
  };
}

function buildRecentSales(transactions: PortfolioLedgerDTO['transactions'], baseUrl?: string) {
  return transactions
    .flatMap((transaction) => {
      const id = normalizeString(transaction.id);
      const occurredAt = normalizeString(transaction.occurredAt);
      const card = normalizeCardCandidate(transaction.card, baseUrl);
      if (!id || !occurredAt || !card) {
        return [];
      }

      // Compose the display "qualityLabel" the UI shows on the Recent Sales
      // card. For slabs, prefer "<Grader> <Grade>" (e.g. "PSA 10"). For raw,
      // fall back to the human-readable condition label derived from the
      // condition code (e.g. "near_mint" -> "Near Mint").
      const grader = normalizeString(transaction.slabContext?.grader);
      const grade = normalizeString(transaction.slabContext?.grade);
      const conditionCopy = mapDeckCondition(transaction.condition);
      const derivedQualityLabel = (grader && grade ? `${grader} ${grade}` : '')
        || conditionCopy.label
        || '';
      const quantity = normalizeNumber(transaction.quantity);
      const paymentMethod = normalizeString(transaction.paymentMethod) ?? null;
      const paidAt = normalizeString(transaction.paidAt) ?? null;
      const rawStatus = normalizeString(transaction.status);
      const status: SaleStatus | null = (
        rawStatus === 'paid' || rawStatus === 'pending' || rawStatus === 'voided'
          ? rawStatus
          : null
      );

      return [{
        id,
        cardId: card.id,
        kind: transaction.kind === 'sell' ? 'sold' : 'traded',
        name: card.name,
        cardNumber: withCardNumberPrefix(card.number),
        setName: card.setName,
        soldPrice: normalizeNumber(transaction.unitPrice) ?? normalizeNumber(transaction.totalPrice) ?? 0,
        currencyCode: normalizeCurrencyCode(transaction.currencyCode),
        soldAtLabel: transaction.kind === 'sell' ? formatSoldAtLabel(occurredAt) : formatTradedAtLabel(occurredAt),
        soldAtISO: occurredAt,
        imageUrl: pickImageUrl([card.imageSmallURL, card.imageLargeURL], baseUrl),
        smallImageUrl: pickImageUrl([card.imageSmallURL], baseUrl) || null,
        largeImageUrl: pickImageUrl([card.imageLargeURL], baseUrl) || null,
        qualityLabel: derivedQualityLabel || null,
        quantity: quantity ?? null,
        paymentMethod,
        paidAt,
        status,
        costBasisPerUnit: normalizeNumber(transaction.costBasisPerUnit) ?? null,
        profit: normalizeNumber(transaction.profit) ?? null,
        ...normalizePrintingImageFields(transaction),
      } satisfies RecentSaleRecord];
    });
}

function aggregateDailySalesSeries(
  points: PortfolioChartPoint[],
  range: keyof PortfolioDashboard['ranges'],
) {
  if (range === '1W' || range === '1M' || points.length <= 1) {
    return points.map((point) => ({
      ...point,
      rangeEndISO: point.rangeEndISO ?? point.isoDate,
    }));
  }

  if (range === '3M') {
    const buckets = new Map<string, {
      startISO: string;
      endISO: string;
      value: number;
      salesCount: number;
    }>();

    points.forEach((point) => {
      const pointDate = parseDateOnly(point.isoDate);
      if (!pointDate) {
        return;
      }

      const weekStart = startOfWeekMonday(pointDate);
      const weekEnd = endOfWeekSunday(pointDate);
      const key = formatDateOnly(weekStart);
      const existing = buckets.get(key);
      const nextEndISO = point.rangeEndISO ?? point.isoDate;

      if (!existing) {
        buckets.set(key, {
          startISO: point.isoDate,
          endISO: nextEndISO > formatDateOnly(weekEnd) ? formatDateOnly(weekEnd) : nextEndISO,
          value: point.value,
          salesCount: point.salesCount ?? 0,
        });
        return;
      }

      existing.endISO = nextEndISO > existing.endISO ? nextEndISO : existing.endISO;
      existing.value = Number((existing.value + point.value).toFixed(2));
      existing.salesCount += point.salesCount ?? 0;
    });

    return Array.from(buckets.values()).map((bucket) => ({
      isoDate: bucket.startISO,
      shortLabel: formatRangeLabel(bucket.startISO, bucket.endISO),
      value: Number(bucket.value.toFixed(2)),
      salesCount: bucket.salesCount,
      rangeEndISO: bucket.endISO,
    }));
  }

  const buckets = new Map<string, {
    startISO: string;
    endISO: string;
    value: number;
    salesCount: number;
  }>();

  points.forEach((point) => {
    const pointDate = parseDateOnly(point.isoDate);
    if (!pointDate) {
      return;
    }

    const key = `${pointDate.getUTCFullYear()}-${String(pointDate.getUTCMonth() + 1).padStart(2, '0')}`;
    const nextEndISO = point.rangeEndISO ?? point.isoDate;
    const existing = buckets.get(key);

    if (!existing) {
      buckets.set(key, {
        startISO: point.isoDate,
        endISO: nextEndISO,
        value: point.value,
        salesCount: point.salesCount ?? 0,
      });
      return;
    }

    existing.endISO = nextEndISO > existing.endISO ? nextEndISO : existing.endISO;
    existing.value = Number((existing.value + point.value).toFixed(2));
    existing.salesCount += point.salesCount ?? 0;
  });

  return Array.from(buckets.values()).map((bucket) => ({
    isoDate: bucket.startISO,
    shortLabel: formatMonthYearLabel(bucket.startISO),
    axisLabel: formatMonthYearLabel(bucket.startISO),
    value: Number(bucket.value.toFixed(2)),
    salesCount: bucket.salesCount,
    rangeEndISO: bucket.endISO,
  }));
}

function buildSalesSeries(
  ledger: PortfolioLedgerDTO,
  range: keyof PortfolioDashboard['ranges'],
) {
  const dailySeries = Array.isArray(ledger.dailySeries) ? ledger.dailySeries : [];
  if (dailySeries.length > 0) {
    const points = dailySeries.flatMap((point) => {
      const date = normalizeString(point?.date);
      if (!date) {
        return [];
      }

      return [{
        isoDate: date,
        shortLabel: formatShortDate(date),
        value: normalizeNumber(point?.revenue) ?? 0,
        salesCount: Math.max(0, Math.round(normalizeNumber(point?.sellCount) ?? 0)),
        rangeEndISO: date,
      }];
    });

    return aggregateDailySalesSeries(points, range);
  }

  const transactionPoints = ledger.transactions
    .flatMap((transaction) => {
      if (transaction.kind !== 'sell') {
        return [];
      }

      const occurredAt = normalizeString(transaction.occurredAt);
      if (!occurredAt) {
        return [];
      }

      return [{
        isoDate: occurredAt,
        shortLabel: formatShortDate(occurredAt),
        value: normalizeNumber(transaction.totalPrice) ?? 0,
        salesCount: 1,
        rangeEndISO: occurredAt.includes('T') ? occurredAt.slice(0, 10) : occurredAt,
      }];
    })
    .slice(0, 10)
    .reverse();

  return aggregateDailySalesSeries(transactionPoints, range);
}

function mapRangeToBackend(range: keyof PortfolioDashboard['ranges']) {
  switch (range) {
    case '1W':
      // Backend accepts both `1W` and the legacy `7D` alias for one release cycle.
      return '1W';
    case '1M':
      return '30D';
    case '3M':
      return '90D';
    case 'YTD':
      return 'YTD';
    case '1Y':
      return '1Y';
    case 'ALL':
      return 'ALL';
  }
}

function buildEmptyPortfolioHistory(): PortfolioHistoryDTO {
  return {
    summary: {
      currentValue: 0,
      deltaValue: 0,
      deltaPercent: 0,
    },
    currencyCode: 'USD',
    points: [],
  };
}

function buildEmptyPortfolioLedger(): PortfolioLedgerDTO {
  return {
    transactions: [],
    dailySeries: [],
  };
}

function buildEmptyPortfolioDashboard(): PortfolioDashboard {
  return {
    summary: {
      currentValue: 0,
      changeAmount: 0,
      changePercent: 0,
      asOfLabel: 'Today',
    },
    inventoryCount: 0,
    inventoryItems: [],
    recentSales: [],
    ranges: {
      '1W': { portfolio: [], sales: [] },
      '1M': { portfolio: [], sales: [] },
      '3M': { portfolio: [], sales: [] },
      YTD: { portfolio: [], sales: [] },
      '1Y': { portfolio: [], sales: [] },
      ALL: { portfolio: [], sales: [] },
    },
  };
}

function buildScannerCandidates(mode: ScannerMode, limit = 10) {
  return seedMockScannerCandidates(mode)
    .slice(0, Math.max(1, Math.min(limit, 10)))
    .map((candidate) => ({ ...candidate }));
}

function normalizeScannerMatchToken(value: string | null | undefined) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return normalized.replace(/[^a-z0-9]/g, '');
}

function normalizeScannerCardNumber(value: string | null | undefined) {
  const raw = typeof value === 'string' ? value.trim().replace(/^#/, '') : '';
  return normalizeScannerMatchToken(raw);
}

function buildScannerCandidateQueries(candidate: CatalogSearchResult) {
  const strippedNumber = typeof candidate.cardNumber === 'string'
    ? candidate.cardNumber.trim().replace(/^#/, '')
    : '';
  // '--' is the unnumbered-card placeholder, not a search term.
  const rawNumber = strippedNumber === NO_CARD_NUMBER ? '' : strippedNumber;

  return [
    [candidate.name, candidate.setName, rawNumber].filter(Boolean).join(' '),
    [candidate.name, rawNumber].filter(Boolean).join(' '),
    [candidate.name, candidate.setName].filter(Boolean).join(' '),
    candidate.name,
  ].filter((query, index, collection) => {
    return query.trim().length >= 2 && collection.indexOf(query) === index;
  });
}

function mergeResolvedScannerCandidate(
  seedCandidate: CatalogSearchResult,
  resolvedCandidate: CatalogSearchResult,
): CatalogSearchResult {
  return {
    ...seedCandidate,
    ...resolvedCandidate,
    currencyCode: resolvedCandidate.currencyCode ?? seedCandidate.currencyCode,
    imageUrl: resolvedCandidate.imageUrl || seedCandidate.imageUrl,
    smallImageUrl: resolvedCandidate.smallImageUrl || seedCandidate.smallImageUrl,
    largeImageUrl: resolvedCandidate.largeImageUrl || seedCandidate.largeImageUrl,
    marketPrice: resolvedCandidate.marketPrice ?? seedCandidate.marketPrice,
    ownedQuantity: resolvedCandidate.ownedQuantity ?? seedCandidate.ownedQuantity,
  };
}

function pickBestScannerCandidateMatch(
  seedCandidate: CatalogSearchResult,
  results: readonly CatalogSearchResult[],
) {
  const expectedName = normalizeScannerMatchToken(seedCandidate.name);
  const expectedSet = normalizeScannerMatchToken(seedCandidate.setName);
  const expectedNumber = normalizeScannerCardNumber(seedCandidate.cardNumber);

  const scored = results
    .map((result) => {
      const nameMatches = normalizeScannerMatchToken(result.name) === expectedName;
      const setMatches = normalizeScannerMatchToken(result.setName) === expectedSet;
      const numberMatches = normalizeScannerCardNumber(result.cardNumber) === expectedNumber;

      let score = 0;
      if (nameMatches) {
        score += 4;
      }
      if (setMatches) {
        score += 3;
      }
      if (numberMatches) {
        score += 4;
      }
      if (nameMatches && numberMatches) {
        score += 2;
      }
      if (nameMatches && setMatches && numberMatches) {
        score += 3;
      }

      return {
        result,
        score,
      };
    })
    .sort((left, right) => right.score - left.score);

  const bestMatch = scored[0];
  if (!bestMatch || bestMatch.score < 6) {
    return null;
  }

  return mergeResolvedScannerCandidate(seedCandidate, bestMatch.result);
}

function isEmptyPortfolioDashboard(dashboard: PortfolioDashboard) {
  return dashboard.inventoryCount === 0
    && dashboard.recentSales.length === 0
    && Object.values(dashboard.ranges).every((range) => {
      return range.portfolio.length === 0 && range.sales.length === 0;
    });
}

function normalizePortfolioHistory(value: PortfolioHistoryDTO | null | undefined) {
  const summary = isRecord(value?.summary) ? value.summary : {} as Record<string, unknown>;
  const points = Array.isArray(value?.points) ? value.points : [];

  return {
    summary: {
      currentValue: normalizeNumber(summary.currentValue) ?? 0,
      startValue: normalizeNumber(summary.startValue) ?? 0,
      deltaValue: normalizeNumber(summary.deltaValue) ?? 0,
      // NULL SURVIVES. The backend sends null when the baseline is too near
      // zero for a ratio to mean anything; collapsing it to 0 here would show
      // a confident "0.00%" in place of "no meaningful percentage".
      deltaPercent: normalizeNumber(summary.deltaPercent),
    },
    currencyCode: normalizeCurrencyCode(value?.currencyCode),
    points: points.flatMap((point) => {
      const date = normalizeString(point?.date);
      if (!date) {
        return [];
      }

      return [{
        date,
        totalValue: normalizeNumber(point?.totalValue) ?? 0,
        // Per-day add rollup (optional — older backends omit it). Defensive:
        // a malformed count collapses to 0 so no phantom buy marker renders.
        addedCount: Math.max(0, Math.round(normalizeNumber(point?.addedCount) ?? 0)),
        addedValue: normalizeNumber(point?.addedValue) ?? 0,
      }];
    }),
  } satisfies PortfolioHistoryDTO;
}

function normalizePortfolioLedger(value: PortfolioLedgerDTO | null | undefined) {
  const transactions = Array.isArray(value?.transactions) ? value.transactions : [];
  const dailySeries = Array.isArray(value?.dailySeries) ? value.dailySeries : [];

  return {
    transactions: transactions.flatMap((transaction) => {
      const id = normalizeString(transaction?.id);
      const kind = transaction?.kind === 'buy' || transaction?.kind === 'sell'
        ? transaction.kind
        : null;
      const occurredAt = normalizeString(transaction?.occurredAt);
      const card = normalizeCardCandidate(transaction?.card);
      if (!id || !kind || !occurredAt || !card) {
        return [];
      }

      // Preserve the backend's quality fields so buildRecentSales can map
      // them to a "Near Mint" / "PSA 10" qualityLabel for the Recent Sales
      // cards. Previously the normalizer dropped these, so qualityLabel
      // was always null even though the backend supplied the data.
      const slabContextRaw = transaction?.slabContext;
      const slabContext = slabContextRaw && typeof slabContextRaw === 'object'
        ? {
            grader: normalizeString(slabContextRaw.grader),
            grade: normalizeString(slabContextRaw.grade),
          }
        : null;

      return [{
        id,
        kind,
        card,
        quantity: normalizeNumber(transaction?.quantity) ?? 0,
        unitPrice: normalizeNumber(transaction?.unitPrice),
        totalPrice: normalizeNumber(transaction?.totalPrice) ?? 0,
        currencyCode: normalizeCurrencyCode(transaction?.currencyCode),
        occurredAt,
        condition: normalizeString(transaction?.condition),
        slabContext,
        paymentMethod: normalizeString(transaction?.paymentMethod) ?? null,
        paidAt: normalizeString(transaction?.paidAt) ?? null,
        status: normalizeString(transaction?.status) ?? null,
        ...normalizePrintingImageFields(transaction),
      }];
    }),
    dailySeries: dailySeries.flatMap((point) => {
      const date = normalizeString(point?.date);
      if (!date) {
        return [];
      }

      return [{
        date,
        revenue: normalizeNumber(point?.revenue) ?? 0,
        sellCount: normalizeNumber(point?.sellCount) ?? 0,
      }];
    }),
  } satisfies PortfolioLedgerDTO;
}

/**
 * The headline numbers for one range, taken from that range's OWN history.
 *
 * The dashboard used to publish a single summary lifted from the 1W slot, so
 * the balance header showed 1W's change whichever range was selected and the
 * ranges all looked identical (user, 2026-09-11).
 */
function mapPortfolioRangeSummary(history: PortfolioHistoryDTO): PortfolioRangeSummary {
  return {
    currentValue: history.summary.currentValue,
    startValue: normalizeNumber(history.summary.startValue) ?? 0,
    changeAmount: history.summary.deltaValue,
    // Null is a real answer here, not a missing one — see normalizePortfolioHistory.
    changePercent: normalizeNumber(history.summary.deltaPercent),
  };
}

function mapPortfolioSeries(history: PortfolioHistoryDTO): PortfolioChartPoint[] {
  return history.points.map((point) => ({
    isoDate: point.date,
    shortLabel: formatShortDate(point.date),
    value: point.totalValue,
    // Buy-marker fields — re-normalized defensively so a chart point can never
    // carry a negative/NaN count even if a caller bypasses normalizePortfolioHistory.
    addedCount: Math.max(0, Math.round(normalizeNumber(point.addedCount) ?? 0)),
    addedValue: normalizeNumber(point.addedValue) ?? 0,
  }));
}

function mapMarketHistoryOption(
  option: CardMarketHistoryDTO['availableVariants'][number] | null | undefined,
): MarketHistoryOption | null {
  const id = normalizeString(option?.id);
  const label = normalizeString(option?.label);
  if (!id || !label) {
    return null;
  }

  const aliases = normalizeStringList(option?.aliases);
  return {
    id,
    label,
    currentPrice: normalizeNumber(option?.currentPrice),
    ...(aliases.length > 0 ? { aliases } : {}),
  };
}

function buildMarketHistoryRecord(
  history: CardMarketHistoryDTO | null | undefined,
  fallbackCurrencyCode: string,
): CardDetailRecord['marketHistory'] {
  const points = Array.isArray(history?.points) ? history.points : [];
  const availableVariants = Array.isArray(history?.availableVariants) ? history.availableVariants : [];
  const availableConditions = Array.isArray(history?.availableConditions) ? history.availableConditions : [];

  return {
    currencyCode: normalizeCurrencyCode(history?.currencyCode ?? fallbackCurrencyCode),
    currentPrice: normalizeNumber(history?.currentPrice),
    points: points.flatMap((point) => {
      const date = normalizeString(point?.date);
      if (!date) {
        return [];
      }

      return [{
        isoDate: date,
        shortLabel: formatShortDate(date),
        value:
          normalizeNumber(point?.market)
          ?? normalizeNumber(point?.mid)
          ?? normalizeNumber(point?.low)
          ?? normalizeNumber(point?.high)
          ?? 0,
      }];
    }),
    availableVariants: availableVariants
      .map((option) => mapMarketHistoryOption(option))
      .filter((option): option is NonNullable<typeof option> => option !== null),
    availableConditions: availableConditions
      .map((option) => mapMarketHistoryOption(option))
      .filter((option): option is NonNullable<typeof option> => option !== null),
    selectedVariant: normalizeString(history?.selectedVariant),
    selectedCondition: normalizeString(history?.selectedCondition),
    insights: buildHistoryInsights(history?.deltas),
    ...(history?.volumeLevel ? { volumeLevel: history.volumeLevel } : {}),
    refreshedAt: normalizeString(history?.refreshedAt),
  };
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => normalizeString(item))
    .filter((item): item is string => item !== null);
}

function normalizeCardTextTypeValues(value: unknown): CardTextTypeValue[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const type = normalizeString((item as { type?: unknown })?.type);
    if (!type) {
      return [];
    }
    return [{ type, value: normalizeString((item as { value?: unknown })?.value) ?? '' }];
  });
}

// Defensive map of the detail's `favoriteContext` (the requester's wishlist
// baseline). Null when absent/malformed or when the user hasn't wishlisted the
// card; malformed members inside the object null out individually.
function buildFavoriteContext(
  payload: CardDetailFavoriteContextDTO | null | undefined,
): CardFavoriteContext | null {
  if (payload == null || typeof payload !== 'object') {
    return null;
  }
  return {
    favoritedAt: normalizeString(payload.favoritedAt),
    sinceAddedChangeAmount: normalizeNumber(payload.sinceAddedChangeAmount),
    sinceAddedChangePercent: normalizeNumber(payload.sinceAddedChangePercent),
    sinceAddedBaselineDate: normalizeString(payload.sinceAddedBaselineDate),
  };
}

function buildCardText(payload: CardTextDTO | null | undefined): CardText | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const abilities: CardTextAbility[] = Array.isArray(payload.abilities)
    ? payload.abilities.flatMap((ability) => {
      const name = normalizeString(ability?.name);
      if (!name) {
        return [];
      }
      return [{ name, type: normalizeString(ability?.type), text: normalizeString(ability?.text) }];
    })
    : [];

  const attacks: CardTextAttack[] = Array.isArray(payload.attacks)
    ? payload.attacks.flatMap((attack) => {
      const name = normalizeString(attack?.name);
      if (!name) {
        return [];
      }
      return [{
        name,
        cost: normalizeStringList(attack?.cost),
        damage: normalizeString(attack?.damage),
        text: normalizeString(attack?.text),
      }];
    })
    : [];

  return {
    number: normalizeString(payload.number),
    rarity: normalizeString(payload.rarity),
    types: normalizeStringList(payload.types),
    hp: normalizeString(payload.hp),
    stage: normalizeString(payload.stage),
    abilities,
    attacks,
    weaknesses: normalizeCardTextTypeValues(payload.weaknesses),
    resistances: normalizeCardTextTypeValues(payload.resistances),
    retreatCost: normalizeStringList(payload.retreatCost),
  };
}

function buildCardPriceTrendList(
  payload: CardPriceTrendListDTO | null | undefined,
): CardPriceTrendList | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const mode: CardPriceTrendMode = payload.mode === 'graded' ? 'graded' : 'raw';
  const provider: CardPriceTrendList['provider'] =
    payload.provider === 'ebay' || payload.provider === 'tcgplayer'
      ? payload.provider
      : mode === 'graded'
        ? 'ebay'
        : 'tcgplayer';

  const rows: CardPriceTrendRow[] = Array.isArray(payload.rows)
    ? payload.rows.flatMap((row) => {
      const label = normalizeString(row?.label);
      const key = normalizeString(row?.key);
      if (!label || !key) {
        return [];
      }
      const points = Array.isArray(row?.points)
        ? row.points.map((point) => normalizeNumber(point) ?? 0)
        : [];
      return [{
        label,
        key,
        currentPrice: normalizeNumber(row?.currentPrice),
        currencyCode: normalizeCurrencyCode(row?.currencyCode),
        points,
        trendPct: normalizeNumber(row?.trendPct),
        insight: buildCardPriceInsight(row?.insight),
      }];
    })
    : [];

  return { mode, provider, rows };
}

// Mock stand-in for the backend one-liner: first→last change of the mock series, USD only.
function mockPriceInsight(points: number[], currencyCode: string): CardPriceInsight | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (currencyCode !== 'USD' || points.length < 2 || !first || !last || last < 1) {
    return null;
  }
  const change = Math.round(((last - first) / first) * 100);
  if (Math.abs(change) < 5) {
    return null;
  }
  return {
    text: `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)}% in 30 days`,
    facts: [{ kind: 'change_30d', value: change }],
  };
}

const CARD_PRICE_INSIGHT_FACT_KINDS: readonly CardPriceInsightFactKind[] = [
  'change_30d',
  'high_90d',
  'low_90d',
  'sales_30d',
];

function buildCardPriceInsight(
  payload: NonNullable<NonNullable<CardPriceTrendListDTO['rows']>[number]>['insight'],
): CardPriceInsight | null {
  const text = normalizeString(payload?.text);
  if (!text) {
    return null;
  }
  const facts = Array.isArray(payload?.facts)
    ? payload.facts.flatMap((fact) => {
      const kind = CARD_PRICE_INSIGHT_FACT_KINDS.find((candidate) => candidate === fact?.kind);
      const value = normalizeNumber(fact?.value);
      return kind && value != null ? [{ kind, value }] : [];
    })
    : [];
  return { text, facts };
}

function normalizeConditionHistorySource(value: unknown): CardConditionHistorySource | null {
  const source = normalizeString(value)?.toLowerCase();
  return source === 'tcgcsv' || source === 'scrydex' ? source : null;
}

function buildCardConditionHistory(
  payload: CardConditionHistoryDTO | null | undefined,
  requestedLane: CardConditionHistoryLane,
): CardConditionHistory | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const lane: CardConditionHistoryLane = payload.lane === 'graded' || payload.lane === 'raw'
    ? payload.lane
    : requestedLane;
  const currencyCode = normalizeCurrencyCode(payload.currencyCode);

  const series: CardConditionHistorySeries[] = Array.isArray(payload.series)
    ? payload.series.flatMap((entry) => {
      const key = normalizeString(entry?.key);
      const label = normalizeString(entry?.label);
      if (!key || !label) {
        return [];
      }
      const points: CardConditionHistoryPoint[] = Array.isArray(entry?.points)
        ? entry.points.flatMap((point) => {
          const date = normalizeString(point?.date);
          if (!date) {
            return [];
          }
          return [{
            date,
            market: normalizeNumber(point?.market),
            low: normalizeNumber(point?.low),
            mid: normalizeNumber(point?.mid),
            high: normalizeNumber(point?.high),
          }];
        })
        : [];
      // The endpoint omits series with no points, but defend against a stray
      // empty series so the selector never renders a chartless option.
      if (points.length === 0) {
        return [];
      }
      return [{
        key,
        label,
        variantKey: normalizeString(entry?.variantKey),
        condition: normalizeString(entry?.condition),
        grader: normalizeString(entry?.grader),
        grade: normalizeString(entry?.grade),
        source: normalizeConditionHistorySource(entry?.source),
        points,
      }];
    })
    : [];

  return {
    cardId: normalizeString(payload.cardId) ?? '',
    lane,
    currencyCode,
    series,
  };
}

function buildCardEbayListingRecord(
  listing: EbayCompsTransactionDTO,
  fallbackCurrencyCode: string,
): CardEbayListingRecord | null {
  const id = normalizeString(listing.id);
  const title = normalizeString(listing.title);
  if (!id || !title) {
    return null;
  }

  const nestedCurrencyCode = normalizeString(listing.price?.currencyCode);
  return {
    id,
    title,
    saleType: normalizeString(listing.saleType),
    listingDate: normalizeString(listing.listingDate ?? listing.soldAt),
    priceAmount: normalizeNumber(listing.price?.amount),
    currencyCode: normalizeCurrencyCode(listing.currencyCode ?? nestedCurrencyCode ?? fallbackCurrencyCode),
    listingUrl: normalizeString(listing.listingURL ?? listing.link),
    imageUrl: normalizeString(listing.imageURL),
  };
}

function buildCardEbayListingsRecord(
  payload: EbayCompsDTO | null | undefined,
  fallbackCurrencyCode: string,
): CardEbayListingsRecord | null {
  if (!payload) {
    return null;
  }

  const listings = Array.isArray(payload.transactions)
    ? payload.transactions
      .map((listing) => buildCardEbayListingRecord(listing, fallbackCurrencyCode))
      .filter((listing): listing is CardEbayListingRecord => listing !== null)
      .sort((left, right) => {
        const leftPrice = left.priceAmount;
        const rightPrice = right.priceAmount;

        if (leftPrice == null && rightPrice == null) {
          return left.title.localeCompare(right.title);
        }

        if (leftPrice == null) {
          return 1;
        }

        if (rightPrice == null) {
          return -1;
        }

        if (leftPrice !== rightPrice) {
          return leftPrice - rightPrice;
        }

        return left.title.localeCompare(right.title);
      })
    : [];

  return {
    status: normalizeString(payload.status) === 'unavailable' ? 'unavailable' : 'available',
    statusReason: normalizeString(payload.statusReason),
    unavailableReason: normalizeString(payload.unavailableReason),
    searchUrl: normalizeString(payload.searchURL),
    listingCount: normalizeNumber(payload.transactionCount) ?? listings.length,
    listings,
  };
}

function buildCardRecentSaleRecord(
  sale: CardRecentSaleDTO,
  fallbackCurrencyCode: string,
): CardRecentSaleRecord | null {
  const id = normalizeString(sale.id);
  const title = normalizeString(sale.title) ?? 'Untitled eBay sale';
  if (!id) {
    return null;
  }

  const nestedCurrencyCode = normalizeString(sale.price?.currencyCode);
  // Scrydex dates arrive as "2026/09/07"; Hermes' Date.parse rejects the slash
  // form, which silently turned the newest-first sort below into a
  // highest-price-first sort. Normalize to ISO so both platforms parse it.
  const soldAt = normalizeString(sale.soldAt)?.replace(/^(\d{4})\/(\d{2})\/(\d{2})/, '$1-$2-$3') ?? null;
  return {
    id,
    title,
    soldAt,
    priceAmount: normalizeNumber(sale.price?.amount),
    currencyCode: normalizeCurrencyCode(sale.currencyCode ?? nestedCurrencyCode ?? fallbackCurrencyCode),
    saleUrl: normalizeString(sale.listingURL),
    imageUrl: normalizeString(sale.imageURL),
  };
}

function buildCardRecentSalesRecord(
  payload: CardRecentSalesDTO | null | undefined,
  fallbackCurrencyCode: string,
): CardRecentSalesRecord | null {
  if (!payload) {
    return null;
  }

  const sales = Array.isArray(payload.sales)
    ? payload.sales
      .map((sale) => buildCardRecentSaleRecord(sale, fallbackCurrencyCode))
      .filter((sale): sale is CardRecentSaleRecord => sale !== null)
      .sort((left, right) => {
        const leftTime = Date.parse(left.soldAt ?? '');
        const rightTime = Date.parse(right.soldAt ?? '');
        const leftHasTime = Number.isFinite(leftTime);
        const rightHasTime = Number.isFinite(rightTime);
        if (leftHasTime && rightHasTime && leftTime !== rightTime) {
          return rightTime - leftTime;
        }
        if (leftHasTime !== rightHasTime) {
          return leftHasTime ? -1 : 1;
        }
        const leftPrice = left.priceAmount;
        const rightPrice = right.priceAmount;
        if (leftPrice == null && rightPrice == null) {
          return left.title.localeCompare(right.title);
        }
        if (leftPrice == null) {
          return 1;
        }
        if (rightPrice == null) {
          return -1;
        }
        if (leftPrice !== rightPrice) {
          return rightPrice - leftPrice;
        }
        return left.title.localeCompare(right.title);
      })
    : [];

  const averageAmount = normalizeNumber(payload.recentAverage?.amount);
  const averageSample = normalizeNumber(payload.recentAverage?.sampleSize);
  const recentAverage: CardRecentSalesAverage | null =
    averageAmount != null && averageSample != null && averageSample > 0
      ? {
        amount: averageAmount,
        currencyCode: normalizeCurrencyCode(payload.recentAverage?.currencyCode ?? fallbackCurrencyCode),
        sampleSize: averageSample,
        windowDays: normalizeNumber(payload.recentAverage?.windowDays),
        latestSoldAt: normalizeString(payload.recentAverage?.latestSoldAt),
        oldestSoldAt: normalizeString(payload.recentAverage?.oldestSoldAt),
      }
      : null;

  return {
    source: normalizeString(payload.source) === 'ebay' ? 'ebay' : 'ebay',
    status: normalizeString(payload.status) === 'available' ? 'available' : 'unavailable',
    statusReason: normalizeString(payload.statusReason),
    unavailableReason: normalizeString(payload.unavailableReason),
    recentAverage,
    fetchedAt: normalizeString(payload.fetchedAt),
    canRefresh: normalizeBoolean(payload.canRefresh) ?? false,
    saleCount: normalizeNumber(payload.saleCount) ?? sales.length,
    sales,
  };
}

function errorMessageFromUnknown(error: unknown, fallback: string) {
  if (error instanceof Error && error.message.trim()) {
    const normalizedMessage = error.message.trim().toLowerCase();
    if (normalizedMessage === 'network request failed' || normalizedMessage === 'failed to fetch') {
      return fallback;
    }
    return error.message;
  }

  return fallback;
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError';
}

/** Retry-After as ms: delta-seconds or an HTTP date. Null when absent/unparseable. */
export function parseRetryAfterMs(value: string | null | undefined, nowMs = Date.now()): number | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.round(Number(trimmed) * 1000);
  }
  const dateMs = Date.parse(trimmed);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : null;
}

/** Transport failures worth re-sending: the server never answered, or answered "try again". */
export function isRetryableScanRequestError(error: SpotlightRepositoryRequestError) {
  if (error.failure === 'timeout' || error.failure === 'network') {
    return true;
  }
  return error.status === 502 || error.status === 503 || error.status === 504;
}

function createAbortError(message = 'The request was aborted.') {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/*
  Read the body under the request's own abort signal. Not every fetch rejects a
  pending `text()` on abort, so also race it — a body that stalls mid-download
  must fail with the request's timeout instead of hanging forever.
*/
async function readResponseText(response: Response, signal?: AbortSignal | null) {
  if (!signal) {
    return response.text();
  }
  if (signal.aborted) {
    throw createAbortError();
  }
  const textPromise = Promise.resolve().then(() => response.text());
  textPromise.catch(() => undefined);
  let onAbort: (() => void) | null = null;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(createAbortError());
    signal.addEventListener?.('abort', onAbort);
  });
  try {
    return await Promise.race([textPromise, aborted]);
  } finally {
    if (onAbort) {
      signal.removeEventListener?.('abort', onAbort);
    }
  }
}

async function safeResponseText(response: Response, signal?: AbortSignal | null) {
  try {
    return await readResponseText(response, signal);
  } catch {
    return '';
  }
}

/** Longest raw body we will ever put in front of a user, when it isn't JSON. */
const maxRawErrorMessageLength = 200;

/**
 * The human half of a failed response.
 *
 * The backend answers errors as `{"error": "…", "errorType": "…", "retryable":
 * true}`, and the whole JSON blob used to become the error message — so a load
 * shed under concurrency put `{"error":"The server is busy right now. Please try
 * again.","errorType":"ServerBusy","retryable":true}` on screen verbatim (user,
 * 2026-09-11: "when we see this error just show the error don't show the whole
 * json"). Take the `error` field when the body is the shape we send, and never
 * hand back an unbounded blob otherwise.
 */
async function safeResponseErrorDetail(
  response: Response,
  signal?: AbortSignal | null,
): Promise<{ message: string; errorType?: string; code?: string; paywall?: boolean }> {
  const raw = (await safeResponseText(response, signal)).trim();
  if (!raw) {
    return { message: '' };
  }
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const field = (parsed as { error?: unknown; errorType?: unknown; message?: unknown; code?: unknown; paywall?: unknown });
        const extra = {
          ...(typeof field.code === 'string' && field.code.trim() ? { code: field.code.trim() } : {}),
          ...(field.paywall === true ? { paywall: true } : {}),
        };
        const errorType = typeof field.errorType === 'string' && field.errorType.trim()
          ? field.errorType.trim()
          : undefined;
        const value = typeof field.error === 'string' && field.error.trim()
          ? field.error
          : typeof field.message === 'string' && field.message.trim()
            ? field.message
            : null;
        if (value) {
          return { message: value.trim(), errorType, ...extra };
        }
        if (errorType || extra.code) {
          return { message: '', errorType, ...extra };
        }
      }
    } catch {
      // Not JSON after all — fall through to the truncated raw body.
    }
    // A JSON body we don't recognise is noise to a user, not a message.
    return { message: '' };
  }
  return {
    message: raw.length > maxRawErrorMessageLength
      ? `${raw.slice(0, maxRawErrorMessageLength).trimEnd()}…`
      : raw,
  };
}

/**
 * Two deal alerts for the dev screens: one unseen, one already seen, so the
 * badge, the row states and the "mark seen" transition all have something to
 * render before anything is favorited.
 */
function seedMockDealAlerts(): DealAlert[] {
  return [
    {
      id: 'dealalert-mock-0001',
      cardId: 'mcdonalds25-21',
      cardName: 'Pikachu',
      imageUrl: 'https://images.pokemontcg.io/mcd25/21.png',
      listingId: 'v1|mock|0',
      variantKey: null,
      kind: 'under_added',
      tier: 'fewer',
      tierLabel: 'Fewer sales',
      lowestSeenCents: null,
      totalCents: 7000,
      baselineCents: 9000,
      marketCents: 9000,
      discountPct: 22.22,
      savingsCents: 2000,
      url: 'https://www.ebay.com/itm/mock-0001',
      verificationTier: 'title',
      createdAt: '2026-09-18T17:04:00.000Z',
      seenAt: null,
      tappedAt: null,
    },
    {
      id: 'dealalert-mock-0002',
      cardId: 'xyp-111',
      cardName: 'Charizard-EX',
      imageUrl: 'https://images.pokemontcg.io/xyp/XY111.png',
      listingId: 'v1|mock|1',
      variantKey: 'Holofoil',
      kind: 'target_hit',
      tier: 'often',
      tierLabel: null,
      lowestSeenCents: null,
      totalCents: 4250,
      baselineCents: 5000,
      marketCents: 5200,
      discountPct: 15,
      savingsCents: 750,
      url: 'https://www.ebay.com/itm/mock-0002',
      verificationTier: 'aspects',
      createdAt: '2026-09-17T09:12:00.000Z',
      seenAt: '2026-09-17T09:40:00.000Z',
      tappedAt: null,
    },
    {
      // A thin market: no percent claim, just "lowest we've seen".
      id: 'dealalert-mock-0003',
      cardId: 'xyp-111',
      cardName: 'Charizard-EX',
      imageUrl: 'https://images.pokemontcg.io/xyp/XY111.png',
      listingId: 'v1|mock|2',
      variantKey: 'Reverse Holofoil',
      kind: 'new_low',
      tier: 'rarely',
      tierLabel: 'Few sales',
      lowestSeenCents: 12900,
      totalCents: 9500,
      baselineCents: 12900,
      marketCents: 18410,
      discountPct: null,
      savingsCents: null,
      url: 'https://www.ebay.com/itm/mock-0003',
      verificationTier: 'title',
      createdAt: '2026-09-16T12:00:00.000Z',
      seenAt: null,
      tappedAt: null,
    },
  ];
}

/** The mock's stand-in for the default collection every real owner is given. */
const MOCK_DEFAULT_COLLECTION_ID = 'collection:mock-default';

const MOCK_RAW_CONDITION_LABELS: Record<CatalogRawCondition, string> = {
  DMG: 'DAMAGED',
  HP: 'HEAVILY PLAYED',
  LP: 'LIGHTLY PLAYED',
  MP: 'MODERATELY PLAYED',
  NM: 'NEAR MINT',
};
const MOCK_RAW_CONDITION_FACTOR: Record<CatalogRawCondition, number> = { DMG: 0.3, HP: 0.45, LP: 0.85, MP: 0.65, NM: 1 };
const MOCK_GRADE_FACTOR: Record<CatalogGradeFilter['grade'], number> = { '10': 6, '9.5': 4, '9': 2.5, '8.5': 1.9, '8': 1.6, '7-': 1.2 };

/**
 * The offline stand-in for the server's displayPrice matching: a result gets
 * the price of the first condition / grade the filters ask for (NM / PSA 10
 * when they name none), synthesized from its USD market price. Rough on
 * purpose: it keeps the dev Search screen realistic, it is not the pricing model.
 */
function mockSearchDisplayPrice(
  result: CatalogSearchResult,
  options?: CatalogSearchOptions,
): CatalogSearchDisplayPrice | null {
  if (result.marketPrice == null || (result.currencyCode && result.currencyCode !== 'USD')) {
    return null;
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  const sealed = options?.kind === 'sealed' || result.productKind === 'sealed';
  if (sealed) {
    return { amountUsd: result.marketPrice, condition: null, grade: null, grader: null, kind: 'raw', label: 'MARKET PRICE' };
  }
  if (options?.condition === 'graded') {
    const pick = options.grades?.[0] ?? { grade: '10' as const, grader: 'PSA' as const };
    const grade = pick.grade === '7-' ? '7' : pick.grade;
    return {
      amountUsd: round(result.marketPrice * MOCK_GRADE_FACTOR[pick.grade]),
      condition: null,
      grade,
      grader: pick.grader,
      kind: 'graded',
      label: `${pick.grader} ${grade}`,
    };
  }
  const condition = options?.conditions?.[0] ?? 'NM';
  return {
    amountUsd: round(result.marketPrice * MOCK_RAW_CONDITION_FACTOR[condition]),
    condition,
    grade: null,
    grader: null,
    kind: 'raw',
    label: MOCK_RAW_CONDITION_LABELS[condition],
  };
}

/** Price range, price sort and "has a matching price" over the mock's synthesized displayPrice. */
function applyMockSearchPriceFilters(
  results: CatalogSearchResult[],
  options?: CatalogSearchOptions,
): CatalogSearchResult[] {
  const priced = results.map((result) => ({ ...result, displayPrice: mockSearchDisplayPrice(result, options) }));
  const priceMin = options?.priceMin ?? null;
  const priceMax = options?.priceMax ?? null;
  const sort = options?.sort ?? 'relevance';
  const needsPrice = priceMin != null || priceMax != null || sort === 'price_asc' || sort === 'price_desc'
    || (options?.condition != null && options.condition !== 'all');
  const kept = priced.filter((result) => {
    const amount = result.displayPrice?.amountUsd;
    if (amount == null) {
      return !needsPrice;
    }
    return (priceMin == null || amount >= priceMin) && (priceMax == null || amount <= priceMax);
  });
  if (sort === 'price_asc' || sort === 'price_desc') {
    const direction = sort === 'price_asc' ? 1 : -1;
    kept.sort((a, b) => direction * ((a.displayPrice?.amountUsd ?? 0) - (b.displayPrice?.amountUsd ?? 0)));
  } else if (sort === 'newest') {
    kept.reverse();
  }
  return kept;
}

/**
 * The mock's 30-day watch series: deterministic per watch (a gentle climb or
 * slide into today's price, by key hash) so the Watchlist chart, pill colours
 * and 7D / 1M modes all have something to show offline.
 */
function mockWatchWindowFields(
  watchKey: string,
  price: number | null,
): Pick<CardFavoriteEntry, 'sparkPoints' | 'sparkTrendPct' | 'change7dPct' | 'change30dPct'> {
  if (price === null || !(price > 0)) {
    return { sparkPoints: null, sparkTrendPct: null, change7dPct: null, change30dPct: null };
  }
  let hash = 0;
  for (let index = 0; index < watchKey.length; index += 1) {
    hash = (hash * 31 + watchKey.charCodeAt(index)) | 0;
  }
  const direction = Math.abs(hash) % 2 === 0 ? 1 : -1;
  const steps = 20;
  const points = Array.from({ length: steps }, (_, index) => {
    const remaining = 1 - index / (steps - 1);
    const wobble = index === steps - 1 ? 0 : Math.sin(index + hash) * 0.015;
    return Number((price * (1 - direction * 0.08 * remaining + wobble)).toFixed(2));
  });
  const pct = (from: number) => Number((((price - from) / from) * 100).toFixed(2));
  // 7 of 30 days ≈ the last 5 of 20 points.
  const weekBase = points[steps - 1 - 5];
  return {
    sparkPoints: points,
    sparkTrendPct: pct(points[0]),
    change7dPct: pct(weekBase),
    change30dPct: pct(points[0]),
  };
}

export class MockSpotlightRepository implements SpotlightRepository {
  private inventoryEntries = seedMockInventoryEntries();
  private createdCollections: Collection[] = [];
  private recentSales = seedMockRecentSales();
  private cardTransactions: CardTransactionRecord[] = seedMockCardTransactions();
  private catalogResults = seedMockCatalogResults();
  private sealedCatalogResults = seedMockSealedCatalogResults();
  private cardDetails = seedMockCardDetails();
  // Keyed by WATCH (`buildWatchKey`: card + printing, '' = main printing), so
  // one card can sit on the watchlist once per printing, like the server.
  private favoriteCardTimestamps = new Map<string, string>();
  private likeCardTimestamps = new Map<string, string>();
  // Watchlist targets, USD CENTS, keyed by watch key. Only watches present in
  // `favoriteCardTimestamps` may have one — the real route 404s otherwise.
  private favoriteTargetCents = new Map<
    string,
    { cents: number | null; setAt: string | null; triggeredAt: string | null }
  >();
  // Seeded so the dev screens have a populated radar with nothing favorited.
  private dealAlerts: DealAlert[] = seedMockDealAlerts();

  private pushTokens = new Set<string>();

  private notificationPrefs: NotificationPrefs = {
    dealAlertsEnabled: true,
    targetHitsEnabled: true,
  };
  private labelingSessions = new Map<string, LabelingSessionRecord>();
  private labelingSessionArtifacts = new Map<string, LabelingSessionArtifactRecord>();
  // Access gate is OPEN in mock/dev so local + test flows aren't gated.
  private accessShowModeActive = true;
  private accessWhitelist: string[] = [];
  private assistantThreads = new Map<string, { summary: AssistantThreadSummary; messages: AssistantMessage[] }>(
    [seedMockAssistantThread()].map((thread) => [thread.summary.id, thread]),
  );
  private assistantUsedToday = 0;
  private assistantReplies = new Map<string, AssistantSendResult>();
  private assistantSequence = 0;

  /** Printings of `cardId` on the watchlist, oldest watch first ('' = main). */
  private watchedVariantsForCard(cardId: string): string[] {
    const prefix = `${cardId}|`;
    return Array.from(this.favoriteCardTimestamps.entries())
      .filter(([key]) => key.startsWith(prefix))
      .sort(([, left], [, right]) => left.localeCompare(right))
      .map(([key]) => key.slice(prefix.length));
  }

  private isCardWatched(cardId: string) {
    return this.watchedVariantsForCard(cardId).length > 0;
  }

  private favoriteTimestampForCard(cardId: string) {
    const [first] = this.watchedVariantsForCard(cardId);
    return first === undefined ? null : this.favoriteCardTimestamps.get(buildWatchKey(cardId, first)) ?? null;
  }

  private annotateInventoryEntry(entry: InventoryCardEntry): InventoryCardEntry {
    return {
      ...entry,
      isFavorite: this.isCardWatched(entry.cardId),
    };
  }

  private inventoryEntriesForQuery(query?: InventoryEntriesQuery) {
    const entries = this.inventoryEntries.map((entry) => this.annotateInventoryEntry({ ...entry }));
    if (query?.favoritesOnly) {
      return entries.filter((entry) => entry.isFavorite);
    }
    return entries;
  }

  private annotateCatalogResult(result: CatalogSearchResult): CatalogSearchResult {
    return {
      ...result,
      isFavorite: this.isCardWatched(result.cardId),
    };
  }

  async listCollections(): Promise<CollectionsSnapshot> {
    const totalValue = this.inventoryEntriesForQuery().reduce(
      (sum, entry) => sum + (entry.hasMarketPrice ? entry.marketPrice * entry.quantity : 0),
      0,
    );
    const cardCount = this.inventoryEntriesForQuery().length;
    const mockCollections: Collection[] = [
      {
        id: MOCK_DEFAULT_COLLECTION_ID,
        name: 'Main Collection',
        sortOrder: 0,
        createdAt: '2026-01-01T00:00:00.000Z',
        cardCount,
        totalValue,
        isDefault: true,
        hidden: false,
        coverImageUrl: null,
      },
      ...this.createdCollections,
    ];
    return {
      collections: mockCollections,
      defaultCollectionID: MOCK_DEFAULT_COLLECTION_ID,
      all: { cardCount, totalValue },
    };
  }

  async createCollection(name: string): Promise<Collection> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new SpotlightRepositoryRequestError('name is required', 'invalid_response');
    }
    const collection: Collection = {
      id: `collection:mock-${this.createdCollections.length + 1}`,
      name: trimmed,
      sortOrder: this.createdCollections.length + 1,
      createdAt: new Date().toISOString(),
      cardCount: 0,
      totalValue: 0,
      isDefault: false,
      hidden: false,
      coverImageUrl: null,
    };
    this.createdCollections.push(collection);
    return collection;
  }

  async updateCollection(input: { collectionID: string; name?: string; hidden?: boolean }) {
    const target = this.createdCollections.find((entry) => entry.id === input.collectionID);
    if (target) {
      if (input.name != null) {
        target.name = input.name;
      }
      if (input.hidden != null) {
        target.hidden = input.hidden;
      }
    }
  }

  async deleteCollection(collectionID: string) {
    const before = this.createdCollections.length;
    this.createdCollections = this.createdCollections.filter(
      (entry) => entry.id !== collectionID,
    );
    return { deletedEntryCount: before === this.createdCollections.length ? 0 : 0 };
  }

  async loadPortfolioDashboard(options?: {
    range?: keyof PortfolioDashboard['ranges'];
    collectionID?: string | null;
  }) {
    // A collection created in the mock has no holdings, so scoping to it yields
    // the empty dashboard — which is what the real backend returns and what the
    // "Let's build your collection" empty state is driven by.
    const scopedCollectionID = options?.collectionID?.trim();
    const isEmptyMockCollection =
      !!scopedCollectionID &&
      scopedCollectionID !== ALL_COLLECTIONS_ID &&
      scopedCollectionID !== MOCK_DEFAULT_COLLECTION_ID;
    if (isEmptyMockCollection) {
      return buildLoadResult('empty', buildEmptyPortfolioDashboard());
    }
    const dashboard = buildMockDashboard(this.inventoryEntriesForQuery(), this.recentSales);
    dashboard.inventoryItems = dashboard.inventoryItems.map((entry) => this.annotateInventoryEntry(entry));
    return buildLoadResult(
      dashboard.inventoryItems.length > 0 || dashboard.recentSales.length > 0 ? 'success' : 'empty',
      dashboard,
    );
  }

  async getPortfolioDashboard() {
    const result = await this.loadPortfolioDashboard();
    return result.data ?? buildEmptyPortfolioDashboard();
  }

  async getPortfolioRange(
    range: keyof PortfolioDashboard['ranges'],
    _options?: { collectionID?: string | null },
  ) {
    const dashboard = await this.getPortfolioDashboard();
    return dashboard.ranges[range];
  }

  async getPortfolioPerformance(): Promise<PortfolioPerformance> {
    const entries = this.inventoryEntriesForQuery();
    const rows: PortfolioPerformanceRow[] = entries.map((entry) => {
      const currentPrice = entry.hasMarketPrice ? entry.marketPrice : null;
      const currentValue = currentPrice != null ? currentPrice * entry.quantity : null;
      return {
        entryId: entry.id,
        cardId: entry.cardId,
        name: entry.name,
        cardNumber: entry.cardNumber,
        setName: entry.setName,
        imageUrl: entry.smallImageUrl ?? entry.imageUrl ?? null,
        smallImageUrl: entry.smallImageUrl ?? null,
        quantity: entry.quantity,
        kind: entry.kind,
        grade: entry.slabContext?.grade ?? null,
        variantName: entry.variantName ?? null,
        condition: entry.conditionLabel ?? null,
        currentPrice,
        currentValue,
        costBasisTotal: entry.costBasisTotal ?? null,
        jan1Price: null,
        yearStartValue: null,
        ytdGainDollar: null,
        ytdGainPercent: null,
        todayGainDollar: null,
        todayGainPercent: null,
        monthGainDollar: null,
        monthGainPercent: null,
        isFavorite: entry.isFavorite === true,
        sparkline: [],
        game: entry.game ?? gameForCardId(entry.cardId),
      };
    });
    return {
      itemCount: rows.length,
      currencyCode: entries[0]?.currencyCode ?? 'USD',
      refreshedAt: new Date(0).toISOString(),
      rows,
    };
  }

  // Deterministic movers derived from the seeded inventory: a fixed rise per
  // slot so tests/dev get a stable, non-empty "Top trends" rail.
  async getTopMovers(windowDays = 30): Promise<TopMovers> {
    const games = new Map<CardGame, TopMoverItem[]>();
    const seen = new Set<string>();
    for (const entry of this.inventoryEntriesForQuery()) {
      if (!entry.hasMarketPrice || seen.has(entry.cardId)) {
        continue;
      }
      seen.add(entry.cardId);
      const game = entry.game ?? DEFAULT_CARD_GAME;
      const items = games.get(game) ?? [];
      const changePercent = Math.max(12, 120 - items.length * 25);
      const priceNow = entry.marketPrice;
      const priceThen = Number((priceNow / (1 + changePercent / 100)).toFixed(2));
      const steps = 7;
      const sparkPoints = Array.from({ length: steps }, (_, index) =>
        Number((priceThen + ((priceNow - priceThen) * index) / (steps - 1)).toFixed(2)),
      );
      items.push({
        cardId: entry.cardId,
        game,
        name: entry.name,
        number: entry.cardNumber || null,
        setCode: null,
        setName: entry.setName || null,
        language: null,
        imageUrl: entry.smallImageUrl ?? entry.imageUrl ?? null,
        priceNow,
        priceThen,
        changePercent,
        currencyCode: entry.currencyCode,
        sparkPoints,
      });
      games.set(game, items.slice(0, 5));
    }
    return {
      windowDays,
      computedAt: new Date(0).toISOString(),
      asOfDate: null,
      games: [...games.entries()].map(([game, items]): TopMoversGame => ({ game, items })),
    };
  }

  async getTrendingCards(params?: TrendingCardsParams): Promise<TrendingCardsPayload> {
    return mockTrendingCardsPayload(params);
  }

  private forYouDismissed = new Set<string>();

  async getForYouCards(params?: ForYouParams): Promise<ForYouPayload> {
    if (this.inventoryEntries.length === 0) {
      return { ...mockForYouPayload(params), reason: 'empty_collection', total: 0, items: [], nextCursor: null };
    }
    return mockForYouPayload(params, this.forYouDismissed);
  }

  async dismissForYouCard(cardId: string): Promise<void> {
    this.forYouDismissed.add(cardId);
  }

  // Market Analytics: the fixed Pokémon payload, relabelled for the query.
  // Other games get the honest thin-data shape (empty lists) so the empty
  // states are reachable offline.
  async getMarketAnalytics(query: MarketAnalyticsQuery): Promise<MarketAnalytics> {
    const base = structuredCloneMarket(mockMarketAnalytics);
    if (query.game !== 'pokemon') {
      return {
        ...base,
        game: query.game,
        window: query.window,
        windowLabel: 'recently',
        pulse: { changePct: null, indexValueUsd: null, breadth: { up: 0, down: 0, flat: 0, upPct: null }, sparkline: [], index: null },
        you: null,
        heatmap: [],
        bargains: [],
        breakingOut: [],
        setsRising: [],
        setsFalling: [],
        cardsRising: [],
        cardsFalling: [],
        yourMovers: null,
        grading: [],
      };
    }
    const windowLabel = { '7d': 'past week', '30d': 'past 30 days', '90d': 'past 90 days', '1y': 'past year' }[query.window];
    return { ...base, window: query.window, windowLabel };
  }

  async getMarketHeatmapSet(query: MarketHeatmapSetQuery): Promise<MarketHeatmapSet | null> {
    const tile = mockMarketAnalytics.heatmap.find((item) => item.setId === query.setId);
    if (query.game !== 'pokemon' || !tile) {
      return null;
    }
    const base = structuredCloneMarket(mockMarketHeatmapSet);
    return { ...base, setId: tile.setId, name: tile.name, window: query.window };
  }

  async getMarketSetCards(query: MarketSetCardsQuery): Promise<MarketSetCards | null> {
    const tile = mockMarketAnalytics.heatmap.find((item) => item.setId === query.setId);
    if (!tile) {
      return null;
    }
    const base = structuredCloneMarket(mockMarketSetCards);
    return { ...base, setId: tile.setId, window: query.window };
  }

  async getMarketSetPerformance(query: MarketSetPerformanceQuery): Promise<MarketSetPerformance | null> {
    const tile = mockMarketAnalytics.heatmap.find((item) => item.setId === query.setId);
    if (!tile) {
      return null;
    }
    const base = structuredCloneMarket(mockMarketSetPerformance);
    const windowLabel = { '7d': 'past week', '30d': 'past 30 days', '90d': 'past 90 days', '1y': 'past year' }[query.window];
    return {
      ...base,
      setId: tile.setId,
      name: tile.name,
      logoUrl: tile.logoUrl,
      window: query.window,
      windowLabel,
      fullSetValueUsd: tile.totalValueUsd,
      fullSetChangePct: tile.changePct,
      cardCount: tile.cardCount,
    };
  }

  async searchMarketSets(query: MarketSetSearchQuery): Promise<MarketSetSearchResult> {
    const text = query.query.trim().toLowerCase();
    const words = text.split(/\s+/).filter(Boolean);
    const sets = text.length < 2
      ? []
      : mockMarketAnalytics.heatmap
        .filter((tile) => words.every((word) => tile.name.toLowerCase().includes(word)))
        .slice(0, 20)
        .map((tile) => mockMarketSetSearchHit(tile, query.window));
    return { window: query.window, sets };
  }

  async getCardPricePosition(query: CardPricePositionQuery): Promise<CardPricePosition | null> {
    return query.cardId ? { ...mockCardPricePosition } : null;
  }

  // sm7-1 is the "only at a 10" case; every other card is worth grading.
  async getCardGradingAnalysis(query: CardGradingAnalysisQuery): Promise<CardGradingAnalysis | null> {
    if (!query.cardId) {
      return null;
    }
    const base = query.cardId === mockCardGradingAnalysisOnlyAt10.cardId
      ? mockCardGradingAnalysisOnlyAt10
      : mockCardGradingAnalysis;
    return {
      ...base,
      cardId: query.cardId,
      variant: query.variant ?? base.variant,
      tier: { ...base.tier },
      outcomes: base.outcomes.map((item) => ({ ...item })),
    };
  }

  /*
    Grading agent. OFF by default (an older server: every read resolves null)
    so existing card/collection tests keep the legacy sheet; dev screens and
    grading tests flip `gradingAgentEnabled`. sm7-1 = "sell raw", else "grade".
  */
  gradingAgentEnabled = false;

  async getCardGradingPlan(query: CardGradingPlanQuery): Promise<CardGradingPlan | null> {
    if (!this.gradingAgentEnabled || !query.cardId) {
      return null;
    }
    this.serveMockGradingCheck(query);
    const askedBest = query.prefer === 'best';
    // Gated: Best Value Grader is answered as PSA.
    const best = askedBest && !this.proGateActive();
    const base = query.cardId === mockCardGradingPlanSellRaw.cardId
      ? mockCardGradingPlanSellRaw
      : query.cardId === mockCardGradingPlanAlternative.cardId
        ? (best ? mockCardGradingPlanAlternativeBest : mockCardGradingPlanAlternative)
        : this.mockGradingCandidatePlan(query) ?? mockCardGradingPlanGrade;
    return this.gateCardGradingPlan({
      ...base,
      cardId: query.cardId,
      variant: query.variant ?? base.variant,
      verdict: { ...base.verdict, facts: [...base.verdict.facts] },
      outcomes: base.outcomes.map((item) => ({ ...item })),
      graders: base.graders.map((item) => ({ ...item })),
      checklist: [...base.checklist],
      prefer: best ? 'best' : 'psa',
      alternative: base.alternative ? { ...base.alternative } : null,
    }, askedBest);
  }

  /*
    Cards to check. Stateful: getCardGradingPlan serves (and, when gated, counts)
    a check, answerGradingCheck stores the answer, dismiss hides the card.
  */
  private gradingCandidatesFixture: MockGradingCandidatesFixture = mockGradingCandidatesFixtures.money;
  private readonly gradingAnswers = new Map<string, GradingCheckAnswer>();
  private readonly gradingServed = new Set<string>();
  private readonly gradingDismissed = new Set<string>();
  private gradingChecksUsed = 0;

  /** Swap the fixture (by name or custom) and start its state over. */
  setGradingCandidatesFixture(fixture: MockGradingCandidatesFixtureName | MockGradingCandidatesFixture): void {
    const next: MockGradingCandidatesFixture = typeof fixture === 'string' ? mockGradingCandidatesFixtures[fixture] : fixture;
    this.gradingCandidatesFixture = next;
    this.gradingAnswers.clear();
    this.gradingServed.clear();
    this.gradingDismissed.clear();
    this.gradingChecksUsed = next.checksUsed ?? 0;
    for (const [key, selfCondition] of Object.entries(next.answered ?? {})) {
      const answer = mockGradingAnswer(next.cards.find((seed) => gradingCandidateKey(seed) === key), selfCondition);
      if (answer) {
        this.gradingAnswers.set(key, answer);
        this.gradingServed.add(key);
      }
    }
  }

  private mockGradingChecks(): GradingChecks {
    return {
      used: this.gradingChecksUsed,
      limit: this.proGateActive() ? this.proEntitlements?.limits.gradingChecksPerMonth ?? 3 : null,
    };
  }

  /** The server's monthly gate: each card + printing counts once, reopening is free. */
  private serveMockGradingCheck(ref: { cardId: string; variant?: string | null }): void {
    const key = gradingCandidateKey(ref);
    if (this.gradingServed.has(key)) {
      return;
    }
    const { used, limit } = this.mockGradingChecks();
    if (limit != null) {
      if (used >= limit) {
        const error = new SpotlightRepositoryRequestError(
          `You've used your ${limit} free grading checks this month.`, 'request_failed', 429, 'daily_limit',
        );
        error.failure = 'http';
        error.code = 'grading_monthly_limit';
        error.paywall = true;
        throw error;
      }
      this.gradingChecksUsed += 1;
    }
    this.gradingServed.add(key);
  }

  private mockGradingCandidatePlan(query: CardGradingPlanQuery): CardGradingPlan | null {
    const seed = this.gradingCandidatesFixture.cards.find((item) => item.cardId === query.cardId);
    return seed ? mockCardGradingPlanForCandidate(seed) : null;
  }

  async getGradingCandidates(query: GradingCandidatesQuery = {}): Promise<GradingCandidates | null> {
    if (!this.gradingAgentEnabled) {
      return null;
    }
    const { cards, collection, pending } = this.gradingCandidatesFixture;
    return buildMockGradingCandidates(
      cards.filter((seed) => !this.gradingDismissed.has(gradingCandidateKey(seed))),
      this.gradingAnswers,
      this.mockGradingChecks(),
      pending === true,
      query,
      collection ?? null,
    );
  }

  async answerGradingCheck(request: GradingCheckAnswerRequest): Promise<GradingCheckAnswerResponse> {
    this.requireMockGradingRoute();
    const key = gradingCandidateKey(request);
    if (!this.gradingServed.has(key)) {
      throw new SpotlightRepositoryRequestError('check_required', 'request_failed', 409, 'check_required');
    }
    const seed = this.gradingCandidatesFixture.cards.find((item) => gradingCandidateKey(item) === key);
    const answer = mockGradingAnswer(seed, request.selfCondition);
    if (!answer) {
      throw new SpotlightRepositoryRequestError('selfCondition is required.', 'request_failed', 400);
    }
    this.gradingAnswers.set(key, answer);
    return { answer: { ...answer }, checks: this.mockGradingChecks() };
  }

  async dismissGradingCandidate(ref: GradingCandidateRef): Promise<void> {
    this.requireMockGradingRoute();
    this.gradingDismissed.add(gradingCandidateKey(ref));
  }

  private requireMockGradingRoute(): void {
    if (!this.gradingAgentEnabled) {
      throw new SpotlightRepositoryRequestError('Requested resource was not found.', 'request_failed', 404);
    }
  }

  /** The server's Pro gate on one card: the verdict's grader only; best answered as PSA. */
  private gateCardGradingPlan(plan: CardGradingPlan, askedBest: boolean): CardGradingPlan {
    if (!this.proGateActive()) {
      return plan;
    }
    const grader = plan.verdict.grader;
    return {
      ...plan,
      graders: plan.graders.filter((item) => item.grader === grader).slice(0, 1),
      gradersLocked: true,
      ...(askedBest ? { preferLocked: true } : {}),
    };
  }

  /** The server's Pro gate on the collection plan: the first N GRADE rows + `locked`. */
  private gateCollectionGradingPlan(plan: CollectionGradingPlan, askedBest: boolean): CollectionGradingPlan {
    if (!this.proGateActive()) {
      return plan;
    }
    const free = this.proEntitlements?.limits.gradingPlanFreeRows ?? 3;
    const hidden = plan.groups.grade.slice(free);
    if (hidden.length === 0) {
      return askedBest ? { ...plan, preferLocked: true } : plan;
    }
    const profit = hidden.reduce((sum, row) => sum + Math.max(0, row.netAt9Usd ?? row.netAt10Usd ?? 0), 0);
    return {
      ...plan,
      groups: { ...plan.groups, grade: plan.groups.grade.slice(0, free) },
      locked: { count: hidden.length, expectedProfitUsd: Math.round(profit) },
      ...(askedBest ? { preferLocked: true } : {}),
    };
  }

  async getCollectionGradingPlan(query: CollectionGradingPlanQuery = {}): Promise<CollectionGradingPlan | null> {
    if (!this.gradingAgentEnabled) {
      return null;
    }
    const plan = query.prefer === 'best' && !this.proGateActive() ? mockCollectionGradingPlanBestValue : mockCollectionGradingPlan;
    return this.gateCollectionGradingPlan({
      ...plan,
      summary: plan.summary ? { ...plan.summary } : null,
      groups: {
        grade: plan.groups.grade.map((row) => ({ ...row })),
        sell_raw: plan.groups.sell_raw.map((row) => ({ ...row })),
        hold: plan.groups.hold.map((row) => ({ ...row })),
        skip: plan.groups.skip.map((row) => ({ ...row })),
      },
      suggestedSubmission: plan.suggestedSubmission
        ? { ...plan.suggestedSubmission, cardIds: [...plan.suggestedSubmission.cardIds] }
        : null,
    }, query.prefer === 'best');
  }

  async startCollectionGradingPlanJob(query: CollectionGradingPlanQuery = {}): Promise<CollectionGradingPlanJob | null> {
    const plan = await this.getCollectionGradingPlan(query);
    if (!plan) {
      return null;
    }
    const total = plan.checkedCount;
    return { jobId: `mock-grading-plan-${query.prefer ?? 'psa'}`, status: 'done', checked: total, total, plan };
  }

  async getCollectionGradingPlanJob(jobId: string): Promise<CollectionGradingPlanJob | null> {
    const prefer = jobId === 'mock-grading-plan-best' ? 'best' : jobId === 'mock-grading-plan-psa' ? 'psa' : null;
    return prefer ? this.startCollectionGradingPlanJob({ prefer }) : null;
  }

  // Meta feed blocks: fixed payloads shaped like the Social feed mockup,
  // narrowed by the query so filters behave in dev and tests.
  async fetchMetaPulse(query?: MetaPulseQuery): Promise<MetaPulse | null> {
    const lane = query?.lane ?? 'all';
    return {
      ...mockMetaPulse,
      game: query?.game ?? mockMetaPulse.game,
      windowDays: query?.windowDays ?? mockMetaPulse.windowDays,
      lane,
      groups: lane === 'all'
        ? mockMetaPulse.groups
        : mockMetaPulse.groups.filter((group) => group.lane === lane),
    };
  }

  async fetchTrendingSearches(_game?: CardGame | null): Promise<TrendingSearch[]> {
    return [];
  }

  async logSearchEvent(_query: string, _game?: CardGame | null): Promise<void> {}

  async fetchHotCards(query?: HotCardsQuery): Promise<HotCards | null> {
    const game = query?.game ?? null;
    return {
      ...mockHotCards,
      items: game ? mockHotCards.items.filter((item) => item.game === game) : mockHotCards.items,
    };
  }

  async fetchSetSpotlight(query?: SetSpotlightQuery): Promise<SetSpotlight | null> {
    const setId = query?.setId ?? null;
    if (setId && setId !== mockSetSpotlight.set.setId) {
      return null;
    }
    return mockSetSpotlight;
  }

  async ensureNewsThread(newsId: string): Promise<string | null> {
    return `mock-news-thread-${newsId}`;
  }

  async fetchNewsFeed(query?: NewsFeedQuery): Promise<NewsFeed | null> {
    const limit = Math.max(1, Math.min(50, Math.trunc(query?.limit ?? 20)));
    const items = mockNewsFeed.items.filter((item) =>
      (!query?.game || item.game === query.game)
      && (!query?.kind || item.kind === query.kind)
      && (!query?.setId || item.setId === query.setId)
      && (!query?.cardId || item.cardIds.includes(query.cardId)));
    const offset = query?.cursor ? Math.max(0, Number.parseInt(query.cursor, 10) || 0) : 0;
    const page = items.slice(offset, offset + limit);
    const next = offset + limit;
    return { items: page, nextCursor: next < items.length ? String(next) : null };
  }

  async fetchSimilarCards(cardId: string): Promise<SimilarCards | null> {
    const cards = this.catalogResults.filter((result) => result.productKind !== 'sealed');
    const self = cards.find((result) => result.cardId === cardId);
    if (!self) {
      return { cardId, baseName: null, goesWith: null, sameName: [], sameLookCheaper: [] };
    }
    const toSimilar = (result: CatalogSearchResult): SimilarCard => ({
      cardId: result.cardId,
      name: result.name,
      setName: result.setName,
      number: result.cardNumber.replace(/^#/, ''),
      language: null,
      imageUrl: result.imageUrl,
      priceNow: result.marketPrice ?? null,
      currencyCode: result.currencyCode ?? 'USD',
    });
    const others = cards.filter((result) => result.cardId !== cardId);
    const ownPrice = self.marketPrice ?? null;
    return {
      cardId,
      baseName: self.name,
      goesWith: null,
      sameName: others.filter((result) => result.name === self.name).slice(0, 10).map(toSimilar),
      sameLookCheaper: ownPrice == null
        ? []
        : others
          .filter((result) => result.name !== self.name && result.marketPrice != null && result.marketPrice < ownPrice)
          .slice(0, 10)
          .map(toSimilar),
    };
  }

  async searchMetaTrends(query: MetaTrendSearchQuery): Promise<MetaTrendSearch | null> {
    const words = query.query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const groups = words.length === 0
      ? []
      : mockMetaPulse.groups.filter((group) => {
        const labelWords = group.label.toLowerCase().split(/[^a-z0-9]+/);
        return words.every((word) => labelWords.some((w) => w.startsWith(word)));
      });
    return {
      game: query.game ?? mockMetaPulse.game,
      windowDays: query.windowDays ?? 30,
      query: query.query,
      asOfDate: mockMetaPulse.asOfDate,
      groups,
    };
  }

  async fetchMetaGroupDetail(query: MetaGroupDetailQuery): Promise<MetaGroupDetail | null> {
    const detail = mockMetaGroupDetail(query.groupKey);
    return detail ? { ...detail, windowDays: query.windowDays ?? detail.windowDays } : null;
  }

  // The mock viewer owns cards only in the Pokémon mock groups.
  async fetchMetaExposure(query?: MetaExposureQuery): Promise<MetaExposure | null> {
    const game = query?.game ?? mockMetaExposure.game;
    const windowDays = query?.windowDays ?? mockMetaExposure.windowDays;
    return game === mockMetaExposure.game
      ? { ...mockMetaExposure, windowDays }
      : { game, windowDays, callout: null, groups: {} };
  }

  async fetchCalendar(query?: CalendarQuery): Promise<CalendarFeed | null> {
    const limit = Math.max(1, Math.min(50, Math.trunc(query?.limit ?? 20)));
    const items = mockCalendarFeed.items.filter((item) => !query?.game || item.game === query.game);
    return { items: items.slice(0, limit) };
  }

  async fetchSpotlightEvents(): Promise<SpotlightEventsFeed | null> {
    return mockSpotlightEventsFeed;
  }

  async fetchSpotlightEventMap(_url: string): Promise<SpotlightEventMap | null> {
    return mockSpotlightEventMap;
  }

  async loadInventoryEntries(query?: InventoryEntriesQuery) {
    const entries = this.inventoryEntriesForQuery(query);
    return buildLoadResult(entries.length > 0 ? 'success' : 'empty', entries);
  }

  async getInventoryEntries(query?: InventoryEntriesQuery) {
    const result = await this.loadInventoryEntries(query);
    return result.data ?? [];
  }

  // Mock public profile: every "other user" simply shows the seeded holdings,
  // so the public profile screen has something to render offline/in tests.
  async getProfileDeckEntries(_userID: string, query?: ProfileDeckEntriesQuery) {
    const entries = this.inventoryEntriesForQuery();
    const offset = Math.max(0, Math.trunc(query?.offset ?? 0));
    const limit = query?.limit != null ? Math.max(1, Math.trunc(query.limit)) : entries.length;
    return entries.slice(offset, offset + limit);
  }

  // Mock public wishlist: the favorited slice of those same seeded holdings, so
  // the Wishlist tab renders a SHORTER list than Collection offline/in tests —
  // returning the full deck would hide a filter bug behind identical output.
  async getProfileWishlistEntries(_userID: string, query?: ProfileDeckEntriesQuery) {
    const entries = this.inventoryEntriesForQuery().filter((entry) => entry.isFavorite === true);
    const offset = Math.max(0, Math.trunc(query?.offset ?? 0));
    const limit = query?.limit != null ? Math.max(1, Math.trunc(query.limit)) : entries.length;
    return entries.slice(offset, offset + limit);
  }

  // Mock: every collector "owns" the seeded holdings, priciest first.
  async getProfilesTopHoldings(userIDs: readonly string[], options?: { limit?: number }) {
    const limit = Math.max(1, Math.trunc(options?.limit ?? 6));
    const ranked = this.inventoryEntriesForQuery()
      .filter((entry) => entry.hasMarketPrice && !entry.priceStatus && entry.quantity > 0)
      .sort((a, b) => b.marketPrice - a.marketPrice)
      .slice(0, limit);
    return [...new Set(userIDs)].map((userId) => ({ userId, entries: ranked, available: true }));
  }

  async getProfilePortfolioSummary(userID: string): Promise<ProfilePortfolioSummary> {
    const entries = this.inventoryEntriesForQuery();
    const totalValue = entries.reduce(
      (total, entry) => total + (entry.hasMarketPrice ? entry.marketPrice * entry.quantity : 0),
      0,
    );
    return {
      userId: userID,
      totalValue,
      cardCount: entries.reduce((total, entry) => total + entry.quantity, 0),
      currency: entries[0]?.currencyCode ?? 'USD',
    };
  }

  async uploadProfileAvatar(
    _jpegBytes: ArrayBuffer | Uint8Array,
  ): Promise<ProfileAvatarUploadResult> {
    // Offline/test double: echo a stable placeholder URL so the edit-profile
    // flow can render the "uploaded" avatar without a real bucket.
    return { avatarUrl: 'https://storage.googleapis.com/mock-avatars/avatars/mock-user.jpg' };
  }

  async uploadProfileCover(
    _jpegBytes: ArrayBuffer | Uint8Array,
  ): Promise<ProfileCoverUploadResult> {
    // Offline/test double: same shape as the avatar double, a stable wide-banner
    // URL so the edit-profile flow can render the "uploaded" cover.
    return { coverUrl: 'https://storage.googleapis.com/mock-avatars/covers/mock-user.jpg' };
  }

  async uploadPostMedia(
    _postId: string,
    _jpegBytes: ArrayBuffer | Uint8Array,
    _options?: { position?: number },
  ): Promise<PostMediaUploadResult> {
    // Offline/test double: return a stable placeholder media id so the composer
    // flow can proceed without a real bucket or Supabase insert.
    return { mediaId: 'mock-post-media-id' };
  }

  async loadCatalogCards(query: string, limit = 20, offset = 0, options?: CatalogSearchOptions): Promise<CatalogSearchLoadResult> {
    const normalized = query.trim().toLowerCase();
    const rarityBucket = options?.rarityBucket;
    const sealed = options?.kind === 'sealed';
    // Mirrors the HTTP repository: a rarity or Sealed chip alone is a valid search.
    if (normalized.length === 0 && !rarityBucket && !sealed && !isFilteredCatalogSearch(options)) {
      return { ...buildLoadResult('empty', []), hasMore: false };
    }

    const start = Math.max(0, offset);
    const game = options?.game;
    const games = options?.games ?? [];
    const source = sealed ? this.sealedCatalogResults : this.catalogResults;
    const textMatched = source.filter((result) => {
      if (rarityBucket && result.rarityBucket !== rarityBucket) {
        return false;
      }
      // Same scoping the HTTP repository gets from the backend. A fixture with
      // no game is Pokémon, matching how the backend reads an absent column;
      // `'all'` skips the filter, as the backend's `?game=all` does.
      if (game && game !== 'all' && (result.game ?? DEFAULT_CARD_GAME) !== game) {
        return false;
      }
      if (games.length > 0 && !games.includes(result.game ?? DEFAULT_CARD_GAME)) {
        return false;
      }
      if (normalized.length === 0) {
        return true;
      }
      return [result.name, result.setName, result.cardNumber, result.subtitle, result.sealedProductType]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(normalized);
    });
    const matched = applyMockSearchPriceFilters(textMatched, options);
    const results = matched
      .slice(start, start + limit)
      .map((result) => ({
        ...result,
        ownedQuantity: this.inventoryEntries
          .filter((entry) => entry.cardId === result.cardId)
          .reduce((sum, entry) => sum + entry.quantity, 0),
      }))
      .map((result) => this.annotateCatalogResult(result));

    return {
      ...buildLoadResult(results.length > 0 ? 'success' : 'empty', results),
      hasMore: matched.length > start + limit,
      ...(sealed ? { total: matched.length } : {}),
    };
  }

  async searchCatalogCards(query: string, limit = 20) {
    const result = await this.loadCatalogCards(query, limit);
    return result.data ?? [];
  }

  async searchCatalogCardsPage(query: string, limit = 20, offset = 0, options?: CatalogSearchOptions): Promise<CatalogSearchPage> {
    const result = await this.loadCatalogCards(query, limit, offset, options);
    return { cards: result.data ?? [], hasMore: result.hasMore, ...(result.total != null ? { total: result.total } : {}) };
  }

  async matchScannerCapture(payload: ScannerCapturePayload, _options?: ScannerMatchOptions) {
    // The mock seed is a Pokémon corpus, but it must still answer in the lane it
    // was asked about: candidates carry the requested game so any game-aware UI
    // reading `candidate.game` behaves the same against the mock as against the
    // real backend (which stamps the scanned game on every candidate).
    const game = payload.game ?? DEFAULT_CARD_GAME;
    const candidates = buildScannerCandidates(payload.mode, 10)
      .map((candidate) => ({ ...candidate, game }));
    return {
      scanID: createPseudoUUID(),
      candidates,
      candidatePoolSize: candidates.length,
    } satisfies ScannerMatchResult;
  }

  async matchScannerCaptureBatch(items: ScannerCapturePayload[], options?: ScannerMatchBatchOptions) {
    const results = await Promise.all(items.map(async (item, pocketIndex) => {
      const result = await this.matchScannerCapture(item);
      options?.onArtifactUploadComplete?.(pocketIndex, { status: 'skipped', reason: 'mock' });
      return { pocketIndex, result, errorMessage: null };
    }));
    return { results } satisfies ScannerMatchBatchResult;
  }

  async prepareBinderPage(
    pageImage: ScannerBatchPageImage,
    _options?: BinderPagePrepareOptions,
  ): Promise<BinderPagePrepareResult> {
    if (pageImage.detectCards) {
      // Three cards side by side, the way a photo of a few cards comes back.
      const cards: PhotoCardBox[] = [0, 1, 2].map((index) => ({
        pocketIndexes: [index],
        box: [index / 3, 0.2, (index + 1) / 3, 0.8],
        inferred: false,
      }));
      return { pageToken: createPseudoUUID(), pocketCount: 3, expiresInSeconds: 600, emptyPocketIndexes: [], cards };
    }
    const layout = pageImage.layout;
    const pocketCount = layout ? layout.columns * layout.rows : 9;
    return { pageToken: createPseudoUUID(), pocketCount, expiresInSeconds: 600, emptyPocketIndexes: [] };
  }

  async fetchScanCandidates(_scanId: string, offset: number, limit: number) {
    const all = buildScannerCandidates('raw', 30);
    const candidates = all.slice(Math.max(0, offset), Math.max(0, offset) + Math.max(0, limit));
    return { candidates, total: all.length };
  }

  async getScannerCandidates(mode: ScannerMode, limit = 10) {
    return buildScannerCandidates(mode, limit);
  }

  async submitScanFeedback(_payload: ScanFeedbackPayload) {
    return undefined;
  }

  async whosThatPokemon(_payload: WhosThatPokemonPayload): Promise<WhosThatPokemonResult> {
    return {
      matches: [
        {
          species: 'Pikachu',
          pokedexId: 25,
          confidence: 0.92,
          reason: 'Bright-eyed, high-energy, and impossible to miss in a crowd.',
        },
        {
          species: 'Snorlax',
          pokedexId: 143,
          confidence: 0.54,
          reason: 'Radiates serious nap-first, snack-second energy.',
        },
        {
          species: 'Psyduck',
          pokedexId: 54,
          confidence: 0.21,
          reason: 'A little chaotic, endlessly lovable, mildly confused.',
        },
      ],
      personCutoutUri: null,
    };
  }

  async whosThatShareCard(_payload: WhosThatShareCardPayload): Promise<WhosThatShareCardResult> {
    // 1x1 transparent PNG so mock share flows produce a real (tiny) file.
    return {
      pngBase64:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    };
  }

  async sendAssistantMessage(payload: AssistantSendPayload): Promise<AssistantSendResult> {
    // Same client_message_id → same answer, no second charge (the server contract).
    const replay = this.assistantReplies.get(payload.clientMessageId);
    if (replay) {
      return replay;
    }
    const text = payload.text.trim();
    if (!text || text.length > 1000) {
      throw new AssistantRequestError('text must be 1..1000 chars', 'invalid_request', 400);
    }
    if (this.assistantUsedToday >= MOCK_ASSISTANT_DAILY_LIMIT) {
      throw new AssistantRequestError('daily_limit', 'daily_limit', 429, mockAssistantUsage(this.assistantUsedToday));
    }
    const nextId = (prefix: string) => {
      this.assistantSequence += 1;
      return `${prefix}_mock_${this.assistantSequence}`;
    };
    const existing = payload.threadId ? this.assistantThreads.get(payload.threadId) : undefined;
    const threadId = existing?.summary.id ?? nextId('thr');
    const now = new Date().toISOString();
    const reply = buildMockAssistantReply(text, payload.context, () => nextId('act'));
    const userMessage: AssistantMessage = {
      id: nextId('msg'),
      threadId,
      role: 'user',
      text,
      cards: [],
      actions: [],
      createdAt: now,
      status: 'ok',
      ...(payload.context?.attachedCardIds?.length ? { photoCardCount: payload.context.attachedCardIds.length } : {}),
    };
    const message: AssistantMessage = {
      id: nextId('msg'),
      threadId,
      role: 'assistant',
      ...reply,
      createdAt: now,
      status: 'ok',
      feedback: null,
    };
    const thread = existing ?? {
      summary: { id: threadId, title: text.slice(0, 60), updatedAt: now, lastMessagePreview: '' },
      messages: [],
    };
    thread.messages.push(userMessage, message);
    thread.summary = { ...thread.summary, updatedAt: now, lastMessagePreview: message.text.slice(0, 120) };
    this.assistantThreads.set(threadId, thread);
    this.assistantUsedToday += 1;
    const result: AssistantSendResult = {
      threadId,
      userMessage,
      message,
      usage: mockAssistantUsage(this.assistantUsedToday),
    };
    this.assistantReplies.set(payload.clientMessageId, result);
    return result;
  }

  async getAssistantUsage(): Promise<AssistantUsage> {
    return mockAssistantUsage(this.assistantUsedToday);
  }

  /** A tiny stand-in for the model: "under $N" and "cheap" make a search, a "?" a question, the rest is plain. */
  async smartSearchCatalog(request: SmartSearchRequest): Promise<SmartSearchResult> {
    let interpretation = request.interpretation ?? null;
    if (!interpretation) {
      const text = (request.query ?? '').trim().toLowerCase();
      if (text.endsWith('?')) {
        return { chips: [], intent: 'question', interpretation: null, nextCursor: null, results: [] };
      }
      const under = /(?:under|below) \$?(\d+(?:\.\d+)?)/.exec(text);
      const cheap = /\bcheap(?:est)?\b/.test(text);
      const ranking = /\b(gainers?|movers?|losers?)\b/.exec(text);
      if (ranking) {
        const top = /\btop (\d+)\b/.exec(text);
        const days = /\b(7|30|90) ?d(?:ays?)?\b/.exec(text);
        const rankedName = text
          .replace(/\btop \d+\b/, '')
          .replace(/\b(?:7|30|90) ?d(?:ays?)?\b/, '')
          .replace(/\b(?:gainers?|movers?|losers?|cards?)\b/g, '')
          .trim()
          .split(/\s+/)[0] ?? '';
        interpretation = {
          filter: rankedName ? { text: rankedName } : {},
          owned: 'any',
          sort: ranking[1].startsWith('loser') ? 'change_asc' : 'change_desc',
          window: days ? (`${days[1]}d` as '7d' | '30d' | '90d') : /\byear\b/.test(text) ? '1y' : '30d',
          ...(top ? { count: Math.min(100, Number(top[1])) } : {}),
        };
      } else if (!under && !cheap) {
        return { chips: [], intent: 'plain', interpretation: null, nextCursor: null, results: [] };
      }
      const name = text
        .replace(/(?:under|below) \$?\d+(?:\.\d+)?/, '')
        .replace(/\b(?:cheap(?:est)?|cards?)\b/g, '')
        .trim()
        .split(/\s+/)[0] ?? '';
      if (!interpretation) {
        interpretation = {
          filter: { ...(name ? { text: name } : {}), ...(under ? { price_max_usd: Number(under[1]) } : {}) },
          owned: 'any',
          sort: cheap ? 'price_asc' : 'relevance',
        };
      }
    }
    const { filter } = interpretation;
    // `name` is the server's alias for `text` (the Market tab's direct rankings send it).
    const rawName = typeof filter.text === 'string' ? filter.text : typeof filter.name === 'string' ? filter.name : '';
    const name = rawName.toLowerCase();
    const maxPrice = typeof filter.price_max_usd === 'number' ? filter.price_max_usd : null;
    const matched = this.catalogResults.filter((result) => (
      (!name || result.name.toLowerCase().includes(name))
      && (maxPrice == null || (result.marketPrice != null && result.marketPrice < maxPrice))
    ));
    if (interpretation.sort === 'price_asc') {
      matched.sort((a, b) => (a.marketPrice ?? Infinity) - (b.marketPrice ?? Infinity));
    }
    const ranked = isChangeSort(interpretation.sort);
    const window = interpretation.window ?? '30d';
    // Stand-in moves: deterministic per card, sorted by the requested direction.
    const withTrend: CatalogSearchResult[] = matched.map((result, index) => {
      if (!ranked) {
        return result;
      }
      const changePct = Number((((index * 37) % 61) - 20 + 0.5).toFixed(1));
      const now = result.marketPrice ?? null;
      const then = now != null ? Number((now / (1 + changePct / 100)).toFixed(2)) : null;
      const spark = now != null && then != null
        ? Array.from({ length: 12 }, (_, step) => Number((then + ((now - then) * step) / 11).toFixed(2)))
        : [];
      return { ...result, trend: { window, changePct, priceThenUsd: then, priceNowUsd: now, spark } };
    });
    if (ranked) {
      // change_desc and change_movers: biggest gain first.
      const sign = interpretation.sort === 'change_asc' ? 1 : -1;
      withTrend.sort((a, b) => sign * ((a.trend?.changePct ?? 0) - (b.trend?.changePct ?? 0)));
    }
    const windowWords = { '7d': '7 days', '30d': '30 days', '90d': '90 days', '1y': '1 year' }[window];
    const limit = Math.min(request.limit ?? 30, interpretation.count ?? Infinity);
    return {
      chips: [
        ...(name ? [{ field: filter.text != null ? 'text' : 'name', id: 'text', label: rawName }] : []),
        ...(maxPrice != null ? [{ field: 'price_max_usd', id: 'price_max_usd', label: `Under $${maxPrice}` }] : []),
        ...(interpretation.sort === 'price_asc' ? [{ field: 'sort', id: 'sort', label: 'Cheapest first' }] : []),
        ...(ranked
          ? [{
            field: 'sort',
            id: 'sort',
            label: `${interpretation.sort === 'change_asc'
              ? 'Biggest losers'
              : interpretation.sort === 'change_movers' ? 'Biggest movers' : 'Biggest gainers'} · ${windowWords}`,
          }]
          : []),
        ...(interpretation.count != null ? [{ field: 'count', id: 'count', label: `Top ${interpretation.count}` }] : []),
      ],
      intent: 'search',
      interpretation,
      nextCursor: null,
      results: withTrend.slice(0, limit).map((result) => this.annotateCatalogResult(result)),
    };
  }

  async listAssistantThreads(options?: { limit?: number; cursor?: string | null }): Promise<AssistantThreadsPage> {
    const limit = Math.max(1, options?.limit ?? 20);
    const sorted = Array.from(this.assistantThreads.values())
      .map((thread) => thread.summary)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    const start = options?.cursor ? Math.max(0, Number(options.cursor) || 0) : 0;
    return {
      threads: sorted.slice(start, start + limit),
      nextCursor: start + limit < sorted.length ? String(start + limit) : null,
    };
  }

  async getAssistantThreadMessages(
    threadId: string,
    _options?: { limit?: number; before?: string | null },
  ): Promise<AssistantMessage[]> {
    // The slab demo thread (dev route assistant-slabs) opens by id without joining the history list.
    const thread = this.assistantThreads.get(threadId)
      ?? (threadId === MOCK_ASSISTANT_SLAB_THREAD_ID ? seedMockAssistantSlabThread() : undefined);
    if (!thread) {
      throw new AssistantRequestError('thread not found', 'not_found', 404);
    }
    return thread.messages.map((message) => ({
      ...message,
      actions: message.actions.map((action) => ({ ...action })),
    }));
  }

  async deleteAssistantThread(threadId: string): Promise<boolean> {
    return this.assistantThreads.delete(threadId);
  }

  async deleteAllAssistantThreads(): Promise<number> {
    const count = this.assistantThreads.size;
    this.assistantThreads.clear();
    return count;
  }

  async setAssistantActionState(
    actionId: string,
    state: 'confirmed' | 'dismissed',
  ): Promise<AssistantProposedAction> {
    for (const thread of this.assistantThreads.values()) {
      for (const message of thread.messages) {
        const index = message.actions.findIndex((action) => action.id === actionId);
        if (index >= 0) {
          const updated = { ...message.actions[index], state } as AssistantProposedAction;
          message.actions[index] = updated;
          return updated;
        }
      }
    }
    throw new AssistantRequestError('action not found', 'not_found', 404);
  }

  async undoAssistantAction(actionId: string): Promise<AssistantProposedAction> {
    for (const thread of this.assistantThreads.values()) {
      for (const message of thread.messages) {
        const index = message.actions.findIndex((action) => action.id === actionId);
        if (index >= 0) {
          const current = message.actions[index];
          if (current.state !== 'done' && current.state !== 'undone') {
            throw new AssistantRequestError('Only an add the assistant made can be undone.', 'not_undoable', 409);
          }
          const updated = { ...current, state: 'undone' } as AssistantProposedAction;
          message.actions[index] = updated;
          return updated;
        }
      }
    }
    throw new AssistantRequestError('action not found', 'not_found', 404);
  }

  async setAssistantFeedback(messageId: string, input: AssistantFeedbackInput): Promise<AssistantFeedback | null> {
    for (const thread of this.assistantThreads.values()) {
      const index = thread.messages.findIndex((message) => message.id === messageId && message.role === 'assistant');
      if (index >= 0) {
        // Same normalization as the server: reason/note drop when cleared.
        const feedback = parseAssistantFeedback({ ...buildAssistantFeedbackBody(input), updated_at: new Date().toISOString() });
        thread.messages[index] = { ...thread.messages[index], feedback };
        return feedback;
      }
    }
    throw new AssistantRequestError('message not found', 'not_found', 404);
  }

  async createLabelingSession(payload: LabelingSessionCreatePayload) {
    const cardID = normalizeString(payload.cardID);
    if (!cardID) {
      throw new SpotlightRepositoryRequestError('cardID is required.', 'request_failed');
    }

    const sessionID = normalizeString(payload.sessionID) ?? createPseudoUUID();
    const createdAt = normalizeString(payload.createdAt) ?? new Date().toISOString();
    const session: LabelingSessionRecord = {
      sessionID,
      cardID,
      status: 'capturing',
      createdAt,
      completedAt: null,
      abortedAt: null,
      artifactCount: 0,
    };
    this.labelingSessions.set(sessionID, { ...session });
    return { ...session };
  }

  async uploadLabelingSessionArtifact(payload: LabelingSessionArtifactUploadPayload) {
    const session = this.labelingSessions.get(payload.sessionID);
    if (!session) {
      throw new SpotlightRepositoryRequestError('Labeling session not found.', 'not_found', 404);
    }

    const artifactID = createPseudoUUID();
    const artifact: LabelingSessionArtifactRecord = {
      artifactID,
      sessionID: payload.sessionID,
      angleIndex: payload.angleIndex,
      angleLabel: payload.angleLabel,
      sourceObjectPath: `mock://labeling-sessions/${payload.sessionID}/${artifactID}/source.jpg`,
      normalizedObjectPath: `mock://labeling-sessions/${payload.sessionID}/${artifactID}/normalized.jpg`,
      uploadedAt: payload.submittedAt,
    };

    this.labelingSessionArtifacts.set(artifactID, { ...artifact });
    this.labelingSessions.set(payload.sessionID, {
      ...session,
      artifactCount: (session.artifactCount ?? 0) + 1,
    });
    return { ...artifact };
  }

  async completeLabelingSession(
    sessionID: string,
    payload: { completedAt?: string | null } = {},
  ) {
    const session = this.labelingSessions.get(sessionID);
    if (!session) {
      throw new SpotlightRepositoryRequestError('Labeling session not found.', 'not_found', 404);
    }
    if ((session.artifactCount ?? 0) < labelingSessionAngleLabels.length) {
      throw new SpotlightRepositoryRequestError(
        `Labeling session requires ${labelingSessionAngleLabels.length} artifacts.`,
        'request_failed',
      );
    }

    const nextSession: LabelingSessionRecord = {
      ...session,
      status: 'completed',
      completedAt: normalizeString(payload.completedAt) ?? new Date().toISOString(),
      abortedAt: null,
    };
    this.labelingSessions.set(sessionID, { ...nextSession });
    return { ...nextSession };
  }

  async abortLabelingSession(
    sessionID: string,
    payload: { abortedAt?: string | null } = {},
  ) {
    const session = this.labelingSessions.get(sessionID);
    if (!session) {
      throw new SpotlightRepositoryRequestError('Labeling session not found.', 'not_found', 404);
    }

    const nextSession: LabelingSessionRecord = {
      ...session,
      status: 'aborted',
      completedAt: null,
      abortedAt: normalizeString(payload.abortedAt) ?? new Date().toISOString(),
    };
    this.labelingSessions.set(sessionID, { ...nextSession });
    return { ...nextSession };
  }

  async loadCardDetail(query: CardDetailQuery, options?: CardDetailLoadOptions) {
    const includeOwnedEntries = options?.includeOwnedEntries ?? true;
    const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, query);
    return detail
      ? buildLoadResult('success', {
        ...detail,
        ownedEntries: includeOwnedEntries
          ? detail.ownedEntries.map((entry) => this.annotateInventoryEntry(entry))
          : [],
        isFavorite: this.isCardWatched(query.cardId),
        favoritedAt: this.favoriteTimestampForCard(query.cardId),
        watchedVariants: this.watchedVariantsForCard(query.cardId),
        targetPriceCents: this.favoriteTargetCents.get(buildWatchKey(query.cardId, null))?.cents ?? null,
        watchTargetsCents: Object.fromEntries(
          this.watchedVariantsForCard(query.cardId).map((variant) => [
            variant,
            this.favoriteTargetCents.get(buildWatchKey(query.cardId, variant))?.cents ?? null,
          ]),
        ),
        isLiked: this.likeCardTimestamps.has(query.cardId),
        likedAt: this.likeCardTimestamps.get(query.cardId) ?? null,
        likeCount: detail.likeCount ?? (this.likeCardTimestamps.has(query.cardId) ? 1 : 0),
        watcherCount: detail.watcherCount ?? 0,
        language: detail.language ?? null,
        counterpartCardId: detail.counterpartCardId ?? null,
        counterpartLanguage: detail.counterpartLanguage ?? null,
      })
      : buildLoadResult('not_found', null);
  }

  async getCardDetail(query: CardDetailQuery, options?: CardDetailLoadOptions) {
    const result = await this.loadCardDetail(query, options);
    return result.data;
  }

  async getCardMarketHistory(query: CardDetailQuery & {
    condition?: string | null;
    days?: number;
    variant?: string | null;
  }) {
    const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, query);
    return detail?.marketHistory ?? null;
  }

  async getCardPriceTrends(query: CardPriceTrendsQuery): Promise<CardPriceTrendList | null> {
    const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, { cardId: query.cardId });
    if (!detail) {
      return null;
    }
    const mode: CardPriceTrendMode = query.mode === 'graded' ? 'graded' : 'raw';
    const provider: CardPriceTrendList['provider'] = mode === 'graded' ? 'ebay' : 'tcgplayer';
    const currencyCode = detail.currencyCode ?? 'USD';
    const seriesValue = detail.marketHistory?.points?.map((point) => point.value) ?? [];
    const rows: CardPriceTrendRow[] =
      mode === 'graded'
        ? []
        : (detail.marketHistory?.availableConditions ?? []).map((option) => ({
          label: option.label ?? option.id,
          key: option.id,
          currentPrice: option.currentPrice ?? detail.marketPrice ?? null,
          currencyCode,
          points: seriesValue,
          trendPct: null,
          insight: mockPriceInsight(seriesValue, currencyCode),
        }));
    return { mode, provider, rows };
  }

  async getCardConditionHistory(query: CardConditionHistoryQuery): Promise<CardConditionHistory | null> {
    const lane: CardConditionHistoryLane = query.lane === 'graded' ? 'graded' : 'raw';
    const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, { cardId: query.cardId });
    if (!detail) {
      return null;
    }
    const currencyCode = detail.currencyCode ?? 'USD';
    const history = detail.marketHistory;
    const points: CardConditionHistoryPoint[] = (history?.points ?? []).map((point) => ({
      date: point.isoDate,
      market: point.value ?? null,
      low: null,
      mid: null,
      high: null,
    }));
    // The mock only carries a raw market-history series; the graded lane has no
    // synthetic source, so it returns no series (drives the empty state).
    const series: CardConditionHistorySeries[] = lane === 'graded' || points.length === 0
      ? []
      : (history?.availableConditions ?? []).map((option) => ({
        key: `normal|${option.id}`,
        label: option.label ?? option.id,
        variantKey: 'normal',
        condition: option.id,
        grader: null,
        grade: null,
        points,
      }));
    return { cardId: query.cardId, lane, currencyCode, series };
  }

  async getRawPricingMatrix(cardId: string): Promise<RawPricingMatrix> {
    const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, { cardId });
    const history = detail?.marketHistory ?? null;
    if (!history || !history.availableConditions || history.availableConditions.length === 0) {
      return {
        cardID: cardId,
        currencyCode: detail?.currencyCode ?? 'USD',
        variants: [],
      };
    }
    const variantLabel = history.selectedVariant
      ?? history.availableVariants?.[0]?.label
      ?? 'Normal';
    const variantKey = history.availableVariants?.[0]?.id ?? variantLabel.toLowerCase().replace(/\s+/g, '');
    return {
      cardID: cardId,
      currencyCode: history.currencyCode ?? detail?.currencyCode ?? 'USD',
      variants: [
        {
          variant: variantLabel,
          variantKey,
          conditions: history.availableConditions.map((option) => ({
            code: option.id,
            label: option.label ?? option.id,
            low: null,
            mid: null,
            market: option.currentPrice ?? null,
            high: null,
          })),
        },
      ],
    };
  }

  async getCardEbayListings(query: CardDetailQuery & {
    limit?: number;
  }) {
    const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, query);
    return detail?.ebayListings ?? null;
  }

  async getCardRecentSales(query: CardRecentSalesQuery) {
    // Any grader+grade is supported (PSA / BGS / CGC); only require both to be present.
    if (!query.slabContext?.grader || !query.slabContext?.grade) {
      return null;
    }
    const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, query);
    if (!detail?.ebayListings) {
      return {
        source: 'ebay',
        status: 'unavailable',
        statusReason: 'not_loaded',
        unavailableReason: null,
        fetchedAt: null,
        canRefresh: false,
        saleCount: 0,
        sales: [],
      } satisfies CardRecentSalesRecord;
    }
    return {
      source: 'ebay',
      status: detail.ebayListings.status,
      statusReason: detail.ebayListings.statusReason,
      unavailableReason: detail.ebayListings.unavailableReason,
      fetchedAt: '2026-05-03T12:00:00.000Z',
      canRefresh: false,
      saleCount: detail.ebayListings.listingCount,
      sales: detail.ebayListings.listings.map((listing) => ({
        id: listing.id,
        title: listing.title,
        soldAt: listing.listingDate,
        priceAmount: listing.priceAmount,
        currencyCode: listing.currencyCode,
        saleUrl: listing.listingUrl,
      })),
    } satisfies CardRecentSalesRecord;
  }

  async setCardFavorite(cardId: string, isFavorite?: boolean | null, options?: CardWatchOptions) {
    const variant = watchVariantParam(options);
    const key = buildWatchKey(cardId, variant);
    const currentlyFavorite = this.favoriteCardTimestamps.has(key);
    const nextIsFavorite = isFavorite == null ? !currentlyFavorite : isFavorite;
    if (nextIsFavorite) {
      if (!currentlyFavorite) {
        this.favoriteCardTimestamps.set(key, new Date().toISOString());
      }
    } else {
      // Only THIS printing leaves; other printings of the card stay watched.
      this.favoriteCardTimestamps.delete(key);
      this.favoriteTargetCents.delete(key);
    }
    return {
      cardId,
      isFavorite: nextIsFavorite,
      favoritedAt: this.favoriteCardTimestamps.get(key) ?? null,
      watchVariant: variant,
    } satisfies CardFavoriteRecord;
  }

  async setCardLike(cardId: string, isLiked?: boolean | null) {
    const currentlyLiked = this.likeCardTimestamps.has(cardId);
    const nextIsLiked = isLiked == null ? !currentlyLiked : isLiked;
    if (nextIsLiked) {
      if (!currentlyLiked) {
        this.likeCardTimestamps.set(cardId, new Date().toISOString());
      }
    } else {
      this.likeCardTimestamps.delete(cardId);
    }
    return {
      cardId,
      isLiked: nextIsLiked,
      likedAt: this.likeCardTimestamps.get(cardId) ?? null,
    } satisfies CardLikeRecord;
  }

  async getCardFavorites(_query?: CardFavoritesQuery): Promise<CardFavoriteEntry[]> {
    const ownedEntryByCardId = new Map(
      this.inventoryEntries.map((entry) => [entry.cardId, entry] as const),
    );
    const entries: CardFavoriteEntry[] = [];
    const sortedFavorites = Array.from(this.favoriteCardTimestamps.entries())
      .sort(([, leftTs], [, rightTs]) => (leftTs < rightTs ? 1 : leftTs > rightTs ? -1 : 0));
    for (const [watchKey, favoritedAt] of sortedFavorites) {
      const separator = watchKey.lastIndexOf('|');
      const cardId = separator >= 0 ? watchKey.slice(0, separator) : watchKey;
      const watchVariant = separator >= 0 ? watchKey.slice(separator + 1) || null : null;
      const detail = getMockCardDetail(this.cardDetails, this.inventoryEntries, { cardId });
      if (!detail) {
        continue;
      }
      const ownedEntry = ownedEntryByCardId.get(cardId) ?? null;
      // Priced per watched printing, like the server; unknown label → card price.
      const printingPrice = watchVariant
        ? detail.variantOptions.find((option) => option.label === watchVariant)?.currentPrice ?? null
        : null;
      entries.push({
        cardId,
        watchVariant,
        watchKey: buildWatchKey(cardId, watchVariant),
        name: detail.name,
        cardNumber: detail.cardNumber,
        setName: detail.setName,
        imageUrl: detail.imageUrl,
        smallImageUrl: detail.imageUrl,
        largeImageUrl: detail.largeImageUrl ?? null,
        marketPrice: printingPrice ?? detail.marketPrice ?? null,
        currencyCode: detail.currencyCode ?? 'USD',
        favoritedAt,
        isOwned: ownedEntry != null,
        kind: ownedEntry?.kind ?? null,
        variantName: ownedEntry?.variantName ?? null,
        conditionLabel: ownedEntry?.conditionLabel ?? null,
        conditionShortLabel: ownedEntry?.conditionShortLabel ?? null,
        slabContext: ownedEntry?.slabContext ?? null,
        dayChangeAmount: ownedEntry?.dayChangeAmount ?? null,
        dayChangePercent: ownedEntry?.dayChangePercent ?? null,
        ...mockWatchWindowFields(watchKey, printingPrice ?? detail.marketPrice ?? null),
        targetPriceCents: this.favoriteTargetCents.get(watchKey)?.cents ?? null,
      });
    }
    if (this.proGateActive()) {
      // The server's gate: alerts only on the oldest N targeted cards.
      const free = this.proEntitlements?.limits.priceAlertCards ?? 3;
      const targeted = entries
        .filter((entry) => entry.targetPriceCents != null)
        .sort((left, right) => ((left.favoritedAt ?? '') < (right.favoritedAt ?? '') ? -1 : 1));
      const allowed = new Set(targeted.slice(0, free).map((entry) => entry.watchKey));
      // Like the server: once the free targeted slots are used, every other row is locked.
      for (const entry of entries) {
        entry.alertsLocked = !allowed.has(entry.watchKey) && (entry.targetPriceCents != null || allowed.size >= free);
      }
    }
    return entries;
  }

  // No scan history in the mock: suggest unowned, unwatched catalog cards.
  async getWatchlistSuggestions(limit?: number): Promise<WatchlistSuggestion[]> {
    const safeLimit = Math.max(1, Math.min(limit ?? 6, 12));
    const ownedCardIds = new Set(this.inventoryEntries.map((entry) => entry.cardId));
    const watchedCardIds = new Set(
      Array.from(this.favoriteCardTimestamps.keys()).map((key) => key.slice(0, key.lastIndexOf('|'))),
    );
    return this.catalogResults
      .filter((result) => result.productKind !== 'sealed'
        && !ownedCardIds.has(result.cardId)
        && !watchedCardIds.has(result.cardId))
      .slice(0, safeLimit)
      .map((result) => ({
        cardId: result.cardId,
        name: result.name,
        cardNumber: result.cardNumber,
        setName: result.setName,
        imageUrl: result.imageUrl,
        game: result.game,
        language: null,
        marketPrice: result.marketPrice ?? null,
        currencyCode: result.currencyCode ?? 'USD',
        lastScannedAt: null,
      }));
  }

  async setCardFavoriteTarget(
    cardId: string,
    targetPriceCents: number | null,
    options?: CardWatchOptions,
  ): Promise<CardFavoriteTargetResult> {
    const variant = watchVariantParam(options);
    const key = buildWatchKey(cardId, variant);
    // Mirrors the route's 404: a target can only exist on a watched printing.
    if (!this.favoriteCardTimestamps.has(key)) {
      return { status: 'not_watchlisted', target: null };
    }
    const target =
      typeof targetPriceCents === 'number' && Number.isFinite(targetPriceCents)
        ? Math.round(targetPriceCents)
        : null;
    if (target !== null && target <= 0) {
      return { status: 'failed', target: null };
    }
    const existing = this.favoriteTargetCents.get(key) ?? null;
    // A CHANGED target clears the re-arm clock; re-sending the same one keeps it.
    const changed = (existing?.cents ?? null) !== target;
    const now = new Date().toISOString();
    const next = {
      cents: target,
      setAt: target === null ? null : now,
      triggeredAt: changed ? null : existing?.triggeredAt ?? null,
    };
    this.favoriteTargetCents.set(key, next);
    return {
      status: 'ok',
      target: {
        cardId,
        watchVariant: variant,
        targetPriceCents: next.cents,
        targetCurrency: next.cents === null ? null : 'USD',
        targetSetAt: next.setAt,
        targetTriggeredAt: next.triggeredAt,
      },
    };
  }

  async listDealAlerts(limit?: number): Promise<DealAlertsPage> {
    const requested = normalizeInteger(limit, DEFAULT_DEAL_ALERT_LIMIT) || DEFAULT_DEAL_ALERT_LIMIT;
    const safeLimit = Math.max(1, Math.min(requested, MAX_DEAL_ALERT_LIMIT));
    const sorted = [...this.dealAlerts].sort((left, right) =>
      (right.createdAt ?? '').localeCompare(left.createdAt ?? ''),
    );
    return {
      alerts: sorted.slice(0, safeLimit),
      limit: safeLimit,
      // ALL-TIME, like the server: counted across every alert, not the page.
      unseenCount: this.dealAlerts.filter((alert) => alert.seenAt === null).length,
    };
  }

  private stampMockDealAlert(alertId: string, field: 'seenAt' | 'tappedAt'): DealAlert | null {
    const alert = this.dealAlerts.find((row) => row.id === alertId.trim());
    if (!alert) {
      return null;
    }
    // Idempotent: the first stamp wins and a second call never moves it.
    if (alert[field] === null) {
      alert[field] = new Date().toISOString();
    }
    return { ...alert };
  }

  async markDealAlertSeen(alertId: string): Promise<DealAlert | null> {
    return this.stampMockDealAlert(alertId, 'seenAt');
  }

  async markDealAlertTapped(alertId: string): Promise<DealAlert | null> {
    return this.stampMockDealAlert(alertId, 'tappedAt');
  }

  async dismissDealAlert(alertId: string): Promise<boolean> {
    const before = this.dealAlerts.length;
    this.dealAlerts = this.dealAlerts.filter((row) => row.id !== alertId.trim());
    return this.dealAlerts.length < before;
  }

  async registerPushToken(registration: PushTokenRegistration): Promise<boolean> {
    const token = registration.expoPushToken.trim();
    if (!token) {
      return false;
    }
    this.pushTokens.add(token);
    return true;
  }

  async revokePushToken(expoPushToken: string): Promise<boolean> {
    const token = expoPushToken.trim();
    if (!token) {
      return false;
    }
    this.pushTokens.delete(token);
    return true;
  }

  async getNotificationPrefs(): Promise<NotificationPrefs> {
    return { ...this.notificationPrefs };
  }

  private aiSettings: AiSettings = { allowMcpEdits: false };

  async getAiSettings(): Promise<AiSettings | null> {
    return { ...this.aiSettings };
  }

  async setAiSettings(next: AiSettings): Promise<AiSettingsResult> {
    this.aiSettings = { allowMcpEdits: next.allowMcpEdits };
    return { status: 'ok', settings: { ...this.aiSettings } };
  }

  async setNotificationPrefs(patch: Partial<NotificationPrefs>): Promise<NotificationPrefsResult> {
    // Partial, like the server: an absent key leaves that flag alone.
    if (typeof patch.dealAlertsEnabled === 'boolean') {
      this.notificationPrefs.dealAlertsEnabled = patch.dealAlertsEnabled;
    }
    if (typeof patch.targetHitsEnabled === 'boolean') {
      this.notificationPrefs.targetHitsEnabled = patch.targetHitsEnabled;
    }
    return { status: 'ok', prefs: { ...this.notificationPrefs } };
  }

  private marketAlertSwitches = { priceMovesEnabled: true, weeklySummaryEnabled: true, milestoneAlertsEnabled: true };

  async fetchAlertPreferences(): Promise<AlertPreferences> {
    // Deals share the notification-prefs flag, exactly like the server.
    return { ...this.marketAlertSwitches, dealAlertsEnabled: this.notificationPrefs.dealAlertsEnabled };
  }

  async updateAlertPreferences(patch: AlertPreferencesPatch): Promise<AlertPreferencesResult> {
    if (typeof patch.priceMovesEnabled === 'boolean') {
      this.marketAlertSwitches.priceMovesEnabled = patch.priceMovesEnabled;
    }
    if (typeof patch.weeklySummaryEnabled === 'boolean') {
      this.marketAlertSwitches.weeklySummaryEnabled = patch.weeklySummaryEnabled;
    }
    if (typeof patch.milestoneAlertsEnabled === 'boolean') {
      this.marketAlertSwitches.milestoneAlertsEnabled = patch.milestoneAlertsEnabled;
    }
    if (typeof patch.dealAlertsEnabled === 'boolean') {
      this.notificationPrefs.dealAlertsEnabled = patch.dealAlertsEnabled;
    }
    return { status: 'ok', prefs: await this.fetchAlertPreferences() };
  }

  async getRawEbayListingCandidates(query: RawEbayListingsQuery): Promise<RawEbayListingsResponse> {
    const cardId = query.cardId.trim();
    const detail = cardId
      ? getMockCardDetail(this.cardDetails, this.inventoryEntries, { cardId })
      : null;
    if (!detail) {
      return {
        cardId,
        status: 'unavailable',
        statusReason: null,
        unavailableReason: 'card_not_found',
        cached: false,
        variant: query.variant?.trim() || null,
        candidates: [],
        candidateCount: 0,
        listingCount: 0,
      };
    }
    const limit = Math.max(1, Math.min(Math.round(query.limit ?? 3), 20));
    const basePrice = detail.marketPrice ?? 20;
    // Cheapest shipping-inclusive first, exactly like the server orders them.
    const candidates: RawEbayListingCandidate[] = [0.72, 0.88, 1.04]
      .slice(0, limit)
      .map((factor, index) => {
        const priceDollars = Math.round(basePrice * factor * 100) / 100;
        const shippingDollars = index === 0 ? 0 : 4.99;
        return {
          itemId: `mock-listing-${cardId}-${index}`,
          title: `${detail.name} ${detail.cardNumber} ${detail.setName}`,
          itemUrl: `https://www.ebay.com/itm/mock-${cardId}-${index}`,
          imageUrl: detail.imageUrl,
          priceDollars,
          shippingDollars,
          shippingKnown: true,
          totalDollars: Math.round((priceDollars + shippingDollars) * 100) / 100,
          currencyCode: detail.currencyCode ?? 'USD',
          buyingOption: 'fixed_price',
          auctionEndAt: null,
          auctionMinutesRemaining: null,
          verification: index === 0 ? 'aspects' : 'title',
          isGraded: false,
        } satisfies RawEbayListingCandidate;
      });
    return {
      cardId,
      status: 'available',
      statusReason: candidates.length ? null : 'no_results',
      unavailableReason: null,
      cached: true,
      variant: query.variant?.trim() || null,
      candidates,
      candidateCount: candidates.length,
      listingCount: candidates.length,
    };
  }

  async getAddToCollectionOptions(cardId: string) {
    const detailResult = await this.loadCardDetail({ cardId });
    if (!detailResult.data) {
      throw new SpotlightRepositoryRequestError(
        'Card not found in the local catalog.',
        'not_found',
        404,
      );
    }

    return {
      variants: detailResult.data.variantOptions.map((variant) => ({
        id: variant.id,
        label: variant.label,
      })),
      defaultVariant: detailResult.data.variantOptions[0]?.id ?? 'normal',
      defaultPrice: detailResult.data.marketPrice ?? 0,
    };
  }

  async createPortfolioBuy(payload: PortfolioBuyRequestPayload) {
    const { updatedEntries, deckEntryID, inserted } = appendMockBuy(
      this.inventoryEntries,
      this.cardDetails,
      {
        cardID: payload.cardID,
        slabContext: payload.slabContext,
        variantName: payload.variantName ?? null,
        condition: payload.condition,
        quantity: payload.quantity,
        unitPrice: payload.unitPrice,
      },
    );
    this.inventoryEntries = updatedEntries;
    const matchingEntry = updatedEntries.find((entry) => entry.id === deckEntryID);
    if (matchingEntry) {
      this.recentSales = [buildMockRecentTrade(payload, matchingEntry), ...this.recentSales];
    }

    return {
      deckEntryID,
      cardID: payload.cardID,
      inserted,
      quantityAdded: payload.quantity,
      totalSpend: Number((payload.quantity * payload.unitPrice).toFixed(2)),
      boughtAt: payload.boughtAt,
    };
  }

  async createInventoryEntry(payload: InventoryEntryCreateRequestPayload) {
    const quantity = Math.max(1, payload.quantity ?? 1);
    const { updatedEntries, deckEntryID } = appendMockBuy(
      this.inventoryEntries,
      this.cardDetails,
      {
        cardID: payload.cardID,
        slabContext: payload.slabContext,
        variantName: payload.variantName ?? null,
        condition: payload.condition,
        quantity,
        unitPrice: null,
      },
    );
    this.inventoryEntries = updatedEntries;

    return {
      deckEntryID,
      cardID: payload.cardID,
      variantName: payload.variantName ?? null,
      condition: payload.condition,
      confirmationID: null,
      sourceScanID: payload.sourceScanID,
      addedAt: payload.addedAt,
    };
  }

  async createInventoryEntriesBulk(entries: InventoryEntryCreateRequestPayload[]) {
    const results: InventoryEntryBulkCreateResultEntry[] = [];
    for (const [index, entry] of entries.entries()) {
      try {
        const created = await this.createInventoryEntry(entry);
        results.push({ index, ...created });
      } catch (error) {
        results.push({
          index,
          error: error instanceof Error ? error.message : String(error),
          errorType: error instanceof Error ? error.name : 'Error',
        });
      }
    }
    const createdCount = results.filter((result) => !result.error).length;
    return {
      results,
      createdCount,
      failedCount: results.length - createdCount,
    } satisfies InventoryEntryBulkCreateResponsePayload;
  }

  async replacePortfolioEntry(payload: PortfolioEntryReplaceRequestPayload) {
    const existingEntry = this.inventoryEntries.find((entry) => entry.id === payload.deckEntryID);
    if (!existingEntry) {
      throw new SpotlightRepositoryRequestError('Deck entry not found.', 'not_found', 404);
    }

    this.inventoryEntries = this.inventoryEntries.filter((entry) => entry.id !== payload.deckEntryID);

    const { updatedEntries, deckEntryID } = appendMockBuy(
      this.inventoryEntries,
      this.cardDetails,
      {
        cardID: payload.cardID,
        slabContext: payload.slabContext,
        variantName: payload.variantName ?? null,
        condition: payload.condition,
        quantity: payload.quantity,
        unitPrice: payload.unitPrice,
      },
    );

    this.inventoryEntries = updatedEntries;

    return {
      previousDeckEntryID: payload.deckEntryID,
      deckEntryID,
      cardID: payload.cardID,
      quantity: payload.quantity,
      unitPrice: payload.unitPrice ?? null,
      updatedAt: payload.updatedAt,
    };
  }

  async deletePortfolioEntry(payload: PortfolioEntryDeleteRequestPayload) {
    const existingEntry = this.inventoryEntries.find((entry) => entry.id === payload.deckEntryID);
    if (!existingEntry) {
      throw new SpotlightRepositoryRequestError('Deck entry not found.', 'not_found', 404);
    }
    this.inventoryEntries = this.inventoryEntries.filter((entry) => entry.id !== payload.deckEntryID);
    return {
      deckEntryID: existingEntry.id,
      cardID: existingEntry.cardId,
    };
  }

  async deletePortfolioEntriesBulk(payload: PortfolioEntryBulkDeleteRequestPayload) {
    const idsToDelete = new Set(payload.deckEntryIDs);
    const deletedDeckEntryIDs = this.inventoryEntries
      .filter((entry) => idsToDelete.has(entry.id))
      .map((entry) => entry.id);
    this.inventoryEntries = this.inventoryEntries.filter((entry) => !idsToDelete.has(entry.id));
    return {
      deletedDeckEntryIDs,
      deletedCount: deletedDeckEntryIDs.length,
    };
  }

  async movePortfolioEntry(payload: MovePortfolioEntryRequestPayload): Promise<MovePortfolioEntryResponsePayload> {
    const existing = this.inventoryEntries.find((entry) => entry.id === payload.deckEntryID);
    if (!existing) {
      throw new SpotlightRepositoryRequestError('Deck entry not found.', 'not_found', 404);
    }
    const movedQuantity = Math.min(existing.quantity, Math.max(1, payload.quantity ?? existing.quantity));
    return {
      deckEntryID: existing.id,
      sourceDeckEntryID: existing.id,
      cardID: existing.cardId,
      collectionID: payload.collectionID,
      movedQuantity,
    };
  }

  async deleteAccount(): Promise<AccountDeleteResponsePayload> {
    return { deleted: true };
  }

  async exportDeckEntriesCsv(_collectionId?: string | null): Promise<string> {
    return 'name,set,number,quantity\n';
  }

  async setPortfolioEntryQuantity(payload: SetPortfolioEntryQuantityRequestPayload) {
    const existing = this.inventoryEntries.find((entry) => entry.id === payload.deckEntryID);
    if (existing) {
      this.inventoryEntries = payload.quantity <= 0
        ? this.inventoryEntries.filter((entry) => entry.id !== payload.deckEntryID)
        : this.inventoryEntries.map((entry) => (
          entry.id === payload.deckEntryID ? { ...entry, quantity: payload.quantity } : entry
        ));
    }
    return {
      deckEntryID: payload.deckEntryID,
      cardID: existing?.cardId ?? 'mock-card',
      quantity: payload.quantity,
      deleted: payload.quantity === 0,
    };
  }

  async updateDeckEntryCostBasis(payload: UpdateDeckEntryCostBasisRequestPayload) {
    return {
      deckEntryID: payload.deckEntryID,
      cardID: 'mock-card',
      costBasisPerUnit: payload.costBasisPerUnit,
      costBasisPerUnitCents:
        payload.costBasisPerUnit == null ? null : Math.round(payload.costBasisPerUnit * 100),
      currencyCode: 'USD',
      updatedAt: '1970-01-01T00:00:00.000Z',
    };
  }

  async createPortfolioSale(payload: PortfolioSaleRequestPayload) {
    const { updatedEntries, saleResponse, recentSale } = updateInventoryForSale(
      this.inventoryEntries,
      payload,
    );
    this.inventoryEntries = updatedEntries;
    this.recentSales = [recentSale, ...this.recentSales];
    return saleResponse;
  }

  async createPortfolioSalesBatch(payloads: PortfolioSaleRequestPayload[]) {
    const responses: PortfolioSaleResponsePayload[] = [];
    for (const payload of payloads) {
      responses.push(await this.createPortfolioSale(payload));
    }
    return responses;
  }

  async createCardTransaction(payload: CreateCardTransactionPayload): Promise<CardTransactionRecord> {
    const record: CardTransactionRecord = {
      id: createPseudoUUID(),
      kind: payload.kind,
      amountCents: payload.amountCents,
      currencyCode: payload.currencyCode,
      occurredAt: payload.occurredAt,
      occurredAtLabel: null,
      note: payload.note,
      itemCount: payload.itemCount,
      photoUrl: payload.photo ? `data:image/jpeg;base64,${payload.photo.jpegBase64}` : null,
      imageUrl: payload.imageUrl ?? null,
      createdAt: new Date().toISOString(),
      paymentMethod: payload.paymentMethod ?? null,
    };
    this.cardTransactions = [record, ...this.cardTransactions];
    return record;
  }

  async listCardTransactions(): Promise<CardTransactionRecord[]> {
    return this.cardTransactions.map((transaction) => ({ ...transaction }));
  }

  async loadTransactionInsights(): Promise<TransactionInsights> {
    const emptyKinds = () => ({
      sold: { count: 0, amountCents: 0 },
      bought: { count: 0, amountCents: 0 },
      traded: { count: 0, amountCents: 0 },
    });
    const allTime = emptyKinds();
    const thisMonth = emptyKinds();
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    let biggestSale: CardTransactionRecord | null = null;
    const monthSold: CardTransactionRecord[] = [];

    for (const transaction of this.cardTransactions) {
      const kind = transaction.kind as 'sold' | 'bought' | 'traded';
      if (!(kind in allTime)) {
        continue;
      }
      const count = transaction.itemCount ?? 1;
      const amount = transaction.amountCents ?? 0;
      allTime[kind].count += count;
      allTime[kind].amountCents += amount;
      const occurred = transaction.occurredAt ? new Date(transaction.occurredAt) : null;
      const inMonth = occurred != null && occurred >= monthStart;
      if (inMonth) {
        thisMonth[kind].count += count;
        thisMonth[kind].amountCents += amount;
      }
      if (kind === 'sold' && transaction.amountCents != null) {
        if (!biggestSale || (transaction.amountCents ?? 0) > (biggestSale.amountCents ?? 0)) {
          biggestSale = transaction;
        }
        if (inMonth) {
          monthSold.push(transaction);
        }
      }
    }
    monthSold.sort((left, right) => (right.amountCents ?? 0) - (left.amountCents ?? 0));

    const sampleImage = 'https://images.pokemontcg.io/sm1/1.png';
    const biggestPurchase: CardTransactionRecord = {
      id: 'txn-mock-bought',
      kind: 'bought',
      amountCents: 8800,
      currencyCode: 'USD',
      occurredAt: '2026-06-08T18:00:00.000Z',
      occurredAtLabel: 'Bought on Jun 8, 2026',
      note: 'Booth pickup at the June show',
      itemCount: 1,
      photoUrl: sampleImage,
      imageUrl: sampleImage,
      createdAt: '2026-06-08T18:01:00.000Z',
      paymentMethod: 'cash',
    };
    const topGrowth: InsightGrowthCard[] = [
      {
        cardId: 'sm1-1',
        name: 'Ludicolo',
        setName: 'Sun & Moon',
        cardNumber: '1/149',
        imageUrl: 'https://images.pokemontcg.io/sm1/1.png',
        currencyCode: 'USD',
        changeAmountCents: 399,
        changePct: 3.2,
      },
      {
        cardId: 'sm1-2',
        name: 'Dartrix',
        setName: 'Sun & Moon',
        cardNumber: '9/149',
        imageUrl: 'https://images.pokemontcg.io/sm1/9.png',
        currencyCode: 'USD',
        changeAmountCents: 250,
        changePct: 1.8,
      },
      {
        cardId: 'swsh1-25',
        name: 'Zacian V',
        setName: 'Sword & Shield',
        cardNumber: '138/202',
        imageUrl: 'https://images.pokemontcg.io/swsh1/138.png',
        currencyCode: 'USD',
        changeAmountCents: 1200,
        changePct: 5.6,
      },
    ];

    return {
      currencyCode: 'USD',
      thisMonth,
      allTime,
      biggestSale: biggestSale ? { ...biggestSale } : null,
      topSalesThisMonth: monthSold.slice(0, 10).map((sale) => ({ ...sale })),
      totalPortfolioValueCents: 180000,
      scannedCount: 2876,
      wishlistedCount: 40,
      biggestPurchase,
      topGrowth,
    };
  }

  async markSalePaid(saleID: string): Promise<SaleLifecycleResponsePayload> {
    return {
      saleID,
      paidAt: new Date().toISOString(),
      voidedAt: null,
      status: 'paid',
      remainingQuantity: 0,
    };
  }

  async voidSale(saleID: string): Promise<SaleLifecycleResponsePayload> {
    return {
      saleID,
      paidAt: null,
      voidedAt: new Date().toISOString(),
      status: 'voided',
    };
  }

  async getVendorWalletHandles(): Promise<VendorWalletHandles> {
    return {
      venmoHandle: null,
      cashappHandle: null,
      paypalMeSlug: null,
      zelleEmailOrPhone: null,
      updatedAt: null,
    };
  }

  async updateVendorWalletHandles(payload: VendorWalletHandlesUpdate): Promise<VendorWalletHandles> {
    return {
      venmoHandle: payload.venmoHandle ?? null,
      cashappHandle: payload.cashappHandle ?? null,
      paypalMeSlug: payload.paypalMeSlug ?? null,
      zelleEmailOrPhone: payload.zelleEmailOrPhone ?? null,
      updatedAt: new Date().toISOString(),
    };
  }

  async listExpansions(_game?: CardGame, _options?: { includeHidden?: boolean }): Promise<ExpansionRecord[]> {
    return [];
  }

  async getSetProgress(game: CardGame): Promise<SetProgress> {
    // Plausible fixed numbers; the mock catalog carries no set ids to count from.
    const sets = game === 'pokemon'
      ? [
          { expansionId: 'sv8', ownedCount: 42 },
          { expansionId: 'sv3pt5', ownedCount: 207 },
          { expansionId: 'sm7', ownedCount: 3 },
        ]
      : [];
    return { game, sets };
  }

  async listCardsInExpansion(
    _expansionId: string,
    query?: string,
    _limit?: number,
    _game?: CardGame,
  ): Promise<CatalogSearchResult[]> {
    if (!query?.trim()) {
      return [];
    }
    return this.searchCatalogCards(query);
  }

  async listSealedInExpansion(_expansionId: string, _game?: CardGame): Promise<CatalogSearchResult[]> {
    return [];
  }

  async getAccessStatus(): Promise<AccessStatus> {
    return {
      accessOpen: this.accessShowModeActive,
      allowed: true,
      isAdmin: false,
      showMode: {
        active: this.accessShowModeActive,
        until: null,
        remainingSeconds: 0,
      },
      handleClaimRequired: false,
      // The radar is ON in mock/dev so the dev screens render it.
      watchDealRadarEnabled: true,
    };
  }

  /*
    Ekalight Pro: paywall OFF by default (today's behaviour). Dev screens and
    tests set `proEntitlements`; with the paywall on and not Pro the mock also
    applies the server's gates (grading rows/graders, alert-locked watches).
  */
  proEntitlements: ProEntitlements | null = {
    ...DEFAULT_PRO_ENTITLEMENTS,
    limits: { ...DEFAULT_PRO_ENTITLEMENTS.limits },
    usage: { ...DEFAULT_PRO_ENTITLEMENTS.usage },
  };

  private proGateActive(): boolean {
    return Boolean(this.proEntitlements?.paywallEnabled && !this.proEntitlements.pro);
  }

  async refreshEntitlements(_options?: EntitlementsRequestOptions): Promise<ProEntitlements | null> {
    return this.getEntitlements();
  }

  async getEntitlements(_options?: EntitlementsRequestOptions): Promise<ProEntitlements | null> {
    const value = this.proEntitlements;
    return value ? { ...value, limits: { ...value.limits }, usage: { ...value.usage } } : null;
  }

  async redeemInviteCode(code: string): Promise<AccessRedeemResult> {
    const redeemed = code.trim() === 'ekalight_special_guest';
    return { redeemed, allowed: redeemed };
  }

  async joinAccessWaitlist(_email: string): Promise<AccessWaitlistResult> {
    return { ok: true };
  }

  async setCardShowMode(active: boolean, _hours?: number): Promise<CardShowModeResult> {
    this.accessShowModeActive = active;
    return { accessOpen: active };
  }

  async getAccessWhitelist(): Promise<AccessWhitelist> {
    return { emails: [...this.accessWhitelist] };
  }

  async addAccessWhitelistEmail(email: string): Promise<AccessWhitelist> {
    const normalized = email.trim().toLowerCase();
    if (normalized && !this.accessWhitelist.includes(normalized)) {
      this.accessWhitelist = [...this.accessWhitelist, normalized].sort();
    }
    return { emails: [...this.accessWhitelist] };
  }

  async removeAccessWhitelistEmail(email: string): Promise<AccessWhitelist> {
    const normalized = email.trim().toLowerCase();
    this.accessWhitelist = this.accessWhitelist.filter((value) => value !== normalized);
    return { emails: [...this.accessWhitelist] };
  }
}

export class HttpSpotlightRepository implements SpotlightRepository {
  private readonly baseUrls: string[];
  private readonly getAccessToken: (() => string | null | Promise<string | null>) | null;
  private readonly clientContext: RepositoryClientContext | null;

  private activeBaseUrl: string;

  // Scan uplink arbitration: artifact uploads run one at a time and only while
  // no scan match is in flight; a starting match aborts (preempts) the active one.
  private inFlightMatchCount = 0;
  private matchIdleWaiters: (() => void)[] = [];
  private artifactQueueTail: Promise<unknown> = Promise.resolve();
  private activeArtifactAbort: AbortController | null = null;

  constructor(
    baseUrl: string | string[],
    options?: {
      getAccessToken?: (() => string | null | Promise<string | null>) | null;
      clientContext?: RepositoryClientContext | null;
    },
  ) {
    const candidates = (Array.isArray(baseUrl) ? baseUrl : [baseUrl])
      .map((candidate) => candidate.trim().replace(/\/+$/, ''))
      .filter((candidate, index, collection) => {
        return candidate.length > 0 && collection.indexOf(candidate) === index;
      });

    this.baseUrls = candidates.length > 0 ? candidates : ['http://127.0.0.1:8788'];
    this.activeBaseUrl = this.baseUrls[0];
    this.getAccessToken = options?.getAccessToken ?? null;
    this.clientContext = options?.clientContext ?? null;
  }

  private get baseUrl() {
    return this.activeBaseUrl;
  }

  /** Marks a scan match in flight; returns the matching `end` callback. */
  private beginMatchRequest() {
    this.inFlightMatchCount += 1;
    this.activeArtifactAbort?.abort();
    let ended = false;
    return () => {
      if (ended) {
        return;
      }
      ended = true;
      this.inFlightMatchCount = Math.max(0, this.inFlightMatchCount - 1);
      if (this.inFlightMatchCount === 0) {
        const waiters = this.matchIdleWaiters;
        this.matchIdleWaiters = [];
        waiters.forEach((resolve) => resolve());
      }
    };
  }

  private waitForMatchIdle(): Promise<void> {
    if (this.inFlightMatchCount === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.matchIdleWaiters.push(resolve);
    });
  }

  private enqueueArtifactUpload<T>(job: () => Promise<T>): Promise<T> {
    const run = this.artifactQueueTail.then(job, job);
    this.artifactQueueTail = run.catch(() => undefined);
    return run;
  }

  private logRequestTransport(
    label: string,
    payload: Record<string, string | number | null | undefined>,
  ) {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    const details = Object.entries(payload)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${value ?? 'n/a'}`)
      .join(' ');
    console.info(`[SPOTLIGHT API] ${label}${details ? ` ${details}` : ''}`);
  }

  private async requestInitWithAuth(init?: RequestInit) {
    const accessToken = this.getAccessToken ? await this.getAccessToken() : null;
    const timeZone = clientTimeZone();
    if (!accessToken && !timeZone) {
      return init;
    }

    const headers = new Headers(init?.headers ?? undefined);
    if (accessToken) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }
    // Per-user daily caps reset at the user's own midnight (backend client_day.py).
    if (timeZone && !headers.has(CLIENT_TIMEZONE_HEADER)) {
      headers.set(CLIENT_TIMEZONE_HEADER, timeZone);
    }
    return {
      ...init,
      headers,
    } satisfies RequestInit;
  }

  private async searchCatalogCardsForScanner(query: string, limit = 12) {
    const normalized = query.trim();
    if (normalized.length < 2) {
      return [];
    }

    const queryParams = new URLSearchParams({
      q: normalized,
      limit: String(Math.max(1, Math.min(limit, 100))),
    });
    const searchResponse = await this.requestJson<SearchResultsDTO>(
      `${this.baseUrl}/api/v1/cards/search?${queryParams.toString()}`,
    );

    if (searchResponse.kind !== 'success') {
      return [];
    }

    const rawResults = Array.isArray(searchResponse.data?.results) ? searchResponse.data.results : [];
    return rawResults
      .flatMap((result: CardCandidateDTO) => {
        const card = normalizeCardCandidate(result, this.baseUrl);
        if (!card) {
          return [];
        }

        return [{
          id: card.id,
          cardId: card.id,
          name: card.name,
          cardNumber: withCardNumberPrefix(card.number),
          setName: card.setName,
          subtitle: null,
          imageUrl: pickImageUrl([card.imageLargeURL, card.imageSmallURL], this.baseUrl),
          smallImageUrl: pickImageUrl([card.imageSmallURL], this.baseUrl) || null,
          largeImageUrl: pickImageUrl([card.imageLargeURL], this.baseUrl) || null,
          marketPrice: card.pricing.market,
          currencyCode: card.pricing.currencyCode,
          defaultVariantLabel: normalizeString(card.pricing.variant),
          ownedQuantity: 0,
          isFavorite: card.isFavorite,
          rarityBucket: card.rarityBucket,
          game: card.game,
          catalogSource: card.catalogSource,
          canonicalCardId: card.canonicalCardId,
          ...(card.tcgPlayerProductId ? { tcgPlayerProductId: card.tcgPlayerProductId } : {}),
        }];
      });
  }

  private async resolveScannerCandidate(candidate: CatalogSearchResult) {
    const queries = buildScannerCandidateQueries(candidate);

    for (const query of queries) {
      const results = await this.searchCatalogCardsForScanner(query);
      const resolvedCandidate = pickBestScannerCandidateMatch(candidate, results);
      if (resolvedCandidate) {
        return resolvedCandidate;
      }
    }

    return candidate;
  }

  async listCollections(): Promise<CollectionsSnapshot> {
    const response = await this.requestJsonOrThrow<{
      collections?: unknown;
      defaultCollectionID?: unknown;
      all?: unknown;
    }>(`${this.baseUrl}/api/v1/collections`);
    return mapCollectionsSnapshot(response);
  }

  async createCollection(name: string): Promise<Collection> {
    const response = await this.requestJsonOrThrow<{ collection?: unknown }>(
      `${this.baseUrl}/api/v1/collections`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      },
    );
    const collection = mapCollection(response.collection);
    if (!collection) {
      throw new SpotlightRepositoryRequestError(
        'The server did not return the created collection.',
        'invalid_response',
      );
    }
    return collection;
  }

  async updateCollection(input: { collectionID: string; name?: string; hidden?: boolean }) {
    await this.requestJsonOrThrow<{ collection?: unknown }>(
      `${this.baseUrl}/api/v1/collections/update`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
  }

  async deleteCollection(collectionID: string) {
    const response = await this.requestJsonOrThrow<{ deletedEntryCount?: unknown }>(
      `${this.baseUrl}/api/v1/collections/delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collectionID }),
      },
    );
    return { deletedEntryCount: normalizeNumber(response.deletedEntryCount) ?? 0 };
  }

  async loadPortfolioDashboard(options?: {
    range?: keyof PortfolioDashboard['ranges'];
    collectionID?: string | null;
  }) {
    // One consolidated request. The per-section fan-out (13+ requests) is ONLY
    // for a backend that doesn't have the endpoint (404). A 503/timeout/network
    // failure means the backend is busy or unreachable, and answering that with
    // 13 more requests is what turned one shed request into a 15-30s stall —
    // so those return 'error' and the screen keeps its cached dashboard.
    const range = options?.range ?? '1W';
    const collectionID = options?.collectionID ?? null;
    const consolidated = await this.loadPortfolioDashboardViaConsolidatedEndpoint(range, collectionID);
    if (consolidated.kind === 'ok') {
      return consolidated.result;
    }
    if (consolidated.kind === 'failed') {
      return buildLoadResult('error', buildEmptyPortfolioDashboard(), consolidated.message);
    }
    // The fan-out's endpoints predate collections (the ledger and insights take
    // no collection at all), so for a scoped read it would put whole-account
    // numbers under the collection's name. Don't run it.
    if (isCollectionScoped(collectionID)) {
      return buildLoadResult(
        'error',
        buildEmptyPortfolioDashboard(),
        'This collection can\'t be loaded from this server yet.',
      );
    }
    return this.loadPortfolioDashboardViaFanout();
  }

  // One chart range on demand — only for a range the dashboard payload didn't
  // carry. THROWS when the history read fails (a 503 as an error with status
  // 503, see `isServerBusyError`) so the screen can tell "busy" from "no data";
  // a failed ledger only empties the sales series.
  async getPortfolioRange(
    range: keyof PortfolioDashboard['ranges'],
    options?: { collectionID?: string | null; signal?: AbortSignal },
  ): Promise<PortfolioDashboard['ranges'][keyof PortfolioDashboard['ranges']]> {
    const signal = options?.signal;
    const [historyResponse, ledgerResult] = await Promise.all([
      // History is collection-scoped like the dashboard that loaded the open
      // range; the ledger stays account-wide, as it is there.
      this.requestPortfolioHistory(range, options?.collectionID ?? null, signal),
      this.loadPortfolioLedger(mapRangeToBackend(range), signal),
    ]);
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (historyResponse.kind !== 'success') {
      throw historyResponse.error;
    }
    const history = normalizePortfolioHistory(historyResponse.data);
    return {
      portfolio: mapPortfolioSeries(history),
      sales: buildSalesSeries(ledgerResult.data ?? buildEmptyPortfolioLedger(), range),
      // Without this the header keeps whatever change it loaded with.
      summary: mapPortfolioRangeSummary(history),
    };
  }

  private async loadPortfolioDashboardViaConsolidatedEndpoint(
    range: keyof PortfolioDashboard['ranges'],
    collectionID: string | null = null,
  ): Promise<
    | { kind: 'ok'; result: SpotlightRepositoryLoadResult<PortfolioDashboard> }
    | { kind: 'missing' }
    | { kind: 'failed'; message: string }
  > {
    const queryParams = new URLSearchParams({ timeZone: 'America/Los_Angeles', range });
    const scopedCollectionID = collectionID?.trim();
    if (scopedCollectionID && scopedCollectionID !== ALL_COLLECTIONS_ID) {
      queryParams.set('collectionId', scopedCollectionID);
    }
    const url = `${this.baseUrl}/api/v1/portfolio/dashboard?${queryParams.toString()}`;

    // One retry on a 503/timeout/network failure, after Retry-After (or ~1.5s):
    // a cold-cache first call can time out but warms the backend, and a shed
    // 503 usually clears in a second. Then give up — see loadPortfolioDashboard.
    const send = () => this.requestJson<PortfolioDashboardDTO>(
      url,
      undefined,
      { allowNotFound: true, timeoutMs: dashboardRequestTimeoutMs },
    );
    let response = await send();
    if (response.kind === 'error') {
      await waitUnlessAborted(heavyReadRetryDelayMs(response.error.retryAfterMs));
      response = await send();
    }

    if (response.kind === 'not_found') {
      return { kind: 'missing' };
    }
    if (response.kind === 'error') {
      return {
        kind: 'failed',
        message: response.error.status === 503
          ? portfolioBusyMessage
          : response.error.message,
      };
    }
    if (!response.data) {
      return { kind: 'failed', message: 'Portfolio dashboard returned no data.' };
    }

    const dto = response.data;
    const sections = dto.sections ?? {};
    const sectionOk = (label: string) => sections[label] === 'ok';

    const historyResultFor = (
      key: keyof PortfolioDashboard['ranges'],
    ): SpotlightRepositoryLoadResult<PortfolioHistoryDTO> => {
      const raw = dto.ranges?.[key]?.history ?? null;
      if (!sectionOk(`history.${key}`) || !raw) {
        return buildLoadResult(
          'error',
          buildEmptyPortfolioHistory(),
          sections[`history.${key}`] ?? 'Portfolio history unavailable.',
        );
      }
      const history = normalizePortfolioHistory(raw);
      return buildLoadResult(history.points.length > 0 ? 'success' : 'empty', history);
    };

    const ledgerResultFor = (
      key: keyof PortfolioDashboard['ranges'],
    ): SpotlightRepositoryLoadResult<PortfolioLedgerDTO> => {
      const raw = dto.ranges?.[key]?.ledger ?? null;
      if (!sectionOk(`ledger.${key}`) || !raw) {
        return buildLoadResult(
          'error',
          buildEmptyPortfolioLedger(),
          sections[`ledger.${key}`] ?? 'Portfolio ledger unavailable.',
        );
      }
      const ledger = normalizePortfolioLedger(raw);
      return buildLoadResult(
        ledger.transactions.length > 0 || (ledger.dailySeries?.length ?? 0) > 0 ? 'success' : 'empty',
        ledger,
      );
    };

    const rawEntries = Array.isArray(dto.inventory?.entries) ? dto.inventory.entries : [];
    const entries = rawEntries
      .map((entry) => mapDeckEntry(entry, this.baseUrl))
      .filter((entry): entry is InventoryCardEntry => entry !== null);
    const inventoryResult: SpotlightRepositoryLoadResult<InventoryCardEntry[]> = sectionOk('inventory')
      ? buildLoadResult(entries.length > 0 ? 'success' : 'empty', entries)
      : buildLoadResult('error', [], sections.inventory ?? 'Inventory unavailable.');

    const rawInsights = dto.insights ?? null;
    const insights: PortfolioInsights | null = rawInsights
      ? {
          ...rawInsights,
          bestReturnOfAllTime: rawInsights.bestReturnOfAllTime
            ? (buildRecentSales([rawInsights.bestReturnOfAllTime], this.baseUrl)[0] ?? null)
            : null,
          topSellersThisMonth: buildRecentSales(rawInsights.topSellersThisMonth ?? [], this.baseUrl),
        }
      : null;

    return { kind: 'ok', result: this.assemblePortfolioDashboard({
      inventoryResult,
      history1w: historyResultFor('1W'),
      history1m: historyResultFor('1M'),
      history3m: historyResultFor('3M'),
      historyYtd: historyResultFor('YTD'),
      history1y: historyResultFor('1Y'),
      historyAll: historyResultFor('ALL'),
      ledger1w: ledgerResultFor('1W'),
      ledger30d: ledgerResultFor('1M'),
      ledger90d: ledgerResultFor('3M'),
      ledgerYtd: ledgerResultFor('YTD'),
      ledger1y: ledgerResultFor('1Y'),
      ledgerAll: ledgerResultFor('ALL'),
      insights,
      criticalRange: range,
    }) };
  }

  private async loadPortfolioDashboardViaFanout() {
    const [
      inventoryResult,
      history1w,
      history1m,
      history3m,
      historyYtd,
      history1y,
      historyAll,
      ledger1w,
      ledger30d,
      ledger90d,
      ledgerYtd,
      ledger1y,
      ledgerAll,
      insights,
    ] = await Promise.all([
      this.loadInventoryEntries(),
      this.loadPortfolioHistory('1W'),
      this.loadPortfolioHistory('1M'),
      this.loadPortfolioHistory('3M'),
      this.loadPortfolioHistory('YTD'),
      this.loadPortfolioHistory('1Y'),
      this.loadPortfolioHistory('ALL'),
      this.loadPortfolioLedger('1W'),
      this.loadPortfolioLedger('30D'),
      this.loadPortfolioLedger('90D'),
      this.loadPortfolioLedger('YTD'),
      this.loadPortfolioLedger('1Y'),
      this.loadPortfolioLedger('ALL'),
      this.loadPortfolioInsights(),
    ]);

    return this.assemblePortfolioDashboard({
      inventoryResult,
      history1w,
      history1m,
      history3m,
      historyYtd,
      history1y,
      historyAll,
      ledger1w,
      ledger30d,
      ledger90d,
      ledgerYtd,
      ledger1y,
      ledgerAll,
      insights,
    });
  }

  private assemblePortfolioDashboard(parts: {
    inventoryResult: SpotlightRepositoryLoadResult<InventoryCardEntry[]>;
    history1w: SpotlightRepositoryLoadResult<PortfolioHistoryDTO>;
    history1m: SpotlightRepositoryLoadResult<PortfolioHistoryDTO>;
    history3m: SpotlightRepositoryLoadResult<PortfolioHistoryDTO>;
    historyYtd: SpotlightRepositoryLoadResult<PortfolioHistoryDTO>;
    history1y: SpotlightRepositoryLoadResult<PortfolioHistoryDTO>;
    historyAll: SpotlightRepositoryLoadResult<PortfolioHistoryDTO>;
    ledger1w: SpotlightRepositoryLoadResult<PortfolioLedgerDTO>;
    ledger30d: SpotlightRepositoryLoadResult<PortfolioLedgerDTO>;
    ledger90d: SpotlightRepositoryLoadResult<PortfolioLedgerDTO>;
    ledgerYtd: SpotlightRepositoryLoadResult<PortfolioLedgerDTO>;
    ledger1y: SpotlightRepositoryLoadResult<PortfolioLedgerDTO>;
    ledgerAll: SpotlightRepositoryLoadResult<PortfolioLedgerDTO>;
    insights: PortfolioInsights | null;
    /** The open range the dashboard was scoped to — it (not always 1W) is the
     *  must-have history slice for the partial-tolerance check below. */
    criticalRange?: keyof PortfolioDashboard['ranges'];
  }): SpotlightRepositoryLoadResult<PortfolioDashboard> {
    const {
      inventoryResult,
      history1w,
      history1m,
      history3m,
      historyYtd,
      history1y,
      historyAll,
      ledger1w,
      ledger30d,
      ledger90d,
      ledgerYtd,
      ledger1y,
      ledgerAll,
      insights,
      criticalRange = '1W',
    } = parts;

    const safeInventoryEntries = inventoryResult.data ?? [];
    const safeHistory1w = history1w.data ?? buildEmptyPortfolioHistory();
    const safeHistory1m = history1m.data ?? buildEmptyPortfolioHistory();
    const safeHistory3m = history3m.data ?? buildEmptyPortfolioHistory();
    const safeHistoryYtd = historyYtd.data ?? buildEmptyPortfolioHistory();
    const safeHistory1y = history1y.data ?? buildEmptyPortfolioHistory();
    const safeHistoryAll = historyAll.data ?? buildEmptyPortfolioHistory();
    const safeLedger1w = ledger1w.data ?? buildEmptyPortfolioLedger();
    const safeLedger30d = ledger30d.data ?? buildEmptyPortfolioLedger();
    const safeLedger90d = ledger90d.data ?? buildEmptyPortfolioLedger();
    const safeLedgerYtd = ledgerYtd.data ?? buildEmptyPortfolioLedger();
    const safeLedger1y = ledger1y.data ?? buildEmptyPortfolioLedger();
    const safeLedgerAll = ledgerAll.data ?? buildEmptyPortfolioLedger();

    /*
      The headline follows the OPEN range, not 1W.

      It read the 1W slot unconditionally, so a cold load on any other range
      showed 1W's change under that range's chart — the same wrong number the
      per-range summaries fix once they arrive. On a warm backend every range
      ships its own summary and the header reads that; this is what the header
      falls back to before then, so it has to be the range actually asked for.
    */
    const safeOpenHistory = {
      '1W': safeHistory1w,
      '1M': safeHistory1m,
      '3M': safeHistory3m,
      YTD: safeHistoryYtd,
      '1Y': safeHistory1y,
      ALL: safeHistoryAll,
    }[criticalRange] ?? safeHistory1w;

    // A range whose history did not arrive gets NO summary: a $0 summary from an
    // empty placeholder would read as a real balance in the header.
    const dashboard: PortfolioDashboard = {
      summary: {
        currentValue: safeOpenHistory.summary.currentValue,
        changeAmount: safeOpenHistory.summary.deltaValue,
        changePercent: safeOpenHistory.summary.deltaPercent ?? 0,
        asOfLabel: safeOpenHistory.points.length > 0
          ? formatShortDate(safeOpenHistory.points[safeOpenHistory.points.length - 1]?.date ?? '')
          : 'Today',
      },
      inventoryCount: safeInventoryEntries.length,
      inventoryItems: safeInventoryEntries,
      recentSales: buildRecentSales(safeLedgerAll.transactions, this.baseUrl),
      ranges: {
        '1W': {
          portfolio: mapPortfolioSeries(safeHistory1w),
          sales: buildSalesSeries(safeLedger1w, '1W'),
          summary: history1w.state === 'error' ? null : mapPortfolioRangeSummary(safeHistory1w),
        },
        '1M': {
          portfolio: mapPortfolioSeries(safeHistory1m),
          sales: buildSalesSeries(safeLedger30d, '1M'),
          summary: history1m.state === 'error' ? null : mapPortfolioRangeSummary(safeHistory1m),
        },
        '3M': {
          portfolio: mapPortfolioSeries(safeHistory3m),
          sales: buildSalesSeries(safeLedger90d, '3M'),
          summary: history3m.state === 'error' ? null : mapPortfolioRangeSummary(safeHistory3m),
        },
        YTD: {
          portfolio: mapPortfolioSeries(safeHistoryYtd),
          sales: buildSalesSeries(safeLedgerYtd, 'YTD'),
          summary: historyYtd.state === 'error' ? null : mapPortfolioRangeSummary(safeHistoryYtd),
        },
        '1Y': {
          portfolio: mapPortfolioSeries(safeHistory1y),
          sales: buildSalesSeries(safeLedger1y, '1Y'),
          summary: history1y.state === 'error' ? null : mapPortfolioRangeSummary(safeHistory1y),
        },
        ALL: {
          portfolio: mapPortfolioSeries(safeHistoryAll),
          sales: buildSalesSeries(safeLedgerAll, 'ALL'),
          summary: historyAll.state === 'error' ? null : mapPortfolioRangeSummary(safeHistoryAll),
        },
      },
      insights: insights ?? null,
    };

    // Partial tolerance: only the inventory list and the 1W history are
    // "must-have" — they drive the card list and the headline value/chart. The
    // longer history ranges and the per-range ledgers are secondary (only shown
    // when the user switches ranges), and they are the slowest endpoints, so a
    // single one timing out must NOT blank the whole screen. If a critical slice
    // fails we keep returning 'error' so the hook holds the last good dashboard
    // (showing the real value, not a spurious $0) and flags "couldn't refresh".
    const historyByRange = {
      '1W': history1w,
      '1M': history1m,
      '3M': history3m,
      YTD: historyYtd,
      '1Y': history1y,
      ALL: historyAll,
    } as const;
    const criticalErrorMessage = [inventoryResult, historyByRange[criticalRange]].find(
      (result) => result.state === 'error',
    )?.errorMessage ?? null;

    if (criticalErrorMessage) {
      return buildLoadResult('error', dashboard, criticalErrorMessage);
    }

    return buildLoadResult(
      isEmptyPortfolioDashboard(dashboard) ? 'empty' : 'success',
      dashboard,
    );
  }

  async getPortfolioDashboard() {
    const result = await this.loadPortfolioDashboard();
    return result.data ?? buildEmptyPortfolioDashboard();
  }

  /**
   * Every holding in the collection, paged.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * IT USED TO SEND NO `limit` AT ALL, AND SILENTLY LOST CARDS.
   * ───────────────────────────────────────────────────────────────────────────
   * The backend defaults to `limit=200` ordered `added_at DESC`, so a collection
   * larger than that returned only its 200 most recent cards — with a 200 OK and
   * no signal that anything was missing. The screen filters and sorts client-side
   * over whatever it is given, so the older cards were simply gone from search,
   * from the grid and from the count. "My cards are missing", and nothing to see
   * in any log.
   *
   * Pages at the backend's own ceiling (`safe_limit = min(limit, 1000)`), so the
   * overwhelming majority of accounts still cost exactly ONE request — the same
   * as before — and only genuinely large collections pay a second.
   */
  async loadInventoryEntries(query?: InventoryEntriesQuery) {
    const baseParams = buildInventoryEntriesQueryParams(query);
    const entries: InventoryCardEntry[] = [];
    let offset = 0;

    for (let page = 0; page < inventoryMaxPages; page += 1) {
      const params = new URLSearchParams(baseParams);
      params.set('limit', String(inventoryPageSize));
      params.set('offset', String(offset));

      const response = await this.requestJsonRead<{ entries?: DeckEntryDTO[] } | DeckEntryDTO[]>(
        `${this.baseUrl}/api/v1/deck/entries?${params.toString()}`,
      );

      if (response.kind !== 'success') {
        /*
          A later page failing is still a FAILED READ, not a short collection.
          Returning what arrived so far would hand the caller a plausible-looking
          partial list, and the caller caches it as the whole truth — the same
          class of silent loss this method was written to end.
        */
        return buildLoadResult('error', [], response.error.message);
      }

      const inventoryJson = response.data;
      const rawEntries = Array.isArray(inventoryJson)
        ? inventoryJson
        : Array.isArray(inventoryJson?.entries)
          ? inventoryJson.entries
          : [];

      entries.push(
        ...rawEntries
          .map((entry: DeckEntryDTO) => mapDeckEntry(entry, this.baseUrl))
          .filter((entry): entry is InventoryCardEntry => entry !== null),
      );

      // A short page is the last page. Measured on the RAW rows, not the mapped
      // ones: `mapDeckEntry` drops rows it cannot resolve, so a full page that
      // maps to fewer entries would otherwise look like the end of the list.
      if (rawEntries.length < inventoryPageSize) {
        break;
      }
      offset += inventoryPageSize;
    }

    return buildLoadResult(entries.length > 0 ? 'success' : 'empty', entries);
  }

  async getInventoryEntries(query?: InventoryEntriesQuery) {
    const result = await this.loadInventoryEntries(query);
    return result.data ?? [];
  }

  // Public profile reads (Phase 2a). Both endpoints are owner-scoped by the
  // explicit `{userId}` path segment rather than by the caller's ambient
  // identity, so a public read can never reach the caller's own write paths.
  // They mirror the owner-side payload shapes exactly.
  async getProfileDeckEntries(userID: string, query?: ProfileDeckEntriesQuery) {
    const encodedUserID = encodeURIComponent(userID);
    const queryParams = buildProfileDeckEntriesQueryParams(query);
    const response = await this.requestJsonOrThrow<{ entries?: DeckEntryDTO[] } | DeckEntryDTO[]>(
      `${this.baseUrl}/api/v1/profiles/${encodedUserID}/deck/entries${queryParams.toString() ? `?${queryParams.toString()}` : ''}`,
      { method: 'GET' },
    );

    const rawEntries = Array.isArray(response)
      ? response
      : Array.isArray(response?.entries)
        ? response.entries
        : [];

    return rawEntries
      .map((entry: DeckEntryDTO) => mapDeckEntry(entry, this.baseUrl))
      .filter((entry): entry is InventoryCardEntry => entry !== null);
  }

  async getProfileWishlistEntries(userID: string, query?: ProfileDeckEntriesQuery) {
    const encodedUserID = encodeURIComponent(userID);
    const queryParams = buildProfileDeckEntriesQueryParams(query);
    const response = await this.requestJsonOrThrow<{ entries?: DeckEntryDTO[] } | DeckEntryDTO[]>(
      `${this.baseUrl}/api/v1/profiles/${encodedUserID}/wishlist/entries${queryParams.toString() ? `?${queryParams.toString()}` : ''}`,
      { method: 'GET' },
    );

    const rawEntries = Array.isArray(response)
      ? response
      : Array.isArray(response?.entries)
        ? response.entries
        : [];

    return rawEntries
      .map((entry: DeckEntryDTO) => mapDeckEntry(entry, this.baseUrl))
      .filter((entry): entry is InventoryCardEntry => entry !== null);
  }

  async getProfilesTopHoldings(userIDs: readonly string[], options?: { limit?: number }) {
    const ids = [...new Set(userIDs.map((id) => id.trim()).filter(Boolean))];
    if (ids.length === 0) {
      return [];
    }
    const params = new URLSearchParams({ userIds: ids.join(',') });
    if (options?.limit != null) {
      params.set('limit', String(Math.max(1, Math.trunc(options.limit))));
    }
    const payload = await this.requestJsonOrThrow<ProfileTopHoldingsResponseDTO>(
      `${this.baseUrl}/api/v1/profiles/top-holdings?${params.toString()}`,
      { method: 'GET' },
    );
    const profiles = Array.isArray(payload?.profiles) ? payload.profiles : [];
    return profiles.flatMap((profile): ProfileTopHoldings[] => {
      const userId = normalizeString(profile?.userId);
      if (!userId) {
        return [];
      }
      const entries = (Array.isArray(profile.entries) ? profile.entries : [])
        .map((entry: DeckEntryDTO) => mapDeckEntry(entry, this.baseUrl))
        .filter((entry): entry is InventoryCardEntry => entry !== null)
        // Never a non-USD or withheld price on this surface, whatever the server sent.
        .filter((entry) => entry.hasMarketPrice && !entry.priceStatus && (entry.currencyCode ?? 'USD') === 'USD');
      return [{ userId, entries, available: profile.available !== false }];
    });
  }

  async getProfilePortfolioSummary(userID: string): Promise<ProfilePortfolioSummary> {
    const encodedUserID = encodeURIComponent(userID);
    const payload = await this.requestJsonOrThrow<ProfilePortfolioSummaryDTO>(
      `${this.baseUrl}/api/v1/profiles/${encodedUserID}/portfolio/summary`,
      { method: 'GET' },
    );

    return {
      userId: normalizeString(payload?.userId) ?? userID,
      totalValue: normalizeNumber(payload?.totalValue) ?? 0,
      cardCount: normalizeNumber(payload?.cardCount) ?? 0,
      currency: normalizeString(payload?.currency) ?? 'USD',
    };
  }

  async uploadProfileAvatar(
    jpegBytes: ArrayBuffer | Uint8Array,
  ): Promise<ProfileAvatarUploadResult> {
    // The body is the raw resized JPEG bytes (image/jpeg), not JSON. The
    // owner is resolved from the auth header on the backend, so no user id is
    // sent. 'single_active' avoids re-uploading the bytes to fallback base URLs
    // on an HTTP error.
    const payload = await this.requestJsonOrThrow<ProfileAvatarUploadResponseDTO>(
      `${this.baseUrl}/api/v1/profile/avatar`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: jpegBytes as BodyInit,
      },
      { candidateStrategy: 'single_active' },
    );

    const avatarUrl = normalizeString(payload?.avatarUrl);
    if (!avatarUrl) {
      throw new SpotlightRepositoryRequestError(
        'Avatar upload did not return a URL.',
        'invalid_response',
      );
    }
    return { avatarUrl };
  }

  async uploadProfileCover(
    jpegBytes: ArrayBuffer | Uint8Array,
  ): Promise<ProfileCoverUploadResult> {
    // Byte-for-byte the same lane as `uploadProfileAvatar` (raw image/jpeg body,
    // owner resolved from the auth header, no retry across fallback base URLs) —
    // only the path and the returned key differ.
    const payload = await this.requestJsonOrThrow<ProfileCoverUploadResponseDTO>(
      `${this.baseUrl}/api/v1/profile/cover`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: jpegBytes as BodyInit,
      },
      { candidateStrategy: 'single_active' },
    );

    const coverUrl = normalizeString(payload?.coverUrl);
    if (!coverUrl) {
      throw new SpotlightRepositoryRequestError(
        'Cover upload did not return a URL.',
        'invalid_response',
      );
    }
    return { coverUrl };
  }

  async uploadPostMedia(
    postId: string,
    jpegBytes: ArrayBuffer | Uint8Array,
    options?: { position?: number },
  ): Promise<PostMediaUploadResult> {
    // The body is the raw resized JPEG bytes (image/jpeg), not JSON. The post is
    // identified by ?postId=; the backend INSERTs the post_media row as the
    // caller so Supabase RLS is the authorization (only the post's author may
    // attach media). 'single_active' avoids re-uploading the bytes to fallback
    // base URLs on an HTTP error.
    const queryParams = new URLSearchParams({ postId });
    if (options?.position != null) {
      queryParams.set('position', String(options.position));
    }
    const payload = await this.requestJsonOrThrow<PostMediaUploadResponseDTO>(
      `${this.baseUrl}/api/v1/post-media?${queryParams.toString()}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: jpegBytes as BodyInit,
      },
      { candidateStrategy: 'single_active' },
    );

    const mediaId = normalizeString(payload?.mediaId);
    if (!mediaId) {
      throw new SpotlightRepositoryRequestError(
        'Post media upload did not return a media id.',
        'invalid_response',
      );
    }
    return { mediaId };
  }

  async loadCatalogCards(query: string, limit = 20, offset = 0, options?: CatalogSearchOptions): Promise<CatalogSearchLoadResult> {
    const normalized = query.trim();
    const rarityBucket = options?.rarityBucket;
    const sealed = options?.kind === 'sealed';
    // A rarity or Sealed chip alone is a valid search (browse with no text);
    // text-only searches need one character (Search's typeahead starts at the
    // first letter; the hooks decide each surface's own minimum).
    if (normalized.length === 0 && !rarityBucket && !sealed && !isFilteredCatalogSearch(options)) {
      return { ...buildLoadResult('empty', []), hasMore: false };
    }

    const queryParams = buildCatalogSearchQueryParams(normalized, limit, offset, options);
    const [searchResponse, inventoryResult] = await Promise.all([
      this.requestJson<SearchResultsDTO>(`${this.baseUrl}/api/v1/cards/search?${queryParams.toString()}`),
      this.loadInventoryEntries(),
    ]);

    if (searchResponse.kind !== 'success') {
      return { ...buildLoadResult('error', [], searchResponse.error.message), hasMore: false };
    }

    const hasMore = Boolean(searchResponse.data?.hasMore);
    const priceIndexPending = searchResponse.data?.priceIndexPending === true;
    const total = searchResponse.data?.total;

    const inventoryEntries = inventoryResult.data ?? [];
    const rawResults = Array.isArray(searchResponse.data?.results) ? searchResponse.data.results : [];
    const results = this.catalogResultsFromDTOs(rawResults, inventoryEntries);

    return {
      ...buildLoadResult(results.length > 0 ? 'success' : 'empty', results),
      hasMore,
      ...(priceIndexPending ? { priceIndexPending } : {}),
      ...(typeof total === 'number' && Number.isFinite(total) ? { total } : {}),
    };
  }

  /** Search-result DTOs (cards or sealed) -> tiles, owned counts from the collection. */
  private catalogResultsFromDTOs(
    rawResults: CardCandidateDTO[],
    inventoryEntries: InventoryCardEntry[],
  ): CatalogSearchResult[] {
    return rawResults.flatMap((result: CardCandidateDTO) => {
      const card = normalizeCardCandidate(result, this.baseUrl);
      if (!card) {
        return [];
      }

      const isSealed = card.productKind === 'sealed';
      return [{
        id: card.id,
        cardId: card.id,
        productKind: card.productKind,
        sealedProductType: card.sealedProductType,
        ...(isSealed
          ? {
              sealedSetCode: normalizeString(result.setPtcgoCode),
              sealedReleaseDate: normalizeString(result.setReleaseDate),
            }
          : {}),
        name: card.name,
        // Sealed product has no collector number.
        cardNumber: isSealed ? '' : withCardNumberPrefix(card.number),
        setName: card.setName,
        subtitle: null,
        imageUrl: pickImageUrl([card.imageLargeURL, card.imageSmallURL], this.baseUrl),
        smallImageUrl: pickImageUrl([card.imageSmallURL], this.baseUrl) || null,
        largeImageUrl: pickImageUrl([card.imageLargeURL], this.baseUrl) || null,
        marketPrice: card.pricing.market,
        currencyCode: card.pricing.currencyCode,
        defaultVariantLabel: normalizeString(card.pricing.variant),
        ownedQuantity: inventoryEntries
          .filter((entry: InventoryCardEntry) => entry.cardId === card.id)
          .reduce((sum: number, entry: InventoryCardEntry) => sum + entry.quantity, 0),
        isFavorite: card.isFavorite,
        rarityBucket: card.rarityBucket,
        game: card.game,
        catalogSource: card.catalogSource,
        canonicalCardId: card.canonicalCardId,
        ...(card.tcgPlayerProductId ? { tcgPlayerProductId: card.tcgPlayerProductId } : {}),
        // Only present when the server sent the field, so old backends keep `undefined`.
        ...(result.displayPrice !== undefined
          ? { displayPrice: normalizeCatalogSearchDisplayPrice(result.displayPrice) }
          : {}),
        ...withSearchTrend(result.trend),
      }];
    });
  }

  async listSealedInExpansion(
    expansionId: string,
    game: CardGame = DEFAULT_CARD_GAME,
  ): Promise<CatalogSearchResult[]> {
    const params = new URLSearchParams({ game });
    const loaded = await Promise.all([
      this.requestJsonRead<SearchResultsDTO>(
        `${this.baseUrl}/api/v1/expansions/${encodeURIComponent(expansionId)}/sealed?${params.toString()}`,
      ),
      this.loadInventoryEntries(),
    ]).catch(() => null);
    if (!loaded) {
      return [];
    }
    const [response, inventoryResult] = loaded;
    if (response.kind !== 'success' || !Array.isArray(response.data?.results)) {
      return [];
    }
    return this.catalogResultsFromDTOs(response.data.results, inventoryResult.data ?? [])
      // Guard the section against anything that isn't sealed product.
      .filter((result) => result.productKind === 'sealed');
  }

  async searchCatalogCards(query: string, limit = 20) {
    const result = await this.loadCatalogCards(query, limit);
    if (result.state === 'error') {
      throw new SpotlightRepositoryRequestError(
        result.errorMessage ?? 'Search unavailable right now.',
        'request_failed',
      );
    }

    return result.data ?? [];
  }

  async searchCatalogCardsPage(query: string, limit = 20, offset = 0, options?: CatalogSearchOptions): Promise<CatalogSearchPage> {
    const result = await this.loadCatalogCards(query, limit, offset, options);
    if (result.state === 'error') {
      throw new SpotlightRepositoryRequestError(
        result.errorMessage ?? 'Search unavailable right now.',
        'request_failed',
      );
    }

    return {
      cards: result.data ?? [],
      hasMore: result.hasMore,
      ...(result.priceIndexPending ? { priceIndexPending: true } : {}),
      ...(result.total != null ? { total: result.total } : {}),
    };
  }

  async matchScannerCapture(payload: ScannerCapturePayload, options?: ScannerMatchOptions) {
    const endpointPath = scannerMatchEndpointPath(payload);
    const startedAt = Date.now();
    // Generate the scanID up-front so the same id keys both the match and the artifact
    // upload (the backend upserts by it). See the per-mode upload timing below.
    const scanID = createPseudoUUID();
    const isRawMatch = payload.mode === 'raw';

    // Build the payload JSON once and reuse it across retry attempts. It rides
    // as the multipart `payload` part (default) or — with image.jpegBase64
    // added — as the JSON fallback body.
    const baseMatchPayload = createScannerMatchPayload(payload, scanID, this.clientContext ?? undefined);
    const matchImageMeta = baseMatchPayload.image as { height: number; width: number };
    const normalizedFileUri = normalizeString(payload.fileUri)
      ?? scannerImageFileUri(payload.normalizedImage);
    // Binder-page streamed lane: the server already holds this pocket's crop
    // (keyed by pageToken + pocketIndex), so the match is a small JSON body
    // with NO image bytes — never multipart, never base64. Any local
    // fileUri/normalizedImage on the payload feeds ONLY the deferred artifact
    // upload below, never the match request.
    const binderPage = payload.binderPage ?? null;
    // Only the raw lane's /scan/visual-match speaks multipart (the slab lane's
    // /scan/match is not part of the multipart contract), and only when the
    // capture has a normalized file on disk to stream. Re-evaluated per attempt
    // so only the session latch (not a transient failure) moves a scan to JSON.
    const shouldUseMultipart = () => (
      isRawMatch && !binderPage && !!normalizedFileUri && canAttemptScanMultipart()
    );

    // Raw attempt 1 gets room for a cold server-side index; its retries give up
    // fast so a stalled upload can be replaced. Slabs keep the single long
    // timeout (their matches legitimately take 40-50s).
    let rawMatchAttemptTimeoutMs = rawMatchFirstAttemptTimeoutMs;
    const matchRequestOptions: JsonRequestOptions = {
      candidateStrategy: 'single_active',
      logTransport: true,
      requestLabel: endpointPath,
      get timeoutMs() {
        return isRawMatch ? rawMatchAttemptTimeoutMs : scanMatchRequestTimeoutMs;
      },
    };

    // JSON+base64 fallback body, built LAZILY (and cached across retries) so
    // the default multipart path never materializes base64 on the JS thread at
    // all; the read only happens when the fallback is actually taken.
    let jsonMatchBodyPromise: Promise<string | null> | null = null;
    const resolveJsonMatchBody = () => {
      jsonMatchBodyPromise ??= (async () => {
        if (binderPage) {
          // Standard match fields + the binderPage reference, and no image
          // field at all — the server injects the stored pocket crop.
          const { image: _image, ...tokenMatchFields } = baseMatchPayload;
          return JSON.stringify(tokenMatchFields);
        }
        const inline = normalizeString(payload.jpegBase64);
        const jpegBase64 = inline
          ?? (normalizedFileUri && payload.readFileAsBase64
            ? normalizeString(await payload.readFileAsBase64(normalizedFileUri).catch(() => null))
            : null);
        if (!jpegBase64) {
          return null;
        }
        return JSON.stringify({
          ...baseMatchPayload,
          image: { jpegBase64, ...matchImageMeta },
        });
      })();
      return jsonMatchBodyPromise;
    };

    let httpSendCount = 0;
    const runMatchRequest = async (): Promise<JsonRequestResult<ScanMatchResponseDTO>> => {
      if (shouldUseMultipart() && normalizedFileUri) {
        const form = new FormData();
        form.append('payload', JSON.stringify(baseMatchPayload));
        appendMultipartJpegPart(form, 'normalized_image', normalizedFileUri, 'normalized.jpg');
        httpSendCount += 1;
        const multipartResponse = await this.requestJson<ScanMatchResponseDTO>(
          `${this.baseUrl}/${endpointPath}`,
          {
            body: form,
            // CRITICAL: no Content-Type header here — fetch must generate the
            // multipart boundary itself.
            method: 'POST',
          },
          matchRequestOptions,
        );
        if (multipartResponse.kind !== 'error') {
          return multipartResponse;
        }
        // Older backend without multipart: remember for the rest of the app
        // session so later scans go straight to JSON.
        if (isMultipartUnsupportedError(multipartResponse.error)) {
          markScanMultipartUnsupported();
        } else if (isRetryableScanRequestError(multipartResponse.error)) {
          // Weak uplink / transient server: re-sending the SAME image as a
          // 33% bigger base64 body immediately doubled every failed scan on
          // the show floor. Let the outer backoff retry multipart instead.
          return multipartResponse;
        }
        // Otherwise (server answered a non-retryable error fast, so the bytes
        // got through) try the legacy JSON transport once for THIS attempt.
      }

      const jsonBody = await resolveJsonMatchBody();
      if (!jsonBody) {
        return {
          kind: 'error',
          error: new SpotlightRepositoryRequestError(
            'Scan image could not be read for upload.',
            'request_failed',
          ),
          meta: null,
        };
      }
      httpSendCount += 1;
      return this.requestJson<ScanMatchResponseDTO>(
        `${this.baseUrl}/${endpointPath}`,
        {
          body: jsonBody,
          headers: {
            'Content-Type': 'application/json',
          },
          method: 'POST',
        },
        matchRequestOptions,
      );
    };

    // Fire-and-forget the artifact (training image) upload. The backend accepts the same
    // client-generated scanID for both endpoints, and failures are surfaced via the
    // callback rather than thrown.
    const fireArtifactUpload = (queued: boolean) => {
      void this.uploadScanArtifactsForMatch(payload, scanID, { queued })
        .then((result) => {
          options?.onArtifactUploadComplete?.(result);
          return result;
        })
        .catch((error: unknown) => {
          const failure: ScannerArtifactUploadResult = {
            status: 'failed',
            errorKind: 'request_failed',
            errorMessage: error instanceof Error ? error.message : String(error),
          };
          options?.onArtifactUploadComplete?.(failure);
          return failure;
        });
    };

    // Slab matches take 40-50s on staging; if the heavier artifact upload were chained
    // behind the match, users often background the app before it kicks off, leaving zero
    // slab artifacts in GCS (see repo bug investigation 2026-05-19). So slabs upload in
    // PARALLEL, outside the queue. Raw uploads go through the artifact queue, which only
    // sends while no match is in flight.
    if (!isRawMatch) {
      fireArtifactUpload(false);
    }

    // Attempts run strictly one after another (never two sends of a scan in flight). A
    // `200` — including a low-confidence/wrong match — is never retried; nor is a
    // non-retryable error (4xx/500). Slabs run a single attempt.
    const endMatch = this.beginMatchRequest();
    let response: JsonRequestResult<ScanMatchResponseDTO>;
    try {
      response = await runMatchRequest();
      if (isRawMatch) {
        for (
          let attempt = 2;
          attempt <= rawMatchAttempts
            && response.kind === 'error'
            && isRetryableScanRequestError(response.error);
          attempt += 1
        ) {
          await new Promise((resolve) => setTimeout(
            resolve,
            scanMatchRetryDelayMs(attempt - 2, response.kind === 'error' ? response.error.retryAfterMs : null),
          ));
          rawMatchAttemptTimeoutMs = rawMatchRetryTimeoutMs;
          response = await runMatchRequest();
        }
      }
    } finally {
      endMatch();
    }
    if (isRawMatch) {
      fireArtifactUpload(true);
    }

    if (response.kind !== 'success') {
      response.error.attemptCount = httpSendCount;
      throw response.error;
    }

    const roundTripMs = Date.now() - startedAt;
    const serverProcessingMs = normalizeNumber(response.data?.performance?.serverProcessingMs);
    // The backend echoes the client-supplied scanID, but fall back to the local one if the
    // response shape ever changes so the upload keys stay aligned.
    const responseScanID = normalizeString(response.data?.scanID) ?? scanID;

    const candidates = mapScannerMatchCandidates(response.data, this.baseUrl);

    return {
      scanID: responseScanID,
      candidates,
      candidatePoolSize: normalizeNumber(response.data?.candidatePoolSize) ?? candidates.length,
      endpointPath,
      resolverMode: normalizeString(response.data?.resolverMode),
      reviewDisposition: normalizeString(response.data?.reviewDisposition),
      reviewReason: normalizeString(response.data?.reviewReason),
      requestAttemptCount: httpSendCount,
      requestUrl: response.meta.requestUrl,
      roundTripMs,
      serverProcessingMs,
      slabContext: normalizeSlabContext(response.data?.slabContext),
      targetLanguageMismatch: normalizeTargetLanguageMismatch(response.data?.targetLanguageMismatch),
      confidence: normalizeScannerMatchConfidence(response.data?.confidence),
      emptyPocket: response.data?.emptyPocket === true,
    } satisfies ScannerMatchResult;
  }

  async matchScannerCaptureBatch(items: ScannerCapturePayload[], options?: ScannerMatchBatchOptions) {
    if (items.length === 0) {
      return { results: [] } satisfies ScannerMatchBatchResult;
    }
    const startedAt = Date.now();
    const endpointPath = 'api/v1/scan/visual-match-batch';
    // Per-pocket scanIDs generated up front: each keys BOTH its batch item and
    // its own artifact upload, exactly like the single path.
    const scanIDs = items.map(() => createPseudoUUID());

    // Shared request fields come from pocket 0 (a binder page shares one
    // mode/game/language/zoom); scanID + image move into items[].
    const basePayload = createScannerMatchPayload(items[0], '', this.clientContext ?? undefined);
    delete (basePayload as Record<string, unknown>).scanID;
    delete (basePayload as Record<string, unknown>).image;
    delete (basePayload as Record<string, unknown>).ocrAnalysis;

    const itemFileUris = items.map((item) => (
      normalizeString(item.fileUri) ?? scannerImageFileUri(item.normalizedImage)
    ));
    const itemPayloads = items.map((item, pocketIndex) => ({
      scanID: scanIDs[pocketIndex],
      pocketIndex,
      image: {
        width: Math.max(1, normalizeInteger(item.width, 1)),
        height: Math.max(1, normalizeInteger(item.height, 1)),
      },
    }));

    const requestOptions: JsonRequestOptions = {
      candidateStrategy: 'single_active',
      logTransport: true,
      requestLabel: endpointPath,
      // One request carries the whole page: nine uploads + a batched encode.
      timeoutMs: batchMatchRequestTimeoutMs,
    };

    const pageImage = options?.pageImage ?? null;
    const pageImageFileUri = normalizeString(pageImage?.fileUri ?? null);
    // Page-image mode replaces the nine pocket uploads with one page upload.
    const usePageImage = !!pageImage && (!!pageImageFileUri || !!normalizeString(pageImage.jpegBase64 ?? null));

    let useMultipart = (usePageImage ? !!pageImageFileUri : itemFileUris.every(Boolean)) && canAttemptScanMultipart();

    const runBatchRequest = async (): Promise<JsonRequestResult<ScanMatchBatchResponseDTO>> => {
      if (useMultipart) {
        const form = new FormData();
        const multipartPayload = usePageImage
          ? {
            ...basePayload,
            items: itemPayloads,
            pageImage: { width: pageImage!.width, height: pageImage!.height },
            binderLayout: pageImage!.layout ?? undefined,
          }
          : { ...basePayload, items: itemPayloads };
        form.append('payload', JSON.stringify(multipartPayload));
        if (usePageImage) {
          appendMultipartJpegPart(form, 'page_image', pageImageFileUri as string, 'page.jpg');
        } else {
          itemFileUris.forEach((fileUri, pocketIndex) => {
            appendMultipartJpegPart(form, `normalized_image_${pocketIndex}`, fileUri as string, `normalized_${pocketIndex}.jpg`);
          });
        }
        const multipartResponse = await this.requestJson<ScanMatchBatchResponseDTO>(
          `${this.baseUrl}/${endpointPath}`,
          {
            body: form,
            // No Content-Type header — fetch generates the multipart boundary.
            method: 'POST',
          },
          requestOptions,
        );
        if (multipartResponse.kind !== 'error') {
          return multipartResponse;
        }
        if (isMultipartUnsupportedError(multipartResponse.error)) {
          // Older backend without multipart: retry THIS call over JSON+base64
          // (a 404 also 404s over JSON, which the caller's per-pocket fallback
          // keys on).
          markScanMultipartUnsupported();
          useMultipart = false;
        } else {
          // Timeout / 5xx / network: the server may STILL be processing the
          // page (it holds the inference slot for ~seconds). Re-sending the
          // whole batch here just collides with that in-flight work and 503s —
          // propagate the error instead.
          return multipartResponse;
        }
      }

      if (usePageImage) {
        const materializedPage = await materializeScannerImageForJson(
          { jpegBase64: pageImage!.jpegBase64, fileUri: pageImage!.fileUri, width: pageImage!.width, height: pageImage!.height },
          items[0]?.readFileAsBase64,
        );
        if (!materializedPage) {
          return {
            kind: 'error',
            error: new SpotlightRepositoryRequestError(
              'Binder page image could not be read for upload.',
              'request_failed',
            ),
            meta: null,
          };
        }
        return this.requestJson<ScanMatchBatchResponseDTO>(
          `${this.baseUrl}/${endpointPath}`,
          {
            body: JSON.stringify({
              ...basePayload,
              items: itemPayloads,
              pageImage: materializedPage,
              binderLayout: pageImage!.layout ?? undefined,
            }),
            headers: {
              'Content-Type': 'application/json',
            },
            method: 'POST',
          },
          requestOptions,
        );
      }

      const jsonItems = await Promise.all(items.map(async (item, pocketIndex) => {
        const materialized = await materializeScannerImageForJson(
          item.normalizedImage ?? { jpegBase64: item.jpegBase64, fileUri: item.fileUri, width: item.width, height: item.height },
          item.readFileAsBase64,
        );
        if (!materialized) {
          return null;
        }
        return { ...itemPayloads[pocketIndex], image: materialized };
      }));
      if (jsonItems.some((item) => item === null)) {
        return {
          kind: 'error',
          error: new SpotlightRepositoryRequestError(
            'Binder page images could not be read for upload.',
            'request_failed',
          ),
          meta: null,
        };
      }
      return this.requestJson<ScanMatchBatchResponseDTO>(
        `${this.baseUrl}/${endpointPath}`,
        {
          body: JSON.stringify({ ...basePayload, items: jsonItems }),
          headers: {
            'Content-Type': 'application/json',
          },
          method: 'POST',
        },
        requestOptions,
      );
    };

    const endMatch = this.beginMatchRequest();
    let response: JsonRequestResult<ScanMatchBatchResponseDTO>;
    try {
      response = await runBatchRequest();
    } finally {
      endMatch();
    }
    if (response.kind !== 'success') {
      throw response.error;
    }

    // Deferred per-pocket artifact uploads, exactly like the raw single path:
    // the match is done, so the uploads get the uplink to themselves. In
    // page-image mode the crops may still be rendering — wait for them.
    const artifactItemsPromise: Promise<ScannerCapturePayload[] | null> = options?.artifactItems !== undefined
      ? Promise.resolve(options.artifactItems).catch(() => null)
      : Promise.resolve(items);
    void artifactItemsPromise.then((artifactItems) => {
      artifactItems?.forEach((item, pocketIndex) => {
        void this.uploadScanArtifactsForMatch(item, scanIDs[pocketIndex])
          .then((result) => {
            options?.onArtifactUploadComplete?.(pocketIndex, result);
            return result;
          })
          .catch((error: unknown) => {
            options?.onArtifactUploadComplete?.(pocketIndex, {
              status: 'failed',
              errorKind: 'request_failed',
              errorMessage: error instanceof Error ? error.message : String(error),
            });
          });
      });
    });

    const roundTripMs = Date.now() - startedAt;
    const rawResults = Array.isArray(response.data?.results) ? response.data.results : [];
    const resultByPocket = new Map<number, ScanMatchResponseDTO & { pocketIndex?: number | null; error?: string | null }>();
    rawResults.forEach((entry, position) => {
      const pocketIndex = normalizeNumber(entry?.pocketIndex) ?? position;
      resultByPocket.set(pocketIndex, entry);
    });

    const results: ScannerMatchBatchItemResult[] = items.map((item, pocketIndex) => {
      const entry = resultByPocket.get(pocketIndex);
      if (!entry || normalizeString(entry.error)) {
        return {
          pocketIndex,
          result: null,
          errorMessage: normalizeString(entry?.error) ?? 'Pocket match missing from batch response.',
        };
      }
      const candidates = mapScannerMatchCandidates(entry, this.baseUrl);
      return {
        pocketIndex,
        errorMessage: null,
        // Mirrors the single matchScannerCapture result field-for-field so tray
        // rows reuse their existing post-network handling.
        result: {
          scanID: normalizeString(entry.scanID) ?? scanIDs[pocketIndex],
          candidates,
          candidatePoolSize: normalizeNumber(entry.candidatePoolSize) ?? candidates.length,
          endpointPath,
          resolverMode: normalizeString(entry.resolverMode),
          reviewDisposition: normalizeString(entry.reviewDisposition),
          reviewReason: normalizeString(entry.reviewReason),
          requestAttemptCount: response.meta.attemptCount,
          requestUrl: response.meta.requestUrl,
          roundTripMs,
          serverProcessingMs: normalizeNumber(entry.performance?.serverProcessingMs),
          slabContext: normalizeSlabContext(entry.slabContext),
          targetLanguageMismatch: normalizeTargetLanguageMismatch(entry.targetLanguageMismatch),
          confidence: normalizeScannerMatchConfidence(entry.confidence),
        } satisfies ScannerMatchResult,
      };
    });

    return { results } satisfies ScannerMatchBatchResult;
  }

  /**
   * Binder-page streamed lane, step 1: upload the page image ONCE. The backend
   * crops and stores the pockets and returns a short-lived pageToken that the
   * per-pocket matchScannerCapture calls reference via payload.binderPage.
   * Multipart-first exactly like the batch endpoint (payload part + page_image
   * file part), falling back to the JSON+base64 body only when multipart is
   * unsupported. Older backends without the endpoint answer 404/405, which
   * propagates so callers can fall back to matchScannerCaptureBatch.
   */
  async prepareBinderPage(
    pageImage: ScannerBatchPageImage,
    options?: BinderPagePrepareOptions,
  ): Promise<BinderPagePrepareResult> {
    const endpointPath = 'api/v1/scan/binder-page/prepare';
    const pageImageFileUri = normalizeString(pageImage.fileUri ?? null);
    let useMultipart = !!pageImageFileUri && canAttemptScanMultipart();
    const requestOptions: JsonRequestOptions = {
      candidateStrategy: 'single_active',
      logTransport: true,
      requestLabel: endpointPath,
      // One JPEG upload + a server-side crop — no inference. Quick normally,
      // but the page JPEG is the whole payload, so give a slow uplink room.
      timeoutMs: options?.timeoutMs ?? binderPagePrepareTimeoutMs,
    };

    const runPrepareRequest = async (): Promise<JsonRequestResult<BinderPagePrepareResponseDTO>> => {
      if (useMultipart && pageImageFileUri) {
        const form = new FormData();
        form.append(
          'payload',
          JSON.stringify({
            image: { width: pageImage.width, height: pageImage.height },
            binderLayout: pageImage.layout ?? undefined,
            ...(pageImage.detectCards ? { detectCards: true } : {}),
          }),
        );
        appendMultipartJpegPart(form, 'page_image', pageImageFileUri, 'page.jpg');
        const multipartResponse = await this.requestJson<BinderPagePrepareResponseDTO>(
          `${this.baseUrl}/${endpointPath}`,
          {
            body: form,
            // No Content-Type header — fetch generates the multipart boundary.
            method: 'POST',
          },
          requestOptions,
        );
        if (multipartResponse.kind !== 'error') {
          return multipartResponse;
        }
        if (isMultipartUnsupportedError(multipartResponse.error)) {
          // Transport negotiation failure: retry THIS call over JSON+base64.
          // (An older backend without the endpoint 404s over JSON too — that
          // propagated 404 is what the caller's batch fallback keys on.)
          markScanMultipartUnsupported();
          useMultipart = false;
        } else {
          // Timeout / 5xx / network: propagate, mirroring the batch method —
          // the server may still be receiving/storing the page.
          return multipartResponse;
        }
      }

      const materializedPage = await materializeScannerImageForJson(
        {
          jpegBase64: pageImage.jpegBase64,
          fileUri: pageImage.fileUri,
          width: pageImage.width,
          height: pageImage.height,
        },
        options?.readFileAsBase64,
      );
      if (!materializedPage) {
        return {
          kind: 'error',
          error: new SpotlightRepositoryRequestError(
            'Binder page image could not be read for upload.',
            'request_failed',
          ),
          meta: null,
        };
      }
      return this.requestJson<BinderPagePrepareResponseDTO>(
        `${this.baseUrl}/${endpointPath}`,
        {
          body: JSON.stringify({
            pageImage: materializedPage,
            binderLayout: pageImage.layout ?? undefined,
            ...(pageImage.detectCards ? { detectCards: true } : {}),
          }),
          headers: {
            'Content-Type': 'application/json',
          },
          method: 'POST',
        },
        requestOptions,
      );
    };

    const response = await runPrepareRequest();
    if (response.kind !== 'success') {
      throw response.error;
    }
    const pageToken = normalizeString(response.data?.pageToken);
    if (!pageToken) {
      throw new SpotlightRepositoryRequestError(
        'Binder page prepare returned no page token.',
        'invalid_response',
      );
    }
    const emptyPocketIndexes = Array.isArray(response.data?.emptyPocketIndexes)
      ? response.data.emptyPocketIndexes
        .map((value) => normalizeNumber(value))
        .filter((value): value is number => value != null && Number.isInteger(value) && value >= 0)
      : [];
    return {
      pageToken,
      pocketCount: normalizeNumber(response.data?.pocketCount) ?? 9,
      expiresInSeconds: normalizeNumber(response.data?.expiresInSeconds) ?? 600,
      emptyPocketIndexes,
      ...(pageImage.detectCards ? { cards: normalizePhotoCardBoxes(response.data?.cards) } : {}),
    } satisfies BinderPagePrepareResult;
  }

  async fetchScanCandidates(scanId: string, offset: number, limit: number) {
    const queryParams = new URLSearchParams({
      offset: String(Math.max(0, Math.trunc(offset))),
      limit: String(Math.max(1, Math.trunc(limit))),
    });
    const response = await this.requestJsonOrThrow<ScanCandidatesResponseDTO>(
      `${this.baseUrl}/api/v1/scan/${encodeURIComponent(scanId)}/candidates?${queryParams.toString()}`,
      { method: 'GET' },
    );
    const candidates = mapScannerMatchCandidates(
      { topCandidates: response?.candidates } as ScanMatchResponseDTO,
      this.baseUrl,
    );
    const total = normalizeNumber(response?.total) ?? candidates.length;
    return { candidates, total };
  }

  async getScannerCandidates(mode: ScannerMode, limit = 10) {
    const seededCandidates = buildScannerCandidates(mode, limit);
    const resolvedCandidates = await Promise.all(
      seededCandidates.map((candidate) => this.resolveScannerCandidate(candidate)),
    );
    return resolvedCandidates;
  }

  async submitScanFeedback(payload: ScanFeedbackPayload) {
    await this.requestJsonOrThrow<{ status?: string }>(`${this.baseUrl}/api/v1/scan/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async whosThatPokemon(payload: WhosThatPokemonPayload): Promise<WhosThatPokemonResult> {
    // Mirrors the matchScannerCapture JSON+base64 transport: the selfie travels
    // inline in the JSON body; auth rides on requestInitWithAuth inside
    // requestJson. Palette hexes are optional and omitted when empty.
    const body: Record<string, unknown> = {
      image: {
        jpegBase64: payload.jpegBase64,
        width: payload.width,
        height: payload.height,
      },
    };
    const palette = (payload.palette ?? []).filter(
      (hex) => typeof hex === 'string' && hex.trim().length > 0,
    );
    if (palette.length > 0) {
      body.palette = palette;
    }

    const response = await this.requestJsonOrThrow<{
      matches?: unknown;
      personCutoutPngBase64?: unknown;
      personBounds?: unknown;
      headBox?: unknown;
      speciesOutline?: unknown;
      personOutline?: unknown;
    }>(
      `${this.baseUrl}/api/v1/whos-that-pokemon`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      { timeoutMs: whosThatPokemonRequestTimeoutMs },
    );

    const rawMatches = Array.isArray(response.matches) ? response.matches : [];
    const matches = rawMatches.flatMap((raw): WhosThatPokemonMatch[] => {
      const record = (raw ?? {}) as Record<string, unknown>;
      const species = normalizeString(record.species);
      const pokedexId = normalizeNumber(record.pokedexId);
      if (!species || pokedexId == null || pokedexId <= 0) {
        return [];
      }
      const confidence = normalizeNumber(record.confidence) ?? 0;
      return [{
        species,
        pokedexId: Math.trunc(pokedexId),
        confidence: Math.min(1, Math.max(0, confidence)),
        reason: normalizeString(record.reason) ?? '',
      }];
    });

    if (matches.length === 0) {
      throw new SpotlightRepositoryRequestError(
        'The match service returned no Pokémon matches.',
        'invalid_response',
      );
    }

    // Person cutout (background-removed selfie) for the outline morph —
    // optional; absent whenever server-side segmentation is unavailable.
    const cutoutBase64 = normalizeString(response.personCutoutPngBase64);
    return {
      matches,
      personCutoutUri: cutoutBase64 ? `data:image/png;base64,${cutoutBase64}` : null,
      // Segmentation geometry — all optional. `personBounds`/`headBox` are
      // normalized to the ORIGINAL SELFIE; `speciesOutline` is normalized to
      // the ARTWORK IMAGE; `personOutline` to the CUTOUT PNG. The reveal
      // handles every one of them being null.
      personBounds: normalizeNormalizedBox(response.personBounds),
      headBox: normalizeNormalizedBox(response.headBox),
      speciesOutline: normalizeNormalizedOutline(response.speciesOutline),
      personOutline: normalizeNormalizedOutline(response.personOutline),
    };
  }

  async whosThatShareCard(payload: WhosThatShareCardPayload): Promise<WhosThatShareCardResult> {
    const response = await this.requestJsonOrThrow<{ pngBase64?: unknown }>(
      `${this.baseUrl}/api/v1/whos-that-pokemon/share-card`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          image: { jpegBase64: payload.jpegBase64 },
          species: payload.species,
          pokedexId: payload.pokedexId,
          reason: payload.reason,
          confidence: payload.confidence,
        }),
      },
      { timeoutMs: whosThatPokemonRequestTimeoutMs },
    );

    const pngBase64 = normalizeString(response.pngBase64);
    if (!pngBase64) {
      throw new SpotlightRepositoryRequestError(
        'The share card image was missing from the response.',
        'invalid_response',
      );
    }

    return { pngBase64 };
  }

  /*
    Ask Ekalight transport. Not routed through `requestJson`: a 429 body carries
    `usage` and the contract's `error` code, both of which `requestJson` drops.
    Active base URL only, no automatic retries — re-sending a question is the
    USER's call (same client_message_id), never a silent re-post.
  */
  private async requestAssistant(
    path: string,
    init: RequestInit,
    timeoutMs = defaultHttpRequestTimeoutMs,
  ): Promise<unknown> {
    const requestInit = await this.requestInitWithAuth(init);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    let response: Response;
    let text = '';
    // Timer covers headers AND body; a stalled body must still time out.
    try {
      try {
        response = await fetch(
          `${this.baseUrl}${path}`,
          controller ? { ...requestInit, signal: controller.signal } : requestInit,
        );
        text = await readResponseText(response, controller?.signal).catch((error: unknown) => {
          if (isAbortError(error)) {
            throw error;
          }
          return '';
        });
      } catch (error) {
        throw new AssistantRequestError(
          isAbortError(error)
            ? 'Request timed out while contacting the Spotlight backend.'
            : errorMessageFromUnknown(error, 'Could not reach the Spotlight backend.'),
          'network',
        );
      }
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
    let body: unknown = null;
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    if (!response.ok) {
      throw assistantErrorFromResponse(response.status, body);
    }
    return body;
  }

  async sendAssistantMessage(payload: AssistantSendPayload): Promise<AssistantSendResult> {
    const body = await this.requestAssistant(
      '/api/v1/assistant/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildAssistantSendBody(payload)),
      },
      assistantMessageRequestTimeoutMs,
    );
    const result = parseAssistantSendResult(body);
    if (!result) {
      throw new AssistantRequestError('The assistant returned an invalid response.', 'unknown');
    }
    return result;
  }

  async smartSearchCatalog(request: SmartSearchRequest): Promise<SmartSearchResult> {
    const [body, inventoryResult] = await Promise.all([
      this.requestAssistant(
        '/api/v1/assistant/search',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildSmartSearchBody(request)),
        },
        smartSearchRequestTimeoutMs,
      ),
      this.loadInventoryEntries(),
    ]);
    const wire = parseSmartSearchResponse(body);
    return {
      chips: wire.chips,
      intent: wire.intent,
      interpretation: wire.interpretation,
      nextCursor: wire.nextCursor,
      relaxedMessage: wire.relaxedMessage,
      results: this.catalogResultsFromDTOs(wire.rawResults as CardCandidateDTO[], inventoryResult.data ?? []),
    };
  }

  async getAssistantUsage(): Promise<AssistantUsage> {
    const usage = parseAssistantUsage(await this.requestAssistant('/api/v1/assistant/usage', { method: 'GET' }));
    if (!usage) {
      throw new AssistantRequestError('The assistant returned an invalid usage response.', 'unknown');
    }
    return usage;
  }

  async listAssistantThreads(options?: { limit?: number; cursor?: string | null }): Promise<AssistantThreadsPage> {
    const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(options?.limit ?? 20, 100))) });
    if (options?.cursor) {
      params.set('cursor', options.cursor);
    }
    return parseAssistantThreadsPage(
      await this.requestAssistant(`/api/v1/assistant/threads?${params.toString()}`, { method: 'GET' }),
    );
  }

  async getAssistantThreadMessages(
    threadId: string,
    options?: { limit?: number; before?: string | null },
  ): Promise<AssistantMessage[]> {
    const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(options?.limit ?? 50, 200))) });
    if (options?.before) {
      params.set('before', options.before);
    }
    return parseAssistantMessages(
      await this.requestAssistant(
        `/api/v1/assistant/threads/${encodeURIComponent(threadId)}/messages?${params.toString()}`,
        { method: 'GET' },
      ),
    );
  }

  async deleteAssistantThread(threadId: string): Promise<boolean> {
    const body = await this.requestAssistant(
      `/api/v1/assistant/threads/${encodeURIComponent(threadId)}`,
      { method: 'DELETE' },
    );
    return (body as { deleted?: unknown } | null)?.deleted === true;
  }

  async deleteAllAssistantThreads(): Promise<number> {
    const body = await this.requestAssistant('/api/v1/assistant/threads', { method: 'DELETE' });
    const deleted = (body as { deleted?: unknown } | null)?.deleted;
    return typeof deleted === 'number' && Number.isFinite(deleted) ? deleted : 0;
  }

  async setAssistantActionState(
    actionId: string,
    state: 'confirmed' | 'dismissed',
  ): Promise<AssistantProposedAction> {
    const body = await this.requestAssistant(
      `/api/v1/assistant/actions/${encodeURIComponent(actionId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state }),
      },
    );
    const action = parseAssistantAction((body as { action?: unknown } | null)?.action);
    if (!action) {
      throw new AssistantRequestError('The assistant returned an invalid action response.', 'unknown');
    }
    return action;
  }

  async undoAssistantAction(actionId: string): Promise<AssistantProposedAction> {
    const body = await this.requestAssistant(
      `/api/v1/assistant/actions/${encodeURIComponent(actionId)}/undo`,
      { method: 'POST' },
    );
    const action = parseAssistantAction((body as { action?: unknown } | null)?.action);
    if (!action) {
      throw new AssistantRequestError('The assistant returned an invalid action response.', 'unknown');
    }
    return action;
  }

  async setAssistantFeedback(messageId: string, input: AssistantFeedbackInput): Promise<AssistantFeedback | null> {
    const body = await this.requestAssistant(
      `/api/v1/assistant/messages/${encodeURIComponent(messageId)}/feedback`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildAssistantFeedbackBody(input)),
      },
    );
    return parseAssistantFeedback((body as { feedback?: unknown } | null)?.feedback);
  }

  async createLabelingSession(payload: LabelingSessionCreatePayload) {
    return this.requestJsonOrThrow<LabelingSessionRecord>(`${this.baseUrl}/api/v1/labeling-sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async uploadLabelingSessionArtifact(payload: LabelingSessionArtifactUploadPayload) {
    const encodedSessionID = encodeURIComponent(payload.sessionID);
    return this.requestJsonOrThrow<LabelingSessionArtifactRecord>(
      `${this.baseUrl}/api/v1/labeling-sessions/${encodedSessionID}/artifacts`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );
  }

  async completeLabelingSession(
    sessionID: string,
    payload: { completedAt?: string | null } = {},
  ) {
    const encodedSessionID = encodeURIComponent(sessionID);
    return this.requestJsonOrThrow<LabelingSessionRecord>(
      `${this.baseUrl}/api/v1/labeling-sessions/${encodedSessionID}/complete`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );
  }

  async abortLabelingSession(
    sessionID: string,
    payload: { abortedAt?: string | null } = {},
  ) {
    const encodedSessionID = encodeURIComponent(sessionID);
    return this.requestJsonOrThrow<LabelingSessionRecord>(
      `${this.baseUrl}/api/v1/labeling-sessions/${encodedSessionID}/abort`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );
  }

  async loadCardDetail(query: CardDetailQuery, options?: CardDetailLoadOptions) {
    const detailQuery = buildDetailQueryParams(query);

    const detailUrl = `${this.baseUrl}/api/v1/cards/${query.cardId}${detailQuery.toString() ? `?${detailQuery.toString()}` : ''}`;
    const historyQuery = buildRawDefaultMarketHistoryQuery(query);

    // Owned entries come from the full-collection endpoint, which is unrelated
    // to the card identity/pricing the page needs to paint. Kick it off in
    // parallel but DON'T gate the returned detail on it: when the caller opts
    // out (the PDP fast path), skip it entirely so the card image + variants
    // render as soon as detail + market-history resolve, instead of waiting on
    // the user's entire collection. `getCardDetailCached` sources owned context
    // from the already-loaded inventory cache instead.
    const includeOwnedEntries = options?.includeOwnedEntries ?? true;
    const inventoryPromise = includeOwnedEntries ? this.loadInventoryEntries() : null;

    const [detailResponse, historyResponse] = await Promise.all([
      this.requestJson<CardDetailDTO>(detailUrl, undefined, { allowNotFound: true }),
      this.requestJson<CardMarketHistoryDTO>(`${this.baseUrl}/api/v1/cards/${query.cardId}/market-history?${historyQuery.toString()}`),
    ]);

    if (detailResponse.kind === 'not_found') {
      return buildLoadResult('not_found', null);
    }

    if (detailResponse.kind === 'error') {
      return buildLoadResult('error', null, detailResponse.error.message);
    }

    if (detailResponse.data === null) {
      return buildLoadResult('not_found', null);
    }

    const card = normalizeCardCandidate(detailResponse.data.card, this.baseUrl);
    if (!card) {
      return buildLoadResult('error', null, 'Received an invalid card detail payload from Spotlight backend.');
    }

    const marketHistory = historyResponse.kind === 'success'
      ? buildMarketHistoryRecord(historyResponse.data, card.pricing.currencyCode)
      : buildMarketHistoryRecord(null, card.pricing.currencyCode);

    const detail: CardDetailRecord = {
      cardId: card.id,
      productKind: card.productKind,
      sealedProductType: card.sealedProductType,
      name: card.name,
      // Sealed has no number; an unnumbered card maps to '' as well.
      cardNumber: card.productKind === 'sealed' ? '' : withCardNumberPrefix(card.number),
      setName: card.setName,
      setId: normalizeString((detailResponse.data.card as { setId?: unknown }).setId),
      catalogSource: card.catalogSource,
      canonicalCardId: card.canonicalCardId
        ?? normalizeString((detailResponse.data as { canonicalCardId?: unknown }).canonicalCardId),
      // The authoritative game for the PDP. A preview (scan/collection/search
      // row) usually carries one too, but a deep link into a card has no
      // preview at all — this is the only source that always exists.
      game: card.game,
      imageUrl: pickImageUrl([
        detailResponse.data.imageLargeURL,
        detailResponse.data.card.imageLargeURL,
        detailResponse.data.imageSmallURL,
        detailResponse.data.card.imageSmallURL,
      ], this.baseUrl),
      largeImageUrl:
        pickImageUrl([
          detailResponse.data.imageLargeURL,
          detailResponse.data.card.imageLargeURL,
        ], this.baseUrl) || null,
      // A withheld price (stale / untrusted) must not come back via the chart.
      marketPrice: card.pricing.priceStatus
        ? null
        : card.pricing.market ?? marketHistory.currentPrice ?? null,
      priceStatus: card.pricing.priceStatus ?? null,
      currencyCode: card.pricing.currencyCode,
      marketplaceLabel: 'TCGPLAYER BUYING OPTIONS',
      marketplaceUrl: buildTcgPlayerSearchUrl({
        name: card.name,
        cardNumber: card.number,
        setName: card.setName,
        game: card.game,
      }),
      marketHistory: {
        ...marketHistory,
        currentPrice: marketHistory.currentPrice ?? card.pricing.market ?? 0,
      },
      ownedEntries: ((await inventoryPromise)?.data ?? []).filter((entry: InventoryCardEntry) => entry.cardId === query.cardId),
      variantOptions: marketHistory.availableVariants,
      isFavorite: normalizeBoolean(detailResponse.data.isFavorite) ?? card.isFavorite,
      favoritedAt: normalizeString(detailResponse.data.favoritedAt),
      favoriteContext: buildFavoriteContext(detailResponse.data.favoriteContext),
      targetPriceCents: normalizeCentsOrNull(detailResponse.data.targetPriceCents),
      watchedVariants: normalizeWatchedVariants(detailResponse.data.watchedVariants),
      watchTargetsCents: normalizeWatchTargets(detailResponse.data.watchTargetsCents),
      watchMarketPrices: normalizeWatchMarketPrices(detailResponse.data.watchMarketPrices),
      watchPrintingLabels: normalizeWatchPrintingLabels(detailResponse.data.watchPrintingLabels),
      isLiked: normalizeBoolean(detailResponse.data.isLiked) ?? false,
      likedAt: normalizeString(detailResponse.data.likedAt),
      likeCount: normalizeInteger(detailResponse.data.likeCount),
      watcherCount: normalizeInteger(detailResponse.data.watcherCount),
      language: normalizeCardLanguage(detailResponse.data.language),
      counterpartCardId: normalizeString(detailResponse.data.counterpartCardID),
      counterpartLanguage: normalizeCardLanguage(detailResponse.data.counterpartLanguage),
      printingImages: normalizePrintingImages(detailResponse.data.printingImages),
      trendsPct: card.pricing.trendsPct ?? null,
      cardText: buildCardText(detailResponse.data.cardText),
      tcgPlayerVariants: card.tcgPlayerVariants,
      tcgPlayerProductId: card.tcgPlayerProductId,
      gradedReference: normalizeGradedReference(detailResponse.data.gradedReference),
      artist: normalizeString(detailResponse.data.artist),
      releaseDate: normalizeString(detailResponse.data.setReleaseDate),
    };

    return buildLoadResult('success', detail);
  }

  async getCardDetail(query: CardDetailQuery, options?: CardDetailLoadOptions) {
    const result = await this.loadCardDetail(query, options);
    if (result.state === 'error') {
      throw new SpotlightRepositoryRequestError(
        result.errorMessage ?? 'Could not load this card right now.',
        'request_failed',
      );
    }

    return result.data;
  }

  async getRawPricingMatrix(cardId: string): Promise<RawPricingMatrix> {
    const encodedCardID = encodeURIComponent(cardId);
    const response = await this.requestJson<RawPricingMatrixDTO>(
      `${this.baseUrl}/api/v1/cards/${encodedCardID}/raw-pricing-matrix`,
      undefined,
      { allowNotFound: true },
    );

    if (response.kind !== 'success' || response.data === null) {
      return { cardID: cardId, currencyCode: 'USD', variants: [] };
    }

    const data = response.data;
    return {
      cardID: normalizeString(data.cardID) ?? cardId,
      currencyCode: normalizeString(data.currencyCode) ?? 'USD',
      variants: Array.isArray(data.variants)
        ? data.variants.map((variant) => ({
            variant: normalizeString(variant.variant) ?? '',
            variantKey: normalizeString(variant.variantKey) ?? '',
            conditions: Array.isArray(variant.conditions)
              ? variant.conditions
                  .map((condition): RawPricingMatrixConditionRow => ({
                    code: normalizeString(condition.code) ?? '',
                    label: normalizeString(condition.label) ?? '',
                    low: typeof condition.low === 'number' ? condition.low : null,
                    mid: typeof condition.mid === 'number' ? condition.mid : null,
                    market: typeof condition.market === 'number' ? condition.market : null,
                    high: typeof condition.high === 'number' ? condition.high : null,
                  }))
                  .filter((condition) => !!condition.code)
              : [],
          }))
          .filter((variant) => !!variant.variant && variant.conditions.length > 0)
        : [],
    };
  }

  async getCardMarketHistory(query: CardDetailQuery & {
    condition?: string | null;
    days?: number;
    variant?: string | null;
  }) {
    const historyQuery = buildDetailQueryParams(query);
    historyQuery.set('days', String(Math.max(7, Math.min(query.days ?? 30, 90))));
    if (query.variant) {
      historyQuery.set('variant', query.variant);
    }
    if (query.condition) {
      const shortCode = toMarketHistoryConditionCode(query.condition);
      if (shortCode) {
        historyQuery.set('condition', shortCode);
      }
    } else if (!query.slabContext?.grader && !query.slabContext?.grade) {
      historyQuery.set('condition', 'NM');
    }

    const response = await this.requestJson<CardMarketHistoryDTO>(
      `${this.baseUrl}/api/v1/cards/${query.cardId}/market-history?${historyQuery.toString()}`,
      undefined,
      { allowNotFound: true },
    );

    if (response.kind !== 'success' || response.data === null) {
      return null;
    }

    return buildMarketHistoryRecord(response.data, 'USD');
  }

  async getCardPriceTrends(query: CardPriceTrendsQuery): Promise<CardPriceTrendList | null> {
    const trendsQuery = new URLSearchParams();
    trendsQuery.set('mode', query.mode);
    if (query.variant) {
      trendsQuery.set('variant', query.variant);
    }
    if (query.grader) {
      trendsQuery.set('grader', query.grader);
    }

    const response = await this.requestJson<CardPriceTrendListDTO>(
      `${this.baseUrl}/api/v1/cards/${encodeURIComponent(query.cardId)}/price-trends?${trendsQuery.toString()}`,
      undefined,
      { allowNotFound: true },
    );

    if (response.kind !== 'success' || response.data === null) {
      return null;
    }

    return buildCardPriceTrendList(response.data);
  }

  async getCardConditionHistory(query: CardConditionHistoryQuery): Promise<CardConditionHistory | null> {
    const lane: CardConditionHistoryLane = query.lane === 'graded' ? 'graded' : 'raw';
    const historyQuery = new URLSearchParams();
    historyQuery.set('lane', lane);
    historyQuery.set('days', String(Math.max(7, Math.min(query.days ?? 365, 365))));

    const response = await this.requestJson<CardConditionHistoryDTO>(
      `${this.baseUrl}/api/v1/cards/${encodeURIComponent(query.cardId)}/condition-history?${historyQuery.toString()}`,
      undefined,
      { allowNotFound: true },
    );

    if (response.kind !== 'success' || response.data === null) {
      return null;
    }

    return buildCardConditionHistory(response.data, lane);
  }

  async getCardEbayListings(query: CardDetailQuery & {
    limit?: number;
  }) {
    const ebayQuery = buildDetailQueryParams(query);
    ebayQuery.set('limit', String(Math.max(1, Math.min(query.limit ?? 5, 20))));
    const response = await this.requestJson<EbayCompsDTO>(
      `${this.baseUrl}/api/v1/cards/${query.cardId}/ebay-comps?${ebayQuery.toString()}`,
      undefined,
      { allowNotFound: true },
    );

    if (response.kind !== 'success' || response.data === null) {
      return null;
    }

    return buildCardEbayListingsRecord(response.data, 'USD');
  }

  async getCardRecentSales(query: CardRecentSalesQuery) {
    const recentSalesQuery = buildDetailQueryParams(query);
    recentSalesQuery.set('source', query.source ?? 'ebay');
    recentSalesQuery.set('limit', String(Math.max(1, Math.min(query.limit ?? 5, 20))));
    if (query.refresh) {
      recentSalesQuery.set('refresh', '1');
    }
    const response = await this.requestJson<CardRecentSalesDTO>(
      `${this.baseUrl}/api/v1/cards/${query.cardId}/recent-sales?${recentSalesQuery.toString()}`,
      undefined,
      { allowNotFound: true },
    );

    if (response.kind !== 'success' || response.data === null) {
      return null;
    }

    return buildCardRecentSalesRecord(response.data, 'USD');
  }

  async setCardFavorite(cardId: string, isFavorite?: boolean | null, options?: CardWatchOptions) {
    const encodedCardID = encodeURIComponent(cardId);
    const variant = watchVariantParam(options);
    const body: Record<string, unknown> = isFavorite == null ? {} : { isFavorite };
    if (variant) {
      body.variant = variant;
    }
    const response = await this.requestJsonOrThrow<CardFavoriteDTO>(`${this.baseUrl}/api/v1/cards/${encodedCardID}/favorite`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return {
      cardId: normalizeString(response.cardId) ?? normalizeString(response.cardID) ?? cardId,
      isFavorite: normalizeBoolean(response.isFavorite) ?? false,
      favoritedAt: normalizeString(response.favoritedAt),
      // An older server echoes no printing; it acted on the main one.
      watchVariant: response.watchVariant === undefined ? variant : normalizeWatchVariant(response.watchVariant),
      watchMarketPrice: normalizeNumber(response.watchMarketPrice) ?? null,
      watchPrintingLabels: normalizeWatchPrintingLabels(response.watchPrintingLabels),
    };
  }

  async setCardLike(cardId: string, isLiked?: boolean | null) {
    const encodedCardID = encodeURIComponent(cardId);
    const response = await this.requestJsonOrThrow<CardLikeDTO>(`${this.baseUrl}/api/v1/cards/${encodedCardID}/like`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(isLiked == null ? {} : { isLiked }),
    });
    return {
      cardId: normalizeString(response.cardId) ?? normalizeString(response.cardID) ?? cardId,
      isLiked: normalizeBoolean(response.isLiked) ?? false,
      likedAt: normalizeString(response.likedAt),
    } satisfies CardLikeRecord;
  }

  async getCardFavorites(query?: CardFavoritesQuery): Promise<CardFavoriteEntry[]> {
    const params = new URLSearchParams();
    if (typeof query?.limit === 'number') {
      params.set('limit', String(query.limit));
    }
    if (typeof query?.offset === 'number') {
      params.set('offset', String(query.offset));
    }
    const queryString = params.toString();
    const url = `${this.baseUrl}/api/v1/card-favorites${queryString ? `?${queryString}` : ''}`;
    const response = await this.requestJsonRead<{ entries?: unknown[] }>(url, undefined, {
      timeoutMs: cardFavoritesRequestTimeoutMs,
    });
    // A failed read THROWS: returning [] made a timeout look like an empty
    // watchlist and wiped the rows the screen already had.
    if (response.kind === 'error') {
      throw response.error;
    }
    if (response.kind !== 'success' || !response.data) {
      return [];
    }
    const entries = Array.isArray(response.data.entries) ? response.data.entries : [];
    return entries
      .map((entry): CardFavoriteEntry | null => {
        if (!isRecord(entry)) {
          return null;
        }
        const card = isRecord(entry.card) ? entry.card : null;
        if (!card) {
          return null;
        }
        const cardId = normalizeString(card.id);
        if (!cardId) {
          return null;
        }
        const pricing = isRecord(card.pricing) ? card.pricing : null;
        const marketPrice = pricing
          ? normalizeNumber(pricing.market)
            ?? normalizeNumber(pricing.primaryPrice)
            ?? normalizeNumber(pricing.mid)
            ?? normalizeNumber(pricing.low)
            ?? null
          : null;
        const currencyCode = pricing
          ? normalizeString(pricing.currencyCode) ?? 'USD'
          : 'USD';
        const slabContext = normalizeSlabContext(
          isRecord(entry.slabContext) ? (entry.slabContext as DeckEntryDTO['slabContext']) : null,
        );
        const conditionCopy = mapDeckCondition(normalizeString(entry.condition));
        const watchVariant = normalizeWatchVariant(entry.watchVariant);
        const target = normalizeWatchTarget(entry.target);
        return {
          cardId,
          watchVariant,
          watchKey: buildWatchKey(cardId, watchVariant),
          name: normalizeString(card.name) ?? '',
          cardNumber: normalizeString(card.number) ?? '',
          setName: normalizeString(card.setName) ?? '',
          imageUrl: normalizeString(card.imageSmallURL) ?? normalizeString(card.imageLargeURL) ?? '',
          smallImageUrl: normalizeString(card.imageSmallURL),
          largeImageUrl: normalizeString(card.imageLargeURL),
          marketPrice,
          priceStatus: normalizePriceWithheldStatus(pricing?.priceStatus),
          currencyCode,
          favoritedAt: normalizeString(entry.favoritedAt),
          isOwned: normalizeBoolean(entry.isOwned) ?? false,
          kind: slabContext ? 'graded' : 'raw',
          variantName: normalizeString(entry.variantName)
            ?? (pricing ? normalizeString(pricing.variant) : null),
          conditionLabel: conditionCopy.label ?? null,
          conditionShortLabel: conditionCopy.shortLabel ?? null,
          slabContext,
          rarityBucket: normalizeRarityBucket(card.rarityBucket),
          game: normalizeCardGame(card.game),
          catalogSource: normalizeCatalogSource(card.catalogSource, cardId),
          dayChangeAmount: normalizeNumber(entry.dayChangeAmount) ?? null,
          dayChangePercent: normalizeNumber(entry.dayChangePercent) ?? null,
          sinceAddedChangeAmount: normalizeNumber(entry.sinceAddedChangeAmount) ?? null,
          sinceAddedChangePercent: normalizeNumber(entry.sinceAddedChangePercent) ?? null,
          sinceAddedBaselineDate: normalizeString(entry.sinceAddedBaselineDate) ?? null,
          sparkPoints: normalizeSparkPoints(entry.sparkPoints),
          sparkTrendPct: normalizeNumber(entry.sparkTrendPct) ?? null,
          sinceWatchedPoints: normalizeSparkPoints(entry.sinceWatchedPoints),
          sinceAddedBaselinePrice: normalizeNumber(entry.sinceAddedBaselinePrice) ?? null,
          change7dPct: normalizeNumber(entry.change7dPct) ?? null,
          change30dPct: normalizeNumber(entry.change30dPct) ?? null,
          // USD CENTS (the rest of this row is dollars). null = no target set.
          targetPriceCents: normalizeCentsOrNull(entry.targetPriceCents),
          ...(normalizeString(entry.targetSetAt) ? { targetSetAt: normalizeString(entry.targetSetAt) } : {}),
          // Absent on older servers; the row derives what it can client-side.
          ...(target ? { target } : {}),
          // Pro gate (false whenever the paywall flag is off); absent on older servers.
          ...(typeof entry.alertsLocked === 'boolean' ? { alertsLocked: entry.alertsLocked } : {}),
          ...normalizePrintingImageFields(entry),
        };
      })
      .filter((entry): entry is CardFavoriteEntry => entry !== null);
  }

  async getWatchlistSuggestions(limit?: number): Promise<WatchlistSuggestion[]> {
    const query = typeof limit === 'number' ? `?limit=${encodeURIComponent(String(limit))}` : '';
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/watchlist/suggestions${query}`,
    );
    if (response.kind === 'error') {
      throw response.error;
    }
    return response.kind === 'success' ? parseWatchlistSuggestionsPayload(response.data) : [];
  }

  async setCardFavoriteTarget(
    cardId: string,
    targetPriceCents: number | null,
    options?: CardWatchOptions,
  ): Promise<CardFavoriteTargetResult> {
    const encodedCardID = encodeURIComponent(cardId);
    const variant = watchVariantParam(options);
    // The server rejects a JSON bool outright (`isinstance(True, int)` is True
    // in Python), so only an integer or null ever goes on the wire.
    const target =
      typeof targetPriceCents === 'number' && Number.isFinite(targetPriceCents)
        ? Math.round(targetPriceCents)
        : null;
    const response = await this.requestJson<Record<string, unknown>>(
      `${this.baseUrl}/api/v1/card-favorites/${encodedCardID}/target`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(variant ? { targetPriceCents: target, variant } : { targetPriceCents: target }),
      },
      { allowNotFound: true },
    );

    // A 404 here is specific: the card is not on this owner's watchlist yet, so
    // the UI should favorite it first rather than show a generic failure.
    if (response.kind === 'not_found') {
      return { status: 'not_watchlisted', target: null };
    }
    if (response.kind !== 'success') {
      return { status: 'failed', target: null };
    }
    const built = buildCardFavoriteTarget(response.data, cardId);
    return built
      ? { status: 'ok', target: { ...built, watchVariant: built.watchVariant ?? variant } }
      : { status: 'failed', target: null };
  }

  async listDealAlerts(limit?: number): Promise<DealAlertsPage> {
    const requestedLimit = normalizeInteger(limit, DEFAULT_DEAL_ALERT_LIMIT) || DEFAULT_DEAL_ALERT_LIMIT;
    const safeLimit = Math.max(1, Math.min(requestedLimit, MAX_DEAL_ALERT_LIMIT));
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/deal-alerts?limit=${safeLimit}`,
    );
    if (response.kind !== 'success' || response.data == null) {
      // An empty radar is the correct degraded state; the badge just reads 0.
      return { alerts: [], limit: safeLimit, unseenCount: 0 };
    }
    return buildDealAlertsPage(response.data, safeLimit);
  }

  private async markDealAlert(
    alertId: string,
    stamp: 'seen' | 'tapped' | 'dismiss',
  ): Promise<DealAlert | null> {
    const normalizedId = alertId.trim();
    if (!normalizedId) {
      return null;
    }
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/deal-alerts/${encodeURIComponent(normalizedId)}/${stamp}`,
      { method: 'POST' },
      { allowNotFound: true },
    );
    // 404 = unknown id, or another owner's — indistinguishable by design.
    if (response.kind !== 'success' || response.data == null) {
      return null;
    }
    return buildDealAlert(response.data);
  }

  async markDealAlertSeen(alertId: string): Promise<DealAlert | null> {
    return this.markDealAlert(alertId, 'seen');
  }

  async markDealAlertTapped(alertId: string): Promise<DealAlert | null> {
    return this.markDealAlert(alertId, 'tapped');
  }

  async dismissDealAlert(alertId: string): Promise<boolean> {
    return (await this.markDealAlert(alertId, 'dismiss')) !== null;
  }

  async registerPushToken(registration: PushTokenRegistration): Promise<boolean> {
    const expoPushToken = registration.expoPushToken.trim();
    if (!expoPushToken) {
      return false;
    }
    const body: Record<string, unknown> = {
      expoPushToken,
      platform: registration.platform,
    };
    // Omitted rather than sent as null: the backend treats an absent optional
    // as "unchanged", and a null would blank a device id it already had.
    const deviceId = normalizeString(registration.deviceId);
    if (deviceId) {
      body.deviceId = deviceId;
    }
    const appVersion = normalizeString(registration.appVersion);
    if (appVersion) {
      body.appVersion = appVersion;
    }
    const timezone = normalizeString(registration.timezone);
    if (timezone) {
      body.timezone = timezone;
    }
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/notifications/push-tokens`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    return response.kind === 'success';
  }

  async revokePushToken(expoPushToken: string): Promise<boolean> {
    const token = expoPushToken.trim();
    if (!token) {
      return false;
    }
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/notifications/push-tokens/revoke`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expoPushToken: token }),
      },
      // An already-revoked token 404s, which is the same outcome as revoking it.
      { allowNotFound: true },
    );
    return response.kind === 'success';
  }

  async getNotificationPrefs(): Promise<NotificationPrefs> {
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/notifications/prefs`,
    );
    if (response.kind !== 'success') {
      // Defaults, NOT "off" — see the interface note.
      return { dealAlertsEnabled: true, targetHitsEnabled: true };
    }
    return buildNotificationPrefs(response.data);
  }

  async setNotificationPrefs(patch: Partial<NotificationPrefs>): Promise<NotificationPrefsResult> {
    const body: Record<string, boolean> = {};
    if (typeof patch.dealAlertsEnabled === 'boolean') {
      body.dealAlertsEnabled = patch.dealAlertsEnabled;
    }
    if (typeof patch.targetHitsEnabled === 'boolean') {
      body.targetHitsEnabled = patch.targetHitsEnabled;
    }
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/notifications/prefs`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    if (response.kind !== 'success' || response.data == null) {
      return { status: 'failed', prefs: null };
    }
    return { status: 'ok', prefs: buildNotificationPrefs(response.data) };
  }

  async getAiSettings(): Promise<AiSettings | null> {
    const response = await this.requestJson<unknown>(`${this.baseUrl}/api/v1/me/ai-settings`);
    return response.kind === 'success' ? buildAiSettings(response.data) : null;
  }

  async setAiSettings(next: AiSettings): Promise<AiSettingsResult> {
    const response = await this.requestJson<unknown>(`${this.baseUrl}/api/v1/me/ai-settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allow_mcp_edits: next.allowMcpEdits }),
    });
    const settings = response.kind === 'success' ? buildAiSettings(response.data) : null;
    return settings ? { status: 'ok', settings } : { status: 'failed', settings: null };
  }

  async fetchAlertPreferences(): Promise<AlertPreferences> {
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/notifications/alert-prefs`,
    );
    // Defaults (all on), NOT "off", when the read fails.
    return buildAlertPreferences(response.kind === 'success' ? response.data : null);
  }

  async updateAlertPreferences(patch: AlertPreferencesPatch): Promise<AlertPreferencesResult> {
    const body: Record<string, boolean | string> = {};
    for (const key of [
      'priceMovesEnabled',
      'weeklySummaryEnabled',
      'dealAlertsEnabled',
      'milestoneAlertsEnabled',
    ] as const) {
      if (typeof patch[key] === 'boolean') {
        body[key] = patch[key];
      }
    }
    const timezone = normalizeString(patch.timezone);
    if (timezone) {
      body.timezone = timezone;
    }
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/notifications/alert-prefs`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    if (response.kind !== 'success' || response.data == null) {
      return { status: 'failed', prefs: null };
    }
    return { status: 'ok', prefs: buildAlertPreferences(response.data) };
  }

  async getRawEbayListingCandidates(query: RawEbayListingsQuery): Promise<RawEbayListingsResponse> {
    const cardId = query.cardId.trim();
    if (!cardId) {
      return unavailableRawEbayListings(query.cardId, 'missing_card_id', query.variant);
    }
    const params = new URLSearchParams();
    if (typeof query.limit === 'number' && Number.isFinite(query.limit)) {
      params.set('limit', String(Math.max(1, Math.round(query.limit))));
    }
    const variant = query.variant?.trim();
    if (variant) {
      params.set('variant', variant);
    }
    const queryString = params.toString();
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/cards/${encodeURIComponent(cardId)}/ebay/raw-listings${queryString ? `?${queryString}` : ''}`,
      undefined,
      { allowNotFound: true },
    );
    // Transport failure, a 404 and the lane's 502 all mean the same thing to
    // this panel: show nothing. It is never an error state.
    if (response.kind !== 'success' || response.data == null) {
      return unavailableRawEbayListings(
        cardId,
        response.kind === 'not_found' ? 'card_not_found' : 'request_failed',
        query.variant,
      );
    }
    return buildRawEbayListingsResponse(response.data, cardId);
  }

  async getAddToCollectionOptions(cardId: string) {
    const detailResult = await this.loadCardDetail({ cardId });
    if (!detailResult.data) {
      throw new SpotlightRepositoryRequestError(
        detailResult.state === 'not_found'
          ? 'Card not found in the local catalog.'
          : detailResult.errorMessage ?? 'Could not load this card right now.',
        detailResult.state === 'not_found' ? 'not_found' : 'request_failed',
        detailResult.state === 'not_found' ? 404 : undefined,
      );
    }

    return {
      variants: detailResult.data.variantOptions.map((option) => ({
        id: option.id,
        label: option.label,
      })),
      defaultVariant: detailResult.data.variantOptions[0]?.id ?? 'normal',
      defaultPrice: detailResult.data.marketPrice ?? 0,
    };
  }

  async createPortfolioBuy(payload: PortfolioBuyRequestPayload) {
    return this.requestJsonOrThrow<PortfolioBuyResponsePayload>(`${this.baseUrl}/api/v1/portfolio/buys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async createInventoryEntry(payload: InventoryEntryCreateRequestPayload) {
    const body = {
      cardID: payload.cardID,
      slabContext: payload.slabContext,
      variantName: payload.variantName ?? null,
      condition: payload.condition,
      quantity: payload.quantity,
      sourceScanID: payload.sourceScanID,
      selectionSource: payload.selectionSource,
      selectedRank: payload.selectedRank ?? null,
      wasTopPrediction: payload.wasTopPrediction ?? null,
      addedAt: payload.addedAt,
      costBasisPerUnit: payload.costBasisPerUnit ?? null,
      // Every add landed in the default collection without this: the body is
      // built field by field, and both callers were already sending it.
      collectionID: payload.collectionID ?? null,
    };
    return this.requestJsonOrThrow<InventoryEntryCreateResponsePayload>(`${this.baseUrl}/api/v1/deck/entries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  async createInventoryEntriesBulk(entries: InventoryEntryCreateRequestPayload[]) {
    const body = {
      // Same field-by-field mapping as the single create, per entry.
      entries: entries.map((payload) => ({
        cardID: payload.cardID,
        slabContext: payload.slabContext,
        variantName: payload.variantName ?? null,
        condition: payload.condition,
        quantity: payload.quantity,
        sourceScanID: payload.sourceScanID,
        selectionSource: payload.selectionSource,
        selectedRank: payload.selectedRank ?? null,
        wasTopPrediction: payload.wasTopPrediction ?? null,
        addedAt: payload.addedAt,
        costBasisPerUnit: payload.costBasisPerUnit ?? null,
        collectionID: payload.collectionID ?? null,
      })),
    };
    return this.requestJsonOrThrow<InventoryEntryBulkCreateResponsePayload>(`${this.baseUrl}/api/v1/deck/entries/create-bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  async replacePortfolioEntry(payload: PortfolioEntryReplaceRequestPayload) {
    return this.requestJsonOrThrow<PortfolioEntryReplaceResponsePayload>(`${this.baseUrl}/api/v1/deck/entries/replace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async deletePortfolioEntry(payload: PortfolioEntryDeleteRequestPayload) {
    return this.requestJsonOrThrow<PortfolioEntryDeleteResponsePayload>(`${this.baseUrl}/api/v1/deck/entries/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async deletePortfolioEntriesBulk(payload: PortfolioEntryBulkDeleteRequestPayload) {
    return this.requestJsonOrThrow<PortfolioEntryBulkDeleteResponsePayload>(`${this.baseUrl}/api/v1/deck/entries/delete-bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async movePortfolioEntry(payload: MovePortfolioEntryRequestPayload) {
    return this.requestJsonOrThrow<MovePortfolioEntryResponsePayload>(`${this.baseUrl}/api/v1/deck/entries/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async deleteAccount() {
    return this.requestJsonOrThrow<AccountDeleteResponsePayload>(`${this.baseUrl}/api/v1/account/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  async exportDeckEntriesCsv(collectionId?: string | null): Promise<string> {
    // The response is text/csv, not JSON, so it's fetched via requestText and
    // returned verbatim as the raw CSV body. Owner-scoped server-side.
    const query = collectionId ? `?collectionId=${encodeURIComponent(collectionId)}` : '';
    return this.requestTextOrThrow(`${this.baseUrl}/api/v1/deck/entries/export${query}`, {
      method: 'GET',
      headers: {
        Accept: 'text/csv',
      },
    });
  }

  async setPortfolioEntryQuantity(payload: SetPortfolioEntryQuantityRequestPayload) {
    return this.requestJsonOrThrow<SetPortfolioEntryQuantityResponsePayload>(`${this.baseUrl}/api/v1/deck/entries/quantity`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async updateDeckEntryCostBasis(payload: UpdateDeckEntryCostBasisRequestPayload) {
    return this.requestJsonOrThrow<UpdateDeckEntryCostBasisResponsePayload>(`${this.baseUrl}/api/v1/deck/entries/cost-basis`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async createPortfolioSale(payload: PortfolioSaleRequestPayload) {
    return this.requestJsonOrThrow<PortfolioSaleResponsePayload>(`${this.baseUrl}/api/v1/portfolio/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  }

  async createPortfolioSalesBatch(payloads: PortfolioSaleRequestPayload[]) {
    const payload = await this.requestJsonOrThrow<{ results?: PortfolioSaleResponsePayload[] }>(
      `${this.baseUrl}/api/v1/portfolio/sales/batch`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sales: payloads }),
      },
    );
    return Array.isArray(payload.results) ? payload.results : [];
  }

  async createCardTransaction(payload: CreateCardTransactionPayload) {
    const record = await this.requestJsonOrThrow<CardTransactionRecord>(
      `${this.baseUrl}/api/v1/card-transactions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );
    return this.absolutizeCardTransaction(record);
  }

  async listCardTransactions() {
    const response = await this.requestJsonOrThrow<{ transactions?: CardTransactionRecord[] }>(
      `${this.baseUrl}/api/v1/card-transactions`,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      },
    );
    return (response.transactions ?? []).map((transaction) => this.absolutizeCardTransaction(transaction));
  }

  async loadTransactionInsights(): Promise<TransactionInsights> {
    const queryParams = new URLSearchParams({ timeZone: 'America/Los_Angeles' });
    const payload = await this.requestJsonOrThrow<TransactionInsights>(
      `${this.baseUrl}/api/v1/portfolio/transaction-insights?${queryParams.toString()}`,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      },
    );
    const dto = payload as Record<string, unknown> & TransactionInsights;
    const rawGrowth = Array.isArray(dto.topGrowth) ? (dto.topGrowth as Record<string, unknown>[]) : [];
    const topGrowth: InsightGrowthCard[] = rawGrowth.map((x) => ({
      cardId: String(x.cardId),
      name: String(x.name ?? ''),
      setName: (x.setName as string | null) ?? null,
      cardNumber: (x.cardNumber as string | null) ?? null,
      imageUrl: normalizeImageUrl((x.imageUrl as string | null) ?? null, this.baseUrl) || null,
      currencyCode: String(x.currencyCode ?? 'USD'),
      changeAmountCents: Number(x.changeAmountCents ?? 0),
      changePct: Number(x.changePct ?? 0),
    }));
    return {
      ...payload,
      biggestSale: payload.biggestSale ? this.absolutizeCardTransaction(payload.biggestSale) : null,
      topSalesThisMonth: (payload.topSalesThisMonth ?? []).map((sale) =>
        this.absolutizeCardTransaction(sale),
      ),
      totalPortfolioValueCents: Number(dto.totalPortfolioValueCents ?? 0),
      scannedCount: Number(dto.scannedCount ?? 0),
      wishlistedCount: Number(dto.wishlistedCount ?? 0),
      biggestPurchase: payload.biggestPurchase
        ? this.absolutizeCardTransaction(payload.biggestPurchase)
        : null,
      topGrowth,
    };
  }

  private absolutizeCardTransaction(record: CardTransactionRecord): CardTransactionRecord {
    const photoUrl = normalizeImageUrl(record.photoUrl, this.baseUrl);
    return {
      ...record,
      photoUrl: photoUrl || null,
      imageUrl: normalizeImageUrl(record.imageUrl, this.baseUrl) || null,
    };
  }

  async markSalePaid(saleID: string) {
    return this.requestJsonOrThrow<SaleLifecycleResponsePayload>(
      `${this.baseUrl}/api/v1/sales/${encodeURIComponent(saleID)}/mark-paid`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
  }

  async voidSale(saleID: string) {
    return this.requestJsonOrThrow<SaleLifecycleResponsePayload>(
      `${this.baseUrl}/api/v1/sales/${encodeURIComponent(saleID)}/void`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );
  }

  async getVendorWalletHandles() {
    return this.requestJsonOrThrow<VendorWalletHandles>(
      `${this.baseUrl}/api/v1/vendor/wallet-handles`,
    );
  }

  async updateVendorWalletHandles(payload: VendorWalletHandlesUpdate) {
    return this.requestJsonOrThrow<VendorWalletHandles>(
      `${this.baseUrl}/api/v1/vendor/wallet-handles`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );
  }

  async listExpansions(
    game: CardGame = DEFAULT_CARD_GAME,
    options: { includeHidden?: boolean } = {},
  ): Promise<ExpansionRecord[]> {
    const params = new URLSearchParams({ game });
    if (options.includeHidden) {
      params.set('includeHidden', '1');
    }
    const response = await this.requestJson<{ expansions: ExpansionRecord[] }>(
      `${this.baseUrl}/api/v1/expansions?${params.toString()}`,
    );
    // A failed read THROWS: an empty list looked like "No sets available".
    if (response.kind === 'error') {
      throw response.error;
    }
    if (response.kind !== 'success') {
      return [];
    }
    if (!Array.isArray(response.data?.expansions)) {
      return [];
    }
    // `era` / `isPromo` are additive: anything that is not a non-empty string /
    // literal true reads as "no era" / "not a promo".
    return response.data.expansions.map((expansion) => ({
      ...expansion,
      era: typeof expansion.era === 'string' && expansion.era.trim() ? expansion.era.trim() : null,
      isPromo: expansion.isPromo === true,
    }));
  }

  async getSetProgress(game: CardGame): Promise<SetProgress> {
    const params = new URLSearchParams({ game });
    const response = await this.requestJsonRead<{ game?: string; sets?: unknown }>(
      `${this.baseUrl}/api/v1/collection/set-progress?${params.toString()}`,
    );
    if (response.kind !== 'success' || !Array.isArray(response.data?.sets)) {
      return { game, sets: [] };
    }
    const sets = (response.data.sets as unknown[]).flatMap((raw) => {
      const entry = raw as { expansionId?: unknown; ownedCount?: unknown } | null;
      const expansionId = typeof entry?.expansionId === 'string' ? entry.expansionId : null;
      const ownedCount = typeof entry?.ownedCount === 'number' && Number.isFinite(entry.ownedCount)
        ? Math.max(0, Math.floor(entry.ownedCount))
        : 0;
      return expansionId && ownedCount > 0 ? [{ expansionId, ownedCount }] : [];
    });
    return { game: typeof response.data.game === 'string' ? response.data.game : game, sets };
  }

  async listCardsInExpansion(
    expansionId: string,
    query = '',
    limit = 50,
    // `set_id` is only unique WITHIN a game, so the lane has to travel with the
    // id — without it a One Piece set drills into an empty list.
    game: CardGame = DEFAULT_CARD_GAME,
  ): Promise<CatalogSearchResult[]> {
    // 1000 = the backend's ceiling; the set page loads a whole set in one call.
    const params = new URLSearchParams({ game, limit: String(Math.max(1, Math.min(limit, 1000))) });
    if (query.trim()) {
      params.set('q', query.trim());
    }
    const [searchResponse, inventoryResult] = await Promise.all([
      this.requestJson<SearchResultsDTO>(
        `${this.baseUrl}/api/v1/expansions/${encodeURIComponent(expansionId)}/cards?${params.toString()}`,
      ),
      this.loadInventoryEntries(),
    ]);
    // A failed read THROWS so the set page can offer Retry instead of an empty set.
    if (searchResponse.kind === 'error') {
      throw searchResponse.error;
    }
    if (searchResponse.kind !== 'success') {
      return [];
    }
    const inventoryEntries = inventoryResult.data ?? [];
    const rawResults = Array.isArray(searchResponse.data?.results) ? searchResponse.data.results : [];
    return rawResults.flatMap((result: CardCandidateDTO) => {
      const card = normalizeCardCandidate(result, this.baseUrl);
      if (!card) {
        return [];
      }
      return [{
        id: card.id,
        cardId: card.id,
        name: card.name,
        cardNumber: withCardNumberPrefix(card.number),
        setName: card.setName,
        subtitle: null,
        imageUrl: pickImageUrl([card.imageLargeURL, card.imageSmallURL], this.baseUrl),
        // The set endpoint sends `marketPrice` flat (no `pricing` block), so the
        // set page showed no prices; read either shape.
        marketPrice: card.pricing.market ?? (typeof result.marketPrice === 'number' ? result.marketPrice : null),
        currencyCode: card.pricing.currencyCode ?? 'USD',
        ownedQuantity: inventoryEntries
          .filter((entry: InventoryCardEntry) => entry.cardId === card.id)
          .reduce((sum: number, entry: InventoryCardEntry) => sum + entry.quantity, 0),
        isFavorite: card.isFavorite,
        rarityBucket: card.rarityBucket,
        game: card.game,
        catalogSource: card.catalogSource,
        canonicalCardId: card.canonicalCardId,
      }];
    });
  }

  async getEntitlements(options?: EntitlementsRequestOptions): Promise<ProEntitlements | null> {
    const response = await this.requestJson<unknown>(`${this.baseUrl}/api/v1/me/entitlements`, {
      headers: purchasesHeader(options),
    });
    return response.kind === 'success' ? parseProEntitlementsPayload(response.data) : null;
  }

  async refreshEntitlements(options?: EntitlementsRequestOptions): Promise<ProEntitlements | null> {
    const response = await this.requestJson<unknown>(`${this.baseUrl}/api/v1/me/entitlements/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...purchasesHeader(options) },
      body: '{}',
    });
    return response.kind === 'success' ? parseProEntitlementsPayload(response.data) : null;
  }

  async getAccessStatus(): Promise<AccessStatus> {
    const response = await this.requestJson<{
      accessOpen?: boolean | null;
      allowed?: boolean | null;
      isAdmin?: boolean | null;
      showMode?: {
        active?: boolean | null;
        until?: string | null;
        remainingSeconds?: number | null;
      } | null;
      handleClaimRequired?: boolean | null;
      watchDealRadarEnabled?: boolean | null;
    }>(`${this.baseUrl}/api/v1/access/status`);

    if (response.kind !== 'success' || !response.data) {
      // FAIL OPEN: a transport error / empty body must never lock a user out.
      // handleClaimRequired fails open the other way — false = no claim gate.
      return {
        accessOpen: true,
        allowed: true,
        isAdmin: false,
        showMode: { active: false, until: null, remainingSeconds: 0 },
        handleClaimRequired: false,
        // The radar fails open the SAME way the gate does: no answer → on.
        watchDealRadarEnabled: true,
      };
    }

    const data = response.data;
    return {
      accessOpen: normalizeBoolean(data.accessOpen) ?? false,
      allowed: normalizeBoolean(data.allowed) ?? false,
      isAdmin: normalizeBoolean(data.isAdmin) ?? false,
      showMode: {
        active: normalizeBoolean(data.showMode?.active) ?? false,
        until: normalizeString(data.showMode?.until),
        remainingSeconds: normalizeNumber(data.showMode?.remainingSeconds) ?? 0,
      },
      handleClaimRequired: normalizeBoolean(data.handleClaimRequired) ?? false,
      // FAIL OPEN: an older backend omits the field entirely, and that must read
      // as "radar on" — only an explicit `false` turns the feature off.
      watchDealRadarEnabled: normalizeBoolean(data.watchDealRadarEnabled) ?? true,
    };
  }

  async redeemInviteCode(code: string): Promise<AccessRedeemResult> {
    const response = await this.requestJson<{ redeemed?: boolean | null; allowed?: boolean | null }>(
      `${this.baseUrl}/api/v1/access/redeem`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      },
    );

    // A 400 means an invalid code — surface it as a non-throwing failure so the
    // BetweenShows screen can show "that code didn't work" without try/catch.
    if (response.kind !== 'success' || !response.data) {
      return { redeemed: false, allowed: false };
    }

    return {
      redeemed: normalizeBoolean(response.data.redeemed) ?? false,
      allowed: normalizeBoolean(response.data.allowed) ?? false,
    };
  }

  async joinAccessWaitlist(email: string): Promise<AccessWaitlistResult> {
    const response = await this.requestJson<{ ok?: boolean | null }>(
      `${this.baseUrl}/api/v1/access/waitlist`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      },
    );

    if (response.kind !== 'success' || !response.data) {
      return { ok: false };
    }

    return { ok: normalizeBoolean(response.data.ok) ?? false };
  }

  async setCardShowMode(active: boolean, hours?: number): Promise<CardShowModeResult> {
    const body: { active: boolean; hours?: number } = { active };
    if (typeof hours === 'number' && Number.isFinite(hours)) {
      body.hours = hours;
    }
    const response = await this.requestJsonOrThrow<{ active?: boolean | null; accessOpen?: boolean | null }>(
      `${this.baseUrl}/api/v1/ops/card-show-mode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );

    return { accessOpen: normalizeBoolean(response.accessOpen) ?? active };
  }

  async getAccessWhitelist(): Promise<AccessWhitelist> {
    const response = await this.requestJsonOrThrow<{ emails?: unknown }>(
      `${this.baseUrl}/api/v1/ops/access/whitelist`,
    );
    return { emails: Array.isArray(response.emails) ? response.emails.map((value) => String(value)) : [] };
  }

  async addAccessWhitelistEmail(email: string): Promise<AccessWhitelist> {
    const response = await this.requestJsonOrThrow<{ emails?: unknown }>(
      `${this.baseUrl}/api/v1/ops/access/whitelist`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, action: 'add' }),
      },
    );
    return { emails: Array.isArray(response.emails) ? response.emails.map((value) => String(value)) : [] };
  }

  async removeAccessWhitelistEmail(email: string): Promise<AccessWhitelist> {
    const response = await this.requestJsonOrThrow<{ emails?: unknown }>(
      `${this.baseUrl}/api/v1/ops/access/whitelist`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, action: 'remove' }),
      },
    );
    return { emails: Array.isArray(response.emails) ? response.emails.map((value) => String(value)) : [] };
  }

  private async loadPortfolioHistory(
    range: keyof PortfolioDashboard['ranges'],
    collectionID: string | null = null,
    signal?: AbortSignal,
  ) {
    const response = await this.requestPortfolioHistory(range, collectionID, signal);
    if (response.kind !== 'success') {
      return buildLoadResult('error', buildEmptyPortfolioHistory(), response.error.message);
    }

    const history = normalizePortfolioHistory(response.data);
    return buildLoadResult(history.points.length > 0 ? 'success' : 'empty', history);
  }

  private requestPortfolioHistory(
    range: keyof PortfolioDashboard['ranges'],
    collectionID: string | null,
    signal?: AbortSignal,
  ) {
    const queryParams = new URLSearchParams({
      range: mapRangeToBackend(range),
      timeZone: 'America/Los_Angeles',
    });
    const scopedCollectionID = collectionID?.trim();
    if (scopedCollectionID && scopedCollectionID !== ALL_COLLECTIONS_ID) {
      queryParams.set('collectionId', scopedCollectionID);
    }
    return this.requestJsonRead<PortfolioHistoryDTO>(
      `${this.baseUrl}/api/v1/portfolio/history?${queryParams.toString()}`,
      undefined,
      { timeoutMs: portfolioRangeRequestTimeoutMs, signal },
      'heavy',
    );
  }

  private async loadPortfolioLedger(
    range: '1Y' | '30D' | '90D' | 'ALL' | '1W' | 'YTD',
    signal?: AbortSignal,
  ) {
    const queryParams = new URLSearchParams({
      range,
      timeZone: 'America/Los_Angeles',
      limit: '50',
      offset: '0',
    });
    const response = await this.requestJsonRead<PortfolioLedgerDTO>(
      `${this.baseUrl}/api/v1/portfolio/ledger?${queryParams.toString()}`,
      undefined,
      { timeoutMs: portfolioRangeRequestTimeoutMs, signal },
      'heavy',
    );

    if (response.kind !== 'success') {
      return buildLoadResult('error', buildEmptyPortfolioLedger(), response.error.message);
    }

    const ledger = normalizePortfolioLedger(response.data);
    return buildLoadResult(
      ledger.transactions.length > 0 || (ledger.dailySeries?.length ?? 0) > 0 ? 'success' : 'empty',
      ledger,
    );
  }

  // Per-card "2026 Performance Tracker" table (Insights page). One batched heavy
  // read — routed through requestJsonRead so a backpressure 503 retries silently.
  // Defensive mapping tolerates missing fields (→ null / []).
  async getPortfolioPerformance(): Promise<PortfolioPerformance> {
    const response = await this.requestJsonRead<{
      itemCount?: number;
      currencyCode?: string;
      refreshedAt?: string;
      rows?: Array<Record<string, unknown>>;
    }>(`${this.baseUrl}/api/v1/portfolio/performance`);
    if (response.kind !== 'success' || !response.data) {
      // THROW on transport failure — never return an empty payload. The Insights
      // screen keeps its last-good rows on a rejected read; a fabricated
      // zero-row "success" here made a failed pull-to-refresh wipe the table
      // into the empty state. A truly empty portfolio still resolves normally
      // (success response with rows: []).
      throw new Error('portfolio performance read failed');
    }
    const raw = response.data;
    const num = (value: unknown): number | null =>
      typeof value === 'number' && Number.isFinite(value) ? value : null;
    const rows: PortfolioPerformanceRow[] = (raw.rows ?? []).map((r) => ({
      entryId: String(r.entryId ?? ''),
      cardId: String(r.cardId ?? ''),
      name: String(r.name ?? ''),
      cardNumber: String(r.number ?? r.cardNumber ?? ''),
      setName: String(r.setName ?? ''),
      imageUrl: r.imageUrl != null ? String(r.imageUrl) : null,
      smallImageUrl: r.smallImageUrl != null ? String(r.smallImageUrl) : null,
      quantity: num(r.quantity) ?? 0,
      kind: r.kind === 'graded' ? 'graded' : 'raw',
      grade: r.grade != null ? String(r.grade) : null,
      variantName: r.variantName != null ? String(r.variantName) : null,
      condition: r.condition != null ? String(r.condition) : null,
      currentPrice: num(r.currentPrice),
      priceStatus: normalizePriceWithheldStatus(r.priceStatus),
      currentValue: num(r.currentValue),
      costBasisTotal: num(r.costBasisTotal),
      jan1Price: num(r.jan1Price),
      yearStartValue: num(r.yearStartValue),
      ytdGainDollar: num(r.ytdGainDollar),
      ytdGainPercent: num(r.ytdGainPercent),
      todayGainDollar: num(r.todayGainDollar),
      todayGainPercent: num(r.todayGainPercent),
      monthGainDollar: num(r.monthGainDollar),
      monthGainPercent: num(r.monthGainPercent),
      isFavorite: r.isFavorite === true,
      sparkline: Array.isArray(r.sparkline)
        ? r.sparkline.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        : [],
      // The performance payload carries no `game` today; the id namespace is
      // authoritative either way, so the wire field only ever confirms it.
      game: normalizeCardGame(r.game) ?? gameForCardId(String(r.cardId ?? '')),
      ...normalizePrintingImageFields(r),
    }));
    return {
      itemCount: num(raw.itemCount) ?? rows.length,
      currencyCode: raw.currencyCode ?? 'USD',
      refreshedAt: raw.refreshedAt ?? '',
      rows,
    };
  }

  // Home "Top trends" rail. Routed through requestJsonRead so a backpressure
  // 503 retries silently. THROWS on transport failure (same contract as
  // getPortfolioPerformance) so the caller keeps its last-good rail instead of
  // rendering an empty one. Defensive mapping: games → [], sparkPoints → [],
  // numbers coerced via Number() and non-finite values dropped.
  async getTopMovers(windowDays?: number): Promise<TopMovers> {
    // The window is the DEPLOYMENT's setting (MARKET_MOVERS_WINDOW_DAYS);
    // only pass one when a caller explicitly wants to assert it.
    const query = windowDays != null ? `?window=${encodeURIComponent(String(windowDays))}` : '';
    const response = await this.requestJsonRead<{
      windowDays?: unknown;
      computedAt?: unknown;
      asOfDate?: unknown;
      games?: Array<{ game?: unknown; items?: Array<Record<string, unknown>> }>;
    }>(`${this.baseUrl}/api/v1/market/top-movers${query}`);
    if (response.kind !== 'success' || !response.data) {
      throw new Error('top movers read failed');
    }
    const raw = response.data;
    const num = (value: unknown): number => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const str = (value: unknown): string | null =>
      value != null && value !== '' ? String(value) : null;
    const games: TopMoversGame[] = (Array.isArray(raw.games) ? raw.games : []).map((group) => {
      const game = (str(group.game) ?? DEFAULT_CARD_GAME) as CardGame;
      const items: TopMoverItem[] = (Array.isArray(group.items) ? group.items : []).map((item) => ({
        cardId: String(item.cardId ?? ''),
        game: (str(item.game) as CardGame | null) ?? game,
        name: String(item.name ?? ''),
        number: str(item.number),
        setCode: str(item.setCode),
        setName: str(item.setName),
        language: str(item.language),
        imageUrl: str(item.imageUrl),
        priceNow: num(item.priceNow),
        priceThen: num(item.priceThen),
        changePercent: num(item.changePercent),
        currencyCode: str(item.currencyCode) ?? 'USD',
        sparkPoints: Array.isArray(item.sparkPoints)
          ? item.sparkPoints.map(Number).filter((v) => Number.isFinite(v))
          : [],
      }));
      return { game, items };
    });
    return {
      windowDays: num(raw.windowDays) || windowDays || 30,
      computedAt: str(raw.computedAt) ?? '',
      asOfDate: str(raw.asOfDate),
      games,
    };
  }

  async getForYouCards(params?: ForYouParams): Promise<ForYouPayload> {
    const query = normalizeForYouParams(params);
    const search = new URLSearchParams({ mode: query.mode, limit: String(query.limit) });
    if (query.cursor) {
      search.set('cursor', query.cursor);
    }
    const response = await this.requestJsonRead<unknown>(`${this.baseUrl}/api/v1/me/for-you?${search.toString()}`);
    // Server flag off answers 404 {"error": "disabled"}: the client falls back.
    if (response.kind === 'not_found' || (response.kind === 'error' && response.error.status === 404)) {
      return disabledForYouPayload(query.mode);
    }
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('for you read failed');
    }
    return parseForYouPayload(response.data, query.mode);
  }

  async dismissForYouCard(cardId: string): Promise<void> {
    await this.requestJsonOrThrow<unknown>(`${this.baseUrl}/api/v1/me/for-you/dismiss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId }),
    });
  }

  // Trending cards list; same read path and throw-on-failure as getTopMovers.
  async getTrendingCards(params?: TrendingCardsParams): Promise<TrendingCardsPayload> {
    const query = normalizeTrendingCardsParams(params);
    const search = new URLSearchParams({
      direction: query.direction,
      window: query.window,
      game: query.game,
      limit: String(query.limit),
    });
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/market/trending?${search.toString()}`,
    );
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('trending cards read failed');
    }
    return parseTrendingCardsPayload(response.data, query);
  }

  async getMarketAnalytics(query: MarketAnalyticsQuery): Promise<MarketAnalytics> {
    const params = new URLSearchParams({ game: query.game, window: query.window });
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/market/analytics?${params.toString()}`,
    );
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('market analytics read failed');
    }
    return parseMarketAnalyticsPayload(response.data, query);
  }

  async getMarketHeatmapSet(query: MarketHeatmapSetQuery): Promise<MarketHeatmapSet | null> {
    const params = new URLSearchParams({ game: query.game, setId: query.setId, window: query.window });
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/market/heatmap/set?${params.toString()}`,
      undefined,
      { allowNotFound: true },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('market heatmap set read failed');
    }
    return parseMarketHeatmapSetPayload(response.data, query);
  }

  async getMarketSetCards(query: MarketSetCardsQuery): Promise<MarketSetCards | null> {
    const params = new URLSearchParams({ window: query.window });
    if (query.game) {
      params.set('game', query.game);
    }
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/market/sets/${encodeURIComponent(query.setId)}/cards?${params.toString()}`,
      undefined,
      { allowNotFound: true },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('market set cards read failed');
    }
    return parseMarketSetCardsPayload(response.data, query);
  }

  async getMarketSetPerformance(query: MarketSetPerformanceQuery): Promise<MarketSetPerformance | null> {
    const params = new URLSearchParams({ window: query.window });
    if (query.game) {
      params.set('game', query.game);
    }
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/market/sets/${encodeURIComponent(query.setId)}/performance?${params.toString()}`,
      undefined,
      { allowNotFound: true },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('market set performance read failed');
    }
    return parseMarketSetPerformancePayload(response.data, query);
  }

  async searchMarketSets(query: MarketSetSearchQuery): Promise<MarketSetSearchResult> {
    const text = query.query.trim();
    if (text.length < 2) {
      return { window: query.window, sets: [] };
    }
    const params = new URLSearchParams({ q: text, window: query.window, game: query.game });
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/market/sets/search?${params.toString()}`,
      undefined,
      { allowNotFound: true },
    );
    // An older server without the route: no sets.
    if (response.kind === 'not_found') {
      return { window: query.window, sets: [] };
    }
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('market set search failed');
    }
    return parseMarketSetSearchPayload(response.data, query);
  }

  async getCardPricePosition(query: CardPricePositionQuery): Promise<CardPricePosition | null> {
    const params = new URLSearchParams();
    for (const key of ['variant', 'condition', 'grader', 'grade'] as const) {
      const value = query[key];
      if (value) {
        params.set(key, value);
      }
    }
    const search = params.toString();
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/cards/${encodeURIComponent(query.cardId)}/price-position${search ? `?${search}` : ''}`,
      undefined,
      { allowNotFound: true },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success') {
      throw new Error('card price position read failed');
    }
    // 204 = not enough trustworthy history: an empty body.
    return parseCardPricePositionPayload(response.data);
  }

  async getCardGradingAnalysis(query: CardGradingAnalysisQuery): Promise<CardGradingAnalysis | null> {
    const params = new URLSearchParams();
    if (query.variant) {
      params.set('variant', query.variant);
    }
    params.set('grader', query.grader);
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/cards/${encodeURIComponent(query.cardId)}/grading-analysis?${params.toString()}`,
      undefined,
      // The summary is written by a model on a cache miss: allow it time.
      { allowNotFound: true, timeoutMs: 30000 },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success') {
      throw response.error;
    }
    // 204 = not enough PSA sales: an empty body.
    return parseCardGradingAnalysisPayload(response.data);
  }

  async getCardGradingPlan(query: CardGradingPlanQuery): Promise<CardGradingPlan | null> {
    const params = new URLSearchParams();
    if (query.variant) {
      params.set('variant', query.variant);
    }
    if (query.prefer) {
      params.set('prefer', query.prefer);
    }
    const search = params.toString();
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/cards/${encodeURIComponent(query.cardId)}/grading-plan${search ? `?${search}` : ''}`,
      undefined,
      // The reason is written by a model on a cache miss.
      { allowNotFound: true, timeoutMs: 30000 },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success') {
      throw response.error;
    }
    return parseCardGradingPlanPayload(response.data);
  }

  async getCollectionGradingPlan(query: CollectionGradingPlanQuery = {}): Promise<CollectionGradingPlan | null> {
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/collection/grading-plan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query.prefer ? { prefer: query.prefer } : {}),
      },
      // Older path (the app now runs the plan as a job); up to 1,000 cards and one model call.
      { allowNotFound: true, timeoutMs: 60000 },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success') {
      throw response.error;
    }
    return parseCollectionGradingPlanPayload(response.data);
  }

  async startCollectionGradingPlanJob(query: CollectionGradingPlanQuery = {}): Promise<CollectionGradingPlanJob | null> {
    // Start is idempotent (the server rejoins a running job), so a busy 503 is retried.
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/collection/grading-plan/jobs`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query.prefer ? { prefer: query.prefer } : {}),
      },
      { allowNotFound: true, timeoutMs: 20000 },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success') {
      throw response.error;
    }
    if (response.data == null) {
      return { jobId: '', status: 'done', checked: 0, total: 0, plan: null };
    }
    return requireGradingPlanJob(response.data);
  }

  async getCollectionGradingPlanJob(jobId: string): Promise<CollectionGradingPlanJob | null> {
    const response = await this.requestJson<unknown>(
      `${this.baseUrl}/api/v1/collection/grading-plan/jobs/${encodeURIComponent(jobId)}`,
      { method: 'GET' },
      { allowNotFound: true, timeoutMs: 15000 },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success') {
      throw response.error;
    }
    return requireGradingPlanJob(response.data);
  }

  async getGradingCandidates(query: GradingCandidatesQuery = {}): Promise<GradingCandidates | null> {
    const params = new URLSearchParams();
    if (query.limit != null) {
      params.set('limit', String(query.limit));
    }
    if (query.offset != null) {
      params.set('offset', String(query.offset));
    }
    const search = params.toString();
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/collection/grading-candidates${search ? `?${search}` : ''}`,
      undefined,
      { allowNotFound: true },
    );
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success') {
      throw response.error;
    }
    const parsed = parseGradingCandidatesPayload(response.data);
    if (!parsed) {
      throw new SpotlightRepositoryRequestError('The grading candidates response was unusable.', 'invalid_response');
    }
    return parsed;
  }

  async answerGradingCheck(request: GradingCheckAnswerRequest): Promise<GradingCheckAnswerResponse> {
    // Answering again replaces the old answer, so a busy 503 is safely retried.
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/cards/${encodeURIComponent(request.cardId)}/grading-answer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variant: request.variant ?? null, selfCondition: request.selfCondition ?? null }),
      },
    );
    if (response.kind !== 'success') {
      throw response.error;
    }
    const parsed = parseGradingCheckAnswerPayload(response.data);
    if (!parsed) {
      throw new SpotlightRepositoryRequestError('The grading answer response was unusable.', 'invalid_response');
    }
    return parsed;
  }

  async dismissGradingCandidate(ref: GradingCandidateRef): Promise<void> {
    // 204: no body. Dismissing twice is harmless, so a busy 503 is retried.
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}/api/v1/collection/grading-candidates/dismiss`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId: ref.cardId, variant: ref.variant ?? null }),
      },
    );
    if (response.kind !== 'success') {
      throw response.error;
    }
  }

  // Meta feed reads. `allowNotFound` turns the flag-off 404 into a `null`
  // (block hidden); anything else throws so the caller keeps its last-good
  // payload, same as getTopMovers. `unauthorizedAsDisabled` does the same for
  // a 401 on the authed reads (signed out → nothing to show).
  private async requestMetaFeedRead(
    path: string,
    params: Record<string, string | number | null | undefined>,
    options?: { unauthorizedAsDisabled?: boolean },
  ) {
    const search = Object.entries(params)
      .filter((entry): entry is [string, string | number] => entry[1] != null && entry[1] !== '')
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join('&');
    const response = await this.requestJsonRead<unknown>(
      `${this.baseUrl}${path}${search ? `?${search}` : ''}`,
      undefined,
      { allowNotFound: true },
    );
    if (response.kind === 'not_found') {
      return { disabled: true as const };
    }
    if (options?.unauthorizedAsDisabled && response.kind === 'error' && response.error.status === 401) {
      return { disabled: true as const };
    }
    if (response.kind !== 'success' || response.data == null) {
      throw new Error(`meta feed read failed: ${path}`);
    }
    return { disabled: false as const, data: response.data };
  }

  async fetchMetaPulse(query?: MetaPulseQuery): Promise<MetaPulse | null> {
    const result = await this.requestMetaFeedRead('/api/v1/market/meta', {
      game: query?.game,
      window: query?.windowDays,
      lane: query?.lane,
      kind: query?.kind,
    });
    return result.disabled ? null : parseMetaPulsePayload(result.data, query);
  }

  async fetchTrendingSearches(game?: CardGame | null): Promise<TrendingSearch[]> {
    try {
      const result = await this.requestMetaFeedRead('/api/v1/search/trending', { game: game ?? undefined, limit: 8 });
      if (result.disabled) {
        return [];
      }
      const raw = (result.data as { searches?: unknown }).searches;
      return Array.isArray(raw)
        ? raw.flatMap((item) => {
            const record = (item ?? {}) as { query?: unknown; count?: unknown };
            return typeof record.query === 'string' && record.query.trim()
              ? [{ query: record.query, count: typeof record.count === 'number' ? record.count : 0 }]
              : [];
          })
        : [];
    } catch {
      return [];
    }
  }

  async logSearchEvent(query: string, game?: CardGame | null): Promise<void> {
    try {
      await this.requestJsonOrThrow(`${this.baseUrl}/api/v1/search/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, game: game ?? null }),
      });
    } catch {
      // Best effort: trending is a nicety, never an error the user sees.
    }
  }

  async fetchHotCards(query?: HotCardsQuery): Promise<HotCards | null> {
    const result = await this.requestMetaFeedRead('/api/v1/market/hot', { game: query?.game });
    return result.disabled ? null : parseHotCardsPayload(result.data);
  }

  async fetchSetSpotlight(query?: SetSpotlightQuery): Promise<SetSpotlight | null> {
    const path = query?.setId
      ? `/api/v1/market/sets/${encodeURIComponent(query.setId)}/spotlight`
      : '/api/v1/market/set-spotlight';
    const result = await this.requestMetaFeedRead(path, {});
    return result.disabled ? null : parseSetSpotlightPayload(result.data);
  }

  async ensureNewsThread(newsId: string): Promise<string | null> {
    try {
      const response = await this.requestJsonOrThrow<{ postId?: unknown }>(
        `${this.baseUrl}/api/v1/feed/news/thread`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newsId }),
        },
      );
      return typeof response.postId === 'string' ? response.postId : null;
    } catch {
      return null;
    }
  }

  async fetchNewsFeed(query?: NewsFeedQuery): Promise<NewsFeed | null> {
    const result = await this.requestMetaFeedRead('/api/v1/feed/news', {
      game: query?.game,
      kind: query?.kind,
      setId: query?.setId,
      cardId: query?.cardId,
      limit: query?.limit,
      cursor: query?.cursor,
    });
    return result.disabled ? null : parseNewsFeedPayload(result.data);
  }

  async fetchSimilarCards(cardId: string): Promise<SimilarCards | null> {
    const result = await this.requestMetaFeedRead(`/api/v1/cards/${encodeURIComponent(cardId)}/similar`, {});
    return result.disabled ? null : parseSimilarCardsPayload(result.data, cardId);
  }

  async searchMetaTrends(query: MetaTrendSearchQuery): Promise<MetaTrendSearch | null> {
    const result = await this.requestMetaFeedRead(
      '/api/v1/market/meta/search',
      { game: query.game, window: query.windowDays, q: query.query },
    );
    return result.disabled ? null : parseMetaTrendSearchPayload(result.data, query);
  }

  async fetchMetaGroupDetail(query: MetaGroupDetailQuery): Promise<MetaGroupDetail | null> {
    const result = await this.requestMetaFeedRead(
      `/api/v1/market/meta/groups/${encodeURIComponent(query.groupKey)}`,
      { game: query.game, window: query.windowDays, lane: query.lane },
    );
    return result.disabled ? null : parseMetaGroupDetailPayload(result.data, query);
  }

  async fetchMetaExposure(query?: MetaExposureQuery): Promise<MetaExposure | null> {
    const result = await this.requestMetaFeedRead(
      '/api/v1/market/meta/me',
      { game: query?.game, window: query?.windowDays },
      { unauthorizedAsDisabled: true },
    );
    return result.disabled ? null : parseMetaExposurePayload(result.data, query);
  }

  async fetchCalendar(query?: CalendarQuery): Promise<CalendarFeed | null> {
    const result = await this.requestMetaFeedRead('/api/v1/market/calendar', {
      game: query?.game,
      limit: query?.limit,
    });
    return result.disabled ? null : parseCalendarPayload(result.data);
  }

  async fetchSpotlightEvents(): Promise<SpotlightEventsFeed | null> {
    const result = await this.requestMetaFeedRead('/api/v1/events', {});
    return result.disabled ? null : parseSpotlightEventsPayload(result.data, this.baseUrl);
  }

  async fetchSpotlightEventMap(url: string): Promise<SpotlightEventMap | null> {
    const response = await this.requestJsonRead<unknown>(url, undefined, { allowNotFound: true });
    if (response.kind === 'not_found') {
      return null;
    }
    if (response.kind !== 'success' || response.data == null) {
      throw new Error('event map read failed');
    }
    return parseSpotlightEventMap(response.data, this.baseUrl);
  }

  /**
   * Fetches the Insights aggregates from the backend. The featured sales
   * (`bestReturnOfAllTime`, `topSellersThisMonth`) arrive in the raw
   * ledger-transaction shape and must be passed through `buildRecentSales`
   * so the Insights screen sees the same `RecentSaleRecord` fields it does
   * for `recentSales`. Returns null on transport failure so the dashboard
   * fetch as a whole can stay resilient.
   */
  private async loadPortfolioInsights(): Promise<PortfolioInsights | null> {
    try {
      const response = await this.requestJson<
        Omit<PortfolioInsights, 'bestReturnOfAllTime' | 'topSellersThisMonth'> & {
          bestReturnOfAllTime?: PortfolioLedgerDTO['transactions'][number] | null;
          topSellersThisMonth?: PortfolioLedgerDTO['transactions'] | null;
        }
      >(`${this.baseUrl}/api/v1/portfolio/insights`);
      if (response.kind !== 'success' || !response.data) {
        return null;
      }
      const raw = response.data;
      const topSellers = buildRecentSales(raw.topSellersThisMonth ?? [], this.baseUrl);
      const bestReturn = raw.bestReturnOfAllTime
        ? (buildRecentSales([raw.bestReturnOfAllTime], this.baseUrl)[0] ?? null)
        : null;
      return {
        ...raw,
        bestReturnOfAllTime: bestReturn,
        topSellersThisMonth: topSellers,
      };
    } catch (_error) {
      return null;
    }
  }

  // A heavy read can get a fast 503 ("ServerBusy") when the backend sheds load
  // under a concurrency spike (read backpressure). The shed is momentary and the
  // 503 is marked retryable, so re-attempt silently with backoff — a spike stays
  // invisible to the user instead of surfacing "couldn't refresh". Reads are
  // idempotent so retrying is safe; only the heavy GET reads route through this.
  //
  // `heavy` (portfolio dashboard/history/ledger only): ONE retry after
  // Retry-After or ~1.5s, then the 503 is returned so the screen can say
  // "busy" instead of waiting ~15s. Every other caller keeps the 3-retry chain.
  private async requestJsonRead<T>(
    url: string,
    init?: RequestInit,
    options?: JsonRequestOptions,
    policy: 'backpressure' | 'heavy' = 'backpressure',
  ): Promise<JsonRequestResult<T>> {
    if (policy === 'heavy') {
      const first = await this.requestJson<T>(url, init, options);
      if (first.kind !== 'error' || first.error.status !== 503 || options?.signal?.aborted) {
        return first;
      }
      await waitUnlessAborted(heavyReadRetryDelayMs(first.error.retryAfterMs), options?.signal);
      if (options?.signal?.aborted) {
        return first;
      }
      return this.requestJson<T>(url, init, options);
    }
    const backoffsMs = [400, 900, 1800];
    let result = await this.requestJson<T>(url, init, options);
    let attempt = 0;
    while (
      result.kind === 'error' &&
      result.error.status === 503 &&
      attempt < backoffsMs.length
    ) {
      await new Promise((resolve) => setTimeout(resolve, backoffsMs[attempt]));
      attempt += 1;
      result = await this.requestJson<T>(url, init, options);
    }
    return result;
  }

  private async requestJson<T>(
    url: string,
    init?: RequestInit,
    options?: JsonRequestOptions,
  ): Promise<JsonRequestResult<T>> {
    const candidateUrls = this.expandRequestCandidateUrls(url, options?.candidateStrategy);
    let lastNetworkError: SpotlightRepositoryRequestError | null = null;
    let lastRequestMeta: JsonRequestMeta | null = null;
    const requestInit = await this.requestInitWithAuth(init);

    for (const [index, candidateUrl] of candidateUrls.entries()) {
      const attemptCount = index + 1;
      let response: Response;
      const attemptStartedAt = Date.now();
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeoutId = controller
        ? setTimeout(() => {
          controller.abort();
        }, options?.timeoutMs ?? defaultHttpRequestTimeoutMs)
        : null;
      const externalSignal = options?.signal;
      const onExternalAbort = () => controller?.abort();
      if (externalSignal?.aborted) {
        controller?.abort();
      } else {
        externalSignal?.addEventListener?.('abort', onExternalAbort);
      }

      // The timeout spans headers AND body: it is cleared only once the attempt is done.
      try {
        try {
          response = await fetch(
            candidateUrl,
            controller ? { ...requestInit, signal: controller.signal } : requestInit,
          );
        } catch (error) {
          const elapsedMs = Date.now() - attemptStartedAt;
          lastRequestMeta = {
            attemptCount,
            requestUrl: candidateUrl,
          };
          lastNetworkError = new SpotlightRepositoryRequestError(
            isAbortError(error)
              ? 'Request timed out while contacting the Spotlight backend.'
              : errorMessageFromUnknown(error, 'Could not reach the Spotlight backend.'),
            'request_failed',
          );
          lastNetworkError.failure = isAbortError(error) ? 'timeout' : 'network';
          if (externalSignal?.aborted) {
            // Caller-initiated abort, not a timeout; the caller decides what it means.
            break;
          }
          if (options?.logTransport) {
            this.logRequestTransport(options.requestLabel ?? 'request', {
              attempt: attemptCount,
              elapsedMs,
              error: lastNetworkError.message,
              outcome: isAbortError(error) ? 'timeout' : 'network_error',
              strategy: options.candidateStrategy ?? 'all_candidates',
              url: candidateUrl,
            });
          }
          continue;
        }

        this.promoteSuccessfulBaseUrl(candidateUrl);
        const elapsedMs = Date.now() - attemptStartedAt;
        const requestMeta: JsonRequestMeta = {
          attemptCount,
          requestUrl: candidateUrl,
        };
        lastRequestMeta = requestMeta;

        if (options?.logTransport) {
          this.logRequestTransport(options.requestLabel ?? 'request', {
            attempt: attemptCount,
            elapsedMs,
            outcome: response.ok ? 'success' : 'http_error',
            status: response.status,
            strategy: options.candidateStrategy ?? 'all_candidates',
            url: candidateUrl,
          });
        }

        if (options?.allowNotFound && response.status === 404) {
          return {
            kind: 'not_found',
            error: new SpotlightRepositoryRequestError('Requested resource was not found.', 'not_found', 404),
            meta: requestMeta,
          };
        }

        if (!response.ok) {
          const detail = await safeResponseErrorDetail(response, controller?.signal);
          const httpError = new SpotlightRepositoryRequestError(
            detail.message || `Request failed with status ${response.status}`,
            'request_failed',
            response.status,
            detail.errorType,
          );
          httpError.failure = 'http';
          httpError.retryAfterMs = parseRetryAfterMs(response.headers?.get?.('Retry-After'));
          if (detail.code) {
            httpError.code = detail.code;
          }
          if (detail.paywall) {
            httpError.paywall = true;
          }
          return {
            kind: 'error',
            error: httpError,
            meta: requestMeta,
          };
        }

        let text = '';
        try {
          text = await readResponseText(response, controller?.signal);
        } catch (error) {
          // Other body-read failures keep their old "empty body" meaning.
          if (!isAbortError(error)) {
            text = '';
          } else {
            // A body that stalls mid-download times out exactly like the headers would.
            lastNetworkError = new SpotlightRepositoryRequestError(
              'Request timed out while contacting the Spotlight backend.',
              'request_failed',
            );
            lastNetworkError.failure = 'timeout';
            if (externalSignal?.aborted) {
              break;
            }
            if (options?.logTransport) {
              this.logRequestTransport(options.requestLabel ?? 'request', {
                attempt: attemptCount,
                elapsedMs: Date.now() - attemptStartedAt,
                error: lastNetworkError.message,
                outcome: 'timeout',
                strategy: options.candidateStrategy ?? 'all_candidates',
                url: candidateUrl,
              });
            }
            continue;
          }
        }
        if (!text.trim()) {
          return {
            kind: 'success',
            data: null,
            meta: requestMeta,
          };
        }

        try {
          return {
            kind: 'success',
            data: JSON.parse(text) as T,
            meta: requestMeta,
          };
        } catch {
          const invalidError = new SpotlightRepositoryRequestError(
            'Received invalid JSON from the Spotlight backend.',
            'invalid_response',
            response.status,
          );
          invalidError.failure = 'invalid_response';
          return {
            kind: 'error',
            error: invalidError,
            meta: requestMeta,
          };
        }
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
        externalSignal?.removeEventListener?.('abort', onExternalAbort);
      }
    }

    return {
      kind: 'error',
      error: lastNetworkError ?? new SpotlightRepositoryRequestError(
        'Could not reach the Spotlight backend.',
        'request_failed',
      ),
      meta: lastRequestMeta,
    };
  }

  private expandRequestCandidateUrls(
    url: string,
    strategy: JsonRequestCandidateStrategy = 'all_candidates',
  ) {
    if (strategy === 'single_active') {
      return [url];
    }

    const activeBaseUrl = this.activeBaseUrl;
    const orderedBaseUrls = [
      activeBaseUrl,
      ...this.baseUrls.filter((candidate) => candidate !== activeBaseUrl),
    ];

    if (!url.startsWith(activeBaseUrl)) {
      return [url];
    }

    return orderedBaseUrls.map((candidateBaseUrl) => {
      return `${candidateBaseUrl}${url.slice(activeBaseUrl.length)}`;
    });
  }

  private promoteSuccessfulBaseUrl(url: string) {
    const matchedBaseUrl = this.baseUrls.find((candidate) => url.startsWith(candidate));
    if (!matchedBaseUrl || matchedBaseUrl === this.activeBaseUrl) {
      return;
    }

    this.activeBaseUrl = matchedBaseUrl;
  }

  private async requestJsonOrThrow<T>(url: string, init?: RequestInit, options?: JsonRequestOptions) {
    const result = await this.requestJson<T>(url, init, options);
    if (result.kind !== 'success') {
      throw result.error;
    }

    if (result.data === null) {
      throw new SpotlightRepositoryRequestError(
        'Received an empty response from the Spotlight backend.',
        'invalid_response',
      );
    }

    return result.data;
  }

  // Text variant of requestJson: authenticates and fetches the same way (auth
  // header, per-attempt timeout/abort, base-url candidate failover) but returns
  // the raw response body as text instead of parsing JSON. Used for endpoints
  // that serve text/csv. Throws SpotlightRepositoryRequestError on transport or
  // HTTP failure, matching requestJsonOrThrow's error surface.
  private async requestTextOrThrow(
    url: string,
    init?: RequestInit,
    options?: Pick<JsonRequestOptions, 'candidateStrategy' | 'timeoutMs'>,
  ): Promise<string> {
    // A heavy read (e.g. CSV export) can get a fast 503 "ServerBusy" when the
    // backend sheds load under concurrency. That's retryable, so re-attempt
    // silently with backoff — matching requestJsonRead and the backend's
    // "client retries silently" design — instead of surfacing the raw 503.
    const serverBusyBackoffsMs = [600, 1200, 2400];
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.requestTextOnce(url, init, options);
      } catch (error) {
        const isServerBusy =
          error instanceof SpotlightRepositoryRequestError && error.status === 503;
        if (!isServerBusy || attempt >= serverBusyBackoffsMs.length) {
          throw error;
        }
        const jitterMs = Math.floor(Math.random() * 200);
        await new Promise((resolve) =>
          setTimeout(resolve, serverBusyBackoffsMs[attempt] + jitterMs),
        );
      }
    }
  }

  private async requestTextOnce(
    url: string,
    init?: RequestInit,
    options?: Pick<JsonRequestOptions, 'candidateStrategy' | 'timeoutMs'>,
  ): Promise<string> {
    const candidateUrls = this.expandRequestCandidateUrls(url, options?.candidateStrategy);
    const requestInit = await this.requestInitWithAuth(init);
    let lastNetworkError: SpotlightRepositoryRequestError | null = null;

    for (const candidateUrl of candidateUrls) {
      let response: Response;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeoutId = controller
        ? setTimeout(() => {
          controller.abort();
        }, options?.timeoutMs ?? defaultHttpRequestTimeoutMs)
        : null;

      // Timer stays armed through the body read; cleared once the attempt ends.
      try {
        try {
          response = await fetch(
            candidateUrl,
            controller ? { ...requestInit, signal: controller.signal } : requestInit,
          );
        } catch (error) {
          lastNetworkError = new SpotlightRepositoryRequestError(
            isAbortError(error)
              ? 'Request timed out while contacting the Spotlight backend.'
              : errorMessageFromUnknown(error, 'Could not reach the Spotlight backend.'),
            'request_failed',
          );
          continue;
        }

        this.promoteSuccessfulBaseUrl(candidateUrl);

        if (!response.ok) {
          const detail = await safeResponseErrorDetail(response, controller?.signal);
          throw new SpotlightRepositoryRequestError(
            detail.message || `Request failed with status ${response.status}`,
            'request_failed',
            response.status,
            detail.errorType,
          );
        }

        try {
          return await readResponseText(response, controller?.signal);
        } catch (error) {
          if (!isAbortError(error)) {
            throw error;
          }
          lastNetworkError = new SpotlightRepositoryRequestError(
            'Request timed out while contacting the Spotlight backend.',
            'request_failed',
          );
          continue;
        }
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
      }
    }

    throw lastNetworkError ?? new SpotlightRepositoryRequestError(
      'Could not reach the Spotlight backend.',
      'request_failed',
    );
  }

  private async uploadScanArtifactsForMatch(
    payload: ScannerCapturePayload,
    scanID: string | null,
    options?: { queued?: boolean },
  ): Promise<ScannerArtifactUploadResult | null> {
    const uploadPayload = scanID ? createScanArtifactUploadPayload(payload, scanID) : null;
    if (!uploadPayload) {
      /*
        REPORT the skip instead of returning a silent null.

        This branch cost three days of blind training data. Build 9 shipped with
        no artifact uploads AT ALL — 103 scans, zero uploaded, zero failed — and
        nothing anywhere said so, because a null return means the screen's
        `onArtifactUploadComplete` handler bails on `if (!artifactUpload)` before
        it captures anything. An upload that never runs looked exactly like an
        upload that was never wanted.

        Reported through the EXISTING `scan_artifact_upload_failed` event rather
        than a new one: the outcome genuinely is "no artifact was stored", the
        event already carries `error_kind` to say why, and it fires only when
        something is wrong — so a healthy build adds no volume at all. A new
        event name would have been taxonomy for a case that should never happen.

        A fixture scan is the ONE legitimate skip — it has no real capture and
        never had one — so it stays silent.
      */
      if (payload.captureSource === 'smoke_fixture') {
        return null;
      }
      return {
        status: 'failed',
        errorKind: scanID ? 'normalized_image_missing' : 'scan_id_missing',
        reason: 'artifact_payload_unavailable',
      };
    }

    if (options?.queued === false) {
      return this.runScanArtifactUploadAttempts(uploadPayload, payload.readFileAsBase64, false);
    }
    return this.enqueueArtifactUpload(() => (
      this.runScanArtifactUploadAttempts(uploadPayload, payload.readFileAsBase64, true)
    ));
  }

  /*
    Retry with backoff; idempotent (backend upserts by scanID). The first two
    attempts send BOTH images (scanner rule: keep source_capture +
    normalized_target); the last two fall back to NORMALIZED-ONLY (the
    training-critical image, ~half the body) so something lands on a weak
    uplink. A queued upload that yields to a scan match does not spend an
    attempt. In-memory only: app-backgrounded loss is still the known gap.
  */
  private async runScanArtifactUploadAttempts(
    uploadPayload: Record<string, unknown>,
    readFileAsBase64: ScannerCapturePayload['readFileAsBase64'],
    yieldToMatches: boolean,
  ): Promise<ScannerArtifactUploadResult> {
    const normalizedOnlyPayload = { ...uploadPayload, sourceImage: null };
    const attemptPayloads = [uploadPayload, uploadPayload, normalizedOnlyPayload, normalizedOnlyPayload];
    const retryBackoffsMs = [1500, 4000, 10000];
    const maxPreemptions = 6;
    let preemptions = 0;
    let result: ScannerArtifactUploadResult = { status: 'failed', errorKind: 'request_failed' };

    for (let attempt = 0; attempt < attemptPayloads.length;) {
      while (yieldToMatches && this.inFlightMatchCount > 0) {
        await this.waitForMatchIdle();
      }
      // Past the preemption cap the upload stops yielding so it can finish.
      const controller = yieldToMatches && preemptions < maxPreemptions && typeof AbortController === 'function'
        ? new AbortController()
        : null;
      if (controller) {
        this.activeArtifactAbort = controller;
      }
      try {
        result = await this.postScanArtifacts(attemptPayloads[attempt], readFileAsBase64, controller?.signal);
      } finally {
        if (controller && this.activeArtifactAbort === controller) {
          this.activeArtifactAbort = null;
        }
      }
      if (result.status !== 'failed') {
        return result;
      }
      if (controller?.signal.aborted) {
        preemptions += 1;
        continue;
      }
      attempt += 1;
      if (attempt < attemptPayloads.length) {
        const jitterMs = Math.floor(Math.random() * 500);
        await new Promise((resolve) => setTimeout(resolve, retryBackoffsMs[attempt - 1] + jitterMs));
      }
    }
    return result;
  }

  private async postScanArtifacts(
    uploadPayload: Record<string, unknown>,
    readFileAsBase64?: ScannerCapturePayload['readFileAsBase64'],
    signal?: AbortSignal,
  ): Promise<ScannerArtifactUploadResult> {
    const startedAt = Date.now();
    const url = `${this.baseUrl}/api/v1/scan-artifacts`;
    const requestOptions: JsonRequestOptions = {
      candidateStrategy: 'single_active',
      logTransport: true,
      requestLabel: 'api/v1/scan-artifacts',
      signal,
      timeoutMs: scanArtifactUploadTimeoutMs,
    };
    const normalizedImage = (uploadPayload.normalizedImage ?? null) as ScannerImagePayload | null;
    const sourceImage = (uploadPayload.sourceImage ?? null) as ScannerImagePayload | null;

    const runUploadRequest = async (): Promise<JsonRequestResult<ScanArtifactUploadResponseDTO>> => {
      const normalizedFileUri = scannerImageFileUri(normalizedImage);
      // Multipart needs every image it is sending to exist as a file part; a
      // mixed payload (e.g. inline-only source) falls back to JSON so nothing
      // is silently dropped.
      const canStreamAllParts = !!normalizedFileUri
        && (!sourceImage || !!scannerImageFileUri(sourceImage));
      if (normalizedImage && normalizedFileUri && canStreamAllParts && canAttemptScanMultipart()) {
        const form = new FormData();
        form.append('payload', JSON.stringify({
          ...uploadPayload,
          normalizedImage: multipartImageMetadata(normalizedImage),
          sourceImage: sourceImage ? multipartImageMetadata(sourceImage) : null,
        }));
        appendMultipartJpegPart(form, 'normalized_image', normalizedFileUri, 'normalized.jpg');
        const sourceFileUri = scannerImageFileUri(sourceImage);
        if (sourceFileUri) {
          appendMultipartJpegPart(form, 'source_image', sourceFileUri, 'source.jpg');
        }
        const multipartResponse = await this.requestJson<ScanArtifactUploadResponseDTO>(
          url,
          {
            body: form,
            // CRITICAL: no Content-Type header — fetch generates the multipart
            // boundary itself.
            method: 'POST',
          },
          requestOptions,
        );
        if (multipartResponse.kind !== 'error') {
          return multipartResponse;
        }
        // Older backend without multipart: remember for the app session so
        // later uploads go straight to JSON.
        if (isMultipartUnsupportedError(multipartResponse.error)) {
          markScanMultipartUnsupported();
        } else if (isRetryableScanRequestError(multipartResponse.error)) {
          // Weak uplink / preempted: don't re-send a bigger base64 body now;
          // the outer backoff retries.
          return multipartResponse;
        }
        // Otherwise fall through to the JSON+base64 body for this same upload
        // (non-negotiation failures do not latch the session flag).
      }

      // JSON+base64 path: materialize inline bytes lazily. The normalized image
      // is training-critical (fail without it, so the outer retry loop can try
      // again); the source image stays optional exactly as before.
      const jsonNormalized = await materializeScannerImageForJson(normalizedImage, readFileAsBase64);
      if (!jsonNormalized) {
        return {
          kind: 'error',
          error: new SpotlightRepositoryRequestError(
            'Scan artifact image could not be read for upload.',
            'request_failed',
          ),
          meta: null,
        };
      }
      const jsonSource = await materializeScannerImageForJson(sourceImage, readFileAsBase64);
      return this.requestJson<ScanArtifactUploadResponseDTO>(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...uploadPayload,
            normalizedImage: jsonNormalized,
            sourceImage: jsonSource,
          }),
        },
        requestOptions,
      );
    };

    const response = await runUploadRequest();

    const roundTripMs = Date.now() - startedAt;
    if (response.kind !== 'success') {
      return {
        status: 'failed',
        errorKind: response.error.kind,
        errorMessage: response.error.message,
        requestAttemptCount: response.meta?.attemptCount ?? null,
        requestUrl: response.meta?.requestUrl ?? null,
        roundTripMs,
      };
    }

    if (response.data?.enabled === false || response.data?.skipped === true) {
      return {
        status: 'skipped',
        reason: normalizeString(response.data?.reason),
        requestAttemptCount: response.meta.attemptCount,
        requestUrl: response.meta.requestUrl,
        roundTripMs,
        storage: normalizeString(response.data?.storage),
      };
    }

    return {
      status: 'uploaded',
      normalizedObjectPath: normalizeString(response.data?.normalizedObjectPath),
      requestAttemptCount: response.meta.attemptCount,
      requestUrl: response.meta.requestUrl,
      roundTripMs,
      sourceObjectPath: normalizeString(response.data?.sourceObjectPath),
      storage: normalizeString(response.data?.storage),
      uploadedAt: normalizeString(response.data?.uploadedAt),
    };
  }
}

function withSearchTrend(value: unknown): { trend?: CatalogSearchTrend } {
  const trend = parseSearchResultTrend(value);
  return trend ? { trend } : {};
}

function structuredCloneMarket<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
