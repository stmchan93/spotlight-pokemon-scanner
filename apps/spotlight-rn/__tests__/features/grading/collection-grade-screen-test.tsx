import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import {
  MockSpotlightRepository,
  gradingCandidateKey,
  mockGradingCandidatesFixtures,
  type GradingCollection,
  type GradingCollectionCard,
  type MockGradingCandidatesFixture,
  type ProEntitlements,
} from '@spotlight/api-client';
import { colors } from '@spotlight/design-system';

import { resetGradingCheckSession } from '@/features/grading/grading-check-session';
import { GradingCandidatesScreen } from '@/features/grading/screens/grading-candidates-screen';
import { resetGradingCandidates } from '@/features/grading/use-grading-candidates';
import { __resetProEntitlementsForTests, setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';
import { useProEntitlement } from '@/features/monetization/use-pro-entitlement';

import { renderWithProviders } from '../../test-utils';

jest.mock('expo-router', () => ({ useRouter: jest.fn() }));
const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

const push = jest.fn();
const FREE: ProEntitlements = {
  pro: false, source: null, expiresAt: null, paywallEnabled: true,
  limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
  usage: { chatToday: 0, priceAlertCards: 0 },
};
const PRO: ProEntitlements = { ...FREE, pro: true, source: 'revenuecat' };
const PAYWALL_OFF: ProEntitlements = { ...FREE, paywallEnabled: false };

const fixture = mockGradingCandidatesFixtures.collection;
const plan = fixture.collection.plan!;
const [venusaur, vaporeon] = plan.worth;
const cardId = (card: GradingCollectionCard) => `grading-collection-card-${gradingCandidateKey(card)}`;

function repository(entitlements: ProEntitlements, over: Partial<GradingCollection> = {}, more: Partial<MockGradingCandidatesFixture> = {}) {
  const mock = new MockSpotlightRepository();
  mock.gradingAgentEnabled = true;
  mock.proEntitlements = entitlements;
  mock.setGradingCandidatesFixture({ ...fixture, collection: { ...fixture.collection, ...over }, ...more });
  return mock;
}

let refreshPro: () => Promise<void> = async () => undefined;
function ProHandle() {
  refreshPro = useProEntitlement().refresh;
  return null;
}

async function renderList(mock: MockSpotlightRepository) {
  const handlers = { onClose: jest.fn(), onOpenCard: jest.fn(), onScan: jest.fn() };
  const view = renderWithProviders(
    <>
      <ProHandle />
      <GradingCandidatesScreen source="collection" {...handlers} />
    </>,
    { spotlightRepository: mock },
  );
  await screen.findByTestId('grading-candidates-title');
  // The entitlement answers on its own request.
  await act(async () => {});
  return { ...view, ...handlers };
}

const text = (id: string) => screen.getByTestId(id);
const gone = (id: string) => expect(screen.queryByTestId(id)).toBeNull();
const colorOf = (id: string) => StyleSheet.flatten(text(id).props.style).color;

beforeEach(() => {
  __resetProEntitlementsForTests();
  resetGradingCandidates();
  resetGradingCheckSession();
  (useRouter as jest.Mock).mockReturnValue({ push, replace: jest.fn(), back: jest.fn() });
});
afterEach(() => jest.clearAllMocks());

describe('whole collection: free', () => {
  it('says how many, draws the three choices, and keeps the list', async () => {
    await renderList(repository(FREE));
    expect(text('grading-candidates-title')).toHaveTextContent('4 of your 40 cards are worth grading');
    expect(colorOf('grading-candidates-title')).toBe(colors.green500);
    expect(text('grading-candidates-note')).toHaveTextContent('If they come back PSA 9, grading just those 4 leaves you with the most.');
    expect(screen.getByLabelText('Sell all 40 today: $612')).toBeTruthy();
    expect(screen.getByLabelText('Grade all 40: $50')).toBeTruthy();
    expect(screen.getByLabelText('Grade 4, sell the other 36: $849')).toBeTruthy();
    expect(colorOf('grading-collection-bar-best-amount')).toBe(colors.green500);
    expect(StyleSheet.flatten(text('grading-collection-bar-best-fill').props.style).width).toBe('100%');
    expect(text('grading-collection-left-out')).toHaveTextContent("3 more cards don't have enough sales to compare.");
    expect(text('grading-collection-free-checks')).toHaveTextContent('Or check one card at a time. 3 free this month.');
    expect(text('grading-candidates-try-first')).toBeTruthy();
    expect(text('grading-candidates-more')).toBeTruthy();
    // Said once only, and never which cards.
    gone('grading-candidates-counter');
    gone('grading-collection-table');
    gone('grading-collection-ten-only');
    gone('grading-candidates-best');
    expect(screen.queryByText('See every answer now')).toBeNull();
  });

  it('the purple button opens the same paywall as the row it replaces', async () => {
    await renderList(repository(FREE));
    expect(text('grading-candidates-pro')).toHaveTextContent('See which 4');
    fireEvent.press(text('grading-candidates-pro'));
    expect(mockCapture).toHaveBeenCalledWith('grading_pro_row_tapped', { checks_used: 0 });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith({
      pathname: '/pro', params: { source: 'grading_candidates', headline: '4 of your 7 cards are your best bets' },
    });
  });

  it('keeps the avoided costs, and says when the free checks are gone', async () => {
    await renderList(repository(FREE, {}, { answered: { 'sv3pt5-168|holofoil': 'flaws' }, checksUsed: 3 }));
    expect(text('grading-candidates-counter')).toHaveTextContent(/^\$88 in grading costs avoided$/);
    expect(text('grading-collection-free-checks')).toHaveTextContent('No free checks left this month.');
  });

  it('a loss reads with a minus and a sliver of a bar', async () => {
    await renderList(repository(FREE, { gradeAllUsd: -300 }));
    expect(text('grading-collection-bar-grade_all-amount')).toHaveTextContent('−$300');
    const fill = StyleSheet.flatten(text('grading-collection-bar-grade_all-fill').props.style);
    expect(fill.width).toBe('0%');
    expect(fill.minWidth).toBeGreaterThan(0);
  });

  it('with nothing worth grading there is no button', async () => {
    await renderList(repository(FREE, { worthCount: 0, notWorthCount: 29 }));
    expect(text('grading-candidates-title')).toHaveTextContent('None of your 40 cards are worth grading');
    gone('grading-candidates-pro');
    expect(text('grading-collection-free-checks')).toHaveTextContent('Check one card at a time. 3 free this month.');
  });

  it('a plan the server still sends after Pro ended stays hidden', async () => {
    const mock = repository(FREE);
    const read = mock.getGradingCandidates.bind(mock);
    mock.getGradingCandidates = async (query) => {
      const data = await read(query);
      return data && { ...data, collection: fixture.collection };
    };
    await renderList(mock);
    gone('grading-collection-table');
    expect(text('grading-candidates-pro')).toBeTruthy();
  });
});

describe('whole collection: Pro, or no limit', () => {
  it.each([['Pro', PRO], ['the paywall is off', PAYWALL_OFF]])('shows which cards and the sum: %s', async (_label, entitlements) => {
    await renderList(repository(entitlements));
    expect(text('grading-candidates-title')).toHaveTextContent('Grade 4 of your 40 cards');
    expect(text('grading-candidates-note')).toHaveTextContent('If they come back PSA 9, that leaves you with the most.');
    expect(within(text('grading-collection-table')).getByText('Grade these 4', { includeHiddenElements: true })).toBeTruthy();
    expect(text(cardId(vaporeon))).toHaveTextContent('VaporeonJungle · #28/64$21$134', { exact: false });
    expect(text(cardId(vaporeon)).props.accessibilityLabel).toBe('Vaporeon, Jungle · #28/64, today $21, as a PSA 9 $134');
    expect(text('grading-collection-sell-for')).toHaveTextContent('All 4 sell for$192$617');
    expect(text('grading-collection-fees')).toHaveTextContent('PSA fees−$160');
    expect(text('grading-collection-shipping')).toHaveTextContent('Shipping, one package−$28');
    expect(text('grading-collection-keep')).toHaveTextContent('You keep$192$429');
    gone('grading-collection-worth-show-all');
    gone('grading-candidates-pro');
    gone('grading-collection-free-checks');
    gone('grading-candidates-try-first');
  });

  it('Compare graders keeps the way to the other companies', async () => {
    await renderList(repository(PRO));
    expect(text('grading-candidates-best')).toHaveTextContent('Compare graders›');
    fireEvent.press(text('grading-candidates-best'));
    expect(push).toHaveBeenCalledWith({ pathname: '/grading/plan', params: { source: 'collection' } });
  });

  it('keeps the one-at-a-time list only for cards left out', async () => {
    const view = await renderList(repository(PRO));
    expect(within(text('grading-candidates-more')).getByText('Check one card at a time')).toBeTruthy();
    view.unmount();
    resetGradingCandidates();
    await renderList(repository(PRO, { leftOutCount: 0 }));
    gone('grading-candidates-more');
    gone('grading-collection-left-out');
  });

  it('opens a group to its cards, and closes it', async () => {
    await renderList(repository(PRO));
    const group = text('grading-collection-ten-only');
    expect(group).toHaveTextContent('11 only pay off at PSA 10');
    expect(text('grading-collection-not-worth')).toHaveTextContent('25 are not worth grading');
    expect(group.props.accessibilityState).toEqual({ expanded: false });
    gone('grading-collection-ten-only-cards');
    fireEvent.press(group);
    expect(text('grading-collection-ten-only').props.accessibilityState).toEqual({ expanded: true });
    const cards = within(text('grading-collection-ten-only-cards'));
    expect(cards.getByText('Squirtle')).toBeTruthy();
    // Two copies: the row is their total.
    expect(cards.getByLabelText('Pikachu, 151 · #25/165 × 2, today $10, as a PSA 9 $62')).toBeTruthy();
    gone('grading-collection-ten-only-cards-capped');
    fireEvent.press(group);
    gone('grading-collection-ten-only-cards');
  });

  it('shows 10 cards, then all, and says when the server cut the list', async () => {
    await renderList(repository(PRO, { notWorthCount: 250 }));
    fireEvent.press(text('grading-collection-not-worth'));
    const rows = () => within(text('grading-collection-not-worth-cards')).getAllByText(/#\d+\/165/);
    expect(rows()).toHaveLength(10);
    gone('grading-collection-not-worth-cards-capped');
    fireEvent.press(text('grading-collection-not-worth-cards-show-all'));
    expect(rows()).toHaveLength(13);
    expect(text('grading-collection-not-worth-cards-capped')).toHaveTextContent('Showing the 13 most valuable.');
  });

  it('nothing worth grading: two bars, no table, empty groups hidden', async () => {
    await renderList(repository(PRO, { worthCount: 0, tenOnlyCount: 1, notWorthCount: 0, plan: { ...plan, worth: [], notWorth: [] } }));
    expect(text('grading-candidates-title')).toHaveTextContent('None of your 40 cards are worth grading');
    expect(colorOf('grading-candidates-title')).toBe(colors.gray900);
    expect(text('grading-candidates-note')).toHaveTextContent('You keep the most by selling them as they are.');
    gone('grading-collection-bar-best');
    gone('grading-collection-table');
    gone('grading-collection-not-worth');
    expect(text('grading-collection-ten-only')).toHaveTextContent('1 only pays off at PSA 10');
  });

  it('a collection with no cards to check still gets its answer', async () => {
    await renderList(repository(PRO, { worthCount: 0, leftOutCount: 0 }, { cards: [] }));
    expect(text('grading-candidates-title')).toHaveTextContent('None of your 40 cards are worth grading');
    gone('grading-candidates-scan-more');
  });

  it('a card opens its check, with the answer it already has', async () => {
    const { onOpenCard } = await renderList(repository(PRO, {}, { answered: { [gradingCandidateKey(venusaur)]: null } }));
    fireEvent.press(text(cardId(venusaur)));
    await waitFor(() => expect(onOpenCard).toHaveBeenCalledTimes(1));
    expect(onOpenCard).toHaveBeenCalledWith(
      expect.objectContaining({ cardId: 'base1-15', answer: expect.objectContaining({ result: 'grade' }) }), 'list',
    );
  });

  it('a card that is not in the list to check opens too', async () => {
    const { onOpenCard } = await renderList(repository(PRO));
    fireEvent.press(text('grading-collection-not-worth'));
    fireEvent.press(text(cardId(plan.notWorth[0])));
    await waitFor(() => expect(onOpenCard).toHaveBeenCalledWith(
      expect.objectContaining({ cardId: 'sv3pt5-9', name: 'Blastoise ex', answer: null }), 'list',
    ));
  });
});

describe('whole collection: buying Pro and paging', () => {
  it('keeps the free layout without its button until the cards arrive', async () => {
    const mock = repository(FREE);
    await renderList(mock);
    // RevenueCat says Pro before the server does.
    await act(async () => setRevenueCatPro('anonymous', true));
    expect(text('grading-candidates-title')).toHaveTextContent('4 of your 40 cards are worth grading');
    gone('grading-candidates-pro');
    gone('grading-collection-free-checks');
    gone('grading-candidates-best');
    expect(text('grading-candidates-try-first')).toBeTruthy();
    mock.proEntitlements = PRO;
    await act(async () => {
      await refreshPro();
    });
    await waitFor(() => expect(text('grading-candidates-title')).toHaveTextContent('Grade 4 of your 40 cards'));
    expect(text('grading-collection-table')).toBeTruthy();
  });

  it('bought elsewhere: reopening a list still in memory asks for the cards', async () => {
    const mock = repository(FREE);
    const view = await renderList(mock);
    view.unmount();
    mock.proEntitlements = PRO;
    __resetProEntitlementsForTests();
    const read = jest.spyOn(mock, 'getGradingCandidates');
    await renderList(mock);
    await waitFor(() => expect(text('grading-collection-table')).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('a later page keeps the first page\'s answer', async () => {
    const [seed] = fixture.cards;
    const cards = Array.from({ length: 14 }, (_, index) => ({ ...seed, cardId: `card-${index}`, name: `Card ${index}` }));
    const mock = repository(FREE, {}, { cards });
    const read = jest.spyOn(mock, 'getGradingCandidates');
    await renderList(mock);
    fireEvent.press(text('grading-candidates-show-all'));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByText(/^Card \d+$/)).toHaveLength(14));
    expect((await read.mock.results[1].value)?.collection).toBeNull();
    expect(text('grading-candidates-title')).toHaveTextContent('4 of your 40 cards are worth grading');
  });

  it('without it the screen is the older one', async () => {
    await renderList(repository(FREE, {}, { collection: undefined }));
    gone('grading-collection');
    expect(text('grading-candidates-title')).toHaveTextContent(/^You could make up to/);
    expect(text('grading-candidates-pro')).toHaveTextContent('See every answer nowPro ›');
  });
});
