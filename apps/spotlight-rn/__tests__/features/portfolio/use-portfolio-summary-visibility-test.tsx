import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';

import {
  LEGACY_PORTFOLIO_SUMMARY_HIDDEN_STORAGE_KEY,
  __resetPortfolioSummaryVisibilityForTests,
  portfolioSummaryHiddenStorageKey,
  usePortfolioSummaryVisibility,
} from '@/features/portfolio/use-portfolio-summary-visibility';

// In-memory AsyncStorage stand-in (the native module is absent under jest).
jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store.get(key) ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      removeItem: jest.fn(async (key: string) => {
        store.delete(key);
      }),
      clear: jest.fn(async () => {
        store.clear();
      }),
    },
  };
});

let mockOwnerKey = 'owner-a';
jest.mock('@/providers/app-providers', () => ({
  useAppServices: () => ({ sessionOwnerKey: mockOwnerKey }),
}));

describe('usePortfolioSummaryVisibility', () => {
  beforeEach(async () => {
    mockOwnerKey = 'owner-a';
    __resetPortfolioSummaryVisibilityForTests();
    await AsyncStorage.clear();
  });

  it('shows the balance by default', async () => {
    const { result } = renderHook(() => usePortfolioSummaryVisibility());
    await waitFor(() => expect(AsyncStorage.getItem).toHaveBeenCalled());
    expect(result.current.isHidden).toBe(false);
  });

  it('hides on tap, persists per owner, and reads it back on the next launch', async () => {
    const first = renderHook(() => usePortfolioSummaryVisibility());
    act(() => first.result.current.toggle());
    expect(first.result.current.isHidden).toBe(true);
    await waitFor(async () => {
      expect(await AsyncStorage.getItem(portfolioSummaryHiddenStorageKey('owner-a'))).toBe('1');
    });
    first.unmount();

    // A fresh process: nothing cached, only disk.
    __resetPortfolioSummaryVisibilityForTests();
    const relaunch = renderHook(() => usePortfolioSummaryVisibility());
    await waitFor(() => expect(relaunch.result.current.isHidden).toBe(true));

    // Tapping again shows it, and that sticks too.
    act(() => relaunch.result.current.toggle());
    expect(relaunch.result.current.isHidden).toBe(false);
    await waitFor(async () => {
      expect(await AsyncStorage.getItem(portfolioSummaryHiddenStorageKey('owner-a'))).toBe('0');
    });
  });

  it('never applies one account\'s choice to another', async () => {
    await AsyncStorage.setItem(portfolioSummaryHiddenStorageKey('owner-a'), '1');
    const { result, rerender } = renderHook(() => usePortfolioSummaryVisibility());
    await waitFor(() => expect(result.current.isHidden).toBe(true));

    mockOwnerKey = 'owner-b';
    rerender({});
    expect(result.current.isHidden).toBe(false);
    await waitFor(() => expect(AsyncStorage.getItem).toHaveBeenCalledWith(portfolioSummaryHiddenStorageKey('owner-b')));
    expect(result.current.isHidden).toBe(false);
  });

  it('honours a hide saved under the old device-wide key', async () => {
    await AsyncStorage.setItem(LEGACY_PORTFOLIO_SUMMARY_HIDDEN_STORAGE_KEY, '1');
    const { result } = renderHook(() => usePortfolioSummaryVisibility());
    await waitFor(() => expect(result.current.isHidden).toBe(true));
  });
});
