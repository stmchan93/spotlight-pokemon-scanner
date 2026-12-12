import { ArrowDown, ArrowUp, Eye } from 'iconoir-react-native';

import {
  type CardGame,
  CARD_GAMES,
  gameDisplayName,
  RARITY_BUCKET_LABELS,
  RARITY_FILTER_BUCKETS,
  type RarityFilterBucket,
} from '@spotlight/api-client';
import { useSpotlightTheme } from '@spotlight/design-system';

import { FilterChipRow, type FilterChipItem } from '@/components/filter-chip-row';

/**
 * A per-game filter key, e.g. `game:onepiece`. Namespaced rather than using the
 * bare game id so a future game can never collide with a rarity bucket or a
 * sort key, and so `isGameFilterKey` can tell the two apart without a lookup.
 */
export type GameFilterKey = `game:${CardGame}`;

export type CollectionFilterKey =
  | 'all'
  | 'az'
  | 'price'
  | 'date'
  | 'favorites'
  // New tab layout: the unowned watchlist cards, in place of 'favorites'.
  | 'watchlist'
  | 'ungraded'
  | 'graded'
  | GameFilterKey
  | RarityFilterBucket;

/** The fixed chips, in order. Game chips are inserted after these — see below. */
export const COLLECTION_FILTER_ORDER: CollectionFilterKey[] = [
  'all',
  'favorites',
  'az',
  'price',
  'date',
  'ungraded',
  'graded',
  ...RARITY_FILTER_BUCKETS,
];

/** The chips that sort rather than filter, and can be flipped by tapping them again. */
export type CollectionSortDirection = 'desc' | 'asc';
const DIRECTIONAL_SORT_KEYS: readonly CollectionFilterKey[] = ['price', 'date'];

export function isDirectionalSortKey(key: CollectionFilterKey): boolean {
  return DIRECTIONAL_SORT_KEYS.includes(key);
}

export function gameFilterKey(game: CardGame): GameFilterKey {
  return `game:${game}`;
}

export function isGameFilterKey(key: CollectionFilterKey): key is GameFilterKey {
  return key.startsWith('game:');
}

/** The game a game-chip filters to, or null for any other filter key. */
export function gameFromFilterKey(key: CollectionFilterKey): CardGame | null {
  if (!isGameFilterKey(key)) {
    return null;
  }
  const game = key.slice('game:'.length) as CardGame;
  return CARD_GAMES.includes(game) ? game : null;
}

const FILTER_LABELS: Record<Exclude<CollectionFilterKey, GameFilterKey>, string> = {
  all: 'All',
  az: 'A-Z',
  price: 'Price',
  date: 'Date',
  favorites: 'Watched',
  watchlist: 'Watchlist',
  ungraded: 'Ungraded',
  graded: 'Graded',
  // Rarity chip labels live in the api-client (single client home).
  ...RARITY_BUCKET_LABELS,
};

function chipLabel(key: CollectionFilterKey): string {
  const game = gameFromFilterKey(key);
  // Game names come from the capability table, never from a local string map —
  // one place decides that `onepiece` reads as "One Piece".
  return game ? gameDisplayName(game) : FILTER_LABELS[key as Exclude<CollectionFilterKey, GameFilterKey>];
}

type CollectionFilterChipRowProps = {
  activeFilter: CollectionFilterKey;
  /**
   * The games actually present in the collection being shown. One game (or
   * none) offers NO game chips: a filter that can only ever return everything
   * or nothing is clutter, and the overwhelmingly common collection is
   * Pokémon-only. Two or more and the chips appear, in `CARD_GAMES` order.
   */
  games?: readonly CardGame[];
  onFilterChange: (next: CollectionFilterKey) => void;
  /**
   * Direction of the active PRICE / DATE sort. Those chips carry an arrow
   * (down = highest / newest first); an inactive one shows the direction a
   * tap would apply, which is always descending.
   */
  sortDirection?: CollectionSortDirection;
  /** New tab layout: a WATCHLIST chip takes the 'Watched' chip's slot (Figma 6977:4457). */
  watchlistChip?: boolean;
  testID?: string;
};

export function CollectionFilterChipRow({
  activeFilter,
  games = [],
  onFilterChange,
  sortDirection = 'desc',
  watchlistChip = false,
  testID = 'collection-filter-chip-row',
}: CollectionFilterChipRowProps) {
  const theme = useSpotlightTheme();
  const gameKeys: CollectionFilterKey[] = games.length > 1
    ? CARD_GAMES.filter((game) => games.includes(game)).map(gameFilterKey)
    : [];
  // Game chips sit after the lane chips and before the rarity buckets: "which
  // game" is a coarser cut than "which rarity", so it reads left of it.
  const order = watchlistChip
    ? COLLECTION_FILTER_ORDER.map((key) => (key === 'favorites' ? 'watchlist' : key))
    : COLLECTION_FILTER_ORDER;
  const rarityStart = order.indexOf(RARITY_FILTER_BUCKETS[0]);
  const keys = [
    ...order.slice(0, rarityStart),
    ...gameKeys,
    ...order.slice(rarityStart),
  ];

  const items: FilterChipItem<CollectionFilterKey>[] = keys.map((key) => {
    const glyphColor = (selected: boolean) => (selected ? theme.colors.gray0 : theme.colors.gray900);
    return {
      key,
      label: chipLabel(key),
      leading: key === 'favorites'
        ? (selected) => <Eye color={glyphColor(selected)} height={16} width={16} />
        : undefined,
      trailing: isDirectionalSortKey(key)
        ? (selected) => {
          const SortArrow = selected && sortDirection === 'asc' ? ArrowUp : ArrowDown;
          return (
            <SortArrow
              color={glyphColor(selected)}
              height={SORT_ARROW_SIZE}
              testID={`sort-arrow-${key}-${selected ? sortDirection : 'desc'}`}
              width={SORT_ARROW_SIZE}
            />
          );
        }
        : undefined,
    };
  });

  return <FilterChipRow activeKey={activeFilter} items={items} onChange={onFilterChange} testID={testID} />;
}

const SORT_ARROW_SIZE = 12;
