/**
 * Event names for the product-analytics events that have a stable contract.
 * Only events added or renamed since the 2026-09 cleanup live here; older
 * call sites still pass string literals.
 *
 * Every property sent with these must be non-identifying (enums, counts,
 * ranks, lanes). The privacy scrubber redacts ids/prices/urls anyway — don't
 * rely on it. Exception: `CATALOG_CARD_ID_EVENTS` keep a public catalog
 * `card_id` (to rank viewed/opened cards), never a user's data.
 */
export const AnalyticsEvent = {
  // Watchlist (the "wishlist_*" names were retired in favour of these).
  watchlistItemAdded: 'watchlist_item_added',
  watchlistItemRemoved: 'watchlist_item_removed',
  watchlistBulkAdded: 'watchlist_bulk_added',
  // watch_target_set carries `source` (surface) and, from the Watchlist,
  // `target_source` (row_prompt | suggestion | sheet).
  watchTargetSet: 'watch_target_set',
  // The row's cheapest-listing chip: `listing_source`, `state`, `surface` (list | grid).
  watchlistTargetListingOpened: 'watchlist_target_listing_opened',

  // Feed / discovery surfaces.
  metaGroupOpened: 'meta_group_opened',
  metaCalloutTapped: 'meta_callout_tapped',
  hotCardOpened: 'hot_card_opened',
  comingUpEventOpened: 'coming_up_event_opened',
  newsItemOpened: 'news_item_opened',

  // Trending (Overview section + Trending screen). tab_changed {direction};
  // range_changed {window}; game_changed {game | all}; card_opened {card_id,
  // rank, direction, window}.
  trendingViewAllTapped: 'trending_view_all_tapped',
  trendingTabChanged: 'trending_tab_changed',
  trendingRangeChanged: 'trending_range_changed',
  trendingGameChanged: 'trending_game_changed',
  trendingCardOpened: 'trending_card_opened',

  // Home "For you" (docs/for-you-card-suggestions-plan-2026-12-06.md). Props are
  // non-identifying: surface (home | all), mode (dipping | rising | all), rank,
  // count. viewed {surface, mode, count}; card_opened / watched / dismissed
  // {surface, mode, rank}; mode_changed {surface, mode}.
  forYouViewed: 'for_you_viewed',
  forYouCardOpened: 'for_you_card_opened',
  forYouWatched: 'for_you_watched',
  forYouDismissed: 'for_you_dismissed',
  forYouModeChanged: 'for_you_mode_changed',
  forYouViewAllTapped: 'for_you_view_all_tapped',

  // Card page. card_detail_viewed {card_id, game} — once per card page open.
  cardDetailViewed: 'card_detail_viewed',
  similarCardOpened: 'similar_card_opened',
  // "Worth grading?" sheet: opened {cardId (scrubbed), game}; result {verdict,
  // summarySource}; ask_ekalight = its Ask Ekalight button.
  gradingAnalysisOpened: 'grading_analysis_opened',
  gradingAnalysisResult: 'grading_analysis_result',
  gradingAnalysisAskEkalight: 'grading_analysis_ask_ekalight',
  // Grading agent (docs/grading-agent-plan-2026-11-29.md): plan opened {source:
  // card | collection | chat}; generated {checked_count, grade_count}.
  gradingPlanOpened: 'grading_plan_opened',
  gradingPlanGenerated: 'grading_plan_generated',
  // v1.1 PSA-first: compare opened {source: card | plan}; alternative hint
  // tapped {grader, kind}; plan switch changed {prefer: psa | best}.
  gradingCompareOpened: 'grading_compare_opened',
  gradingAlternativeTapped: 'grading_alternative_tapped',
  gradingGraderPrefChanged: 'grading_grader_pref_changed',

  // Settings (the gear on Home; replaced the hamburger drawer and its
  // `drawer_opened` / `drawer_item_tapped`). `settings_item_tapped` carries `item`.
  settingsOpened: 'settings_opened',
  settingsItemTapped: 'settings_item_tapped',

  // Collection picker (Home's collection switcher). No collection names or ids.
  // switched carries `is_default_target`, `collection_count`;
  // created carries `collection_count_after`.
  collectionPickerOpened: 'collection_picker_opened',
  collectionSwitched: 'collection_switched',
  collectionCreated: 'collection_created',

  // Collection CSV export. All carry `scope` (all | single) and `source` (settings);
  // succeeded also carries `empty` (nothing to export). tapped fires once the scope is chosen.
  collectionExportTapped: 'collection_export_tapped',
  collectionExportSucceeded: 'collection_export_succeeded',
  collectionExportFailed: 'collection_export_failed',

  // In-page tabs (no URL change, so `$screen` misses them). Carry `tab`; fire on
  // each change of the visible tab and for the first tab shown.
  // profile_tab_viewed {tab: collection | masterset | forsale | post | events};
  // home_tab_viewed {tab: overview | social | events}.
  profileTabViewed: 'profile_tab_viewed',
  homeTabViewed: 'home_tab_viewed',

  // Swipe chain across the bottom tabs. Carries `from_tab`, `to_tab`, `direction` (next | previous).
  tabSwipeNavigated: 'tab_swipe_navigated',

  // Notifications.
  alertPrefChanged: 'alert_pref_changed',
  pushOpened: 'push_opened',

  // People.
  peopleSearchPerformed: 'people_search_performed',
  peopleProfileOpened: 'people_profile_opened',

  // App Store review prompt.
  reviewPromptRequested: 'review_prompt_requested',
  reviewStorePageOpened: 'review_store_page_opened',

  // Booth posts (docs/booth-posts-vendor-spec-2026-10-29.md). Carry `event_id` + `vendor_id`.
  boothCardOpened: 'booth_card_opened',
  boothBannerTapped: 'booth_banner_tapped',
  // Booth stories: `source` = strip | row | card on open; completed = a vendor's last frame played.
  boothStoryOpened: 'booth_story_opened',
  boothStoryCompleted: 'booth_story_completed',

  // Show feeds: every post tagged to a show (event_id), booth or attendee. Carry `event_id`.
  eventFeedViewed: 'event_feed_viewed',
  eventPostCreated: 'event_post_created',

  // Ask Ekalight (docs/ai-chat-contracts-2026-11-17.md). `source` = home | scanner;
  // limit_hit carries `is_guest`; action events carry `type` (the action type).
  assistantOpened: 'assistant_opened',
  assistantQuestionSent: 'assistant_question_sent',
  assistantLimitHit: 'assistant_limit_hit',
  assistantActionConfirmed: 'assistant_action_confirmed',
  assistantActionDismissed: 'assistant_action_dismissed',
  assistantActionUndone: 'assistant_action_undone',
  // Chat link buttons (support / sell answers): `{ card_id? }` where a card is named.
  assistantOpenSettingsTapped: 'assistant_open_settings_tapped',
  assistantListingCopied: 'assistant_listing_copied',
  assistantMarketplaceOpened: 'assistant_marketplace_opened',
  assistantShareLinkTapped: 'assistant_share_link_tapped',
  // UI tap only (`rating`, `reason`); the server's `assistant_feedback` is the count of record.
  assistantFeedbackTapped: 'assistant_feedback_tapped',
  // Composer "+" photo sent to the scanner (`photo_source`: camera | library).
  assistantPhotoAttached: 'assistant_photo_attached',
  // A chat photo finished identifying (`card_count`: cards found, 0 = none).
  assistantPhotoIdentified: 'assistant_photo_identified',
  // Search box natural-language search: intent, chip_count, result_count, latency_ms, fell_back, trigger.
  // NEVER the query text.
  smartSearchPerformed: 'smart_search_performed',
  // The "Ask Ekalight" row under a question typed into search.
  smartSearchAskTapped: 'smart_search_ask_tapped',
  // Market tab search (docs/market-analytics-sets-and-search-plan-2026-11-27.md):
  // intent, is_ranking, window, result_count. NEVER the query text.
  marketSearchPerformed: 'market_search_performed',
  // A set's performance page opened from Market (`source`: top_sets | search).
  marketSetOpened: 'market_set_opened',
  // Set Spotlight performance window toggle (`window`: 7d | 30d | 90d | 1y).
  setPerformanceWindowChanged: 'set_performance_window_changed',
  // The set page's full card list: sort chip tapped (`sort`: gainers | losers |
  // price | number); a search settled (`result_count`), once per query. NEVER the text.
  marketSetCardsSorted: 'market_set_cards_sorted',
  marketSetCardsSearched: 'market_set_cards_searched',

  // Cards to check (docs/grading-gems-plan-2026-12-29.md). nudge_shown {kind, count_bucket};
  // candidates_opened {source}; pro_row_tapped {checks_used}; check_started {source};
  // check_result {result, self_condition}. Never a card's dollars.
  gradingNudgeShown: 'grading_nudge_shown',
  gradingCandidatesOpened: 'grading_candidates_opened',
  gradingProRowTapped: 'grading_pro_row_tapped',
  gradingCheckStarted: 'grading_check_started',
  gradingCheckResult: 'grading_check_result',
  gradingCandidateDismissed: 'grading_candidate_dismissed',

  // Ekalight Pro (docs/ekalight-pro-revenuecat-plan-2026-11-29.md). paywall_viewed
  // {source}; purchase_started {package}; purchase_completed {package, trial};
  // purchase_failed {reason}; pro_gate_hit {gate}. `package` = annual | monthly | …
  paywallViewed: 'paywall_viewed',
  // {source, plans, trial_offered, trial_eligibility}: whether the yearly free trial could show.
  paywallPlansLoaded: 'paywall_plans_loaded',
  purchaseStarted: 'purchase_started',
  purchaseCompleted: 'purchase_completed',
  purchaseFailed: 'purchase_failed',
  purchaseRestored: 'purchase_restored',
  proGateHit: 'pro_gate_hit',
  // While the paywall flag is OFF: a free user did what WOULD hit a Pro limit
  // {gate, is_guest, …}. Demand before launch; never fires for Pro or flag-on.
  proLimitWouldHit: 'pro_limit_would_hit',
  // Paywall interest: paywall_dismissed {source, package, seconds_open, purchased};
  // paywall_package_selected {source, package}.
  paywallDismissed: 'paywall_dismissed',
  paywallPackageSelected: 'paywall_package_selected',

  // Search screen (landing → suggestions → tabbed results). NEVER the query text.
  // The search itself is `catalog_search_performed` {surface: search, source:
  // typed | recent | trending | suggestion_<kind> | view_all | initial, result_count…}.
  // tab_selected {tab, has_query}; view_all_tapped {tab};
  // filters_applied {sort, game_count, has_rarity, condition, language: all | en | ja, has_price_range}.
  searchTabSelected: 'search_tab_selected',
  searchViewAllTapped: 'search_view_all_tapped',
  searchFiltersApplied: 'search_filters_applied',

  // Watchlist list. row_opened {kind}; row_menu_action {action: target | share | remove};
  // pill_mode_changed {mode, via: tap | menu}; filter_selected {filter};
  // page_tab_selected {tab: watchlist | market} (the WATCHLIST | MARKET ANALYTICS switch).
  watchlistRowOpened: 'watchlist_row_opened',
  watchlistRowMenuOpened: 'watchlist_row_menu_opened',
  watchlistRowMenuAction: 'watchlist_row_menu_action',
  watchlistTargetTagTapped: 'watchlist_target_tag_tapped',
  watchlistPillModeChanged: 'watchlist_pill_mode_changed',
  watchlistFilterSelected: 'watchlist_filter_selected',
  watchlistPageTabSelected: 'watchlist_page_tab_selected',

  // Market Analytics. card_opened {source: set_page}; game_changed {game}.
  marketCardOpened: 'market_card_opened',
  marketUpcomingSetOpened: 'market_upcoming_set_opened',
  marketGameChanged: 'market_game_changed',

  // Social post interactions (client-side, once the write lands).
  // like_toggled {liked}; repost_toggled {reposted}; likers_opened = "who liked it".
  postLikeToggled: 'post_like_toggled',
  postRepostToggled: 'post_repost_toggled',
  postLikersOpened: 'post_likers_opened',

  // Events list filters (Events tab + Search EVENTS): {filter: location | date | saved | past, on?}.
  eventsFilterTapped: 'events_filter_tapped',
  // Show bookmark: {event_id, saved, source: detail | hero | compact | poster}.
  eventSaveToggled: 'event_save_toggled',
  // LIVE show pill on the main tabs, while a show is running today. Carry `event_id`.
  // shown fires once per show per day.
  liveShowPillShown: 'live_show_pill_shown',
  liveShowPillTapped: 'live_show_pill_tapped',
  liveShowPillDismissed: 'live_show_pill_dismissed',
  // The red LIVE chip a ✕'d pill collapses to; a tap opens the show and restores the pill.
  liveShowChipTapped: 'live_show_chip_tapped',
  // Collection chart window {range}.
  collectionChartRangeChanged: 'collection_chart_range_changed',
} as const;

export type AnalyticsEventName = (typeof AnalyticsEvent)[keyof typeof AnalyticsEvent];

export type WatchlistItemKind = 'sealed' | 'card';

// watchlist_item_added/removed also carry `has_printing: boolean` — whether the
// watch named a specific printing. Never the printing label or a card id.

// Sealed products carry a backend-minted id prefix
// (`backend/catalog_tools.py` SEALED_CARD_ID_PREFIX); watchlist rows don't carry
// `productKind`, so this is the only signal available there.
const SEALED_CARD_ID_PREFIX = 'tcgp-sealed-';

export function watchlistKindForCardId(cardId: string | null | undefined): WatchlistItemKind {
  return cardId?.startsWith(SEALED_CARD_ID_PREFIX) ? 'sealed' : 'card';
}

/** Events whose `card_id` (a public catalog id) survives the PostHog scrub. */
export const CATALOG_CARD_ID_EVENTS: ReadonlySet<string> = new Set([
  AnalyticsEvent.cardDetailViewed,
  AnalyticsEvent.trendingCardOpened,
]);
