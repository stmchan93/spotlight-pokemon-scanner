import type { ReactElement } from 'react';
import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import {
  MockSpotlightRepository,
  SpotlightRepositoryRequestError,
  gradingCandidateKey,
  mockGradingCandidatesFixtures,
  type MockGradingCandidateSeed,
  type ProEntitlements,
} from '@spotlight/api-client';
import { colors } from '@spotlight/design-system';
import { resetGradingCheckSession } from '@/features/grading/grading-check-session';
import { GradingCandidatesScreen } from '@/features/grading/screens/grading-candidates-screen';
import { GradingCheckScreen } from '@/features/grading/screens/grading-check-screen';
import {
  PENDING_REFRESH_DELAYS_MS,
  resetGradingCandidates,
  useGradingCandidates,
} from '@/features/grading/use-grading-candidates';
import { handBackBlockedCheck } from '@/features/grading/use-open-grading-check';
import { __resetProEntitlementsForTests, setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';
import { useProEntitlement } from '@/features/monetization/use-pro-entitlement';
import { useReduceMotion } from '@/features/scanner/use-reduce-motion';
import { AppProviders } from '@/providers/app-providers';

import { renderWithProviders } from '../../test-utils';

jest.mock('expo-router', () => ({ useRouter: jest.fn() }));
const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

jest.mock('@/features/scanner/use-reduce-motion', () => ({ useReduceMotion: jest.fn(() => false) }));

const push = jest.fn();
const FREE: ProEntitlements = {
  pro: false,
  source: null,
  expiresAt: null,
  paywallEnabled: true,
  limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
  usage: { chatToday: 0, priceAlertCards: 0 },
};
const [vaporeon, umbreon, venusaur, charmander, pikachu] = mockGradingCandidatesFixtures.money.cards;
const rowId = (seed: { cardId: string; variant: string | null }) => `grading-candidate-${gradingCandidateKey(seed)}`;

type Fixture = Parameters<MockSpotlightRepository['setGradingCandidatesFixture']>[0];

function repository(fixture: Fixture = 'money', entitlements: ProEntitlements = FREE) {
  const mock = new MockSpotlightRepository();
  mock.gradingAgentEnabled = true;
  mock.proEntitlements = entitlements;
  mock.setGradingCandidatesFixture(fixture);
  return mock;
}

/** A stand-in navigator: the test moves focus away and back. */
function fakeNavigation() {
  let focused = true;
  const listeners: Record<string, Set<() => void>> = { focus: new Set(), blur: new Set() };
  const set = (next: boolean) => act(async () => {
    focused = next;
    listeners[next ? 'focus' : 'blur'].forEach((listener) => listener());
  });
  return {
    value: {
      isFocused: () => focused,
      addListener: (event: string, listener: () => void) => {
        listeners[event]?.add(listener);
        return () => listeners[event]?.delete(listener);
      },
    },
    blur: () => set(false),
    focus: () => set(true),
  };
}

let refreshPro: () => Promise<void> = async () => undefined;
function ProHandle() {
  refreshPro = useProEntitlement().refresh;
  return null;
}

function renderIn(element: ReactElement, mock: MockSpotlightRepository) {
  const navigation = fakeNavigation();
  const view = renderWithProviders(
    <NavigationContext.Provider value={navigation.value as never}>
      <ProHandle />
      {element}
    </NavigationContext.Provider>,
    { spotlightRepository: mock },
  );
  return { ...view, navigation };
}

function renderList(mock: MockSpotlightRepository) {
  const handlers = { onClose: jest.fn(), onOpenCard: jest.fn(), onScan: jest.fn() };
  return { ...renderIn(<GradingCandidatesScreen source="collection" {...handlers} />, mock), ...handlers };
}

function renderCheck(mock: MockSpotlightRepository, seed: MockGradingCandidateSeed = vaporeon) {
  const handlers = { onClose: jest.fn(), onOpenNext: jest.fn() };
  const element = (
    <GradingCheckScreen
      cardId={seed.cardId}
      cardNumber={seed.number}
      name={seed.name}
      setName={seed.setName}
      source="list"
      variant={seed.variant}
      {...handlers}
    />
  );
  return { ...renderIn(element, mock), ...handlers };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

const offline = () => new SpotlightRepositoryRequestError('offline', 'request_failed');
const paywallPushes = () => push.mock.calls.filter(([href]) => href?.pathname === '/pro').map(([href]) => href.params);

beforeEach(() => {
  __resetProEntitlementsForTests();
  resetGradingCandidates();
  resetGradingCheckSession();
  handBackBlockedCheck(null);
  (useRouter as jest.Mock).mockReturnValue({ push, replace: jest.fn(), back: jest.fn() });
});

afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

describe('Cards to check: list', () => {
  it('shows the header, counter, pinned card and the rest, without repeating the pinned one', async () => {
    renderList(repository());
    expect(await screen.findByTestId('grading-candidates-title')).toHaveTextContent('You could make up to $6,379 more by grading these cards');
    expect(screen.getByTestId('grading-candidates-note')).toHaveTextContent('If they all get top grades. 2 are your best bets.');
    expect(screen.getByTestId('grading-candidates-counter')).toHaveTextContent('3 free checks left this month');
    expect(within(screen.getByTestId('grading-candidates-try-first')).getByText('Venusaur')).toBeTruthy();
    expect(screen.getAllByText('Venusaur')).toHaveLength(1);
    expect(within(screen.getByTestId('grading-candidates-more')).getByText('Vaporeon')).toBeTruthy();
    expect(screen.queryByTestId('grading-candidates-show-all')).toBeNull();
    expect(mockCapture).toHaveBeenCalledWith('grading_candidates_opened', { source: 'collection' });
  });

  it('gives nothing away about an unchecked card', async () => {
    renderList(repository());
    const row = await screen.findByTestId(rowId(vaporeon));
    expect(row).toHaveTextContent('VaporeonJungle · #28/64Raw $21Grade');
    expect(row.props.accessibilityLabel).toBe('Vaporeon, Jungle · #28/64, Raw $21');
    expect(screen.queryByText(/PSA|Worth grading|Keep it raw|gem/)).toBeNull();
  });

  it('shows answered cards in place, and opens their result', async () => {
    const { onOpenCard } = renderList(repository({
      cards: mockGradingCandidatesFixtures.money.cards,
      answered: {
        [gradingCandidateKey(venusaur)]: null,
        [gradingCandidateKey(umbreon)]: 'flaws',
        [gradingCandidateKey(charmander)]: 'perfect',
      },
      checksUsed: 2,
    }));
    expect(await screen.findByTestId(`${rowId(venusaur)}-result`)).toHaveTextContent('Worth grading');
    expect(screen.getByTestId(`${rowId(umbreon)}-result`)).toHaveTextContent('Keep it raw');
    expect(screen.getByTestId(`${rowId(charmander)}-result`)).toHaveTextContent("Only if it's a 10");
    expect(screen.queryByTestId(`${rowId(venusaur)}-grade`)).toBeNull();
    expect(screen.getByTestId('grading-candidates-title')).toHaveTextContent(/\$76 found so far/);
    expect(screen.getByTestId('grading-candidates-counter')).toHaveTextContent('1 free check left this month · $392 in grading costs avoided');
    fireEvent.press(screen.getByTestId(rowId(venusaur)));
    await waitFor(() => expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'base1-15' }), 'list'));
  });

  it('opens a card once for a double tap', async () => {
    const { onOpenCard } = renderList(repository());
    const grade = await screen.findByTestId(`${rowId(venusaur)}-grade`);
    fireEvent.press(grade);
    fireEvent.press(grade);
    await act(async () => {});
    expect(onOpenCard).toHaveBeenCalledTimes(1);
    expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'base1-15' }), 'try_first');
  });

  it('shows 10 rows, then all, then pages', async () => {
    const cards = Array.from({ length: 75 }, (_, index) => ({
      ...pikachu, cardId: `card-${index}`, name: `Card ${index}`, rawPriceUsd: 1000 - index, net10Usd: index === 0 ? 900 : 100,
    }));
    const mock = repository({ cards });
    const read = jest.spyOn(mock, 'getGradingCandidates');
    renderList(mock);
    const rows = () => within(screen.getByTestId('grading-candidates-more')).getAllByText(/^Card \d+$/);
    await screen.findByTestId('grading-candidates-more');
    // 10 loaded, one of them pinned above.
    expect(rows()).toHaveLength(9);
    fireEvent.press(screen.getByTestId('grading-candidates-show-all'));
    // 50 more rows render slowly under Jest.
    await waitFor(() => expect(rows()).toHaveLength(59), { timeout: 10_000 });
    fireEvent.press(screen.getByTestId('grading-candidates-show-all'));
    await waitFor(() => expect(rows()).toHaveLength(74), { timeout: 10_000 });
    expect(screen.queryByTestId('grading-candidates-show-all')).toBeNull();
    expect(read.mock.calls.map(([query]) => query)).toEqual([
      { limit: 10, offset: 0 }, { limit: 50, offset: 10 }, { limit: 50, offset: 60 },
    ]);
  }, 30_000);

  it('pins a card from a later page without loading more', async () => {
    const cards = Array.from({ length: 12 }, (_, index) => ({ ...pikachu, cardId: `card-${index}`, name: `Card ${index}`, rawPriceUsd: 1000 - index }));
    const mock = repository({ cards: [...cards, vaporeon] });
    const read = jest.spyOn(mock, 'getGradingCandidates');
    renderList(mock);
    expect(within(await screen.findByTestId('grading-candidates-try-first')).getByText('Vaporeon')).toBeTruthy();
    expect(within(screen.getByTestId('grading-candidates-more')).getAllByText(/^Card \d+$/)).toHaveLength(10);
    await act(async () => {});
    expect(read).toHaveBeenCalledTimes(1);
    // Dismissing it works though its row isn't on this page.
    await act(async () => {
      fireEvent.press(screen.getByTestId(`${rowId(vaporeon)}-dismiss`));
    });
    await waitFor(() => expect(screen.queryByText('Vaporeon')).not.toBeOnTheScreen());
  });

  it('an id-only pinned card uses its loaded row, or is left out', async () => {
    const mock = repository();
    const read = mock.getGradingCandidates.bind(mock);
    let id: { cardId: string; variant: string | null } = { cardId: venusaur.cardId, variant: venusaur.variant };
    mock.getGradingCandidates = async (query) => {
      const data = await read(query);
      return data && { ...data, tryFirst: id };
    };
    const view = renderList(mock);
    expect(within(await screen.findByTestId('grading-candidates-try-first')).getByText('Venusaur')).toBeTruthy();
    view.unmount();
    resetGradingCandidates();
    id = { cardId: 'somewhere-else', variant: null };
    renderList(mock);
    expect(await screen.findByText('Venusaur')).toBeTruthy();
    expect(screen.queryByTestId('grading-candidates-try-first')).toBeNull();
  });

  it('draws the dollar amount in green', async () => {
    renderList(repository());
    const amount = await screen.findByTestId('grading-candidates-amount');
    expect(amount).toHaveTextContent('$6,379');
    expect(StyleSheet.flatten(amount.props.style).color).toBe(colors.green500);
  });

  it('names the printing only when the same card is listed twice', async () => {
    renderList(repository({ cards: [vaporeon, { ...vaporeon, variant: '1st Edition', rawPriceUsd: 90 }, umbreon] }));
    expect(await screen.findByTestId(`${rowId(vaporeon)}-meta`)).toHaveTextContent('Jungle · #28/64 · Unlimited');
    expect(screen.getByTestId(`${rowId(umbreon)}-meta`)).toHaveTextContent('Evolving Skies · #215/203');
  });

  it('survives a missing image, name and price', async () => {
    const mock = repository();
    const read = mock.getGradingCandidates.bind(mock);
    mock.getGradingCandidates = async (query) => {
      const data = await read(query);
      return data && {
        ...data,
        candidates: data.candidates.map((item) => (item.cardId === vaporeon.cardId
          ? { ...item, imageUrl: null, name: '', setName: '', number: '', rawPriceUsd: null }
          : item)),
      };
    };
    renderList(mock);
    expect(await screen.findByTestId(rowId(vaporeon))).toHaveTextContent('CARDThis cardGrade');
  });

  it('dismisses a card, and puts it back when that fails', async () => {
    const mock = repository();
    const dismiss = jest.spyOn(mock, 'dismissGradingCandidate').mockRejectedValueOnce(offline());
    renderList(mock);
    const row = await screen.findByTestId(rowId(pikachu));
    const notInterested = { nativeEvent: { actionName: 'dismiss' } };
    await act(async () => {
      fireEvent(row, 'accessibilityAction', notInterested);
    });
    expect(await screen.findByTestId('grading-candidates-notice')).toHaveTextContent("Couldn't hide that card. Try again.");
    expect(mockCapture).not.toHaveBeenCalledWith('grading_candidate_dismissed');
    // The swiped-open button does the same.
    await act(async () => {
      fireEvent.press(screen.getByTestId(`${rowId(pikachu)}-dismiss`));
    });
    await waitFor(() => expect(screen.queryByTestId(rowId(pikachu))).not.toBeOnTheScreen());
    expect(dismiss).toHaveBeenLastCalledWith({ cardId: pikachu.cardId, variant: pikachu.variant });
    expect(mockCapture).toHaveBeenCalledWith('grading_candidate_dismissed');
  });
});

describe('Cards to check: states', () => {
  it('scan_more offers the scanner', async () => {
    const { onScan } = renderList(repository('scan_more'));
    fireEvent.press(await screen.findByTestId('grading-candidates-scan'));
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('grading-candidates-pro')).toBeNull();
  });

  it('single shows no dollar total', async () => {
    renderList(repository('single'));
    expect(await screen.findByTestId('grading-candidates-title')).toHaveTextContent('1 card could be worth grading');
    expect(screen.queryByTestId('grading-candidates-note')).toBeNull();
    expect(screen.queryByTestId('grading-candidates-more')).toBeNull();
  });

  it('caught_up keeps the results and drops the pinned card and Pro row', async () => {
    renderList(repository('caught_up'));
    expect(await screen.findByTestId('grading-candidates-title')).toHaveTextContent(/\$144 found so far/);
    expect(screen.queryByTestId('grading-candidates-try-first')).toBeNull();
    expect(screen.queryByTestId('grading-candidates-pro')).toBeNull();
    expect(screen.queryByText('Grade')).toBeNull();
  });

  it('error retries', async () => {
    const mock = repository();
    jest.spyOn(mock, 'getGradingCandidates').mockRejectedValueOnce(offline());
    renderList(mock);
    fireEvent.press(await screen.findByTestId('grading-candidates-retry'));
    expect(await screen.findByTestId('grading-candidates-title')).toBeTruthy();
  });

  it('an older server closes the screen', async () => {
    const mock = repository();
    mock.gradingAgentEnabled = false;
    const { onClose } = renderList(mock);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('pending reloads quietly, stops after a while, and can be asked again', async () => {
    jest.useFakeTimers();
    const mock = repository('pending');
    const read = jest.spyOn(mock, 'getGradingCandidates');
    renderList(mock);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('grading-candidates-loading')).toBeTruthy();
    expect(screen.queryByTestId('grading-candidates-scan-more')).toBeNull();
    for (const delay of PENDING_REFRESH_DELAYS_MS) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(delay);
      });
    }
    expect(read).toHaveBeenCalledTimes(1 + PENDING_REFRESH_DELAYS_MS.length);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(read).toHaveBeenCalledTimes(1 + PENDING_REFRESH_DELAYS_MS.length);
    mock.setGradingCandidatesFixture('money');
    fireEvent.press(screen.getByTestId('grading-candidates-still-working-retry'));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('grading-candidates-title')).toBeTruthy();
  });
});

describe('Cards to check: Pro and the 4th check', () => {
  const used = {
    cards: mockGradingCandidatesFixtures.money.cards,
    answered: { [gradingCandidateKey(venusaur)]: null },
    checksUsed: 3,
  };

  it('the Pro row opens the paywall with their own numbers', async () => {
    renderList(repository());
    fireEvent.press(await screen.findByTestId('grading-candidates-pro'));
    expect(mockCapture).toHaveBeenCalledWith('grading_pro_row_tapped', { checks_used: 0 });
    expect(paywallPushes()).toEqual([
      expect.objectContaining({ source: 'grading_candidates', headline: '2 of your 5 cards are your best bets' }),
    ]);
  });

  it.each([
    ['Pro', { ...FREE, pro: true, source: 'grant' as const }],
    ['the paywall is off', { ...FREE, paywallEnabled: false }],
  ])('no Pro row or counter: %s', async (_label, entitlements) => {
    renderList(repository('money', entitlements));
    await screen.findByTestId('grading-candidates-title');
    await act(async () => {});
    expect(screen.queryByTestId('grading-candidates-pro')).toBeNull();
    expect(screen.queryByTestId('grading-candidates-counter')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-candidates-best'));
    expect(push).toHaveBeenCalledWith({ pathname: '/grading/plan', params: { source: 'collection' } });
  });

  it('buying Pro swaps the Pro row for "Best cards to grade" at once', async () => {
    const mock = repository();
    renderList(mock);
    await screen.findByTestId('grading-candidates-pro');
    expect(screen.queryByTestId('grading-candidates-best')).toBeNull();
    // RevenueCat says Pro before the server does.
    await act(async () => setRevenueCatPro('anonymous', true));
    expect(screen.getByTestId('grading-candidates-best')).toHaveTextContent('Best cards to grade›');
    expect(screen.queryByTestId('grading-candidates-pro')).toBeNull();
  });

  it('"Maybe later" stays on the list', async () => {
    const { navigation, onOpenCard, onClose } = renderList(repository(used));
    fireEvent.press(await screen.findByTestId(rowId(charmander)));
    await waitFor(() => expect(paywallPushes()).toEqual([
      expect.objectContaining({ source: 'grading_candidate_check', headline: 'You have 1 more best bet to find' }),
    ]));
    await navigation.blur();
    await navigation.focus();
    // Pro bought later, somewhere else, doesn't jump to that card.
    expect(onOpenCard).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('buying Pro continues to that card, once the paywall has closed', async () => {
    const mock = repository(used);
    const { navigation, onOpenCard } = renderList(mock);
    fireEvent.press(await screen.findByTestId(rowId(charmander)));
    await waitFor(() => expect(paywallPushes()).toHaveLength(1));
    await navigation.blur();
    mock.proEntitlements = { ...FREE, pro: true, source: 'revenuecat' };
    await act(async () => {
      await refreshPro();
    });
    expect(onOpenCard).not.toHaveBeenCalled();
    await navigation.focus();
    await waitFor(() => expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: charmander.cardId }), 'list'));
    expect(paywallPushes()).toHaveLength(1);
  });

  it('with no checks left, a card already counted this month still opens free', async () => {
    const mock = repository({ cards: used.cards, checksUsed: 2 });
    // Counted on another day, never answered.
    await mock.getCardGradingPlan({ cardId: charmander.cardId, variant: charmander.variant });
    const { onOpenCard } = renderList(mock);
    fireEvent.press(await screen.findByTestId(rowId(charmander)));
    await waitFor(() => expect(onOpenCard).toHaveBeenCalledTimes(1));
    expect(paywallPushes()).toEqual([]);
  });

  it('check screen: a stale counter closes to the list, which opens the paywall; buying continues', async () => {
    const mock = repository({ cards: used.cards, checksUsed: 3 });
    const check = renderCheck(mock);
    await waitFor(() => expect(check.onClose).toHaveBeenCalledTimes(1));
    expect(paywallPushes()).toEqual([]);
    check.unmount();

    const { navigation, onOpenCard } = renderList(mock);
    await waitFor(() => expect(paywallPushes()).toEqual([expect.objectContaining({ source: 'grading_candidate_check' })]));
    await navigation.blur();
    mock.proEntitlements = { ...FREE, pro: true, source: 'revenuecat' };
    await act(async () => {
      await refreshPro();
    });
    await navigation.focus();
    await waitFor(() => expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: vaporeon.cardId }), 'list'));
  });

  it('check screen: "Maybe later" after that stays on the list', async () => {
    const mock = repository({ cards: used.cards, checksUsed: 3 });
    const check = renderCheck(mock);
    await waitFor(() => expect(check.onClose).toHaveBeenCalledTimes(1));
    check.unmount();
    const { navigation, onOpenCard, onClose } = renderList(mock);
    await waitFor(() => expect(paywallPushes()).toHaveLength(1));
    await navigation.blur();
    await navigation.focus();
    expect(paywallPushes()).toHaveLength(1);
    expect(onOpenCard).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('check screen: never blank when it cannot close', async () => {
    const mock = repository({ cards: used.cards, checksUsed: 3 });
    const { onClose, unmount } = renderCheck(mock);
    expect(await screen.findByTestId('grading-check-monthly')).toHaveTextContent(/No free checks left this month/);
    fireEvent.press(await screen.findByText('See Ekalight Pro'));
    expect(paywallPushes()).toEqual([expect.objectContaining({ source: 'grading_candidate_check' })]);
    onClose.mockClear();
    fireEvent.press(screen.getByTestId('grading-check-monthly-back'));
    expect(onClose).toHaveBeenCalledTimes(1);
    // They've seen the paywall: the list doesn't open it again.
    unmount();
    renderList(mock);
    await screen.findByTestId('grading-candidates-title');
    await act(async () => {});
    expect(paywallPushes()).toHaveLength(1);
  });

  it('check screen: Pro arriving while it waits finishes the check', async () => {
    const mock = repository({ cards: used.cards, checksUsed: 3 });
    renderCheck(mock);
    await screen.findByText('See Ekalight Pro');
    mock.proEntitlements = { ...FREE, pro: true, source: 'revenuecat' };
    await act(async () => {
      await refreshPro();
    });
    expect(await screen.findByTestId('grading-plan-card-headline')).toHaveTextContent('Worth grading');
  });

  it('an answered card opens with no checks left, without asking the server first', async () => {
    const mock = repository(used);
    const plan = jest.spyOn(mock, 'getCardGradingPlan');
    const { onOpenCard } = renderList(mock);
    fireEvent.press(await screen.findByTestId(rowId(venusaur)));
    await waitFor(() => expect(onOpenCard).toHaveBeenCalledTimes(1));
    expect(plan).not.toHaveBeenCalled();
    expect(paywallPushes()).toEqual([]);
  });

  it.each(['grading_monthly_limit', undefined])('an answered card never shows a limit or the paywall (429 code: %s)', async (code) => {
    const mock = repository(used);
    const read = mock.getCardGradingPlan.bind(mock);
    const limit = new SpotlightRepositoryRequestError("You've used your 3 free grading checks this month.", 'request_failed', 429, 'daily_limit');
    limit.code = code;
    jest.spyOn(mock, 'getCardGradingPlan').mockRejectedValueOnce(limit).mockImplementation(read);
    const { onClose } = renderCheck(mock, venusaur);
    expect(await screen.findByTestId('grading-check-error')).toHaveTextContent(/^Worth grading/);
    expect(screen.queryByText(/free grading checks|No free checks/)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(paywallPushes()).toEqual([]);
    fireEvent.press(screen.getByTestId('grading-check-retry'));
    expect(await screen.findByTestId('grading-plan-card-headline')).toHaveTextContent('Worth grading');
  });

  it("today's cap shows its message, not the paywall", async () => {
    const mock = repository();
    const message = "You've used today's 10 grading checks and questions. Try again tomorrow.";
    jest.spyOn(mock, 'getCardGradingPlan').mockRejectedValue(new SpotlightRepositoryRequestError(message, 'request_failed', 429, 'daily_limit'));
    renderCheck(mock);
    expect(await screen.findByTestId('grading-check-limit')).toHaveTextContent(message, { exact: false });
    expect(paywallPushes()).toEqual([]);
  });
});

describe('Check screen', () => {
  it('a best bet answers at once', async () => {
    const mock = repository();
    const answerCheck = jest.spyOn(mock, 'answerGradingCheck');
    const { onOpenNext } = renderCheck(mock);
    expect(await screen.findByTestId('grading-plan-card-headline')).toHaveTextContent('Worth grading');
    expect(screen.queryByText('How does yours look?')).toBeNull();
    expect(answerCheck).toHaveBeenCalledTimes(1);
    expect(answerCheck).toHaveBeenCalledWith({ cardId: vaporeon.cardId, variant: vaporeon.variant, selfCondition: null });
    expect(mockCapture).toHaveBeenCalledWith('grading_check_started', { source: 'list' });
    expect(mockCapture).toHaveBeenCalledWith('grading_check_result', { result: 'grade', self_condition: null });
    // The next card is the pinned one.
    fireEvent.press(screen.getByTestId('grading-check-next'));
    await waitFor(() => expect(onOpenNext).toHaveBeenCalledWith(expect.objectContaining({ cardId: venusaur.cardId }), 'next'));
  });

  it.each([
    ['perfect', "Only if it's a 10", 'only_at_top', /Only a PSA 10 pays, about \$264/],
    ['flaws', 'Keep it raw', 'keep_raw', /You avoided \$88 in grading costs\./],
  ] as const)('a card that needs a top grade asks first: %s', async (choice, headline, result, reason) => {
    renderCheck(repository(), charmander);
    expect(await screen.findByText('How does yours look?')).toBeTruthy();
    expect(screen.getByTestId('grading-plan-card-reason')).toHaveTextContent('A PSA 9 loses money. A PSA 10 makes about $264.');
    expect(screen.queryByTestId('grading-check-next')).toBeNull();
    fireEvent.press(screen.getByTestId(`grading-check-${choice}`));
    fireEvent.press(screen.getByTestId(`grading-check-${choice}`));
    await waitFor(() => expect(screen.getByTestId('grading-check-next')).toBeTruthy());
    expect(screen.getByTestId('grading-plan-card-headline')).toHaveTextContent(headline);
    expect(screen.getByTestId('grading-plan-card-reason')).toHaveTextContent(reason);
    expect(mockCapture.mock.calls.filter(([event]) => event === 'grading_check_result'))
      .toEqual([['grading_check_result', { result, self_condition: choice }]]);
  });

  it('changes an answer without using a check', async () => {
    const mock = repository();
    renderCheck(mock, charmander);
    fireEvent.press(await screen.findByTestId('grading-check-flaws'));
    fireEvent.press(await screen.findByTestId('grading-check-change'));
    expect(screen.getByText('How does yours look?')).toBeTruthy();
    // Changed their mind about changing it.
    fireEvent.press(screen.getByTestId('grading-check-keep-answer'));
    expect(screen.getByTestId('grading-plan-card-headline')).toHaveTextContent('Keep it raw');

    const plan = jest.spyOn(mock, 'getCardGradingPlan');
    fireEvent.press(screen.getByTestId('grading-check-change'));
    fireEvent.press(screen.getByTestId('grading-check-perfect'));
    await waitFor(() => expect(screen.getByTestId('grading-plan-card-reason')).toHaveTextContent(/Only a PSA 10 pays/));
    const saved = await mock.getGradingCandidates();
    expect(saved?.checks.used).toBe(1);
    expect(saved?.candidates.find((item) => item.cardId === charmander.cardId)?.answer?.result).toBe('only_at_top');
    expect(plan).not.toHaveBeenCalled();
  });

  it('a failed change can go back to the old answer', async () => {
    const mock = repository();
    renderCheck(mock, charmander);
    fireEvent.press(await screen.findByTestId('grading-check-flaws'));
    fireEvent.press(await screen.findByTestId('grading-check-change'));
    jest.spyOn(mock, 'answerGradingCheck').mockRejectedValueOnce(offline());
    fireEvent.press(screen.getByTestId('grading-check-perfect'));
    expect(await screen.findByTestId('grading-check-save-error')).toBeTruthy();
    fireEvent.press(screen.getByTestId('grading-check-keep-answer'));
    expect(screen.getByTestId('grading-plan-card-headline')).toHaveTextContent('Keep it raw');
  });

  it('a best bet has no answer to change', async () => {
    renderCheck(repository());
    await screen.findByTestId('grading-check-next');
    expect(screen.queryByTestId('grading-check-change')).toBeNull();
  });

  it.each([[false], [true]])('the verdict slides in unless reduce motion is on (%s)', async (reduceMotion) => {
    (useReduceMotion as jest.Mock).mockReturnValue(reduceMotion);
    renderCheck(repository());
    const verdict = await screen.findByTestId('grading-plan-card-verdict');
    expect(verdict.props.entering === undefined).toBe(reduceMotion);
  });

  it('too few sales: could be worth it, with no profit on screen', async () => {
    const thin = { ...vaporeon, band: 'thin' as const };
    renderCheck(repository({ cards: [thin, umbreon, charmander] }), thin);
    expect(await screen.findByTestId('grading-plan-card-headline')).toHaveTextContent('Could be worth it');
    expect(screen.queryByTestId('grading-plan-card-math')).toBeNull();
    expect(screen.queryByTestId('grading-plan-card-outcomes')).toBeNull();
  });

  it('hides Compare graders · Pro until there is one answer', async () => {
    const mock = repository();
    const read = mock.getCardGradingPlan.bind(mock);
    mock.getCardGradingPlan = async (query) => {
      const plan = await read(query);
      return plan && { ...plan, gradersLocked: true };
    };
    renderCheck(mock, charmander);
    await screen.findByText('How does yours look?');
    expect(screen.queryByText('Compare graders · Pro')).toBeNull();
    fireEvent.press(screen.getByTestId('grading-check-flaws'));
    expect(await screen.findByText('Compare graders · Pro')).toBeTruthy();
  });

  it('an answer that failed to save is recovered without another check', async () => {
    const mock = repository();
    const plan = jest.spyOn(mock, 'getCardGradingPlan');
    jest.spyOn(mock, 'answerGradingCheck').mockRejectedValueOnce(offline());
    renderCheck(mock);
    fireEvent.press(await screen.findByTestId('grading-check-retry'));
    expect(await screen.findByTestId('grading-plan-card-headline')).toHaveTextContent('Worth grading');
    expect(plan).toHaveBeenCalledTimes(1);
    expect((await mock.getGradingCandidates())?.checks.used).toBe(1);
  });

  it('a failed answer to the question keeps the question', async () => {
    const mock = repository();
    renderCheck(mock, charmander);
    await screen.findByText('How does yours look?');
    jest.spyOn(mock, 'answerGradingCheck').mockRejectedValueOnce(offline());
    fireEvent.press(screen.getByTestId('grading-check-flaws'));
    expect(await screen.findByTestId('grading-check-save-error')).toBeTruthy();
    fireEvent.press(screen.getByTestId('grading-check-flaws'));
    await waitFor(() => expect(screen.getByTestId('grading-plan-card-headline')).toHaveTextContent('Keep it raw'));
  });

  it('reads the check again when the server has no record of it (409)', async () => {
    const mock = repository();
    const plan = jest.spyOn(mock, 'getCardGradingPlan');
    jest.spyOn(mock, 'answerGradingCheck')
      .mockRejectedValueOnce(new SpotlightRepositoryRequestError('check_required', 'request_failed', 409, 'check_required'));
    renderCheck(mock);
    expect(await screen.findByTestId('grading-plan-card-headline')).toHaveTextContent('Worth grading');
    expect(plan).toHaveBeenCalledTimes(2);
  });

  it('leaving mid-request still saves the answer, and reopening joins the same read', async () => {
    const mock = repository();
    const gate = deferred();
    const read = mock.getCardGradingPlan.bind(mock);
    const plan = jest.spyOn(mock, 'getCardGradingPlan').mockImplementation(async (query) => {
      await gate.promise;
      return read(query);
    });
    const first = renderCheck(mock);
    await act(async () => {});
    first.unmount();
    renderCheck(mock);
    await act(async () => {
      gate.resolve();
    });
    expect(await screen.findByTestId('grading-plan-card-headline')).toHaveTextContent('Worth grading');
    expect(plan).toHaveBeenCalledTimes(1);
    const saved = await mock.getGradingCandidates();
    expect(saved?.checks.used).toBe(1);
    expect(saved?.candidates.find((item) => item.cardId === vaporeon.cardId)?.answer?.result).toBe('grade');
  });

  it('no graded sales: says so and moves on', async () => {
    const mock = repository();
    jest.spyOn(mock, 'getCardGradingPlan').mockResolvedValue(null);
    renderCheck(mock);
    expect(await screen.findByTestId('grading-check-unavailable')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('grading-check-next')).toHaveTextContent('Check next card'));
  });

  it('after the last card the button goes back to the list', async () => {
    const { onClose } = renderCheck(repository('single'));
    await screen.findByTestId('grading-check-next');
    await waitFor(() => expect(screen.getByTestId('grading-check-next')).toHaveTextContent('Back to your cards'));
    fireEvent.press(screen.getByTestId('grading-check-next'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

describe('useGradingCandidates', () => {
  function Probe({ id }: { id: string }) {
    const { state, data } = useGradingCandidates();
    return <Text testID={id}>{`${state}:${data?.headline.leftToCheck ?? '-'}`}</Text>;
  }

  it('shares one read between the button and the list', async () => {
    const mock = repository();
    const read = jest.spyOn(mock, 'getGradingCandidates');
    renderIn(
      <>
        <Probe id="button" />
        <Probe id="list" />
      </>,
      mock,
    );
    await waitFor(() => expect(screen.getByTestId('button')).toHaveTextContent('ready:5'));
    expect(screen.getByTestId('list')).toHaveTextContent('ready:5');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("never shows one account's cards to the next, even from a late response", async () => {
    const gate = deferred();
    const slow = repository();
    const read = slow.getGradingCandidates.bind(slow);
    slow.getGradingCandidates = async (query) => {
      const data = await read(query);
      await gate.promise;
      return data;
    };
    const app = (owner: string, mock: MockSpotlightRepository) => (
      <AppProviders key={owner} sessionOwnerKey={owner} spotlightRepository={mock}>
        <Probe id="list" />
      </AppProviders>
    );
    const view = renderWithProviders(app('owner-a', slow));
    expect(screen.getByTestId('list')).toHaveTextContent('loading:-');
    view.rerender(app('owner-b', repository('single')));
    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('ready:1'));
    await act(async () => {
      gate.resolve();
    });
    expect(screen.getByTestId('list')).toHaveTextContent('ready:1');
  });

  it('keeps the loaded cards when a refresh fails', async () => {
    const mock = repository();
    let refresh: () => Promise<void> = async () => undefined;
    function Refresher() {
      ({ refresh } = useGradingCandidates());
      return <Probe id="list" />;
    }
    renderIn(<Refresher />, mock);
    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('ready:5'));
    jest.spyOn(mock, 'getGradingCandidates').mockRejectedValueOnce(offline());
    await act(async () => {
      await refresh();
    });
    expect(screen.getByTestId('list')).toHaveTextContent('ready:5');
  });
});
