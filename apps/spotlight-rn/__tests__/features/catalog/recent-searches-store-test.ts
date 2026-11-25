import { act, renderHook, waitFor } from '@testing-library/react-native';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn((key: string) => Promise.resolve(store.has(key) ? store.get(key)! : null)),
      setItem: jest.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve();
      }),
      clear: jest.fn(() => {
        store.clear();
        return Promise.resolve();
      }),
    },
  };
});

let mockOwnerKey = 'owner-a';
jest.mock('@/providers/app-providers', () => ({
  useAppServices: () => ({ sessionOwnerKey: mockOwnerKey }),
}));

type StoreModule = typeof import('@/features/catalog/recent-searches-store');
type AsyncStorageModule = typeof import('@react-native-async-storage/async-storage').default;

const KEY_A = '@spotlight/search/recent/owner-a';
const KEY_B = '@spotlight/search/recent/owner-b';

// The store keeps module-level state and has no reset hook, so load a fresh
// copy (and a fresh storage mock) per test.
let store: StoreModule;
let AsyncStorage: AsyncStorageModule;

beforeEach(() => {
  jest.resetModules();
  mockOwnerKey = 'owner-a';
  store = require('@/features/catalog/recent-searches-store');
  AsyncStorage = require('@react-native-async-storage/async-storage').default;
});

describe('withRecentSearch', () => {
  it('puts the newest query first', () => {
    expect(store.withRecentSearch(['charizard'], 'pikachu')).toEqual(['pikachu', 'charizard']);
  });

  it('de-dupes case-insensitively, keeping the newest spelling at the front', () => {
    expect(store.withRecentSearch(['pikachu', 'charizard'], 'Charizard')).toEqual(['Charizard', 'pikachu']);
  });

  it('trims and collapses inner whitespace', () => {
    expect(store.withRecentSearch(['charizard ex'], '  Charizard \t  EX ')).toEqual(['Charizard EX']);
  });

  it('ignores queries shorter than 2 characters', () => {
    const items = ['pikachu'];
    expect(store.withRecentSearch(items, 'a')).toEqual(['pikachu']);
    expect(store.withRecentSearch(items, '   ')).toEqual(['pikachu']);
    expect(store.withRecentSearch(items, ' b ')).toEqual(['pikachu']);
  });

  it(`caps the list at RECENT_SEARCHES_LIMIT`, () => {
    const full = Array.from({ length: store.RECENT_SEARCHES_LIMIT }, (_, index) => `query ${index}`);
    const next = store.withRecentSearch(full, 'newest');
    expect(next).toHaveLength(store.RECENT_SEARCHES_LIMIT);
    expect(next[0]).toBe('newest');
    expect(next).not.toContain(`query ${store.RECENT_SEARCHES_LIMIT - 1}`);
  });
});

describe('recent-searches persistence', () => {
  it('add persists under a key carrying the owner key', async () => {
    await store.loadRecentSearches('owner-a');
    store.addRecentSearch('owner-a', 'pikachu');
    store.addRecentSearch('owner-a', 'charizard');
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(KEY_A, JSON.stringify(['charizard', 'pikachu']));
    expect(await AsyncStorage.getItem(KEY_A)).toBe(JSON.stringify(['charizard', 'pikachu']));
  });

  it('clear persists an empty list for that owner only', async () => {
    await AsyncStorage.setItem(KEY_B, JSON.stringify(['mew']));
    await store.loadRecentSearches('owner-a');
    store.addRecentSearch('owner-a', 'pikachu');
    store.clearRecentSearches('owner-a');
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(KEY_A, JSON.stringify([]));
    expect(await AsyncStorage.getItem(KEY_B)).toBe(JSON.stringify(['mew']));
  });

  it('the hook loads stored items, adds and clears for the session owner', async () => {
    await AsyncStorage.setItem(KEY_A, JSON.stringify(['pikachu', 42, 'mew']));
    const { result } = renderHook(() => store.useRecentSearches());

    await waitFor(() => expect(result.current.items).toEqual(['pikachu', 'mew']));

    act(() => result.current.add('Charizard'));
    expect(result.current.items).toEqual(['Charizard', 'pikachu', 'mew']);
    expect(await AsyncStorage.getItem(KEY_A)).toBe(JSON.stringify(['Charizard', 'pikachu', 'mew']));

    act(() => result.current.clear());
    expect(result.current.items).toEqual([]);
    expect(await AsyncStorage.getItem(KEY_A)).toBe(JSON.stringify([]));
  });

  it("never shows owner A's searches to owner B", async () => {
    await AsyncStorage.setItem(KEY_A, JSON.stringify(['owner a secret']));
    const { result, rerender } = renderHook(() => store.useRecentSearches());
    await waitFor(() => expect(result.current.items).toEqual(['owner a secret']));

    mockOwnerKey = 'owner-b';
    rerender({});
    // Synchronously empty on the owner switch, before storage resolves.
    expect(result.current.items).toEqual([]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.items).toEqual([]);

    act(() => result.current.add('owner b query'));
    expect(result.current.items).toEqual(['owner b query']);
    expect(await AsyncStorage.getItem(KEY_B)).toBe(JSON.stringify(['owner b query']));
    expect(await AsyncStorage.getItem(KEY_A)).toBe(JSON.stringify(['owner a secret']));
  });

  it("adding for owner B never builds on owner A's in-memory list", async () => {
    await AsyncStorage.setItem(KEY_A, JSON.stringify(['owner a secret']));
    await store.loadRecentSearches('owner-a');
    store.addRecentSearch('owner-b', 'mew');
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(KEY_B, JSON.stringify(['mew']));
  });

  it("a slow load for owner A does not land after switching to owner B", async () => {
    let resolveA: (value: string | null) => void = () => undefined;
    (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(
      () => new Promise<string | null>((resolve) => {
        resolveA = resolve;
      }),
    );
    const loadA = store.loadRecentSearches('owner-a');
    await store.loadRecentSearches('owner-b');
    resolveA(JSON.stringify(['owner a secret']));
    await loadA;

    mockOwnerKey = 'owner-b';
    const { result } = renderHook(() => store.useRecentSearches());
    expect(result.current.items).toEqual([]);
  });

  it('a search submitted while the history loads is kept first, not saved over the history', async () => {
    let resolveA: (value: string | null) => void = () => undefined;
    (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(
      () => new Promise<string | null>((resolve) => {
        resolveA = resolve;
      }),
    );
    const loadA = store.loadRecentSearches('owner-a');
    store.addRecentSearch('owner-a', 'mew');
    resolveA(JSON.stringify(['gengar', 'pikachu']));
    await loadA;
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(KEY_A, JSON.stringify(['mew', 'gengar', 'pikachu']));
  });
});
