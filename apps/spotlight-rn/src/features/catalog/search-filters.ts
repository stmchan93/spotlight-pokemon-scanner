import { useSyncExternalStore } from 'react';

import {
  CATALOG_RAW_CONDITIONS,
  CATALOG_SEARCH_GRADERS,
  CATALOG_SEARCH_GRADES,
  RARITY_BUCKET_LABELS,
  gameDisplayName,
  type CardGame,
  type CatalogConditionMode,
  type CatalogGradeFilter,
  type CatalogRawCondition,
  type CatalogSearchGrade,
  type CatalogSearchGrader,
  type CatalogSearchLanguage,
  type CatalogSearchOptions,
  type CatalogSearchSort,
  type RarityFilterBucket,
} from '@spotlight/api-client';

import type { SmartSearchRefine } from '@/features/catalog/hooks/use-smart-catalog-search';

import type { CatalogSearchScope } from '@/features/catalog/hooks/use-catalog-card-search';

/**
 * Search's filters (Figma 6813:15189): SORT BY, CATEGORY (games, plus the
 * rarity row), CONDITION (all / ungraded with conditions / graded with
 * graders and grades), LANGUAGE (all / English / Japanese) and a USD PRICE range.
 */
export type SearchFilters = {
  sort: CatalogSearchSort;
  /** Empty = every game. */
  games: readonly CardGame[];
  rarity: RarityFilterBucket | null;
  condition: CatalogConditionMode;
  /** UNGRADED: the checked conditions. Empty = all. */
  conditions: readonly CatalogRawCondition[];
  /** GRADED: a key per CHECKED grader, with its picked grades. An empty list = every grade. */
  grades: Partial<Record<CatalogSearchGrader, readonly CatalogSearchGrade[]>>;
  priceMin: number | null;
  priceMax: number | null;
  /** Card language; null = every language. Cards only: sealed search ignores it. */
  language: CatalogSearchLanguage | null;
};

export const DEFAULT_SEARCH_FILTERS: SearchFilters = {
  condition: 'all',
  conditions: [],
  games: [],
  grades: {},
  language: null,
  priceMax: null,
  priceMin: null,
  rarity: null,
  sort: 'relevance',
};

export const SORT_OPTIONS: readonly { value: Exclude<CatalogSearchSort, 'relevance'>; label: string }[] = [
  { label: 'PRICE: LOW TO HIGH', value: 'price_asc' },
  { label: 'PRICE: HIGH TO LOW', value: 'price_desc' },
  { label: 'TRENDING', value: 'trending' },
  { label: 'NEWEST', value: 'newest' },
];

export const CONDITION_LABELS: Record<CatalogRawCondition, string> = {
  DMG: 'DAMAGED',
  HP: 'HEAVILY PLAYED',
  LP: 'LIGHTLY PLAYED',
  MP: 'MODERATELY PLAYED',
  NM: 'NEAR MINT',
};

export const LANGUAGE_LABELS: Record<CatalogSearchLanguage, string> = {
  en: 'ENGLISH',
  ja: 'JAPANESE',
};

export const RAW_CONDITIONS = CATALOG_RAW_CONDITIONS;
export const GRADERS = CATALOG_SEARCH_GRADERS;
export const GRADES = CATALOG_SEARCH_GRADES;

/** How a grade reads on a chip: `7-` is "≤7". */
export function gradeLabel(grade: CatalogSearchGrade): string {
  return grade === '7-' ? '≤7' : grade;
}

/**
 * Drops what the active CONDITION mode hides (a GRADED draft's raw
 * conditions, say), orders lists canonically, and swaps an inverted range.
 * Applied filters are always normalized, so equality is structural.
 */
export function normalizeSearchFilters(filters: SearchFilters): SearchFilters {
  let { priceMin, priceMax } = filters;
  if (priceMin != null && priceMax != null && priceMin > priceMax) {
    [priceMin, priceMax] = [priceMax, priceMin];
  }
  const grades: SearchFilters['grades'] = {};
  if (filters.condition === 'graded') {
    for (const grader of GRADERS) {
      const picked = filters.grades[grader];
      if (picked) {
        grades[grader] = GRADES.filter((grade) => picked.includes(grade));
      }
    }
  }
  return {
    condition: filters.condition,
    conditions: filters.condition === 'ungraded' ? RAW_CONDITIONS.filter((value) => filters.conditions.includes(value)) : [],
    games: [...filters.games],
    grades,
    // `?? null`: filters persisted before LANGUAGE existed have no key.
    language: filters.language ?? null,
    priceMax,
    priceMin,
    rarity: filters.rarity,
    sort: filters.sort,
  };
}

export function searchFiltersEqual(a: SearchFilters, b: SearchFilters): boolean {
  return JSON.stringify(normalizeSearchFilters(a)) === JSON.stringify(normalizeSearchFilters(b));
}

/** One game picked scopes the search (and trending, sets, smart search) to it; none or several is `all`. */
export function searchFiltersScope(filters: SearchFilters): CatalogSearchScope {
  return filters.games.length === 1 ? filters.games[0] : 'all';
}

/** Filters the smart (natural-language) search cannot honour, so it stands down while they are on. */
export function hasServerOnlyFilters(filters: SearchFilters): boolean {
  return (
    filters.sort !== 'relevance'
    || filters.condition !== 'all'
    || filters.priceMin != null
    || filters.priceMax != null
    || filters.games.length > 1
    || filters.language != null
  );
}

/**
 * Filters a smart (AI) search can't take, so the name search runs instead.
 * Sort and price range ride on the smart search itself (see `smartSearchRefine`).
 */
export function hasSmartIncompatibleFilters(filters: SearchFilters): boolean {
  return (
    filters.sort === 'trending'
    || filters.condition !== 'all'
    || filters.games.length > 1
    || filters.language != null
  );
}

/** The sheet's sort + price range for a smart search (null when neither is set). */
export function smartSearchRefine(filters: SearchFilters): SmartSearchRefine | null {
  const sort = filters.sort === 'relevance' || filters.sort === 'trending' ? null : filters.sort;
  if (sort == null && filters.priceMin == null && filters.priceMax == null) {
    return null;
  }
  return { sort, priceMin: filters.priceMin ?? null, priceMax: filters.priceMax ?? null };
}

/**
 * The repository options for these filters (besides `game`, `rarityBucket`
 * and `kind`, which the search hook owns). Sealed search takes price + sort only.
 */
export function searchFiltersToOptions(
  filters: SearchFilters,
  { sealed = false }: { sealed?: boolean } = {},
): Pick<CatalogSearchOptions, 'games' | 'sort' | 'priceMin' | 'priceMax' | 'condition' | 'conditions' | 'grades' | 'language'> {
  const normalized = normalizeSearchFilters(filters);
  const options: ReturnType<typeof searchFiltersToOptions> = {};
  if (normalized.games.length > 1) {
    options.games = normalized.games;
  }
  if (normalized.sort !== 'relevance') {
    options.sort = normalized.sort;
  }
  if (normalized.priceMin != null) {
    options.priceMin = normalized.priceMin;
  }
  if (normalized.priceMax != null) {
    options.priceMax = normalized.priceMax;
  }
  if (sealed) {
    return options;
  }
  if (normalized.language != null) {
    options.language = normalized.language;
  }
  if (normalized.condition === 'all') {
    return options;
  }
  options.condition = normalized.condition;
  // Every condition checked means the same as none: no `conditions` param.
  if (normalized.condition === 'ungraded' && normalized.conditions.length > 0 && normalized.conditions.length < RAW_CONDITIONS.length) {
    options.conditions = normalized.conditions;
  }
  if (normalized.condition === 'graded') {
    // A checked grader with no grade picked means all of its grades.
    const pairs: CatalogGradeFilter[] = GRADERS.flatMap((grader) => {
      const picked = normalized.grades[grader];
      if (!picked) {
        return [];
      }
      return (picked.length > 0 ? picked : GRADES).map((grade) => ({ grade, grader }));
    });
    if (pairs.length > 0) {
      options.grades = pairs;
    }
  }
  return options;
}

export type AppliedFilterChip = {
  /** `sort`, `game:<id>`, `rarity`, `condition`, `language`, `price`. */
  id: string;
  label: string;
  accessibilityLabel: string;
};

function formatUsd(value: number): string {
  return `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function conditionChipLabel(filters: SearchFilters): string | null {
  if (filters.condition === 'ungraded') {
    const picked = filters.conditions;
    return picked.length === 0 || picked.length === RAW_CONDITIONS.length ? 'RAW · ALL' : `RAW · ${picked.join(', ')}`;
  }
  if (filters.condition === 'graded') {
    const parts = GRADERS.flatMap((grader) => {
      const picked = filters.grades[grader];
      if (!picked) {
        return [];
      }
      return [picked.length === 0 || picked.length === GRADES.length ? grader : `${grader} ${picked.map(gradeLabel).join(', ')}`];
    });
    return parts.length === 0 ? 'GRADED · ALL' : `GRADED · ${parts.join(' · ')}`;
  }
  return null;
}

/** One removable chip per applied filter, in the sheet's order (Figma 6813:15734). */
export function appliedFilterChips(input: SearchFilters): AppliedFilterChip[] {
  const filters = normalizeSearchFilters(input);
  const chips: AppliedFilterChip[] = [];
  const sort = SORT_OPTIONS.find((option) => option.value === filters.sort);
  if (sort) {
    chips.push({ accessibilityLabel: `Remove sort ${sort.label}`, id: 'sort', label: sort.label });
  }
  for (const game of filters.games) {
    const label = gameDisplayName(game).toUpperCase();
    chips.push({ accessibilityLabel: `Remove ${label}`, id: `game:${game}`, label });
  }
  if (filters.rarity) {
    const label = RARITY_BUCKET_LABELS[filters.rarity].toUpperCase();
    chips.push({ accessibilityLabel: `Remove ${label}`, id: 'rarity', label });
  }
  const condition = conditionChipLabel(filters);
  if (condition) {
    chips.push({ accessibilityLabel: `Remove ${condition}`, id: 'condition', label: condition });
  }
  if (filters.language) {
    const label = LANGUAGE_LABELS[filters.language];
    chips.push({ accessibilityLabel: `Remove ${label}`, id: 'language', label });
  }
  if (filters.priceMin != null || filters.priceMax != null) {
    const range = `${filters.priceMin != null ? formatUsd(filters.priceMin) : '$0'} to ${filters.priceMax != null ? formatUsd(filters.priceMax) : 'any'}`;
    chips.push({ accessibilityLabel: `Remove price ${range}`, id: 'price', label: 'PRICE' });
  }
  return chips;
}

/** The filters with one applied chip's filter cleared. */
export function removeAppliedFilter(filters: SearchFilters, chipId: string): SearchFilters {
  if (chipId === 'sort') {
    return { ...filters, sort: 'relevance' };
  }
  if (chipId.startsWith('game:')) {
    const game = chipId.slice('game:'.length);
    return { ...filters, games: filters.games.filter((value) => value !== game) };
  }
  if (chipId === 'rarity') {
    return { ...filters, rarity: null };
  }
  if (chipId === 'condition') {
    return { ...filters, condition: 'all', conditions: [], grades: {} };
  }
  if (chipId === 'language') {
    return { ...filters, language: null };
  }
  if (chipId === 'price') {
    return { ...filters, priceMax: null, priceMin: null };
  }
  return filters;
}

/*
  The applied filters live while Search is open (shared by its screens); the
  search screen clears them when it closes, so each open starts with none.
*/
let sessionFilters: SearchFilters = DEFAULT_SEARCH_FILTERS;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setSessionSearchFilters(next: SearchFilters) {
  sessionFilters = normalizeSearchFilters(next);
  listeners.forEach((listener) => listener());
}

/** Back to no filters: Search calls this as it closes. */
export function resetSessionSearchFilters() {
  setSessionSearchFilters(DEFAULT_SEARCH_FILTERS);
}

export function useSessionSearchFilters(): [SearchFilters, (next: SearchFilters) => void] {
  const filters = useSyncExternalStore(subscribe, () => sessionFilters, () => sessionFilters);
  return [filters, setSessionSearchFilters];
}
