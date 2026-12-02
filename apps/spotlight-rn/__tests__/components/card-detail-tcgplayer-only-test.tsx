import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import type { CardDetailRecord, InventoryCardEntry } from '@spotlight/api-client';

import { CardDetailScreen } from '@/features/cards/screens/card-detail-screen';
import { clearCardDetailCache } from '@/features/cards/card-detail-prefetch';
import { clearCardDetailPreviewSessions } from '@/features/cards/card-detail-preview-session';

import { createTestSpotlightRepository, renderWithProviders } from '../test-utils';

jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: jest.fn(),
}));

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
}));

/**
 * A TCGplayer-only card (Scrydex does not list it) has raw TCGplayer pricing
 * and nothing else. Its page must look like any other card's, minus the graded
 * surfaces — even for Pokémon, whose game capabilities WOULD offer PSA/BGS/CGC.
 */
describe('card detail for a TCGplayer-only card', () => {
  let router: { replace: jest.Mock; push: jest.Mock; back: jest.Mock; dismissTo: jest.Mock };

  beforeEach(() => {
    router = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
    (useRouter as jest.Mock).mockReturnValue(router);
  });

  afterEach(() => {
    clearCardDetailPreviewSessions();
    clearCardDetailCache();
    jest.clearAllMocks();
  });

  function detailWith(patch: Partial<CardDetailRecord>) {
    const baseRepository = createTestSpotlightRepository();
    return jest.fn(async (query: { cardId: string }) => {
      const base = await baseRepository.getCardDetail({ ...query, cardId: 'sm7-1' });
      return base
        ? ({ ...base, cardId: query.cardId, game: 'pokemon', ...patch } satisfies CardDetailRecord)
        : null;
    });
  }

  const priceTrends = jest.fn(async (query: { mode: string }) => ({
    mode: query.mode as 'raw' | 'graded',
    provider: (query.mode === 'graded' ? 'ebay' : 'tcgplayer') as 'ebay' | 'tcgplayer',
    rows: [{
      label: query.mode === 'graded' ? 'PSA 10' : 'Near Mint',
      key: query.mode === 'graded' ? 'PSA 10' : 'NM',
      currentPrice: 100,
      currencyCode: 'USD',
      points: [1, 2, 3],
      trendPct: 2,
    }],
  }));

  it('shows Pokémon graded lanes for a Scrydex card', async () => {
    renderWithProviders(
      <CardDetailScreen cardId="sm7-1" onBack={jest.fn()} />,
      {
        spotlightRepository: createTestSpotlightRepository({
          getCardDetail: detailWith({ catalogSource: 'scrydex' }),
          getCardPriceTrends: priceTrends,
        }),
      },
    );

    fireEvent.press(await screen.findByTestId('detail-configurator-grader-PSA'));
    expect(await screen.findByTestId('detail-price-trends-row-PSA 10')).toBeTruthy();
  });

  it('hides graded lanes for a TCGplayer-only Pokémon card, keeping Raw', async () => {
    renderWithProviders(
      <CardDetailScreen cardId="tcgplayer-600001" onBack={jest.fn()} />,
      {
        spotlightRepository: createTestSpotlightRepository({
          getCardDetail: detailWith({ catalogSource: 'tcgplayer', cardNumber: '' }),
          getCardPriceTrends: priceTrends,
        }),
      },
    );

    await screen.findByTestId('detail-configurator');
    expect(screen.getByTestId('detail-configurator-grader-Raw')).toBeTruthy();
    for (const grader of ['PSA', 'BGS', 'CGC']) {
      expect(screen.queryByTestId(`detail-configurator-grader-${grader}`)).toBeNull();
    }
    // Raw price still shows.
    expect(await screen.findByTestId('detail-price-trends')).toBeTruthy();
  });

  it('hides an empty card number instead of showing "--"', async () => {
    renderWithProviders(
      <CardDetailScreen cardId="tcgplayer-600001" onBack={jest.fn()} />,
      {
        spotlightRepository: createTestSpotlightRepository({
          getCardDetail: detailWith({ catalogSource: 'tcgplayer', cardNumber: '', setName: 'Prerelease Promos' }),
        }),
      },
    );

    await waitFor(() => {
      expect(screen.getByTestId('detail-identity-number-set').props.children).toBe('Prerelease Promos');
    });
    expect(screen.queryByText(/--/)).toBeNull();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it('shows "—" for an owned graded copy and never asks for graded pricing', async () => {
    const slab: InventoryCardEntry = {
      id: 'entry-slab',
      cardId: 'tcgplayer-600001',
      name: 'Pikachu (Staff Prerelease)',
      cardNumber: '',
      setName: 'Prerelease Promos',
      imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/600001_in_1000x1000.jpg',
      marketPrice: 0,
      hasMarketPrice: false,
      currencyCode: 'USD',
      quantity: 1,
      addedAt: '2026-09-28T18:00:00Z',
      kind: 'graded',
      slabContext: { grader: 'PSA', grade: '10', certNumber: null, variantName: null },
      game: 'pokemon',
      catalogSource: 'tcgplayer',
    };

    renderWithProviders(
      <CardDetailScreen cardId="tcgplayer-600001" entryId="entry-slab" onBack={jest.fn()} />,
      {
        spotlightRepository: createTestSpotlightRepository({
          getCardDetail: detailWith({ catalogSource: 'tcgplayer', cardNumber: '', ownedEntries: [slab] }),
          getCardPriceTrends: priceTrends,
        }),
      },
    );

    fireEvent.press(await screen.findByTestId('detail-inventory-header'));
    const row = await screen.findByTestId('detail-inventory-row-entry-slab');
    expect(within(row).getByText('—')).toBeTruthy();
    // The owned slab keeps its own lens chip, but no graded price request.
    expect(screen.getByTestId('detail-configurator-grader-PSA')).toBeTruthy();
    expect(priceTrends.mock.calls.some(([query]) => query.mode === 'graded')).toBe(false);
  });

  it('redirects to the canonical Scrydex card once superseded', async () => {
    renderWithProviders(
      <CardDetailScreen cardId="tcgplayer-600001" onBack={jest.fn()} />,
      {
        spotlightRepository: createTestSpotlightRepository({
          getCardDetail: detailWith({ catalogSource: 'tcgplayer', canonicalCardId: 'svp-999' }),
        }),
      },
    );

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith({
        pathname: '/cards/[cardId]',
        params: { cardId: 'svp-999' },
      });
    });
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  // Staging 2026-12-01: onepiece~tcgplayer-735500 (Monkey.D.Luffy EB06-001,
  // "Extra Booster: East Blue", releases 2027/01/29) is listed on TCGplayer
  // with no image and no price yet. Every PDP call 200s with empty data; the
  // page rendered a blank gray hero and no price section at all.
  describe('pre-release card with no image and no prices', () => {
    const emptyTrends = jest.fn(async (query: { mode: string }) => ({
      mode: query.mode as 'raw' | 'graded',
      provider: 'tcgplayer' as const,
      rows: [],
    }));

    function renderUnpriced(releaseDate: string) {
      return renderWithProviders(
        <CardDetailScreen cardId="onepiece~tcgplayer-735500" onBack={jest.fn()} />,
        {
          spotlightRepository: createTestSpotlightRepository({
            getCardDetail: detailWith({
              catalogSource: 'tcgplayer',
              game: 'onepiece',
              name: 'Monkey.D.Luffy',
              cardNumber: 'EB06-001',
              setName: 'Extra Booster: East Blue',
              releaseDate,
              imageUrl: '',
              largeImageUrl: null,
              marketPrice: null,
              priceStatus: null,
              marketHistory: undefined,
            }),
            getCardPriceTrends: emptyTrends,
          }),
        },
      );
    }

    it('keeps identity, outlines the missing art, and says there is no price yet', async () => {
      renderUnpriced('2099/01/29');

      const caption = await screen.findByTestId('detail-no-price-data');
      expect(within(caption).getByText('No price data yet. Releases Jan 29, 2099.')).toBeTruthy();
      expect(screen.getByTestId('detail-hero-card-placeholder')).toBeTruthy();
      expect(screen.getByText('No image yet')).toBeTruthy();
      expect(screen.getByTestId('detail-name').props.children).toBe('Monkey.D.Luffy');
    });

    it('drops the release note once the date has passed', async () => {
      renderUnpriced('2020/01/29');

      const caption = await screen.findByTestId('detail-no-price-data');
      expect(within(caption).getByText('No price data yet.')).toBeTruthy();
    });

    it('shows neither when the card has art and prices', async () => {
      renderWithProviders(
        <CardDetailScreen cardId="tcgplayer-600001" onBack={jest.fn()} />,
        {
          spotlightRepository: createTestSpotlightRepository({
            getCardDetail: detailWith({ catalogSource: 'tcgplayer' }),
            getCardPriceTrends: priceTrends,
          }),
        },
      );

      expect(await screen.findByTestId('detail-price-trends')).toBeTruthy();
      expect(screen.queryByTestId('detail-no-price-data')).toBeNull();
      expect(screen.queryByTestId('detail-hero-card-placeholder')).toBeNull();
    });
  });
});
