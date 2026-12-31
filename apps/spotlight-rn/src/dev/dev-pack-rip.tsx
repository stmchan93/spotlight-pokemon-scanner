import { useState } from 'react';

import type { PackCard } from '@/features/pack-rip/pack-rip-cards';
import { PackRipExperience } from '@/features/pack-rip/pack-rip-experience';

// Prices read from the live API on 2026-12-27; the app itself always reads them live.
const DEV_PACK: readonly PackCard[] = [
  { cardId: 'sv3pt5-7', imageUrl: 'https://images.scrydex.com/pokemon/sv3pt5-7/large', name: 'Squirtle', number: '007/165', priceUsd: 0.22, setName: '151', tier: 'common' },
  { cardId: 'sv3pt5-94', imageUrl: 'https://images.scrydex.com/pokemon/sv3pt5-94/large', name: 'Gengar', number: '094/165', priceUsd: 2.73, setName: '151', tier: 'rare' },
  { cardId: 'sv3pt5-168', imageUrl: 'https://images.scrydex.com/pokemon/sv3pt5-168/large', name: 'Charmander', number: '168/165', priceUsd: 86.26, setName: '151', tier: 'art' },
  { cardId: 'sv3pt5-25', imageUrl: 'https://images.scrydex.com/pokemon/sv3pt5-25/large', name: 'Pikachu', number: '025/165', priceUsd: 0.28, setName: '151', tier: 'common' },
  { cardId: 'swsh7-215', imageUrl: 'https://images.scrydex.com/pokemon/swsh7-215/large', name: 'Umbreon VMAX', number: '215/203', priceUsd: 2051.14, setName: 'Evolving Skies', tier: 'chase' },
];

/** `spotlight://dev/pack-rip`. Closing or finishing starts a new pack. */
export function DevPackRipScreen() {
  const [round, setRound] = useState(0);
  const restart = () => setRound((current) => current + 1);
  return <PackRipExperience cards={DEV_PACK} key={round} onClose={restart} onScanOwn={restart} />;
}
