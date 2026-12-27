import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import {
  DEFAULT_PRO_ENTITLEMENTS,
  HttpSpotlightRepository,
  MockSpotlightRepository,
  parseCardGradingPlanPayload,
  parseCollectionGradingPlanJobPayload,
  parseCollectionGradingPlanPayload,
  parseProEntitlementsPayload,
  type CardFavoriteEntry,
} from '@spotlight/api-client';
import { textStyles } from '@spotlight/design-system';
import { ALERT_LOCKED_LABEL, WatchlistRow } from '@/features/wishlist/components/watchlist-row';
import { resolveWatchTarget } from '@/features/wishlist/watch-target';

import { renderWithProviders } from '../../test-utils';

function jsonResponse(status: number, body?: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response;
}

const ENTITLEMENTS_WIRE = {
  pro: false,
  source: null,
  expiresAt: null,
  paywallEnabled: true,
  limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3, gradingChecksPerMonth: 3, photosPerDay: 1, binderScansPerMonth: 3 },
  usage: { chatToday: 2, priceAlertCards: 4, gradingChecksThisMonth: 1, photosToday: 0, binderScansThisMonth: 2 },
};

describe('entitlements wire', () => {
  it('parses the contract', () => {
    expect(parseProEntitlementsPayload({ ...ENTITLEMENTS_WIRE, pro: true, source: 'revenuecat', expiresAt: '2026-12-29T00:00:00Z' })).toEqual({
      pro: true,
      source: 'revenuecat',
      expiresAt: '2026-12-29T00:00:00Z',
      paywallEnabled: true,
      limits: ENTITLEMENTS_WIRE.limits,
      usage: ENTITLEMENTS_WIRE.usage,
    });
  });

  it('a malformed payload can neither grant Pro nor switch the paywall on', () => {
    expect(parseProEntitlementsPayload({ pro: 'yes', paywallEnabled: 1, source: 'hacker' })).toEqual(DEFAULT_PRO_ENTITLEMENTS);
    expect(parseProEntitlementsPayload(null)).toBeNull();
    expect(parseProEntitlementsPayload([])).toBeNull();
  });

  it('HTTP: reads /api/v1/me/entitlements and resolves null (not Pro) on failure', async () => {
    const original = global.fetch;
    try {
      const fetchMock = jest.fn().mockResolvedValue(jsonResponse(200, ENTITLEMENTS_WIRE));
      global.fetch = fetchMock as typeof fetch;
      const repository = new HttpSpotlightRepository('http://example.test');
      await expect(repository.getEntitlements()).resolves.toMatchObject({ paywallEnabled: true, pro: false });
      expect(fetchMock.mock.calls[0][0]).toBe('http://example.test/api/v1/me/entitlements');

      const refreshMock = jest.fn().mockResolvedValue(jsonResponse(200, { ...ENTITLEMENTS_WIRE, pro: true, checked: true }));
      global.fetch = refreshMock as typeof fetch;
      await expect(repository.refreshEntitlements()).resolves.toMatchObject({ pro: true });
      expect(refreshMock.mock.calls[0][0]).toBe('http://example.test/api/v1/me/entitlements/refresh');
      expect(refreshMock.mock.calls[0][1].method).toBe('POST');

      // Only a build that can buy says so; the server limits nobody else.
      const signal = (mock: jest.Mock, call: number) => new Headers(mock.mock.calls[call][1]?.headers).get('X-Purchases-Available');
      expect([signal(fetchMock, 0), signal(refreshMock, 0)]).toEqual([null, null]);
      await repository.getEntitlements({ purchasesAvailable: true });
      await repository.refreshEntitlements({ purchasesAvailable: true });
      await repository.getEntitlements({ purchasesAvailable: false });
      expect([1, 2, 3].map((call) => signal(refreshMock, call))).toEqual(['1', '1', null]);

      global.fetch = jest.fn().mockResolvedValue(jsonResponse(500, { error: 'boom' })) as typeof fetch;
      await expect(repository.getEntitlements()).resolves.toBeNull();
    } finally {
      global.fetch = original;
    }
  });

  it('mock: paywall off by default', async () => {
    await expect(new MockSpotlightRepository().getEntitlements()).resolves.toMatchObject({ pro: false, paywallEnabled: false });
  });
});

describe('grading gate fields', () => {
  const card = {
    cardId: 'sv2-232',
    rawPriceUsd: 100,
    verdict: { action: 'grade', grader: 'PSA' },
    graders: [{ grader: 'PSA', tier: 'standard', feeUsd: 25 }],
  };

  it('reads gradersLocked / preferLocked only when true', () => {
    expect(parseCardGradingPlanPayload({ ...card, gradersLocked: true, preferLocked: true })).toMatchObject({
      gradersLocked: true,
      preferLocked: true,
    });
    const open = parseCardGradingPlanPayload({ ...card, gradersLocked: false });
    expect(open?.gradersLocked).toBeUndefined();
    expect(open?.preferLocked).toBeUndefined();
  });

  it('reads the collection plan lock and the job-start preferLocked', () => {
    const plan = { groups: { grade: [] }, locked: { count: 9, expectedProfitUsd: 1240.5 }, preferLocked: true };
    expect(parseCollectionGradingPlanPayload(plan)).toMatchObject({
      locked: { count: 9, expectedProfitUsd: 1240.5 },
      preferLocked: true,
    });
    expect(parseCollectionGradingPlanPayload({ groups: {}, locked: null })?.locked).toBeUndefined();
    expect(parseCollectionGradingPlanPayload({ groups: {}, locked: { count: 0 } })?.locked).toBeUndefined();
    expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'running', preferLocked: true })?.preferLocked).toBe(true);
  });
});

describe('watch rows', () => {
  it('HTTP: carries alertsLocked as the server sent it', async () => {
    const original = global.fetch;
    try {
      const row = (cardID: string, alertsLocked?: boolean) => ({
        card: { id: cardID, name: cardID, number: '1', setName: 'Set' },
        favoritedAt: '2026-11-01T00:00:00Z',
        targetPriceCents: 1000,
        ...(alertsLocked === undefined ? {} : { alertsLocked }),
      });
      global.fetch = jest.fn().mockResolvedValue(jsonResponse(200, {
        entries: [row('a', true), row('b', false), row('c')],
      })) as typeof fetch;
      const entries = await new HttpSpotlightRepository('http://example.test').getCardFavorites();
      expect(entries.map((entry) => entry.alertsLocked)).toEqual([true, false, undefined]);
    } finally {
      global.fetch = original;
    }
  });

  const entry: CardFavoriteEntry = {
    cardId: 'sm7-1',
    watchVariant: null,
    watchKey: 'sm7-1|',
    name: 'Treecko',
    cardNumber: '001/096',
    setName: 'Celestial Storm',
    imageUrl: '',
    marketPrice: 12,
    currencyCode: 'USD',
    favoritedAt: '2026-11-01T00:00:00Z',
    isOwned: false,
    targetPriceCents: 1000,
    alertsLocked: true,
  };

  function renderRow(props: Partial<React.ComponentProps<typeof WatchlistRow>>) {
    const onUnlockAlerts = jest.fn();
    renderWithProviders(
      <WatchlistRow
        entry={entry}
        onEditTarget={jest.fn()}
        onPress={jest.fn()}
        onUnlockAlerts={onUnlockAlerts}
        sparkPoints={null}
        target={resolveWatchTarget(entry)}
        testID="row"
        {...props}
      />,
    );
    return onUnlockAlerts;
  }

  it('row text reads at the bigger sizes: name 15, meta 13', () => {
    renderRow({});
    const sizeOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).fontSize;
    expect(sizeOf('row-name')).toBe(textStyles.bodyStrong.fontSize);
    expect(sizeOf('row-name')).toBe(15);
    expect(sizeOf('row-meta')).toBe(13);
  });

  it('a locked targeted row shows the Pro note, which opens the paywall', () => {
    const onUnlockAlerts = renderRow({ alertsLocked: true });
    expect(screen.getByText(ALERT_LOCKED_LABEL)).toBeTruthy();
    fireEvent.press(screen.getByTestId('row-alert-locked'));
    expect(onUnlockAlerts).toHaveBeenCalled();
  });

  it('no note when unlocked, untargeted, or without a paywall handler (Pro / flag off)', () => {
    renderRow({ alertsLocked: false });
    expect(screen.queryByTestId('row-alert-locked')).toBeNull();
    screen.unmount();
    const untargeted = { ...entry, targetPriceCents: null };
    renderRow({ alertsLocked: true, entry: untargeted, target: resolveWatchTarget(untargeted) });
    expect(screen.queryByTestId('row-alert-locked')).toBeNull();
    screen.unmount();
    renderRow({ alertsLocked: true, onUnlockAlerts: undefined });
    expect(screen.queryByTestId('row-alert-locked')).toBeNull();
  });
});
