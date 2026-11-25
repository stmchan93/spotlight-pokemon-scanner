import { FilterList, GraphUp } from 'iconoir-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  type CardGame,
  type CatalogSearchResult,
  type ExpansionRecord,
  type InventoryCardEntry,
  type SpotlightEvent,
} from '@spotlight/api-client';
import {
  IconButton,
  InlineLoader,
  InventoryCardTile,
  PageTabs,
  SearchField,
  StateCard,
  Text,
  glassNavBubbleGlyphSize,
  layout,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import type { UserProfile } from '@/features/auth/auth-models';
import { useAssistantPageContext } from '@/features/assistant/page-context/assistant-page-context';
import { catalogSearchFilterLabel } from '@/features/catalog/catalog-search-filter';
import { AskEkalightRow } from '@/features/catalog/components/ask-ekalight-row';
import { CatalogResultsGrid, SearchResultTile } from '@/features/catalog/components/catalog-results-grid';
import { CatalogSearchFilterSheet, type SearchFilters } from '@/features/catalog/components/catalog-search-filter-sheet';
import { SearchSectionHeader } from '@/features/catalog/components/search-section-header';
import { SearchSetCard } from '@/features/catalog/components/search-set-card';
import { SmartSearchChips } from '@/features/catalog/components/smart-search-chips';
import {
  MIN_QUERY_LENGTH,
  useCatalogCardSearch,
  type CatalogSearchScope,
} from '@/features/catalog/hooks/use-catalog-card-search';
import { useGameExpansions } from '@/features/catalog/hooks/use-game-expansions';
import { useSealedRail } from '@/features/catalog/hooks/use-search-landing-previews';
import { useSmartCatalogSearch } from '@/features/catalog/hooks/use-smart-catalog-search';
import { useTrendingSearches } from '@/features/catalog/hooks/use-trending-searches';
import { useRecentSearches } from '@/features/catalog/recent-searches-store';
import { resultsCountLabel } from '@/features/catalog/search-landing';
import { EventListCard } from '@/features/events/components/event-list-card';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { useHotCards } from '@/features/meta-feed/hooks/use-meta-feed';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { PeopleSearchResults } from '@/features/profile/components/people-search-results';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { useAuth } from '@/providers/auth-provider';
import { useAppServices } from '@/providers/app-providers';

/** Figma 6771:12364: the results tabs. COLLECTORS is the people search. */
export type SearchResultsTab = 'cards' | 'sealed' | 'people' | 'events';
const RESULTS_TABS = [
  { label: 'Cards', value: 'cards' },
  { label: 'Sealed', value: 'sealed' },
  { label: 'Collectors', value: 'people' },
  { label: 'Events', value: 'events' },
] as const;

const PLACEHOLDER = 'Search cards, collectors';
const FIELD_HEIGHT = 40;
const LANDING_TILE_COUNT = 4;
const SUGGESTION_LIMIT = 8;
const MATCHING_SETS_PREVIEW = 3;
const EVENT_CARD_WIDTH = 316;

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

type Phase = 'landing' | 'suggest' | 'results';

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
  onSelectExpansion: (expansion: ExpansionRecord, game: CardGame) => void;
  /** VIEW ALL on SEALED. */
  onViewAllSealed: (game: CardGame | 'all') => void;
  /** VIEW ALL on UPCOMING SHOWS. */
  onViewAllEvents: () => void;
  /** A question typed in: open the chat with it sent. Absent hides the Ask row. */
  onAskAssistant?: (question: string, game: CardGame | null) => void;
  testID?: string;
};

/**
 * Search in three steps (Figma 6775:18675 → 6775:18382 → 6771:11904):
 * 1. LANDING: the field + filter button, then RECENT SEARCHES, TRENDING
 *    SEARCHES, UPCOMING SHOWS, TRENDING CARDS and SEALED.
 * 2. SUGGEST: while the field is focused, recent / trending / card-name
 *    suggestions for what is typed.
 * 3. RESULTS: a submitted query under CARDS | SEALED | COLLECTORS | EVENTS. The
 *    filter button picks the game (ALL by default) and a rarity.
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
  onViewAllSealed,
  onViewAllEvents,
  onAskAssistant,
  testID = 'search',
}: SearchScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const { spotlightRepository } = useAppServices();
  const auth = useAuth();
  const viewerId = auth.currentUser?.id ?? null;
  const fieldRef = useRef<TextInput>(null);

  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [focused, setFocused] = useState(false);
  const [tab, setTab] = useState<SearchResultsTab>('cards');
  const [visited, setVisited] = useState<ReadonlySet<SearchResultsTab>>(() => new Set(['cards']));
  const [filters, setFilters] = useState<SearchFilters>({ game: 'all', rarity: null });
  const [filterOpen, setFilterOpen] = useState(false);
  const [setsExpanded, setSetsExpanded] = useState(false);

  const scope = filters.game;
  const gameOrNull: CardGame | null = scope === 'all' ? null : scope;
  const phase: Phase = focused ? 'suggest' : submitted ? 'results' : 'landing';

  const recent = useRecentSearches();
  const trending = useTrendingSearches(gameOrNull);
  const { savedIds, toggle: toggleSavedEvent } = useSavedEvents();
  const { isGuest } = useGuestGate();

  // RESULTS: cards (plain or smart); SEALED, COLLECTORS and EVENTS mount on first visit.
  // The rarity only applies to a submitted query, so the landing never searches.
  const cards = useCatalogCardSearch({
    scope,
    rarityBucket: submitted && filters.rarity !== 'sealed' ? filters.rarity : null,
  });
  // Enabled for the whole submitted query (not just the results phase), so
  // refocusing the field does not drop and re-ask the model.
  const smart = useSmartCatalogSearch({ enabled: submitted.length > 0, query: submitted, scope });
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
  // EVENTS tab: shows whose name or place matches, upcoming first.
  const matchingEvents = useMemo(() => {
    const needle = normalizeForMatch(submitted.trim());
    if (!needle) {
      return [] as SpotlightEvent[];
    }
    const hits = events.filter((event) => eventMatches(event, needle));
    return [...hits.filter((event) => isUpcoming(event, today)), ...hits.filter((event) => !isUpcoming(event, today))];
  }, [events, submitted, today]);
  const hot = useHotCards(gameOrNull ? { game: gameOrNull } : undefined, { enabled: phase === 'landing' });
  const hotCards = (hot.data?.items ?? []).slice(0, LANDING_TILE_COUNT);
  const sealedRail = useSealedRail(scope, phase === 'landing');

  // RESULTS: sets whose name matches, above the cards.
  const { byGame, games } = useGameExpansions();
  const matchingSets = useMemo(() => {
    const needle = normalizeForMatch(submitted.trim());
    if (needle.length < 2 || smart.isActive) {
      return [] as { expansion: ExpansionRecord; game: CardGame }[];
    }
    const pool = scope === 'all' ? games : [scope];
    return pool.flatMap((game) =>
      (byGame[game] ?? [])
        .filter((expansion) => normalizeForMatch(expansion.name).includes(needle))
        .map((expansion) => ({ expansion, game })),
    );
  }, [byGame, games, scope, smart.isActive, submitted]);

  const commit = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) {
        return;
      }
      setText(trimmed);
      setSubmitted(trimmed);
      setTab('cards');
      setFocused(false);
      fieldRef.current?.blur();
      Keyboard.dismiss();
      recent.add(trimmed);
      void spotlightRepository.logSearchEvent(trimmed, gameOrNull);
    },
    [gameOrNull, recent, spotlightRepository],
  );

  const clearSearch = () => {
    setText('');
    setSubmitted('');
    setTab('cards');
    setVisited(new Set(['cards']));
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
      recent.items.forEach((item) => push(item, 'recent'));
      return out;
    }
    recent.items.filter((item) => item.toLowerCase().includes(needle)).forEach((item) => push(item, 'recent'));
    trending.filter((item) => item.query.toLowerCase().includes(needle)).forEach((item) => push(item.query, 'trending'));
    live.results.forEach((result) => push(result.name, 'card'));
    return out;
  }, [live.results, recent.items, text, trending]);

  // How many filters are on: the game (when not ALL) and the rarity.
  const filterLabel = (gameOrNull ? 1 : 0) + (catalogSearchFilterLabel(filters.rarity) ? 1 : 0);

  const renderHeader = () => (
    <View style={[styles.header, { paddingTop: insets.top + spacing.xxs }]}>
      <View style={styles.searchRow}>
        {mode === 'sheet' ? <ChromeBackButton glyph="close" onPress={onClose} testID={`${testID}-close`} /> : null}
        <SearchField
          containerStyle={styles.field}
          onBlur={() => setFocused(false)}
          onChangeText={setText}
          onFocus={() => setFocused(true)}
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
        <IconButton
          accessibilityLabel={filterLabel ? `Filters, ${filterLabel} on` : 'Filters'}
          onPress={() => {
            Keyboard.dismiss();
            setFilterOpen(true);
          }}
          selected={filterLabel > 0}
          shape="rounded"
          size={FIELD_HEIGHT}
          testID={`${testID}-filter`}
          variant="outlined"
        >
          <FilterList
            color={filterLabel ? theme.colors.purple500 : theme.colors.gray900}
            height={glassNavBubbleGlyphSize}
            strokeWidth={1.5}
            width={glassNavBubbleGlyphSize}
          />
        </IconButton>
      </View>
      {phase === 'results' ? (
        <PageTabs
          onChange={selectTab}
          tabs={RESULTS_TABS}
          testID={`${testID}-tabs`}
          uppercase
          value={tab}
          variant="underline"
        />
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
        {kind === 'trending' ? <GraphUp color={theme.colors.gray900} height={16} strokeWidth={1.5} width={16} /> : null}
        <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{item}</Text>
      </Pressable>
    ));

  const renderEventCard = (event: SpotlightEvent) => (
    <EventListCard
      event={event}
      onPress={() => onOpenEvent(event)}
      onToggleSaved={isGuest ? undefined : () => toggleSavedEvent(event.id)}
      saved={savedIds.has(event.id)}
    />
  );

  const renderLanding = () => (
    <ScrollView
      contentContainerStyle={[styles.landing, { paddingBottom: insets.bottom + 120 }]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      testID={`${testID}-landing`}
    >
      {recent.items.length > 0 ? (
        <View style={styles.section} testID={`${testID}-recent`}>
          <View style={styles.sectionHeader}>
            <Text style={[theme.typography.bodyStrong, { color: theme.colors.gray900 }]}>RECENT SEARCHES</Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={recent.clear} testID={`${testID}-recent-clear`}>
              <Text style={[theme.typography.captionMedium, { color: theme.colors.gray500 }]}>CLEAR</Text>
            </Pressable>
          </View>
          {/* Recent: one scrolling row. Trending: wraps. */}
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
          <View style={[styles.chipRow, styles.chipWrap]}>
            {renderChips(trending.map((item) => item.query), 'trending')}
          </View>
        </View>
      ) : null}
      {upcoming.length > 0 ? (
        <View style={styles.section} testID={`${testID}-shows`}>
          <SearchSectionHeader onViewAll={onViewAllEvents} testID={`${testID}-shows-header`} title="UPCOMING SHOWS" />
          <ScrollView
            contentContainerStyle={styles.eventRail}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.bleed}
          >
            {upcoming.map((event) => (
              <View key={event.id} style={{ width: EVENT_CARD_WIDTH }}>
                {renderEventCard(event)}
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {hotCards.length > 0 ? (
        <View style={styles.section} testID={`${testID}-trending-cards`}>
          <SearchSectionHeader testID={`${testID}-trending-cards-header`} title="TRENDING CARDS" />
          <View style={styles.grid}>
            {hotCards.map((card) => (
              <View key={card.cardId} style={styles.gridCell}>
                <InventoryCardTile
                  cardNumber={card.number}
                  imageUrl={card.imageUrl}
                  isFavorite={false}
                  kind="raw"
                  name={card.name}
                  onPress={() => onOpenCardId(card.cardId, card.imageUrl)}
                  // USD only: never render another currency.
                  priceLabel={card.priceNow != null && card.currencyCode === 'USD' ? formatCurrency(card.priceNow, card.currencyCode) : null}
                  quantity={0}
                  setName={card.setName ?? ''}
                  showFavorite={false}
                  showQualityLine={false}
                  showQuantity={false}
                  testID={`${testID}-hot-${card.cardId}`}
                />
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {sealedRail.results.length > 0 ? (
        <View style={styles.section} testID={`${testID}-sealed`}>
          <SearchSectionHeader
            onViewAll={() => onViewAllSealed(scope)}
            testID={`${testID}-sealed-header`}
            title="SEALED"
          />
          <View style={styles.grid}>
            {sealedRail.results.slice(0, LANDING_TILE_COUNT).map((result) => (
              <SearchResultTile
                artAspect="square"
                key={result.id}
                onPress={() => openResult(result)}
                result={result}
                testIDPrefix={`${testID}-sealed-tile`}
              />
            ))}
          </View>
        </View>
      ) : null}
    </ScrollView>
  );

  const renderSuggestions = () => (
    <ScrollView
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      style={styles.body}
      testID={`${testID}-suggestions`}
    >
      {suggestions.map((item) => (
        <Pressable
          accessibilityLabel={`Search ${item.label}`}
          accessibilityRole="button"
          key={`${item.kind}-${item.label}`}
          onPress={() => commit(item.label)}
          style={({ pressed }) => [styles.suggestion, { opacity: pressed ? 0.6 : 1 }]}
          testID={`${testID}-suggestion-${item.label}`}
        >
          {item.kind === 'trending' ? (
            <GraphUp color={theme.colors.gray500} height={16} strokeWidth={1.5} width={16} />
          ) : null}
          <Text numberOfLines={1} style={[theme.typography.label, { color: theme.colors.gray900 }]}>
            {item.label}
          </Text>
        </Pressable>
      ))}
      {live.isLoading && text.trim() ? <InlineLoader style={styles.inlineLoader} testID={`${testID}-suggest-loading`} /> : null}
    </ScrollView>
  );

  const cardResults = smart.isActive ? smart.results : cards.results;
  const renderCardsHeader = () => {
    const shownSets = setsExpanded ? matchingSets : matchingSets.slice(0, MATCHING_SETS_PREVIEW);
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
    const tooShort = submitted.trim().length < MIN_QUERY_LENGTH && !filters.rarity;
    if (cardResults.length === 0 && matchingSets.length === 0 && (cards.hasSearched || smart.isActive || tooShort)) {
      return (
        <StateCard
          centered
          message="Try a shorter search, another game in Filters, or the SEALED and COLLECTORS tabs."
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
        showGameTags={scope === 'all'}
        testID={`${testID}-cards`}
      />
    );
  };

  const renderResults = () => (
    <>
      <View style={[styles.body, tab === 'cards' ? null : styles.hidden]}>{renderCardsTab()}</View>
      {visited.has('sealed') ? (
        <View style={[styles.body, tab === 'sealed' ? null : styles.hidden]}>
          <SealedResults onOpenResult={openResult} query={submitted} scope={scope} testID={testID} />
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
          {matchingEvents.length > 0 ? (
            <ScrollView contentContainerStyle={[styles.eventList, { paddingBottom: insets.bottom + 120 }]}>
              {matchingEvents.map((event) => (
                <View key={event.id}>{renderEventCard(event)}</View>
              ))}
            </ScrollView>
          ) : (
            <StateCard
              centered
              message="Try a city or venue name."
              style={styles.stateCard}
              testID={`${testID}-events-empty`}
              title="No matching shows"
            />
          )}
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      {renderHeader()}
      {phase === 'suggest' ? renderSuggestions() : phase === 'results' ? renderResults() : renderLanding()}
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
  onOpenResult,
  testID,
}: {
  query: string;
  scope: CatalogSearchScope;
  onOpenResult: (result: CatalogSearchResult) => void;
  testID: string;
}) {
  const sealed = useCatalogCardSearch({ initialQuery: query, scope, sealed: true });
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
  if (sealed.results.length === 0) {
    return (
      <StateCard centered message="No sealed products match." style={styles.stateCard} testID={`${testID}-sealed-empty`} title="No sealed" />
    );
  }
  return (
    <CatalogResultsGrid
      artAspect="square"
      isLoadingMore={sealed.isLoadingMore}
      onEndReached={sealed.loadMore}
      onOpenResult={onOpenResult}
      results={sealed.results}
      testID={`${testID}-sealed-results`}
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
  chipWrap: {
    flexWrap: 'wrap',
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
  field: {
    flex: 1,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  gridCell: {
    width: '48%',
  },
  header: {
    gap: spacing.sm,
  },
  hidden: {
    display: 'none',
  },
  inlineLoader: {
    marginTop: spacing.lg,
  },
  landing: {
    gap: spacing.xl,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.lg,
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
    paddingHorizontal: layout.pageGutter,
    paddingVertical: 10,
  },
});
