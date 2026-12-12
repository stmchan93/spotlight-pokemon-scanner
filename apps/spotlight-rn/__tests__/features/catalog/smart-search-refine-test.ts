import { refineSmartInterpretation } from '@/features/catalog/hooks/use-smart-catalog-search';
import { DEFAULT_SEARCH_FILTERS, hasSmartIncompatibleFilters, smartSearchRefine } from '@/features/catalog/search-filters';

const CUTE_EEVEE = {
  filter: { art_text: 'cute', price_max_usd: 20, text: 'Eevee' },
  owned: 'any' as const,
  sort: 'relevance' as const,
};

describe('smart search + search sheet', () => {
  it('a sheet sort keeps the query\'s filters (cute Eevee under $20, high → low)', () => {
    const refine = smartSearchRefine({ ...DEFAULT_SEARCH_FILTERS, sort: 'price_desc' });
    expect(hasSmartIncompatibleFilters({ ...DEFAULT_SEARCH_FILTERS, sort: 'price_desc' })).toBe(false);
    expect(refineSmartInterpretation(CUTE_EEVEE, refine)).toEqual({ ...CUTE_EEVEE, sort: 'price_desc' });
  });

  it('a sheet price range sets the price bounds; relevance keeps the server sort', () => {
    const refine = smartSearchRefine({ ...DEFAULT_SEARCH_FILTERS, priceMin: 5, priceMax: 15 });
    expect(refineSmartInterpretation(CUTE_EEVEE, refine)).toEqual({
      ...CUTE_EEVEE,
      filter: { art_text: 'cute', price_max_usd: 15, price_min_usd: 5, text: 'Eevee' },
    });
  });

  it('no sheet choices = no refine; condition / language / trending still use the name search', () => {
    expect(smartSearchRefine(DEFAULT_SEARCH_FILTERS)).toBeNull();
    expect(refineSmartInterpretation(CUTE_EEVEE, null)).toBe(CUTE_EEVEE);
    expect(hasSmartIncompatibleFilters({ ...DEFAULT_SEARCH_FILTERS, sort: 'trending' })).toBe(true);
    expect(hasSmartIncompatibleFilters({ ...DEFAULT_SEARCH_FILTERS, condition: 'graded' })).toBe(true);
    expect(hasSmartIncompatibleFilters({ ...DEFAULT_SEARCH_FILTERS, language: 'ja' })).toBe(true);
  });
});
