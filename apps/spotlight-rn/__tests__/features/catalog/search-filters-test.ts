import {
  DEFAULT_SEARCH_FILTERS,
  appliedFilterChips,
  normalizeSearchFilters,
  removeAppliedFilter,
  searchFiltersScope,
  searchFiltersToOptions,
  type SearchFilters,
} from '@/features/catalog/search-filters';

const filters = (patch: Partial<SearchFilters>): SearchFilters => ({ ...DEFAULT_SEARCH_FILTERS, ...patch });

describe('search filters', () => {
  it('no filters → no options, scope all', () => {
    expect(searchFiltersToOptions(DEFAULT_SEARCH_FILTERS)).toEqual({});
    expect(searchFiltersScope(DEFAULT_SEARCH_FILTERS)).toBe('all');
    expect(appliedFilterChips(DEFAULT_SEARCH_FILTERS)).toEqual([]);
  });

  it('one game scopes; several go out as games', () => {
    expect(searchFiltersScope(filters({ games: ['onepiece'] }))).toBe('onepiece');
    expect(searchFiltersToOptions(filters({ games: ['onepiece'] }))).toEqual({});
    expect(searchFiltersScope(filters({ games: ['pokemon', 'lorcana'] }))).toBe('all');
    expect(searchFiltersToOptions(filters({ games: ['pokemon', 'lorcana'] }))).toEqual({ games: ['pokemon', 'lorcana'] });
  });

  it('a checked grader with no grade picked sends all of its grades', () => {
    expect(searchFiltersToOptions(filters({ condition: 'graded', grades: { CGC: [] } })).grades).toEqual(
      ['10', '9.5', '9', '8.5', '8', '7-'].map((grade) => ({ grade, grader: 'CGC' })),
    );
  });

  it('every raw condition checked is the same as none', () => {
    expect(searchFiltersToOptions(filters({ condition: 'ungraded', conditions: ['NM', 'LP', 'MP', 'HP', 'DMG'] }))).toEqual({
      condition: 'ungraded',
    });
    expect(searchFiltersToOptions(filters({ condition: 'ungraded', conditions: ['LP', 'NM'] }))).toEqual({
      condition: 'ungraded',
      conditions: ['NM', 'LP'],
    });
  });

  it('normalizing drops the hidden mode’s picks and swaps an inverted range', () => {
    expect(
      normalizeSearchFilters(filters({ condition: 'ungraded', conditions: ['NM'], grades: { PSA: ['10'] }, priceMax: 5, priceMin: 50 })),
    ).toEqual(filters({ condition: 'ungraded', conditions: ['NM'], priceMax: 50, priceMin: 5 }));
  });

  it('sealed options carry price and sort only', () => {
    expect(
      searchFiltersToOptions(filters({ condition: 'graded', grades: { PSA: ['10'] }, priceMax: 100, sort: 'price_desc' }), { sealed: true }),
    ).toEqual({ priceMax: 100, sort: 'price_desc' });
  });

  it('chips read like the frame and each removes its own filter', () => {
    const applied = filters({
      condition: 'ungraded',
      games: ['pokemon'],
      priceMin: 10,
      rarity: 'sir',
      sort: 'price_asc',
    });
    const chips = appliedFilterChips(applied);
    expect(chips.map((chip) => chip.label)).toEqual(['PRICE: LOW TO HIGH', 'POKÉMON', expect.any(String), 'RAW · ALL', 'PRICE']);
    expect(removeAppliedFilter(applied, 'price')).toEqual({ ...applied, priceMin: null });
    expect(removeAppliedFilter(applied, 'game:pokemon').games).toEqual([]);
    expect(removeAppliedFilter(applied, 'condition').condition).toBe('all');
    expect(removeAppliedFilter(applied, 'sort').sort).toBe('relevance');
    expect(removeAppliedFilter(applied, 'rarity').rarity).toBeNull();
  });

  it('a category (game) alone gets its own removable chip', () => {
    const onePiece = filters({ games: ['onepiece'] });
    expect(appliedFilterChips(onePiece)).toEqual([
      { accessibilityLabel: 'Remove ONE PIECE', id: 'game:onepiece', label: 'ONE PIECE' },
    ]);
    const cleared = removeAppliedFilter(onePiece, 'game:onepiece');
    expect(cleared.games).toEqual([]);
    expect(appliedFilterChips(cleared)).toEqual([]);
    expect(searchFiltersScope(cleared)).toBe('all');
  });

  it('every filter kind gets exactly one chip, in the sheet order', () => {
    const all = filters({
      condition: 'ungraded',
      conditions: ['NM'],
      games: ['pokemon', 'onepiece'],
      language: 'ja',
      priceMin: 5,
      rarity: 'sir',
      sort: 'newest',
    });
    const ids = appliedFilterChips(all).map((chip) => chip.id);
    expect(ids).toEqual(['sort', 'game:pokemon', 'game:onepiece', 'rarity', 'condition', 'language', 'price']);
    let next = all;
    for (const id of ids) {
      next = removeAppliedFilter(next, id);
    }
    expect(appliedFilterChips(next)).toEqual([]);
  });

  it('language goes out for cards, never for sealed, and gets its own chip', () => {
    const japanese = filters({ condition: 'graded', grades: { PSA: ['10'] }, language: 'ja' });
    expect(searchFiltersToOptions(filters({ language: 'en' }))).toEqual({ language: 'en' });
    expect(searchFiltersToOptions(japanese)).toEqual({
      condition: 'graded',
      grades: [{ grade: '10', grader: 'PSA' }],
      language: 'ja',
    });
    expect(searchFiltersToOptions(japanese, { sealed: true })).toEqual({});
    const chips = appliedFilterChips(japanese);
    expect(chips.map((chip) => chip.id)).toEqual(['condition', 'language']);
    expect(chips[1]).toEqual({ accessibilityLabel: 'Remove JAPANESE', id: 'language', label: 'JAPANESE' });
    expect(removeAppliedFilter(japanese, 'language').language).toBeNull();
  });

  it('filters saved before LANGUAGE existed normalize to every language', () => {
    const legacy = { ...DEFAULT_SEARCH_FILTERS } as Partial<SearchFilters>;
    delete legacy.language;
    expect(normalizeSearchFilters(legacy as SearchFilters).language).toBeNull();
  });
});
