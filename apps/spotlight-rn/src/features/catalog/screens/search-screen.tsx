import { FilterList, GraphUp } from 'iconoir-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  InteractionManager,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type TextInput,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Reanimated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

import {
  CARD_GAMES,
  DEFAULT_CARD_GAME,
  type CardGame,
  type CatalogSearchResult,
  type CatalogSearchSort,
  type ExpansionRecord,
  type InventoryCardEntry,
  type SpotlightEvent,
} from '@spotlight/api-client';
import {
  AppliedFilterChips,
  Avatar,
  CardThumbnail,
  CountBadge,
  GlassNavBubble,
  InlineLoader,
  InventoryCardTile,
  PageTabs,
  SearchField,
  SearchSuggestionRow,
  StateCard,
  Text,
  borderWidths,
  cardGrid,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { EkalightAiSparkle } from '@/components/ekalight-ai-glyph';
import { PageSwipeGuard } from '@/components/page-tab-pager';
import { useInPageBack } from '@/components/tab-pager/in-page-back';
import type { UserProfile } from '@/features/auth/auth-models';
import { useAssistantPageContext } from '@/features/assistant/page-context/assistant-page-context';
import {
  AI_SEARCH_ACCESSIBILITY_LABEL,
  AI_SEARCH_HINTS,
  AI_SEARCH_PLACEHOLDER,
} from '@/features/catalog/ai-search-copy';
import { AskEkalightRow } from '@/features/catalog/components/ask-ekalight-row';
import { CatalogResultsGrid, resultsSpanMultipleGames } from '@/features/catalog/components/catalog-results-grid';
import { CatalogSearchFilterSheet } from '@/features/catalog/components/catalog-search-filter-sheet';
import { SearchPersonRow } from '@/features/catalog/components/search-person-row';
import { SearchRailTile } from '@/features/catalog/components/search-rail-tile';
import { SearchSectionHeader } from '@/features/catalog/components/search-section-header';
import { SearchSetCard } from '@/features/catalog/components/search-set-card';
import {
  MIN_QUERY_LENGTH,
  useCatalogCardSearch,
  type CatalogSearchScope,
  type SearchFilterOptions,
} from '@/features/catalog/hooks/use-catalog-card-search';
import { useGameExpansions } from '@/features/catalog/hooks/use-game-expansions';
import { useSealedRail, useSinglesRail } from '@/features/catalog/hooks/use-search-landing-previews';
import { useSmartCatalogSearch } from '@/features/catalog/hooks/use-smart-catalog-search';
import { classifySearchQuery } from '@/features/catalog/smart-search-query';
import { useTrendingSearches } from '@/features/catalog/hooks/use-trending-searches';
import { useRecentSearches } from '@/features/catalog/recent-searches-store';
import {
  appliedFilterChips,
  hasSmartIncompatibleFilters,
  smartSearchRefine,
  removeAppliedFilter,
  searchFiltersScope,
  searchFiltersToOptions,
  resetSessionSearchFilters,
  useSessionSearchFilters,
} from '@/features/catalog/search-filters';
import { resultsCountLabel, singlesSourceSets } from '@/features/catalog/search-landing';
import { sortNewestFirst } from '@/features/catalog/set-progress';
import { EventListCard } from '@/features/events/components/event-list-card';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useHotCards } from '@/features/meta-feed/hooks/use-meta-feed';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { PeopleSearchResults } from '@/features/profile/components/people-search-results';
import { usePeopleSearch } from '@/features/profile/hooks/use-people-search';
import { useAuth } from '@/providers/auth-provider';
import { useAppServices } from '@/providers/app-providers';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';
import { LiveShowChip, LiveShowPill } from '@/features/events/components/live-show-pill';
import { LIVE_SHOW_PILL_GAP, useLiveShowPill } from '@/features/events/hooks/use-live-show-pill';

/**
 * Figma 7021:18626: ALL · SINGLES · SEALED · COLLECTORS. `cards` is SINGLES
 * (value kept for analytics); ALL is singles plus a collectors preview.
 */
export type SearchResultsTab = 'all' | 'cards' | 'sealed' | 'people';
const RESULTS_TABS: { label: string; value: SearchResultsTab }[] = [
  { label: 'All', value: 'all' },
  { label: 'Singles', value: 'cards' },
  { label: 'Sealed', value: 'sealed' },
  { label: 'Collectors', value: 'people' },
];

const LANDING_TILE_COUNT = 4;
/** TYPING rows per kind: ALL mixes both, a single tab shows more of one. */
const SUGGESTION_LIMIT = 8;
const MIXED_CARD_SUGGESTIONS = 5;
const MIXED_PEOPLE_SUGGESTIONS = 6;
const MATCHING_SETS_PREVIEW = 3;
const MATCHING_PEOPLE_PREVIEW = 3;
const EVENT_CARD_WIDTH = 316;
/** Figma 7021:18626: the 20pt flare at the field's trailing edge. */
const FLARE_GLYPH = 20;
/** Figma 6876:2869: the filter-list strokes are 1.25 (2 at the 24pt bubble glyph). */
const CHIP_GLYPH = 16;
const SUGGESTION_AVATAR = 32;
/** The count badge overhangs the filter button's top-right corner by 6 (Figma 6813:15745). */
const BADGE_OVERHANG = -6;
/** A smart search past this long adds a "Still searching…" line under the loader. */
const SMART_SLOW_MS = 4000;

/** First half (rounded up) on the top row: Figma 6813:13476 draws 3 over 2. */
function splitInTwo<T>(items: readonly T[]): T[][] {
  const top = Math.ceil(items.length / 2);
  return [items.slice(0, top), items.slice(top)].filter((row) => row.length > 0);
}

/** Case, accents, punctuation and spacing ignored: "obsidian-flames" finds "Obsidian Flames". */
function normalizeForMatch(value: string): string {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function isUpcoming(event: SpotlightEvent, today: string): boolean {
  return (event.endDate || event.startDate) >= today;
}

function initialsOf(profile: UserProfile): string {
  const words = (profile.displayName || profile.handle || '?').trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase();
}

/** "Gengar · 193/162 · Perfect Order" (Figma 6986:16991). */
function suggestionTitle(result: CatalogSearchResult): string {
  return [result.name, result.cardNumber, result.setName].filter((part) => part && part.trim()).join(' · ');
}

/** USD only: never render another currency. */
function usdPrice(result: CatalogSearchResult): string | null {
  return result.marketPrice != null && (result.currencyCode ?? 'USD') === 'USD' ? formatCurrency(result.marketPrice, 'USD') : null;
}

/** LANDING → FOCUSED (empty field) → TYPING (suggestions) → RESULTS. */
type Phase = 'landing' | 'focused' | 'typing' | 'results';

export type SearchScreenProps = {
  /** `tab`: the bottom-bar Search. `sheet`: the /catalog/search sheet, with a close button. */
  mode: 'tab' | 'sheet';
  onClose: () => void;
  onOpenCard: (result: CatalogSearchResult) => void;
  /** A card known only by id (the landing's trending CARDS). */
  onOpenCardId: (cardId: string, imageUrl: string | null) => void;
  onOpenProfile: (profile: UserProfile) => void;
  onOpenHolding: (profile: UserProfile, entry: InventoryCardEntry) => void;
  onOpenEvent: (event: SpotlightEvent) => void;
  /** UPCOMING SHOWS' VIEW ALL: shows live outside Search now. */
  onViewAllShows: () => void;
  /** A SETS result. */
  onSelectExpansion: (expansion: ExpansionRecord, game: CardGame) => void;
  /** A question typed in: open the chat with it sent. Absent hides the Ask row. */
  onAskAssistant?: (question: string, game: CardGame | null) => void;
  /** Opens on RESULTS for this query (deep links, dev screens). */
  initialQuery?: string;
  initialTab?: SearchResultsTab;
  /** Opens with the field focused holding this text (FOCUSED / TYPING). */
  initialFocusText?: string;
  testID?: string;
};

/**
 * Search (Figma 6813:16067 flow, 6813:15189 filters):
 * 1. LANDING: the field + filter button, then RECENT SEARCHES, TRENDING
 *    SEARCHES, CARDS, SEALED and UPCOMING SHOWS.
 * 2. FOCUSED (field focused, still empty): back bubble, AI field, filter
 *    bubble over the LANDING content, so tapping into search shows the master
 *    search page first (owner, 12/7). No rail yet.
 * 3. TYPING (Figma 6986:16991): from the first character, the ALL · SINGLES ·
 *    SEALED · COLLECTORS text rail over card rows, a rule, then collector rows;
 *    the rail narrows them. A row opens the card or profile; return searches.
 * 4. RESULTS: the applied-filter chips, then the same tabs on the underline
 *    rail. The filter sheet holds sort, games + rarity, condition and price;
 *    its choices last for the app session.
 * A landing VIEW ALL never leaves Search: it opens RESULTS as an empty-query
 * browse on the matching chip (SEALED with NEWEST as a normal chip; CARDS with
 * no sort chip). The back chevron returns to the landing and puts the sort back.
 */
type SearchSubmitSource = 'initial' | 'typed' | 'recent' | 'trending';

export function SearchScreen({
  mode,
  onClose,
  onOpenCard,
  onOpenCardId,
  onOpenProfile,
  onOpenHolding,
  onOpenEvent,
  onViewAllShows,
  onSelectExpansion,
  onAskAssistant,
  initialQuery = '',
  initialTab = 'all',
  initialFocusText,
  testID = 'search',
}: SearchScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const bottomPadding = usePageBottomPadding();
  const { spotlightRepository } = useAppServices();
  const auth = useAuth();
  const viewerId = auth.currentUser?.id ?? null;
  const fieldRef = useRef<TextInput>(null);
  // Opening the search sheet means "I want to type": land with the cursor in the field.
  const focusOnOpen = initialFocusText != null || (mode === 'sheet' && !initialQuery.trim());

  const [text, setText] = useState(initialFocusText ?? initialQuery);
  const [submitted, setSubmitted] = useState(initialQuery.trim());
  const [focused, setFocused] = useState(focusOnOpen);
  // autoFocus can lose the race with the sheet's slide-in on iOS; refocus once it settles.
  useEffect(() => {
    if (!focusOnOpen) {
      return;
    }
    const task = InteractionManager.runAfterInteractions(() => fieldRef.current?.focus());
    return () => task.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);
  const [tab, setTab] = useState<SearchResultsTab>(initialTab);
  // How the current query was submitted, for catalog_search_performed; `initial` = handed in.
  const submitSourceRef = useRef<SearchSubmitSource>('initial');
  const [visited, setVisited] = useState<ReadonlySet<SearchResultsTab>>(() => new Set(['all', initialTab]));
  const [filters, setFilters] = useSessionSearchFilters();
  // Leaving Search clears its filter chips (sort, games, rarity, price…) so the
  // next open starts clean; recent searches are stored separately and stay
  // (owner, 2026-12-07).
  useEffect(() => () => resetSessionSearchFilters(), []);
  const [filterOpen, setFilterOpen] = useState(false);
  const [setsExpanded, setSetsExpanded] = useState(false);
  // The submitted query whose smart search failed and the user chose its name matches.
  const [nameMatchesFor, setNameMatchesFor] = useState<string | null>(null);
  // A landing VIEW ALL: RESULTS with no query. `priorSort` is put back on exit.
  const [browse, setBrowse] = useState<{ priorSort: CatalogSearchSort } | null>(null);

  const scope = searchFiltersScope(filters);
  const gameOrNull: CardGame | null = scope === 'all' ? null : scope;
  const phase: Phase = focused ? (text.trim() ? 'typing' : 'focused') : submitted || browse ? 'results' : 'landing';
  // ALL and SINGLES share one card search: it only browses once one of them has
  // been shown (not behind SEALED's VIEW ALL).
  const cardsTab = tab === 'all' || tab === 'cards';
  const browsingCards = browse != null && !submitted && (visited.has('cards') || visited.has('all'));
  const filterOptions = useMemo(() => searchFiltersToOptions(filters), [filters]);
  const sealedFilterOptions = useMemo(() => searchFiltersToOptions(filters, { sealed: true }), [filters]);
  const filterChips = useMemo(() => appliedFilterChips(filters), [filters]);

  const recent = useRecentSearches();
  const trending = useTrendingSearches(gameOrNull);

  // RESULTS: cards (plain or smart); SEALED and COLLECTORS mount on first visit.
  // The rarity only applies to a submitted query or a browse, so the landing never searches.
  const cards = useCatalogCardSearch({
    allowEmptyQuery: browsingCards,
    filters: filterOptions,
    scope,
    rarityBucket: submitted || browsingCards ? filters.rarity : null,
    analytics: () => ({ surface: 'search', source: browsingCards ? 'view_all' : submitSourceRef.current }),
  });
  // Enabled for the whole submitted query (not just the results phase), so
  // refocusing the field does not drop and re-ask the model. It cannot sort,
  // price-filter or grade-filter, so it stands down while those are on.
  const smart = useSmartCatalogSearch({
    // Sort and price range refine the smart search; only the rest drop to the name search.
    enabled: submitted.length > 0 && !hasSmartIncompatibleFilters(filters),
    query: submitted,
    refine: smartSearchRefine(filters),
    scope,
    submitted: true,
  });
  // A multi-word query's results come ONLY from the smart search (one list, no
  // silent swap to name matches) unless it fails and the user asks for them,
  // or the server answers `plain`/`question` (then the name results show).
  // A failed query that reads like a plain name shows its name results silently.
  const errorShown = smart.isError && classifySearchQuery(submitted) === 'natural';
  const smartOwnsResults =
    smart.kind === 'natural'
    && nameMatchesFor !== submitted
    && (smart.isLoading || errorShown || smart.isActive);
  // SUGGEST: live card / sealed / people searches under the field, per the rail.
  // Typeahead: not a search the user made, so it stays out of analytics.
  // Starts at the first letter, like collectors.
  const live = useCatalogCardSearch({ scope, analytics: false, minQueryLength: 1 });
  const typing = focused && text.trim().length > 0;
  const livePeople = usePeopleSearch(text, { enabled: typing && (tab === 'all' || tab === 'people'), viewerId });
  // ALL's collectors preview over the card results.
  const resultsPeople = usePeopleSearch(submitted, {
    enabled: !focused && tab === 'all' && submitted.length > 0 && !smartOwnsResults,
    viewerId,
  });

  useEffect(() => {
    cards.setQuery(submitted);
    setSetsExpanded(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setQuery is stable; re-run on what is searched.
  }, [submitted]);
  // The query only changes on submit, so skip the typing debounce.
  const { isLoading: smartLoading, submit: smartSubmit } = smart;
  useEffect(() => {
    if (smartLoading) {
      smartSubmit();
    }
  }, [smartLoading, smartSubmit]);
  useEffect(() => {
    live.setQuery(focused && (tab === 'all' || tab === 'cards') ? text : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setQuery is stable.
  }, [focused, tab, text]);

  useAssistantPageContext(() => ({
    kind: 'search',
    game: gameOrNull,
    params: { query: submitted, tab },
    label: submitted.trim() ? `Search: ${submitted.trim()}` : null,
  }));

  // LANDING reads: the landing also shows under an empty focused field.
  const landingShown = phase === 'landing' || phase === 'focused';
  const { events } = useSpotlightEvents(landingShown);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = useMemo(() => events.filter((event) => isUpcoming(event, today)), [events, today]);
  const hot = useHotCards(gameOrNull ? { game: gameOrNull } : undefined, { enabled: landingShown });
  const hotCards = (hot.data?.items ?? []).slice(0, LANDING_TILE_COUNT);
  const sealedRail = useSealedRail(scope, landingShown);
  const { byGame, games } = useGameExpansions();
  // CARDS is trending cards, or with no trending data yet (hot cards need enough
  // traffic) the newest set's priciest cards, so the landing always shows cards.
  const { landingSets, gameBySet } = useMemo(() => {
    const pool = scope === 'all' ? games : [scope];
    const map: Record<string, CardGame> = {};
    pool.forEach((game) => (byGame[game] ?? []).forEach((set) => {
      map[set.id] = game;
    }));
    return { landingSets: sortNewestFirst(pool.flatMap((game) => byGame[game] ?? [])), gameBySet: map };
  }, [byGame, games, scope]);
  const singles = useSinglesRail(
    gameOrNull ?? games[0] ?? DEFAULT_CARD_GAME,
    landingShown && hotCards.length < LANDING_TILE_COUNT ? singlesSourceSets(landingSets) : [],
    gameBySet,
  );
  const fallbackCards = singles.results.slice(0, LANDING_TILE_COUNT);
  // A short hot list (one tile and a blank) loses to the full fallback row.
  const showHotCards = hotCards.length >= LANDING_TILE_COUNT || (hotCards.length > 0 && fallbackCards.length === 0);

  // RESULTS: sets whose name matches, above the cards.
  const matchingSets = useMemo(() => {
    const needle = normalizeForMatch(submitted.trim());
    if (needle.length < 2 || smartOwnsResults) {
      return [] as { expansion: ExpansionRecord; game: CardGame }[];
    }
    const pool = filters.games.length > 0 ? filters.games : games;
    return pool.flatMap((game) =>
      (byGame[game] ?? [])
        .filter((expansion) => normalizeForMatch(expansion.name).includes(needle))
        .map((expansion) => ({ expansion, game })),
    );
  }, [byGame, filters.games, games, smartOwnsResults, submitted]);

  const commit = useCallback(
    (query: string, source: SearchSubmitSource) => {
      const trimmed = query.trim();
      if (!trimmed) {
        return;
      }
      submitSourceRef.current = source;
      setText(trimmed);
      setSubmitted(trimmed);
      setNameMatchesFor(null);
      // The rail picked while typing carries into RESULTS.
      // A query typed during a browse ends it; its sort stays as a removable chip.
      setBrowse(null);
      setVisited((current) => (current.has(tab) ? current : new Set([...current, tab])));
      setFocused(false);
      fieldRef.current?.blur();
      Keyboard.dismiss();
      recent.add(trimmed);
      void spotlightRepository.logSearchEvent(trimmed, gameOrNull);
    },
    [gameOrNull, recent, spotlightRepository, tab],
  );

  // Back to the landing. Ending a browse puts back the sort its VIEW ALL replaced,
  // so the landing (and the next search) is not left filtered by it.
  const clearSearch = () => {
    if (browse) {
      setFilters({ ...filters, sort: browse.priorSort });
      setBrowse(null);
    }
    setText('');
    setSubmitted('');
    setTab('all');
    setVisited(new Set(['all']));
  };

  // A landing VIEW ALL: RESULTS on `next` with no query, sorted by `sort`.
  // CARDS passes `relevance`: no sort chip, and an empty-query browse is price high→low.
  const viewAll = (next: SearchResultsTab, sort?: CatalogSearchSort) => {
    Keyboard.dismiss();
    capturePostHogEvent(AnalyticsEvent.searchViewAllTapped, { tab: next });
    setBrowse({ priorSort: filters.sort });
    if (sort && sort !== filters.sort) {
      setFilters({ ...filters, sort });
    }
    setText('');
    setSubmitted('');
    setTab(next);
    setVisited(new Set([next]));
  };

  // The back chevron: leave the field, back to the landing or the results it came from.
  const leaveField = () => {
    fieldRef.current?.blur();
    Keyboard.dismiss();
    setFocused(false);
    setText(submitted);
  };

  // Only the states with a back chevron are drill-downs (the field, a VIEW ALL
  // browse): a right swipe (or Android back) leaves them instead of paging to
  // Home. A typed query's RESULTS are Search's own content and page like any
  // tab — locking them too left Search stuck on its results (owner, 12/4).
  const drillDown = phase === 'focused' || phase === 'typing' || (phase === 'results' && browse != null);
  const inPageBack = useInPageBack(drillDown, phase === 'focused' || phase === 'typing' ? leaveField : clearSearch);

  const selectTab = (next: SearchResultsTab) => {
    if (next !== tab) {
      capturePostHogEvent(AnalyticsEvent.searchTabSelected, { tab: next, has_query: submitted.trim().length > 0 });
    }
    setVisited((current) => (current.has(next) ? current : new Set([...current, next])));
    setTab(next);
  };

  const openResult = (result: CatalogSearchResult) => {
    Keyboard.dismiss();
    // A suggestion tap is a search too. The card's name, not the few letters typed ("gen").
    if (phase === 'typing' && result.name.trim()) {
      recent.add(result.name);
      void spotlightRepository.logSearchEvent(result.name, gameOrNull);
    }
    capturePostHogEvent('catalog_search_result_opened', {
      surface: 'search',
      tab,
      has_rarity_filter: filters.rarity != null,
      is_sealed: tab === 'sealed',
    });
    onOpenCard(result);
  };

  // TYPING rows, narrowed by the rail: cards first, then collectors (Figma 6986:16991).
  // SEALED's rows come from `SealedSuggestions`, mounted only while it is picked.
  const cardSuggestions =
    tab === 'all' || tab === 'cards' ? live.results.slice(0, tab === 'all' ? MIXED_CARD_SUGGESTIONS : SUGGESTION_LIMIT) : [];
  const peopleSuggestions =
    tab === 'all' || tab === 'people'
      ? livePeople.results.slice(0, tab === 'all' ? MIXED_PEOPLE_SUGGESTIONS : SUGGESTION_LIMIT)
      : [];
  const suggestLoading =
    ((tab === 'all' || tab === 'cards') && live.isLoading) || ((tab === 'all' || tab === 'people') && livePeople.isLoading);
  const matchingPeople = tab === 'all' && !smartOwnsResults ? resultsPeople.results : [];

  const openFilters = () => {
    Keyboard.dismiss();
    setFilterOpen(true);
  };

  const openProfile = (profile: UserProfile) => {
    Keyboard.dismiss();
    onOpenProfile(profile);
  };

  // One per applied-filter chip, so the badge and the chips agree.
  const filterCount = filterChips.length;
  const fieldActive = phase === 'focused' || phase === 'typing';
  const showAppliedFilters = phase !== 'typing' && filterChips.length > 0;
  // Tab only, and not while typing: the header is in flow, so content follows it down.
  const liveShowPill = useLiveShowPill();
  const showLivePill = mode === 'tab' && !fieldActive && liveShowPill.visible;
  const showLiveChip = mode === 'tab' && !fieldActive && liveShowPill.collapsed;

  const renderHeader = () => (
    <View style={{ paddingTop: insets.top }}>
      <View style={styles.searchRow} testID={`${testID}-search-row`}>
        {fieldActive || (phase === 'results' && browse) ? (
          // Figma 7037:20567: the 44pt glass back bubble on both platforms.
          // In a browse's RESULTS, back is the way out to the landing.
          <ChromeBackButton iosGlyphs="iconoir" onPress={fieldActive ? leaveField : clearSearch} testID={`${testID}-back`} />
        ) : mode === 'sheet' ? (
          <ChromeBackButton glyph="close" onPress={onClose} testID={`${testID}-close`} />
        ) : null}
        <SearchField
          accessibilityLabel={AI_SEARCH_ACCESSIBILITY_LABEL}
          containerStyle={styles.field}
          // A tap on a suggestion blurs the field first; with text typed, keep the
          // list up so the tap lands and fills the field (back / commit leave it).
          onBlur={() => {
            if (!text.trim()) {
              setFocused(false);
            }
          }}
          onChangeText={setText}
          onFocus={() => setFocused(true)}
          autoFocus={focusOnOpen}
          onSubmitEditing={() => commit(text, 'typed')}
          placeholder={AI_SEARCH_PLACEHOLDER}
          placeholderHints={AI_SEARCH_HINTS}
          ref={fieldRef}
          returnKeyType="search"
          testID={`${testID}-field`}
          trailing={
            <View style={styles.fieldTrailing}>
              {text ? (
                <Pressable
                  accessibilityLabel="Clear search"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={clearSearch}
                  testID={`${testID}-clear`}
                >
                  <Text style={[theme.typography.caption, { color: theme.colors.gray500 }]}>✕</Text>
                </Pressable>
              ) : null}
              {/* Decorative for now (owner: what it opens is undecided). */}
              <View accessible={false} pointerEvents="none" testID={`${testID}-field-flare`}>
                {/* Figma 6986:16991 `flare`: the single outlined star. */}
                <EkalightAiSparkle size={FLARE_GLYPH} />
              </View>
            </View>
          }
          value={text}
          variant="ai"
        />
        {/* Figma 7037:20617: the 44pt glass filter bubble, shown while typing too. */}
        <View>
          {/* Always the glass bubble (Figma 7037:20326); the count badge alone marks filters on. */}
          <GlassNavBubble
            accessibilityLabel={filterCount ? `Filters, ${filterCount} on` : 'Filters'}
            onPress={openFilters}
            size="medium"
            testID={`${testID}-filter`}
          >
            <FilterList
              color={theme.colors.gray900}
              height={glassNavBubbleGlyphSize}
              strokeWidth={glassNavBubbleGlyphStrokeWidth}
              width={glassNavBubbleGlyphSize}
            />
          </GlassNavBubble>
          <CountBadge count={filterCount} style={styles.filterBadge} testID={`${testID}-filter-badge`} />
        </View>
        {showLiveChip ? <LiveShowChip pill={liveShowPill} testID={`${testID}-live-show-chip`} /> : null}
      </View>
      {showLivePill ? (
        <LiveShowPill pill={liveShowPill} style={styles.livePill} testID={`${testID}-live-show-pill`} />
      ) : null}
      {/*
        Figma 6813:15734: one removable chip per applied filter, 12 under the
        field, wherever the filter button shows (LANDING and RESULTS) — a
        filter applied from the landing must show its chip there too.
      */}
      {showAppliedFilters ? (
        // Guarded: a sideways drag on the chip row scrolls it, never pages or goes back.
        <PageSwipeGuard style={styles.appliedFilters}>
          <AppliedFilterChips
            chips={filterChips}
            inset={layout.pageGutter}
            onRemove={(chipId) => setFilters(removeAppliedFilter(filters, chipId))}
            testID={`${testID}-applied-filters`}
          />
        </PageSwipeGuard>
      ) : null}
      {phase === 'typing' ? (
        // Figma 7021:18626: the bare text rail 24 under the field; it narrows the suggestions.
        <View style={styles.textRail}>
          <PageTabs
            align="text"
            indicator="none"
            labelSize="label"
            onChange={selectTab}
            tabs={RESULTS_TABS}
            testID={`${testID}-rail`}
            uppercase
            value={tab}
          />
        </View>
      ) : null}
      {/* 8 under the field so scrolled content never butts against it (owner, 2026-11-30). */}
      {landingShown ? <View style={styles.fieldBottomGap} testID={`${testID}-field-gap`} /> : null}
      {phase === 'results' ? (
        <>
          <View style={filterChips.length > 0 ? styles.tabsUnderChips : styles.tabsUnderField}>
            {/* Figma 6771:12533: the underline rail, tab boxes touching, like Social. */}
            <PageTabs
              align="gutter-flush"
              onChange={selectTab}
              scrollable
              tabs={RESULTS_TABS}
              testID={`${testID}-tabs`}
              uppercase
              value={tab}
              variant="underline"
            />
          </View>
        </>
      ) : null}
    </View>
  );

  const renderChips = (items: readonly string[], kind: 'recent' | 'trending') =>
    items.map((item) => (
      <Pressable
        accessibilityLabel={`Search ${item}`}
        accessibilityRole="button"
        key={item}
        onPress={() => commit(item, kind)}
        style={({ pressed }) => [
          styles.chip,
          { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray200, opacity: pressed ? 0.7 : 1 },
        ]}
        testID={`${testID}-${kind}-${item}`}
      >
        {kind === 'trending' ? <GraphUp color={theme.colors.gray900} height={CHIP_GLYPH} strokeWidth={1.5} width={CHIP_GLYPH} /> : null}
        <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{item}</Text>
      </Pressable>
    ));

  const renderEventCard = (event: SpotlightEvent, variant: 'list' | 'rail' = 'list') => (
    <EventListCard event={event} onPress={() => onOpenEvent(event)} variant={variant} />
  );

  // RECENT SEARCHES + TRENDING SEARCHES: the top of the landing, and all of FOCUSED / TYPING.
  const renderSearchLists = () => (
    <>
      {recent.items.length > 0 ? (
        <View style={styles.section} testID={`${testID}-recent`}>
          <View style={styles.sectionHeader}>
            <Text style={[theme.typography.bodyStrong, { color: theme.colors.gray900 }]}>RECENT SEARCHES</Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={recent.clear} testID={`${testID}-recent-clear`}>
              <Text style={[theme.typography.captionMedium, { color: theme.colors.gray500 }]}>CLEAR</Text>
            </Pressable>
          </View>
          {/* Recent: one scrolling row. Trending: two rows that scroll together. Rails are guarded: they scroll, never page. */}
          <PageSwipeGuard style={styles.bleed} testID={`${testID}-recent-rail`}>
            <ScrollView
              contentContainerStyle={[styles.chipRow, styles.bleedContent]}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
            >
              {renderChips(recent.items, 'recent')}
            </ScrollView>
          </PageSwipeGuard>
        </View>
      ) : null}
      {trending.length > 0 ? (
        <View style={styles.section} testID={`${testID}-trending`}>
          <Text style={[theme.typography.bodyStrong, { color: theme.colors.gray900 }]}>TRENDING SEARCHES</Text>
          <PageSwipeGuard style={styles.bleed} testID={`${testID}-trending-rail`}>
            <ScrollView
              contentContainerStyle={styles.bleedContent}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
            >
              <View style={styles.chipRows}>
                {splitInTwo(trending.map((item) => item.query)).map((row, index) => (
                  <View key={index} style={styles.chipRow}>
                    {renderChips(row, 'trending')}
                  </View>
                ))}
              </View>
            </ScrollView>
          </PageSwipeGuard>
        </View>
      ) : null}
    </>
  );

  /** Two-up white tiles flush to the screen edges on the gray-50 card grid (Figma 6813:16236). */
  const renderCardGrid = <T,>(items: readonly T[], key: (item: T) => string, tile: (item: T) => ReactNode) => {
    const rows: T[][] = [];
    for (let index = 0; index < items.length; index += 2) {
      rows.push(items.slice(index, index + 2));
    }
    return (
      <View style={styles.cardGrid}>
        {rows.map((row, rowIndex) => (
          <View key={key(row[0])} style={[styles.cardGridRow, rowIndex === rows.length - 1 ? styles.cardGridLastRow : null]}>
            {row.map((item, column) => (
              <View
                key={key(item)}
                style={[styles.cardGridCell, column === 0 ? styles.cardGridLeading : styles.cardGridTrailing]}
              >
                {tile(item)}
              </View>
            ))}
            {row.length < 2 ? <View style={styles.cardGridSpacer} /> : null}
          </View>
        ))}
      </View>
    );
  };

  const renderLanding = () => (
    <ScrollView
      contentContainerStyle={[styles.landing, { paddingBottom: bottomPadding }]}
      // Under a focused field the keyboard is up: a drag puts it away, taps still land.
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      testID={`${testID}-landing`}
    >
      {renderSearchLists()}
      {showHotCards ? (
        // Titled CARDS either way; VIEW ALL is the plain CARDS browse (no sort chip).
        <View style={styles.railSection} testID={`${testID}-cards`}>
          <SearchSectionHeader
            onViewAll={() => viewAll('cards', 'relevance')}
            testID={`${testID}-cards-header`}
            title="CARDS"
            variant="section"
          />
          <View style={styles.bleed}>
            {renderCardGrid(hotCards, (card) => card.cardId, (card) => (
              <InventoryCardTile
                artAspect="grid"
                bordered={false}
                cardNumber={card.number}
                imageUrl={card.imageUrl}
                isFavorite={false}
                kind="raw"
                name={card.name}
                onPress={() => onOpenCardId(card.cardId, card.imageUrl)}
                // USD only: never render another currency.
                priceLabel={card.priceNow != null && card.currencyCode === 'USD' ? formatCurrency(card.priceNow, card.currencyCode) : null}
                quantity={0}
                quantityIcon="leading"
                setName={card.setName ?? ''}
                showFavorite={false}
                showQualityLine={false}
                showQuantity={false}
                testID={`${testID}-hot-${card.cardId}`}
                textPreset="collection"
              />
            ))}
          </View>
        </View>
      ) : fallbackCards.length > 0 ? (
        <View style={styles.railSection} testID={`${testID}-cards`}>
          <SearchSectionHeader
            onViewAll={() => viewAll('cards', 'relevance')}
            testID={`${testID}-cards-header`}
            title="CARDS"
            variant="section"
          />
          <View style={styles.bleed}>
            {renderCardGrid(fallbackCards, (card) => card.id, (card) => (
              <InventoryCardTile
                artAspect="grid"
                bordered={false}
                cardNumber={card.cardNumber}
                imageUrl={card.smallImageUrl ?? card.imageUrl ?? null}
                isFavorite={false}
                kind="raw"
                name={card.name}
                onPress={() => openResult(card)}
                // USD only: never render another currency.
                priceLabel={card.marketPrice != null && (card.currencyCode ?? 'USD') === 'USD' ? formatCurrency(card.marketPrice, 'USD') : null}
                quantity={card.ownedQuantity ?? 0}
                quantityIcon="leading"
                setName={card.setName ?? ''}
                showFavorite={false}
                showQualityLine={false}
                showQuantity={Boolean(card.ownedQuantity)}
                testID={`${testID}-card-${card.cardId}`}
                textPreset="collection"
              />
            ))}
          </View>
        </View>
      ) : null}
      {sealedRail.results.length > 0 ? (
        <View style={styles.railSection} testID={`${testID}-sealed`}>
          <SearchSectionHeader
            onViewAll={() => viewAll('sealed', 'relevance')}
            testID={`${testID}-sealed-header`}
            title="SEALED"
            variant="section"
          />
          <View style={styles.sealedGrid}>
            {sealedRail.results.slice(0, LANDING_TILE_COUNT).map((result) => (
              <View key={result.id} style={styles.sealedCell} testID={`${testID}-sealed-tile-${result.id}`}>
                <SearchRailTile
                  onPress={() => openResult(result)}
                  placement="grid"
                  result={result}
                  testID={`${testID}-sealed-tile-smoke-${result.cardId}`}
                />
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {/* UPCOMING SHOWS last: cards and sealed lead (owner, 2026-12-06). */}
      {upcoming.length > 0 ? (
        <View style={styles.railSection} testID={`${testID}-shows`}>
          <SearchSectionHeader
            onViewAll={() => {
              capturePostHogEvent(AnalyticsEvent.searchViewAllTapped, { tab: 'events' });
              onViewAllShows();
            }}
            testID={`${testID}-shows-header`}
            title="UPCOMING SHOWS"
            variant="section"
          />
          <PageSwipeGuard style={styles.bleed} testID={`${testID}-shows-rail`}>
            <ScrollView contentContainerStyle={styles.eventRail} horizontal showsHorizontalScrollIndicator={false}>
              {upcoming.map((event) => (
                <View key={event.id} style={{ width: EVENT_CARD_WIDTH }}>
                  {renderEventCard(event, 'rail')}
                </View>
              ))}
            </ScrollView>
          </PageSwipeGuard>
        </View>
      ) : null}
    </ScrollView>
  );

  // TYPING lists cards, a rule, then collectors.
  const renderSuggestions = () => (
    <ScrollView
      contentContainerStyle={[styles.fieldActive, { paddingBottom: bottomPadding }]}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      style={styles.body}
      testID={`${testID}-suggestions`}
    >
      {tab === 'sealed' ? (
        <SealedSuggestions onOpenResult={openResult} query={text} scope={scope} testID={testID} />
      ) : null}
      {cardSuggestions.map((result) => (
        <CardSuggestionRow key={result.id} onPress={openResult} result={result} testID={testID} />
      ))}
      {cardSuggestions.length > 0 && peopleSuggestions.length > 0 ? (
        <View style={[styles.divider, { backgroundColor: theme.colors.gray200 }]} testID={`${testID}-suggestion-rule`} />
      ) : null}
      {peopleSuggestions.map((profile) => {
        const name = profile.displayName || (profile.handle ? `@${profile.handle}` : 'Collector');
        return (
          <SearchSuggestionRow
            accessibilityLabel={`Open ${name}'s profile`}
            key={profile.userID}
            leading={<Avatar initials={initialsOf(profile)} size={SUGGESTION_AVATAR} uri={profile.avatarURL} />}
            onPress={() => openProfile(profile)}
            subtitle={profile.handle && profile.displayName ? `@${profile.handle}` : null}
            testID={`${testID}-suggestion-person-${profile.userID}`}
            title={name}
          />
        );
      })}
      {suggestLoading && cardSuggestions.length === 0 && peopleSuggestions.length === 0 ? (
        <InlineLoader testID={`${testID}-suggest-loading`} />
      ) : null}
    </ScrollView>
  );

  const cardResults = smart.isActive ? smart.results : cards.results;
  const renderCardsHeader = () => {
    const shownSets = setsExpanded ? matchingSets : matchingSets.slice(0, MATCHING_SETS_PREVIEW);
    const shownPeople = matchingPeople.slice(0, MATCHING_PEOPLE_PREVIEW);
    // Nothing to show: no header, so the grid sits right under the tabs (it was an empty
    // 12pt band once the chips went).
    const relaxedMessage = smart.relaxedMessage;
    if (!relaxedMessage && !(smart.isQuestion && onAskAssistant) && shownSets.length === 0 && shownPeople.length === 0) {
      return null;
    }
    return (
      <View style={styles.resultsHeader} testID={`${testID}-results-header`}>
        {/* Nothing matched as read: the server loosened the search and says how. */}
        {relaxedMessage ? (
          <Text
            style={[theme.typography.caption, styles.relaxedNote, { color: theme.colors.gray600 }]}
            testID={`${testID}-relaxed-note`}
          >
            {relaxedMessage}
          </Text>
        ) : null}
        {/* No interpretation chips on Search: one plain list, Amazon-style (owner, 12/6). */}
        {smart.isQuestion && onAskAssistant ? (
          <AskEkalightRow
            onPress={() => onAskAssistant(submitted.trim(), gameOrNull)}
            question={submitted.trim()}
            testID={`${testID}-ask-ekalight`}
          />
        ) : null}
        {shownPeople.length > 0 ? (
          <View style={styles.setsSection} testID={`${testID}-all-people`}>
            <SearchSectionHeader
              onViewAll={() => selectTab('people')}
              testID={`${testID}-all-people-header`}
              title="COLLECTORS"
            />
            {shownPeople.map((profile) => (
              <SearchPersonRow
                key={profile.userID}
                onPress={openProfile}
                profile={profile}
                testID={`${testID}-all-person-${profile.userID}`}
              />
            ))}
          </View>
        ) : null}
        {shownSets.length > 0 ? (
          <View style={styles.setsSection} testID={`${testID}-sets`}>
            <SearchSectionHeader
              countLabel={resultsCountLabel(matchingSets.length)}
              onViewAll={matchingSets.length > MATCHING_SETS_PREVIEW && !setsExpanded ? () => setSetsExpanded(true) : undefined}
              testID={`${testID}-sets-header`}
              title="SETS"
            />
            {shownSets.map(({ expansion, game }) => (
              <SearchSetCard
                completion={null}
                key={`${game}-${expansion.id}`}
                logoUrl={expansion.imageUrl}
                name={expansion.name}
                onPress={() => onSelectExpansion(expansion, game)}
                releaseDate={expansion.releaseDate}
                setValue={expansion.setValue ?? null}
                testID={`${testID}-set-${game}-${expansion.id}`}
              />
            ))}
          </View>
        ) : null}
        {(shownSets.length > 0 || shownPeople.length > 0) && cardResults.length > 0 ? (
          <SearchSectionHeader testID={`${testID}-cards-header`} title="CARDS" />
        ) : null}
      </View>
    );
  };

  const renderCardsTab = () => {
    if (smartOwnsResults && smart.isLoading) {
      return <SmartSearchLoader testID={`${testID}-cards-loading`} />;
    }
    if (smartOwnsResults && smart.isError) {
      return (
        <StateCard
          actionLabel="Try again"
          actionTestID={`${testID}-smart-retry`}
          centered
          message="The search took too long or hit a problem."
          onActionPress={smart.retry}
          onSecondaryActionPress={() => setNameMatchesFor(submitted)}
          secondaryActionLabel="Show name matches instead"
          secondaryActionTestID={`${testID}-smart-name-matches`}
          style={styles.stateCard}
          testID={`${testID}-smart-error`}
          title="Couldn't finish that search"
        />
      );
    }
    if (smartOwnsResults && smart.results.length === 0) {
      return (
        <StateCard
          centered
          message="Try fewer details, or another game in Filters."
          style={styles.stateCard}
          testID={`${testID}-smart-empty`}
          title="No cards match that search"
        />
      );
    }
    // Until the submitted query lands, `cards.results` are the PREVIOUS query's:
    // showing them then swapping read as the search running twice.
    const cardsPending = cards.query !== submitted || cards.isStale || (cards.isLoading && cards.results.length === 0);
    if (!smart.isActive && cardsPending) {
      return <InlineLoader style={styles.inlineLoader} testID={`${testID}-cards-loading`} />;
    }
    if (!smart.isActive && cards.errorMessage) {
      return (
        <StateCard
          actionLabel="Retry"
          centered
          message={cards.errorMessage}
          onActionPress={cards.retry}
          style={styles.stateCard}
          testID={`${testID}-cards-error`}
          title="Search unavailable"
        />
      );
    }
    if (!smart.isActive && cards.priceIndexPending && cards.results.length === 0) {
      return (
        <StateCard
          actionLabel="Try again"
          centered
          message="Preparing filters… try again in a moment."
          onActionPress={cards.retry}
          style={styles.stateCard}
          testID={`${testID}-cards-pending`}
          title="Almost ready"
        />
      );
    }
    const tooShort = submitted.trim().length < MIN_QUERY_LENGTH && !filters.rarity && !cards.hasActiveQuery;
    // A question with no card matches still offers the Ask row (the grid's header).
    const showsAskRow = smart.isQuestion && onAskAssistant != null;
    if (
      cardResults.length === 0 &&
      matchingSets.length === 0 &&
      matchingPeople.length === 0 &&
      !showsAskRow &&
      (cards.hasSearched || smart.isActive || tooShort)
    ) {
      return (
        <StateCard
          centered
          message="Try a shorter search, another game in Filters, or the SEALED and COLLECTORS filters."
          style={styles.stateCard}
          testID={`${testID}-cards-empty`}
          title="No matching cards"
        />
      );
    }
    return (
      <CatalogResultsGrid
        header={renderCardsHeader()}
        isLoadingMore={smart.isActive ? smart.isLoadingMore : cards.isLoadingMore}
        onEndReached={smart.isActive ? smart.loadMore : cards.loadMore}
        onOpenResult={openResult}
        results={cardResults}
        showGameTags={scope === 'all' && resultsSpanMultipleGames(cardResults)}
        testID={`${testID}-cards`}
        variant="cardGrid"
      />
    );
  };

  const renderResults = () => (
    <>
      <View style={[styles.body, cardsTab ? null : styles.hidden]}>{renderCardsTab()}</View>
      {visited.has('sealed') ? (
        <View style={[styles.body, tab === 'sealed' ? null : styles.hidden]}>
          <SealedResults
            filters={sealedFilterOptions}
            onOpenResult={openResult}
            query={submitted}
            scope={scope}
            testID={testID}
          />
        </View>
      ) : null}
      {visited.has('people') ? (
        <View style={[styles.body, tab === 'people' ? null : styles.hidden]}>
          <PeopleSearchResults
            enabled
            onOpenHolding={onOpenHolding}
            onOpenProfile={openProfile}
            query={submitted}
            testID={`${testID}-people`}
            viewerId={viewerId}
          />
        </View>
      ) : null}
    </>
  );

  const screen = (
    <Reanimated.View style={[styles.screen, { backgroundColor: theme.colors.gray0 }, inPageBack.style]} testID={testID}>
      {renderHeader()}
      {phase === 'typing' ? renderSuggestions() : phase === 'results' ? renderResults() : renderLanding()}
      <CatalogSearchFilterSheet
        active={filters}
        games={games.length > 0 ? games : CARD_GAMES}
        onApply={(next) => {
          capturePostHogEvent(AnalyticsEvent.searchFiltersApplied, {
            sort: next.sort,
            game_count: next.games.length,
            has_rarity: next.rarity !== null,
            condition: next.condition,
            language: next.language ?? 'all',
            has_price_range: next.priceMin !== null || next.priceMax !== null,
          });
          setFilters(next);
          setFilterOpen(false);
        }}
        onClose={() => setFilterOpen(false)}
        visible={filterOpen}
      />
    </Reanimated.View>
  );
  if (!inPageBack.gesture) {
    return screen;
  }
  // The gray-0 backing is what a back swipe reveals as the page slides off.
  return (
    <View style={[styles.screen, styles.backSwipeClip, { backgroundColor: theme.colors.gray0 }]}>
      <GestureDetector gesture={inPageBack.gesture}>{screen}</GestureDetector>
    </View>
  );
}

function CardSuggestionRow({
  onPress,
  result,
  sealed = false,
  testID,
}: {
  onPress: (result: CatalogSearchResult) => void;
  result: CatalogSearchResult;
  sealed?: boolean;
  testID: string;
}) {
  const uri = result.smallImageUrl ?? result.imageUrl;
  return (
    <SearchSuggestionRow
      accessibilityLabel={`Open ${result.name}`}
      leading={<CardThumbnail accessibilityLabel={result.name} size="xs" source={uri ? { uri } : null} />}
      onPress={() => onPress(result)}
      subtitle={usdPrice(result)}
      testID={`${testID}-suggestion-card-${result.cardId}`}
      title={sealed ? result.name : suggestionTitle(result)}
      variant="card"
    />
  );
}

/** The results loader; a smart search running long adds a quiet "Still searching…". */
function SmartSearchLoader({ testID }: { testID: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SMART_SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return <InlineLoader label={slow ? 'Still searching…' : undefined} style={styles.inlineLoader} testID={testID} />;
}

/** SEALED's typing rows: mounted only while SEALED is picked, so its search only runs then. */
function SealedSuggestions({
  onOpenResult,
  query,
  scope,
  testID,
}: {
  onOpenResult: (result: CatalogSearchResult) => void;
  query: string;
  scope: CatalogSearchScope;
  testID: string;
}) {
  const sealed = useCatalogCardSearch({ scope, sealed: true, analytics: false });
  const { setQuery } = sealed;
  useEffect(() => {
    setQuery(query);
  }, [query, setQuery]);
  if (sealed.isLoading && sealed.results.length === 0) {
    return <InlineLoader testID={`${testID}-suggest-loading`} />;
  }
  return (
    <>
      {sealed.results.slice(0, SUGGESTION_LIMIT).map((result) => (
        <CardSuggestionRow key={result.id} onPress={onOpenResult} result={result} sealed testID={testID} />
      ))}
    </>
  );
}

/** The SEALED results tab: mounted on its first visit, so its search only runs then. */
function SealedResults({
  query,
  scope,
  filters,
  onOpenResult,
  testID,
}: {
  query: string;
  scope: CatalogSearchScope;
  /** Sort and price only: sealed product has no condition or grade. */
  filters: SearchFilterOptions;
  onOpenResult: (result: CatalogSearchResult) => void;
  testID: string;
}) {
  const sealed = useCatalogCardSearch({ filters, initialQuery: query, scope, sealed: true });
  if (sealed.errorMessage) {
    return (
      <StateCard
        actionLabel="Retry"
        centered
        message={sealed.errorMessage}
        onActionPress={sealed.retry}
        style={styles.stateCard}
        testID={`${testID}-sealed-error`}
        title="Search unavailable"
      />
    );
  }
  if (!sealed.hasSearched && sealed.results.length === 0) {
    return <InlineLoader style={styles.inlineLoader} testID={`${testID}-sealed-loading`} />;
  }
  if (sealed.results.length === 0 && sealed.priceIndexPending) {
    return (
      <StateCard
        actionLabel="Try again"
        centered
        message="Preparing filters… try again in a moment."
        onActionPress={sealed.retry}
        style={styles.stateCard}
        testID={`${testID}-sealed-pending`}
        title="Almost ready"
      />
    );
  }
  if (sealed.results.length === 0) {
    return (
      <StateCard centered message="No sealed products match." style={styles.stateCard} testID={`${testID}-sealed-empty`} title="No sealed" />
    );
  }
  return (
    <CatalogResultsGrid
      isLoadingMore={sealed.isLoadingMore}
      onEndReached={sealed.loadMore}
      onOpenResult={onOpenResult}
      results={sealed.results}
      testID={`${testID}-sealed-results`}
      variant="cardGrid"
    />
  );
}

const styles = StyleSheet.create({
  relaxedNote: {
    paddingHorizontal: layout.pageGutter,
  },
  bleed: {
    marginHorizontal: -layout.pageGutter,
  },
  bleedContent: {
    paddingHorizontal: layout.pageGutter,
  },
  body: {
    flex: 1,
  },
  chip: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: borderWidths.containerRule,
    flexDirection: 'row',
    gap: spacing.xxxs,
    // 12 / 8 with the stroke inside.
    paddingHorizontal: spacing.xs - borderWidths.containerRule,
    paddingVertical: spacing.xxs - borderWidths.containerRule,
  },
  chipRow: {
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  chipRows: {
    gap: spacing.xxs,
  },
  eventRail: {
    gap: spacing.xs,
    paddingHorizontal: layout.pageGutter,
  },
  cardGrid: {
    backgroundColor: cardGrid.background,
  },
  cardGridCell: {
    backgroundColor: cardGrid.tileFill,
    flex: 1,
    overflow: 'hidden',
  },
  cardGridLastRow: {
    paddingBottom: cardGrid.gap,
  },
  // Tiles run flush to the screen edges, so only the corners facing the centre gap round.
  cardGridLeading: {
    borderBottomRightRadius: cardGrid.tileRadius,
    borderCurve: 'continuous',
    borderTopRightRadius: cardGrid.tileRadius,
  },
  cardGridRow: {
    flexDirection: 'row',
    gap: cardGrid.gap,
    paddingTop: cardGrid.gap,
  },
  cardGridSpacer: {
    flex: 1,
  },
  cardGridTrailing: {
    borderBottomLeftRadius: cardGrid.tileRadius,
    borderCurve: 'continuous',
    borderTopLeftRadius: cardGrid.tileRadius,
  },
  divider: {
    height: borderWidths.containerRule,
  },
  // Figma 6986:16991: rows 20 apart, 24 under the rail.
  fieldActive: {
    gap: spacing.md,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.lg,
  },
  fieldTrailing: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  filterBadge: {
    position: 'absolute',
    right: BADGE_OVERHANG,
    top: BADGE_OVERHANG,
  },
  field: {
    flex: 1,
  },
  appliedFilters: {
    marginTop: spacing.xs,
  },
  // Figma 6813:15709: the tab rail 28 under the applied-filter chips.
  tabsUnderChips: {
    marginTop: spacing.xl,
  },
  // Figma 6813:14257: the tab rail about 12 under the field.
  tabsUnderField: {
    marginTop: spacing.xs,
  },
  hidden: {
    display: 'none',
  },
  inlineLoader: {
    marginTop: spacing.lg,
  },
  landing: {
    gap: spacing.xxxl,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.lg,
  },
  // UPCOMING SHOWS, CARDS, SEALED: header 12 over its content.
  railSection: {
    gap: spacing.xs,
  },
  sealedCell: {
    flexBasis: '45%',
    flexGrow: 1,
  },
  sealedGrid: {
    columnGap: spacing.xxs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing.xs,
  },
  resultsHeader: {
    gap: spacing.lg,
    paddingTop: spacing.xs,
  },
  screen: {
    flex: 1,
  },
  backSwipeClip: {
    overflow: 'hidden',
  },
  // Figma 7037:20603: back, field and filter 16 apart.
  searchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: layout.pageGutter,
  },
  fieldBottomGap: {
    height: spacing.xxs,
  },
  livePill: {
    marginTop: LIVE_SHOW_PILL_GAP,
    paddingHorizontal: layout.pageGutter,
  },
  section: {
    gap: spacing.sm,
  },
  sectionHeader: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  setsSection: {
    gap: spacing.xxs,
  },
  stateCard: {
    marginHorizontal: layout.pageGutter,
    marginTop: spacing.lg,
  },
  textRail: {
    marginTop: spacing.lg,
  },
});
