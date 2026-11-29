import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  readSeenHits,
  resolveHitMoments,
  seenHitsStorageKey,
  writeSeenHits,
} from '@/features/wishlist/watch-hit-moments';
import { compareTargetDistance } from '@/features/wishlist/watch-target';

describe('resolveHitMoments', () => {
  it('fires for hits not seen before, and forgets watches that left "hit"', () => {
    const { fresh, nextSeen } = resolveHitMoments(new Set(['a', 'gone']), ['a', 'b']);
    expect(fresh).toEqual(['b']);
    // `gone` is no longer at target: hitting it again later is a new moment.
    expect([...nextSeen]).toEqual(['a', 'b']);
  });

  it('fires nothing when every hit was already seen', () => {
    expect(resolveHitMoments(new Set(['a']), ['a']).fresh).toEqual([]);
  });
});

describe('seen-hit storage', () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = {};
    jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key: string) => store[key] ?? null);
    jest.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key: string, value: string) => {
      store[key] = value;
    });
  });

  it('is scoped per session owner', async () => {
    writeSeenHits('owner-a', ['hit|']);
    await Promise.resolve();
    expect(store[seenHitsStorageKey('owner-a')]).toBe('["hit|"]');
    expect([...(await readSeenHits('owner-a'))]).toEqual(['hit|']);
    expect([...(await readSeenHits('owner-b'))]).toEqual([]);
  });

  it('reads corrupt storage as empty', async () => {
    store[seenHitsStorageKey('owner-a')] = '{not json';
    expect([...(await readSeenHits('owner-a'))]).toEqual([]);
  });
});

describe('compareTargetDistance', () => {
  it('sorts the smallest distance first, under-target first, unknown last', () => {
    const sorted = [12, null, -5, 3].sort(compareTargetDistance);
    expect(sorted).toEqual([-5, 3, 12, null]);
  });
});
