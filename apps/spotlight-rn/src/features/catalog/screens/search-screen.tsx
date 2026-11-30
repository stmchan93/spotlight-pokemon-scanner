import { FilterList, GraphUp, NavArrowLeft, NavArrowRight } from 'iconoir-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type TextInput,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
  CountBadge,
  GlassNavBubble,
  InlineLoader,
  InventoryCardTile,
  PillButton,
  SearchField,
  StateCard,
  Text,
  borderWidths,
  cardGrid,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  layout,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { ScanPill } from '@/components/scan-pill';
import type { UserProfile } from '@/features/auth/auth-models';
import { useAssistantPageContext } from '@/features/assistant/page-context/assistant-page-context';
import { AppliedFilterChips } from '@/features/catalog/components/applied-filter-chips';
import { AskEkalightRow } from '@/features/catalog/components/ask-ekalight-row';
import { CatalogResultsGrid, resultsSpanMultipleGames } from '@/features/catalog/components/catalog-results-grid';
import { CatalogSearchFilterSheet } from '@/features/catalog/components/catalog-search-filter-sheet';
import { SearchRailTile } from '@/features/catalog/components/search-rail-tile';
import { SearchSectionHeader } from '@/features/catalog/components/search-section-header';
import { SearchSetCard } from '@/features/catalog/components/search-set-card';
import { SmartSearchChips } from '@/features/catalog/components/smart-search-chips';
import {
  MIN_QUERY_LENGTH,
  useCatalogCardSearch,
  type CatalogSearchScope,
  type SearchFilterOptions,
} from '@/features/catalog/hooks/use-catalog-card-search';
import { useGameExpansions } from '@/features/catalog/hooks/use-game-expansions';
import { useSealedRail, useSinglesRail } from '@/features/catalog/hooks/use-search-landing-previews';
import { useSmartCatalogSearch } from '@/features/catalog/hooks/use-smart-catalog-search';
import { useTrendingSearches } from '@/features/catalog/hooks/use-trending-searches';
import { useRecentSearches } from '@/features/catalog/recent-searches-store';
import {
  appliedFilterChips,
  hasServerOnlyFilters,
  removeAppliedFilter,
  searchFiltersScope,
  searchFiltersToOptions,
  useSessionSearchFilters,
} from '@/features/catalog/search-filters';
import { resultsCountLabel, singlesSourceSets } from '@/features/catalog/search-landing';
import { sortNewestFirst } from '@/features/catalog/set-progress';
import { EventListCard } from '@/features/events/components/event-list-card';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { matchesEventToggles, useEventToggles } from '@/features/events/event-toggles';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { useHotCards } from '@/features/meta-feed/hooks/use-meta-feed';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { PeopleSearchResults } from '@/features/profile/components/people-search-results';
import { useAuth } from '@/providers/auth-provider';
import { useAppServices } from '@/providers/app-providers';

/** Figma 6769:10717: the results filter chips. COLLECTORS is the people search. */
export type SearchResultsTab = 'cards' | 'sealed' | 'people' | 'events';
const RESULTS_TABS = [
  { label: 'Cards', value: 'cards' },
  { label: 'Collectors', value: 'people' },
  { label: 'Events', value: 'events' },
  { label: 'Sealed', value: 'sealed' },
] as const;

const PLACEHOLDER = 'Search cards, collectors, and events';
const LANDING_TILE_COUNT = 4;
const SUGGESTION_LIMIT = 8;
const MATCHING_SETS_PREVIEW = 3;
const EVENT_CARD_WIDTH = 316;
/** Field-row glyphs: the 20pt filter / search icons, the 24pt back chevron (Figma 6813:16118). */
const FIELD_GLYPH = 20;
const BACK_GLYPH = 24;
const CHIP_GLYPH = 16;
/** The count badge overhangs the filter button's top-right corner by 6 (Figma 6813:15745). */
const BADGE_OVERHANG = -6;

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

function eventMatches(event: SpotlightEvent, needle: string): boolean {
  return [event.title, event.shortTitle, event.venue, event.city, event.address].some((field) =>
    normalizeForMatch(field ?? '').includes(needle),
  );
}

/** The EVENTS results' empty card for each SAVED / PAST EVENTS combination. */
function eventsEmptyState(savedOnly: boolean, pastOnly: boolean, prefix: string, browsing = false) {
  if (savedOnly && pastOnly) {
    return { testID: `${prefix}-saved-past-empty`, title: 'No saved past shows', message: 'None of your saved shows that match have wrapped.' };
  }
  if (savedOnly) {
    return { testID: `${prefix}-saved-empty`, title: 'No saved shows match', message: 'Tap the heart on a show to save it.' };
  }
  if (pastOnly) {
    return { testID: `${prefix}-past-empty`, title: 'No past shows match', message: 'Turn off PAST EVENTS to see upcoming shows.' };
  }
  if (browsing) {
    return { testID: `${prefix}-empty`, title: 'No upcoming shows', message: 'Check back soon, or turn on PAST EVENTS.' };
  }
  return { testID: `${prefix}-empty`, title: 'No matching shows', message: 'Try a city or venue name.' };
}

/** LANDING → FOCUSED (empty field) → TYPING (suggestions) → RESULTS. */
type Phase = 'landing' | 'focused' | 'typing' | 'results';

export type SearchScreenProps = {
  /** `tab`: the bottom-bar Search. `sheet`: the /catalog/search sheet, with a close button. */
  mode: 'tab' | 'sheet';
  onClose: () => void;
  onOpenCard: (result: CatalogSearchResult) => void;
  /** A card known only by id (TRENDING CARDS). */
  onOpenCardId: (cardId: string, imageUrl: string | null) => void;
  onOpenProfile: (profile: UserProfile) => void;
  onOpenHolding: (profile: UserProfile, entry: InventoryCardEntry) => void;
  onOpenEvent: (event: SpotlightEvent) => void;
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
 *    SEARCHES, UPCOMING SHOWS, TRENDING CARDS and SEALED.
 * 2. FOCUSED: a back chevron, then RECENT and TRENDING only.
 * 3. TYPING: suggestion rows (›) for what is typed, above RECENT and TRENDING.
 * 4. RESULTS: the applied-filter chips, then CARDS | SEALED | COLLECTORS |
 *    EVENTS. The filter sheet holds sort, games + rarity, condition and price;
 *    its choices last for the app session.
 * A landing VIEW ALL never leaves Search: it opens RESULTS as an empty-query
 * browse on the matching chip, with its sort applied as a normal chip. The
 * back chevron returns to the landing and puts the sort back as it was.
 */
export function SearchScreen({
  mode,
  onClose,
  onOpenCard,
  onOpenCardId,
  onOpenProfile,
  onOpenHolding,
  onOpenEvent,
  onSelectExpansion,
  onAskAssistant,
  initialQuery = '',
  initialTab = 'cards',
  initialFocusText,
  testID = 'search',
}: SearchScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const { spotlightRepository } = useAppServices();
  const auth = useAuth();
  const viewerId = auth.currentUser?.id ?? null;
  const fieldRef = useRef<TextInput>(null);

  const [text, setText] = useState(initialFocusText ?? initialQuery);
  const [submitted, setSubmitted] = useState(initialQuery.trim());
  const [focused, setFocused] = useState(initialFocusText != null);
  const [tab, setTab] = useState<SearchResultsTab>(initialTab);
  const [visited, setVisited] = useState<ReadonlySet<SearchResultsTab>>(() => new Set(['cards', initialTab]));
  const [filters, setFilters] = useSessionSearchFilters();
  const [filterOpen, setFilterOpen] = useState(false);
  const [setsExpanded, setSetsExpanded] = useState(false);
  // A landing VIEW ALL: RESULTS with no query. `priorSort` is put back on exit.
  const [browse, setBrowse] = useState<{ priorSort: CatalogSearchSort } | null>(null);

  const scope = searchFiltersScope(filters);
  const gameOrNull: CardGame | null = scope === 'all' ? null : scope;
  const phase: Phase = focused ? (text.trim() ? 'typing' : 'focused') : submitted || browse ? 'results' : 'landing';
  // The hidden CARDS tab only browses once it has been shown (not behind SEALED's VIEW ALL).
  const browsingCards = browse != null && !submitted && visited.has('cards');
  const filterOptions = useMemo(() => searchFiltersToOptions(filters), [filters]);
  const sealedFilterOptions = useMemo(() => searchFiltersToOptions(filters, { sealed: true }), [filters]);
  const filterChips = useMemo(() => appliedFilterChips(filters), [filters]);

  const recent = useRecentSearches();
  const trending = useTrendingSearches(gameOrNull);
  const { savedIds, toggle: toggleSavedEvent } = useSavedEvents();
  // EVENTS results: the Events page's SAVED / PAST EVENTS chips (hidden for guests).
  const { isGuest, savedOnly, pastOnly, toggleSaved, togglePast } = useEventToggles();

  // RESULTS: cards (plain or smart); SEALED, COLLECTORS and EVENTS mount on first visit.
  // The rarity only applies to a submitted query or a browse, so the landing never searches.
  const cards = useCatalogCardSearch({
    allowEmptyQuery: browsingCards,
    filters: filterOptions,
    scope,
    rarityBucket: submitted || browsingCards ? filters.rarity : null,
  });
  // Enabled for the whole submitted query (not just the results phase), so
  // refocusing the field does not drop and re-ask the model. It cannot sort,
  // price-filter or grade-filter, so it stands down while those are on.
  const smart = useSmartCatalogSearch({
    enabled: submitted.length > 0 && !hasServerOnlyFilters(filters),
    query: submitted,
    scope,
  });
  // SUGGEST: a live card search under the field for name suggestions.
  const live = useCatalogCardSearch({ scope });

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
    live.setQuery(focused ? text : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setQuery is stable.
  }, [focused, text]);

  useAssistantPageContext(() => ({
    kind: 'search',
    game: gameOrNull,
    params: { query: submitted, tab },
    label: submitted.trim() ? `Search: ${submitted.trim()}` : null,
  }));

  // LANDING reads.
  const { events } = useSpotlightEvents(phase === 'landing' || visited.has('events'));
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = useMemo(() => events.filter((event) => isUpcoming(event, today)), [events, today]);
  // EVENTS tab: shows whose name or place matches, upcoming first. A browse
  // (no query) takes every show from the same already-loaded list.
  const eventNeedle = normalizeForMatch(submitted.trim());
  const matchingEvents = useMemo(() => {
    if (!eventNeedle && !browse) {
      return [] as SpotlightEvent[];
    }
    const hits = eventNeedle ? events.filter((event) => eventMatches(event, eventNeedle)) : events;
    return [...hits.filter((event) => isUpcoming(event, today)), ...hits.filter((event) => !isUpcoming(event, today))];
  }, [browse, eventNeedle, events, today]);
  // Both chips off: a query keeps every match (upcoming first), as before the
  // chips; a browse keeps upcoming shows, like the landing rail.
  const shownEvents = useMemo(
    () =>
      matchingEvents.filter((event) =>
        matchesEventToggles(event, { savedOnly, pastOnly }, savedIds, eventNeedle ? 'all' : 'upcoming'),
      ),
    [eventNeedle, matchingEvents, pastOnly, savedIds, savedOnly],
  );
  const hot = useHotCards(gameOrNull ? { game: gameOrNull } : undefined, { enabled: phase === 'landing' });
  const hotCards = (hot.data?.items ?? []).slice(0, LANDING_TILE_COUNT);
  const sealedRail = useSealedRail(scope, phase === 'landing');
  const { byGame, games } = useGameExpansions();
  // PRICIEST CARDS when there is no trending data yet (hot cards need enough
  // traffic): the newest set's priciest cards, so the landing always shows cards.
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
    phase === 'landing' && hotCards.length === 0 ? singlesSourceSets(landingSets) : [],
    gameBySet,
  );
  const fallbackCards = singles.results.slice(0, LANDING_TILE_COUNT);

  // RESULTS: sets whose name matches, above the cards.
  const matchingSets = useMemo(() => {
    const needle = normalizeForMatch(submitted.trim());
    if (needle.length < 2 || smart.isActive) {
      return [] as { expansion: ExpansionRecord; game: CardGame }[];
    }
    const pool = filters.games.length > 0 ? filters.games : games;
    return pool.flatMap((game) =>
      (byGame[game] ?? [])
        .filter((expansion) => normalizeForMatch(expansion.name).includes(needle))
        .map((expansion) => ({ expansion, game })),
    );
  }, [byGame, filters.games, games, smart.isActive, submitted]);

  const commit = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) {
        return;
      }
      setText(trimmed);
      setSubmitted(trimmed);
      setTab('cards');
      // A query typed during a browse ends it; its sort stays as a removable chip.
      setBrowse(null);
      setVisited((current) => (current.has('cards') ? current : new Set([...current, 'cards'])));
      setFocused(false);
      fieldRef.current?.blur();
      Keyboard.dismiss();
      recent.add(trimmed);
      void spotlightRepository.logSearchEvent(trimmed, gameOrNull);
    },
    [gameOrNull, recent, spotlightRepository],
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
    setTab('cards');
    setVisited(new Set(['cards']));
  };

  // A landing VIEW ALL: RESULTS on `next` with no query, sorted by `sort`.
  const viewAll = (next: SearchResultsTab, sort?: Exclude<CatalogSearchSort, 'relevance'>) => {
    Keyboard.dismiss();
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

  const selectTab = (next: SearchResultsTab) => {
    setVisited((current) => (current.has(next) ? current : new Set([...current, next])));
    if (next === 'events') {
      Keyboard.dismiss();
    }
    setTab(next);
  };

  const openResult = (result: CatalogSearchResult) => {
    Keyboard.dismiss();
    onOpenCard(result);
  };

  // SUGGEST rows: what you typed matched against your history, trending, then card names.
  const suggestions = useMemo(() => {
    const needle = text.trim().toLowerCase();
    const seen = new Set<string>();
    const out: { label: string; kind: 'recent' | 'trending' | 'card' }[] = [];
    const push = (label: string, kind: 'recent' | 'trending' | 'card') => {
      const key = label.trim().toLowerCase();
      if (!key || seen.has(key) || out.length >= SUGGESTION_LIMIT) {
        return;
      }
      seen.add(key);
      out.push({ label: label.trim(), kind });
    };
    if (!needle) {
      return out;
    }
    recent.items.filter((item) => item.toLowerCase().includes(needle)).forEach((item) => push(item, 'recent'));
    trending.filter((item) => item.query.toLowerCase().includes(needle)).forEach((item) => push(item.query, 'trending'));
    live.results.forEach((result) => push(result.name, 'card'));
    return out;
  }, [live.results, recent.items, text, trending]);

  // One per applied-filter chip, so the badge and the chips agree.
  const filterCount = filterChips.length;
  const fieldActive = phase === 'focused' || phase === 'typing';

  const renderHeader = () => (
    <View style={{ paddingTop: insets.top }}>
      {fieldActive ? null : (
        // Figma 6769:10724: SCAN top-left, the filter button top-right.
        <View style={styles.toolbarRow}>
          <ScanPill frostTone="onLight" testID={`${testID}-scan`} />
          <View>
            {/* Figma 6769:7849: the 44pt glass circle, like the SCAN pill beside it. */}
            <GlassNavBubble
              accessibilityLabel={filterCount ? `Filters, ${filterCount} on` : 'Filters'}
              material="frost"
              frostTone="onLight"
              onPress={() => {
                Keyboard.dismiss();
                setFilterOpen(true);
              }}
              size="medium"
              testID={`${testID}-filter`}
            >
              <FilterList
                color={filterCount ? theme.colors.purple500 : theme.colors.gray900}
                height={glassNavBubbleGlyphSize}
                strokeWidth={glassNavBubbleGlyphStrokeWidth}
                width={glassNavBubbleGlyphSize}
              />
            </GlassNavBubble>
            <CountBadge count={filterCount} style={styles.filterBadge} testID={`${testID}-filter-badge`} />
          </View>
        </View>
      )}
      <View style={styles.searchRow}>
        {fieldActive || (phase === 'results' && browse) ? (
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={spacing.xxs}
            // In a browse's RESULTS, back is the way out to the landing.
            onPress={fieldActive ? leaveField : clearSearch}
            testID={`${testID}-back`}
          >
            <NavArrowLeft color={theme.colors.gray900} height={BACK_GLYPH} strokeWidth={1.5} width={BACK_GLYPH} />
          </Pressable>
        ) : mode === 'sheet' ? (
          <ChromeBackButton glyph="close" onPress={onClose} testID={`${testID}-close`} />
        ) : null}
        <SearchField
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
          autoFocus={initialFocusText != null}
          onSubmitEditing={() => commit(text)}
          placeholder={PLACEHOLDER}
          ref={fieldRef}
          returnKeyType="search"
          size="collection"
          surface="muted"
          testID={`${testID}-field`}
          trailing={
            text ? (
              <Pressable
                accessibilityLabel="Clear search"
                accessibilityRole="button"
                hitSlop={8}
                onPress={clearSearch}
                testID={`${testID}-clear`}
              >
                <Text style={[theme.typography.caption, { color: theme.colors.gray500 }]}>✕</Text>
              </Pressable>
            ) : null
          }
          uppercasePlaceholder
          value={text}
        />
      </View>
      {phase === 'results' ? (
        <>
          {filterChips.length > 0 ? (
            <View style={styles.appliedFilters}>
              <AppliedFilterChips
                chips={filterChips}
                onRemove={(chipId) => setFilters(removeAppliedFilter(filters, chipId))}
                testID={`${testID}-applied-filters`}
              />
            </View>
          ) : null}
          <View style={filterChips.length > 0 ? styles.tabsUnderChips : styles.tabsUnderField}>
            {/* Figma 6769:7839-7842: single-select chips (black = on), 8 apart. */}
            <ScrollView
              contentContainerStyle={styles.resultChips}
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              testID={`${testID}-tabs`}
            >
              {RESULTS_TABS.map((item) => (
                <PillButton
                  key={item.value}
                  label={item.label}
                  labelRole="caption"
                  onPress={() => selectTab(item.value)}
                  selected={item.value === tab}
                  testID={`${testID}-tabs-tab-${item.value}`}
                  tone="filter"
                  uppercase
                />
              ))}
            </ScrollView>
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
        onPress={() => commit(item)}
        style={({ pressed }) => [
          styles.chip,
          kind === 'recent'
            ? { borderColor: theme.colors.gray200, borderWidth: 1 }
            : { backgroundColor: theme.colors.gray100 },
          { opacity: pressed ? 0.7 : 1 },
        ]}
        testID={`${testID}-${kind}-${item}`}
      >
        {kind === 'trending' ? <GraphUp color={theme.colors.gray900} height={CHIP_GLYPH} strokeWidth={1.5} width={CHIP_GLYPH} /> : null}
        <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{item}</Text>
      </Pressable>
    ));

  const renderEventCard = (event: SpotlightEvent, variant: 'list' | 'rail' = 'list') => (
    <EventListCard
      event={event}
      variant={variant}
      onPress={() => onOpenEvent(event)}
      onToggleSaved={isGuest ? undefined : () => toggleSavedEvent(event.id)}
      saved={savedIds.has(event.id)}
    />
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
          {/* Recent: one scrolling row. Trending: two rows that scroll together. */}
          <ScrollView
            contentContainerStyle={[styles.chipRow, styles.bleedContent]}
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            style={styles.bleed}
          >
            {renderChips(recent.items, 'recent')}
          </ScrollView>
        </View>
      ) : null}
      {trending.length > 0 ? (
        <View style={styles.section} testID={`${testID}-trending`}>
          <Text style={[theme.typography.bodyStrong, { color: theme.colors.gray900 }]}>TRENDING SEARCHES</Text>
          <ScrollView
            contentContainerStyle={styles.bleedContent}
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            style={styles.bleed}
          >
            <View style={styles.chipRows}>
              {splitInTwo(trending.map((item) => item.query)).map((row, index) => (
                <View key={index} style={styles.chipRow}>
                  {renderChips(row, 'trending')}
                </View>
              ))}
            </View>
          </ScrollView>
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
      contentContainerStyle={[styles.landing, { paddingBottom: insets.bottom + 120 }]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      testID={`${testID}-landing`}
    >
      {recent.items.length > 0 || trending.length > 0 ? <View style={styles.searchLists}>{renderSearchLists()}</View> : null}
      {upcoming.length > 0 ? (
        <View style={styles.railSection} testID={`${testID}-shows`}>
          <SearchSectionHeader
            onViewAll={() => viewAll('events')}
            testID={`${testID}-shows-header`}
            title="UPCOMING SHOWS"
            variant="section"
          />
          <ScrollView
            contentContainerStyle={styles.eventRail}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.bleed}
          >
            {upcoming.map((event) => (
              <View key={event.id} style={{ width: EVENT_CARD_WIDTH }}>
                {renderEventCard(event, 'rail')}
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {hotCards.length > 0 ? (
        <View style={styles.railSection} testID={`${testID}-trending-cards`}>
          <SearchSectionHeader
            onViewAll={() => viewAll('cards', 'trending')}
            testID={`${testID}-trending-cards-header`}
            title="TRENDING CARDS"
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
        // Priced, not trending: VIEW ALL is the price high→low browse.
        <View style={styles.railSection} testID={`${testID}-priciest`}>
          <SearchSectionHeader
            onViewAll={() => viewAll('cards', 'price_desc')}
            testID={`${testID}-priciest-header`}
            title="PRICIEST CARDS"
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
            onViewAll={() => viewAll('sealed', 'newest')}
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
    </ScrollView>
  );

  // FOCUSED (empty field) and TYPING: suggestion rows for what is typed, then RECENT and TRENDING.
  const renderFieldActive = () => (
    <ScrollView
      contentContainerStyle={[styles.fieldActive, { paddingTop: phase === 'typing' ? spacing.sm : spacing.lg }]}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      style={styles.body}
      testID={`${testID}-suggestions`}
    >
      {phase === 'typing' ? (
        <>
          <View style={styles.suggestionList}>
            {suggestions.map((item) => (
              <Pressable
                accessibilityLabel={`Search ${item.label}`}
                accessibilityRole="button"
                key={`${item.kind}-${item.label}`}
                onPress={() => commit(item.label)}
                style={({ pressed }) => [styles.suggestion, { opacity: pressed ? 0.6 : 1 }]}
                testID={`${testID}-suggestion-${item.label}`}
              >
                <Text numberOfLines={1} style={[theme.typography.chatBody, styles.suggestionLabel, { color: theme.colors.gray900 }]}>
                  {item.label}
                </Text>
                <NavArrowRight color={theme.colors.gray900} height={FIELD_GLYPH} strokeWidth={1.25} width={FIELD_GLYPH} />
              </Pressable>
            ))}
            {live.isLoading ? <InlineLoader testID={`${testID}-suggest-loading`} /> : null}
          </View>
          {recent.items.length > 0 || trending.length > 0 ? (
            <View style={[styles.divider, { backgroundColor: theme.colors.gray200 }]} />
          ) : null}
        </>
      ) : null}
      {renderSearchLists()}
    </ScrollView>
  );

  const cardResults = smart.isActive ? smart.results : cards.results;
  const renderCardsHeader = () => {
    const shownSets = setsExpanded ? matchingSets : matchingSets.slice(0, MATCHING_SETS_PREVIEW);
    if (!smart.isActive && !(smart.isQuestion && onAskAssistant) && shownSets.length === 0) {
      return null;
    }
    return (
      <View style={styles.resultsHeader}>
        {smart.isActive ? <SmartSearchChips chips={smart.chips} onRemove={smart.removeChip} testID={`${testID}-smart-chips`} /> : null}
        {smart.isQuestion && onAskAssistant ? (
          <AskEkalightRow
            onPress={() => onAskAssistant(submitted.trim(), gameOrNull)}
            question={submitted.trim()}
            testID={`${testID}-ask-ekalight`}
          />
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
        {shownSets.length > 0 && cardResults.length > 0 ? (
          <SearchSectionHeader testID={`${testID}-cards-header`} title="CARDS" />
        ) : null}
      </View>
    );
  };

  const renderCardsTab = () => {
    if (smart.isLoading || (cards.isLoading && cards.results.length === 0)) {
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
    // A browse whose last sort/filter chip was removed: the server returns nothing unfiltered.
    if (browse && !submitted && !cards.hasActiveQuery) {
      return (
        <StateCard
          centered
          message="Add a sort or filter, or type a search."
          style={styles.stateCard}
          testID={`${testID}-cards-browse-empty`}
          title="Nothing to browse"
        />
      );
    }
    const tooShort = submitted.trim().length < MIN_QUERY_LENGTH && !filters.rarity && !cards.hasActiveQuery;
    if (cardResults.length === 0 && matchingSets.length === 0 && (cards.hasSearched || smart.isActive || tooShort)) {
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
      <View style={[styles.body, tab === 'cards' ? null : styles.hidden]}>{renderCardsTab()}</View>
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
            onOpenProfile={(profile) => {
              Keyboard.dismiss();
              onOpenProfile(profile);
            }}
            query={submitted}
            testID={`${testID}-people`}
            viewerId={viewerId}
          />
        </View>
      ) : null}
      {visited.has('events') ? (
        <View style={[styles.body, tab === 'events' ? null : styles.hidden]} testID={`${testID}-events`}>
          {isGuest ? null : (
            <View style={styles.eventChips} testID={`${testID}-events-filters`}>
              <PillButton
                label="SAVED"
                labelRole="caption"
                onPress={toggleSaved}
                selected={savedOnly}
                testID={`${testID}-events-filter-saved`}
                tone="filled"
              />
              <PillButton
                label="PAST EVENTS"
                labelRole="caption"
                onPress={togglePast}
                selected={pastOnly}
                testID={`${testID}-events-filter-past`}
                tone="filled"
              />
            </View>
          )}
          {shownEvents.length > 0 ? (
            <ScrollView contentContainerStyle={[styles.eventList, { paddingBottom: insets.bottom + 120 }]}>
              {shownEvents.map((event) => (
                <View key={event.id}>{renderEventCard(event)}</View>
              ))}
            </ScrollView>
          ) : (
            <StateCard centered style={styles.stateCard} {...eventsEmptyState(savedOnly, pastOnly, `${testID}-events`, !eventNeedle)} />
          )}
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      {renderHeader()}
      {fieldActive ? renderFieldActive() : phase === 'results' ? renderResults() : renderLanding()}
      <CatalogSearchFilterSheet
        active={filters}
        games={games.length > 0 ? games : CARD_GAMES}
        onApply={(next) => {
          setFilters(next);
          setFilterOpen(false);
        }}
        onClose={() => setFilterOpen(false)}
        visible={filterOpen}
      />
    </View>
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
    borderRadius: 999,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipRow: {
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  chipRows: {
    gap: spacing.xxs,
  },
  // SAVED / PAST EVENTS, spaced like the Events page's chip row.
  eventChips: {
    flexDirection: 'row',
    gap: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.md,
  },
  eventList: {
    gap: spacing.xs,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.sm,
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
  fieldActive: {
    gap: spacing.lg,
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.pageGutter,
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
  tabsUnderChips: {
    marginTop: spacing.lg,
  },
  // Figma 6769:10712: the chips 8 under the field.
  tabsUnderField: {
    marginTop: spacing.xxs,
  },
  // 8 under the chips, so scrolled results don't butt against them (owner, 2026-11-29).
  resultChips: {
    gap: spacing.xxs,
    paddingBottom: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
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
  // UPCOMING SHOWS, TRENDING CARDS, SEALED: header 12 over its content.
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
  // RECENT over TRENDING sit 24 apart; the sections below them 40.
  searchLists: {
    gap: spacing.lg,
  },
  resultsHeader: {
    gap: spacing.lg,
    paddingTop: spacing.xs,
  },
  screen: {
    flex: 1,
  },
  searchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
  },
  toolbarRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    // Figma 6769:10710: the field sits 24 under the SCAN / filter row.
    paddingBottom: spacing.lg,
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
  suggestion: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
  },
  suggestionLabel: {
    flexShrink: 1,
  },
  suggestionList: {
    gap: spacing.md,
  },
});
