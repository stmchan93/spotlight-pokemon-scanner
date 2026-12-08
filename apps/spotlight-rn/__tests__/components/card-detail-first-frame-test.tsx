import { NavigationContext } from '@react-navigation/native';
import { act, screen, waitFor } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import type { InventoryCardEntry } from '@spotlight/api-client';
import { claimCardDetailOpen } from '@/features/cards/card-detail-open-guard';
import { clearCardDetailCache } from '@/features/cards/card-detail-prefetch';
import {
  clearCardDetailPreviewSessions,
  saveCardDetailPreviewFromInventoryEntry,
} from '@/features/cards/card-detail-preview-session';
import { CardDetailScreen } from '@/features/cards/screens/card-detail-screen';

import { fakeScreenNavigation } from '../../test-support/fake-screen-navigation';
import { renderWithProviders } from '../test-utils';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: jest.fn() }));

const ownedTreecko: InventoryCardEntry = {
  addedAt: '2026-04-27T12:00:00.000Z',
  cardId: 'sm7-1',
  cardNumber: '#001/096',
  currencyCode: 'USD',
  hasMarketPrice: true,
  id: 'raw-treecko',
  imageUrl: 'https://cdn.spotlight.test/sm7/treecko.png',
  kind: 'raw',
  marketPrice: 12,
  name: 'Treecko',
  quantity: 1,
  setName: 'Sky Stream',
};

function countHostNodes(node: unknown): number {
  if (!node || typeof node === 'string') {
    return 0;
  }
  if (Array.isArray(node)) {
    return node.reduce((total: number, child) => total + countHostNodes(child), 0);
  }
  const { children } = node as { children?: unknown[] | null };
  return 1 + countHostNodes(children ?? []);
}

/**
 * The card page's first frame while its push transition runs: hero, identity,
 * configurator and skeletons only. The chart, Price Trend rows, card text and
 * Similar cards mount once native-stack reports the transition finished, so a
 * warm cache does not build them mid-animation (Android replay, 1.3.4).
 */
describe('CardDetailScreen first frame during the push transition', () => {
  beforeEach(() => {
    (useRouter as jest.Mock).mockReturnValue({ back: jest.fn(), dismissTo: jest.fn(), push: jest.fn(), replace: jest.fn() });
  });

  afterEach(() => {
    clearCardDetailCache();
    clearCardDetailPreviewSessions();
  });

  it('holds the heavy sections behind skeletons until transitionEnd, then mounts them', async () => {
    const { emit, navigation } = fakeScreenNavigation();
    const previewId = saveCardDetailPreviewFromInventoryEntry(ownedTreecko);
    // The Collection tap claimed this card before pushing.
    expect(claimCardDetailOpen('sm7-1')).toBe(true);

    const view = renderWithProviders(
      <NavigationContext.Provider value={navigation as never}>
        <CardDetailScreen cardId="sm7-1" entryId="raw-treecko" onBack={jest.fn()} previewId={previewId} />
      </NavigationContext.Provider>,
    );

    // Data lands mid-transition (the configurator's variants are from detail).
    await screen.findByTestId('detail-configurator-variant-normal');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId('detail-hero-card')).toBeTruthy();
    expect(screen.getByTestId('detail-name')).toBeTruthy();
    expect(screen.getByTestId('detail-price-chart-skeleton')).toBeTruthy();
    expect(screen.getByTestId('detail-price-trends-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('detail-price-trends')).toBeNull();
    expect(screen.queryByTestId('detail-similar')).toBeNull();
    expect(screen.queryByTestId('detail-product-details')).toBeNull();
    // Still opening: a repeat tap on the tile is swallowed.
    expect(claimCardDetailOpen('sm7-1')).toBe(false);
    const transitionNodes = countHostNodes(view.toJSON());

    act(() => emit('transitionEnd', { closing: false }));

    await waitFor(() => {
      expect(screen.getByTestId('detail-price-trends')).toBeTruthy();
    });
    expect(screen.queryByTestId('detail-price-trends-skeleton')).toBeNull();
    await screen.findByTestId('detail-price-chart');
    await screen.findByTestId('detail-similar');
    // The heavy sections are most of the page.
    expect(countHostNodes(view.toJSON())).toBeGreaterThan(transitionNodes * 1.5);
    // On screen now: the guard has let go.
    expect(claimCardDetailOpen('sm7-1')).toBe(true);
  });
});
