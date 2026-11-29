import { parseMarketQuery } from '@/features/market/market-query';

describe('parseMarketQuery', () => {
  it('pulls the window out and leaves the set name', () => {
    expect(parseMarketQuery('how is evolving skies doing in the last 90 days')).toEqual({
      nameText: 'how is evolving skies doing in the last', setText: 'evolving skies', window: '90d', setRanking: null,
    });
    expect(parseMarketQuery('Surging Sparks this month')).toMatchObject({ setText: 'surging sparks', window: '30d' });
    expect(parseMarketQuery('151 past year')).toMatchObject({ setText: '151', window: '1y' });
    expect(parseMarketQuery('evolving skies')).toMatchObject({ setText: 'evolving skies', window: null });
  });

  it('reads "sets rising/falling" with no set named as a set ranking', () => {
    expect(parseMarketQuery('sets rising this month')).toEqual({
      nameText: 'sets rising', setText: '', window: '30d', setRanking: 'rising',
    });
    expect(parseMarketQuery('which sets are going down over 3 months')).toMatchObject({
      setRanking: 'falling', window: '90d',
    });
    expect(parseMarketQuery('top sets')).toMatchObject({ setRanking: 'rising', window: null });
    expect(parseMarketQuery('worst sets this week')).toMatchObject({ setRanking: 'falling', window: '7d' });
  });

  it('is not a set ranking when a set or card is named', () => {
    expect(parseMarketQuery('top 50 charizard gainers 90 days').setRanking).toBeNull();
    expect(parseMarketQuery('evolving skies set rising').setRanking).toBeNull();
  });

  it('keeps a plain name as typed, cutting only a named window', () => {
    expect(parseMarketQuery("Farfetch'd").nameText).toBe("Farfetch'd");
    expect(parseMarketQuery('charizard 90 days').nameText).toBe('charizard');
    expect(parseMarketQuery('Umbreon VMAX this month')).toMatchObject({ nameText: 'umbreon vmax', window: '30d' });
  });
});
