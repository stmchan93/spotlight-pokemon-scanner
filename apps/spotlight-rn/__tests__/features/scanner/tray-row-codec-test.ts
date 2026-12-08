import { fromPersistedCapture, type PersistedCapture } from '@/features/scanner/tray-row-codec';

it('drops a slab price saved on a raw tray row', () => {
  const candidates = [
    { cardId: 'mep-131', marketPrice: 87.49, priceIsGradedReference: true },
    { cardId: 'sv4pt5-131', marketPrice: 69.72 },
  ];
  const row = { id: 'a', mode: 'raw', candidates, activeCandidateIndex: 0 } as unknown as PersistedCapture;
  expect(fromPersistedCapture(row).candidates.map((candidate) => candidate.marketPrice)).toEqual([null, 69.72]);
});
