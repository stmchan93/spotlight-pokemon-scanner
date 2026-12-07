import {
  parseSmartSearchResponse,
  removeSmartSearchChip,
  type SmartSearchInterpretation,
} from '@spotlight/api-client';

import {
  SMART_SEARCH_EXAMPLES,
  classifySearchQuery,
  pickSmartSearchExample,
  smartSearchPlaceholder,
} from '@/features/catalog/smart-search-query';

describe('classifySearchQuery', () => {
  it.each([
    ['charizard 199', 'plain'],
    ['umbreon vmax', 'plain'],
    ['pikachu', 'plain'],
    ['', 'plain'],
    ['a', 'plain'],
    ['evolving skies', 'plain'],
  ])('%s -> %s', (query, kind) => {
    expect(classifySearchQuery(query)).toBe(kind);
  });

  it.each([
    'cheap eevee alt arts under $50 from 2023',
    'Eevee alt arts under $50',
    'Japanese Pikachu promos',
    'Pikachus more than 10000',
    'charizard at least $500',
    'Pikachu in the rain',
    'priciest Charizard',
    "Umbreon cards I don't own",
    'my charizard cards',
    'cards by mitsuhiro arita',
    'charizard over $100',
    // A name with a cue word asks the server, which answers "plain" for a bare name.
    'Pikachu with Grey Felt Hat',
  ])('%s is natural', (query) => {
    expect(classifySearchQuery(query)).toBe('natural');
  });

  it.each([
    'should I grade my umbreon?',
    'is $250 good for charizard 199',
    "what's my collection worth",
    'how much is moonbreon',
    'worth grading my lugia',
    'umbreon?',
  ])('%s is a question', (query) => {
    expect(classifySearchQuery(query)).toBe('question');
  });

  it.each([
    'top 50 charizard gainers 90 days',
    "what's dropping in evolving skies this month",
    'biggest movers this week',
    'zard losers last year',
    'pikachu rising this year',
  ])('%s is natural with rankings on', (query) => {
    expect(classifySearchQuery(query, { rankings: true })).toBe('natural');
  });

  it('rankings stay off by default (Search tab) and a "?" still asks', () => {
    expect(classifySearchQuery('top 50 charizard gainers')).toBe('plain');
    expect(classifySearchQuery('zard losers last year')).toBe('plain');
    expect(classifySearchQuery('are my gainers worth selling?', { rankings: true })).toBe('question');
    expect(classifySearchQuery('rising rivals', { rankings: true })).toBe('plain');
  });

  it('submitted: every multi-word query asks the server; one word and questions keep their path', () => {
    for (const query of ['umbreon vmax', 'charizard 199', 'evolving skies', 'charizards worth over a grand']) {
      expect(classifySearchQuery(query, { submitted: true })).toBe('natural');
    }
    expect(classifySearchQuery('pikachu', { submitted: true })).toBe('plain');
    expect(classifySearchQuery('cute', { submitted: true })).toBe('natural');
    expect(classifySearchQuery('umbreon?', { submitted: true })).toBe('question');
    expect(classifySearchQuery('should I grade my umbreon', { submitted: true })).toBe('question');
  });

  it('every placeholder example takes the smart path', () => {
    for (const example of SMART_SEARCH_EXAMPLES) {
      expect(classifySearchQuery(example)).toBe('natural');
    }
    expect(pickSmartSearchExample(() => 0)).toBe(SMART_SEARCH_EXAMPLES[0]);
    expect(pickSmartSearchExample(() => 0.9999)).toBe(SMART_SEARCH_EXAMPLES[SMART_SEARCH_EXAMPLES.length - 1]);
    expect(smartSearchPlaceholder('priciest Charizard')).toBe('Search cards, or try "priciest Charizard"');
  });
});

describe('smart search wire', () => {
  const interpretation: SmartSearchInterpretation = {
    filter: { price_max_usd: 50, rarity_bucket: ['sir', 'illustration'], text: 'Eevee' },
    owned: 'owned',
    sort: 'price_asc',
  };

  it('removing a chip drops only its field', () => {
    expect(removeSmartSearchChip(interpretation, { field: 'price_max_usd', id: 'price_max_usd', label: 'Under $50' }))
      .toEqual({ ...interpretation, filter: { rarity_bucket: ['sir', 'illustration'], text: 'Eevee' } });
    expect(removeSmartSearchChip(interpretation, { field: 'owned', id: 'owned', label: 'Owned' }).owned).toBe('any');
    expect(removeSmartSearchChip(interpretation, { field: 'sort', id: 'sort', label: 'Cheapest first' }).sort)
      .toBe('relevance');
    expect(interpretation.filter.price_max_usd).toBe(50);
  });

  it('malformed responses read as plain', () => {
    expect(parseSmartSearchResponse(null).intent).toBe('plain');
    expect(parseSmartSearchResponse({ intent: 'search', interpretation: null }).intent).toBe('plain');
    expect(parseSmartSearchResponse({ intent: 'weird' }).intent).toBe('plain');
    const parsed = parseSmartSearchResponse({
      chips: [{ field: 'text', id: 'text', label: 'Eevee' }, { id: 'x' }],
      intent: 'search',
      interpretation: { filter: { text: 'Eevee' }, owned: 'bogus', sort: 'price_asc' },
      nextCursor: 'abc',
      results: [{ id: 'c1' }],
    });
    expect(parsed).toEqual({
      chips: [{ field: 'text', id: 'text', label: 'Eevee' }],
      intent: 'search',
      interpretation: { filter: { text: 'Eevee' }, owned: 'any', sort: 'price_asc' },
      nextCursor: 'abc',
      rawResults: [{ id: 'c1' }],
      relaxedMessage: null,
    });
    const relaxed = parseSmartSearchResponse({
      intent: 'search',
      interpretation: { filter: { text: 'Pikachu' }, owned: 'any', sort: 'price_desc' },
      relaxed: { dropped: ['price_min_usd'], message: 'No Pikachu over $10,000 — showing the most expensive Pikachu.' },
    });
    expect(relaxed.relaxedMessage).toBe('No Pikachu over $10,000 — showing the most expensive Pikachu.');
  });
});

describe('art words', () => {
  it('sends a one- or two-word art description to the smart search', () => {
    expect(classifySearchQuery('cute')).toBe('natural');
    expect(classifySearchQuery('Spooky')).toBe('natural');
    expect(classifySearchQuery('sleeping snorlax')).toBe('natural');
    expect(classifySearchQuery('cute eevee')).toBe('natural');
  });

  it('keeps names that merely contain an art word on the name search', () => {
    expect(classifySearchQuery('exeggcute')).toBe('plain');
    expect(classifySearchQuery('night march')).toBe('plain');
    expect(classifySearchQuery('rainbow energy')).toBe('plain');
    expect(classifySearchQuery('charizard 199')).toBe('plain');
  });
});
