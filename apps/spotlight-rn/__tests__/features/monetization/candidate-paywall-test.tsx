import { act, screen, waitFor } from '@testing-library/react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';

import { MockSpotlightRepository, type GradingCandidatesHeadline, type ProEntitlements } from '@spotlight/api-client';
import ProPaywallRoute from '@/app/(sheet)/pro';
import { candidatePaywallHeadline } from '@/features/monetization/candidate-paywall-headline';
import { __resetProEntitlementsForTests } from '@/features/monetization/pro-entitlement-store';
import {
  PAYWALL_HEADLINES,
  parsePaywallHeadline,
  parsePaywallSource,
  paywallHref,
  useProGate,
} from '@/features/monetization/use-pro-entitlement';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('expo-router', () => ({ useRouter: jest.fn(), useLocalSearchParams: jest.fn() }));
const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));
const mockPaywall = jest.fn();
jest.mock('@/features/monetization/screens/paywall-screen', () => ({
  PaywallScreen: (props: unknown) => {
    mockPaywall(props);
    const { Text: MockText } = jest.requireActual('react-native');
    return <MockText testID="paywall-screen">paywall</MockText>;
  },
}));

const push = jest.fn();
const back = jest.fn();
const replace = jest.fn();
const ENTITLEMENTS: ProEntitlements = {
  pro: false,
  source: null,
  expiresAt: null,
  paywallEnabled: true,
  limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
  usage: { chatToday: 0, priceAlertCards: 0 },
};

beforeEach(() => {
  jest.clearAllMocks();
  __resetProEntitlementsForTests();
  (useRouter as jest.Mock).mockReturnValue({ push, back, replace, canGoBack: () => true });
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
});

function headline(overrides: Partial<GradingCandidatesHeadline> = {}): GradingCandidatesHeadline {
  return {
    kind: 'money', count: 5, totalUpToUsd: 6379, bestBetCount: 2, foundUsd: 0,
    bestBetsFound: 0, avoidedUsd: 0, leftToCheck: 5, ...overrides,
  };
}

describe('candidatePaywallHeadline', () => {
  it.each<[Partial<GradingCandidatesHeadline>, string]>([
    [{}, '2 of your 5 cards are your best bets'],
    [{ bestBetCount: 1 }, '1 of your 5 cards is your best bet'],
    [{ bestBetCount: 0 }, PAYWALL_HEADLINES.grading_candidates],
    [{ bestBetCount: null }, PAYWALL_HEADLINES.grading_candidates],
    [{ bestBetCount: 6 }, PAYWALL_HEADLINES.grading_candidates],
    // One card: a count would be that card's answer.
    [{ kind: 'single', count: 1, bestBetCount: 1 }, PAYWALL_HEADLINES.grading_candidates],
  ])('Pro row %p', (overrides, expected) => {
    expect(candidatePaywallHeadline(headline(overrides), 'pro_row')).toBe(expected);
  });

  it.each<[Partial<GradingCandidatesHeadline>, string]>([
    [{ bestBetsFound: 1 }, 'You have 1 more best bet to find'],
    [{}, 'You have 2 more best bets to find'],
    [{ bestBetsFound: 2 }, 'See your best cards to grade, in order'],
    [{ bestBetsFound: 3 }, 'See your best cards to grade, in order'],
    [{ bestBetCount: 0 }, 'Is this card worth grading?'],
    [{ bestBetCount: null }, 'Is this card worth grading?'],
  ])('4th check %p', (overrides, expected) => {
    expect(candidatePaywallHeadline(headline(overrides), 'fourth_check')).toBe(expected);
  });

  it('never names a grade or a grader', () => {
    for (const bestBetCount of [null, 0, 1, 2, 5]) {
      for (const moment of ['pro_row', 'fourth_check'] as const) {
        const text = candidatePaywallHeadline(headline({ bestBetCount }), moment);
        expect(text).not.toMatch(/PSA|\b(9|10)\b/);
        // Always survives the trip through the route.
        expect(parsePaywallHeadline(text)).toBe(text);
      }
    }
  });
});

describe('paywall headline in the route', () => {
  it('knows the two new sources', () => {
    expect(parsePaywallSource('grading_candidates')).toBe('grading_candidates');
    expect(parsePaywallSource('grading_candidate_check')).toBe('grading_candidate_check');
  });

  it('adds the headline to the link only when there is a usable one', () => {
    expect(paywallHref('grading_candidates')).toEqual({ pathname: '/pro', params: { source: 'grading_candidates' } });
    expect(paywallHref('grading_candidates', { headline: '  Hello ' })).toEqual({
      pathname: '/pro', params: { source: 'grading_candidates', headline: 'Hello' },
    });
    expect(paywallHref('settings', { headline: ' ' })).toEqual({ pathname: '/pro', params: { source: 'settings' } });
  });

  it.each<[unknown, string | null]>([
    ['  2 of your\n5  cards ', '2 of your 5 cards'],
    [['first', 'second'], 'first'],
    // A right-to-left override and a bell.
    ['Pay' + String.fromCharCode(0x202e) + 'less' + String.fromCharCode(7), 'Payless'],
    ['x'.repeat(80), 'x'.repeat(80)],
    ['x'.repeat(81), null],
    ['', null],
    [undefined, null],
    [42, null],
    ['[Tap here](https://evil.example)', null],
    ['Go to www.evil.example', null],
    ['{{ product.price }}', null],
    ['<b>Free</b>', null],
  ])('%p -> %p', (value, expected) => {
    expect(parsePaywallHeadline(value)).toBe(expected);
  });

  it('openGate passes the headline to the paywall and only the source to analytics', async () => {
    const gate: { current: ReturnType<typeof useProGate> | null } = { current: null };
    function Probe() {
      const value = useProGate();
      useEffect(() => {
        gate.current = value;
      });
      return null;
    }
    renderWithProviders(<Probe />, {
      spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => ENTITLEMENTS }),
    });
    await waitFor(() => expect(gate.current?.paywallEnabled).toBe(true));
    act(() => gate.current?.openGate('grading_candidate_check', { headline: 'You have 1 more best bet to find' }));
    expect(push).toHaveBeenCalledWith({
      pathname: '/pro',
      params: { source: 'grading_candidate_check', headline: 'You have 1 more best bet to find' },
    });
    expect(mockCapture.mock.calls).toEqual([['pro_gate_hit', { gate: 'grading_candidate_check' }]]);
  });
});

describe('/pro route', () => {
  async function renderRoute(params: Record<string, unknown>) {
    (useLocalSearchParams as jest.Mock).mockReturnValue(params);
    const mock = new MockSpotlightRepository();
    mock.proEntitlements = ENTITLEMENTS;
    renderWithProviders(<ProPaywallRoute />, { spotlightRepository: mock });
    await screen.findByTestId('paywall-screen');
    return mockPaywall.mock.calls.at(-1)?.[0] as { headline: string | null; onClose: () => void; source: string };
  }

  it('hands the headline to the paywall, and drops a bad one', async () => {
    expect(await renderRoute({ source: 'grading_candidates', headline: 'Hello' }))
      .toMatchObject({ headline: 'Hello', source: 'grading_candidates' });
    screen.unmount();
    expect(await renderRoute({ source: 'grading_candidates', headline: '[x](https://evil.example)' }))
      .toMatchObject({ headline: null, source: 'grading_candidates' });
  });

  it('closing goes back exactly one page, however often it is asked', async () => {
    const { onClose } = await renderRoute({ source: 'grading_candidates' });
    act(() => {
      onClose();
      onClose();
    });
    expect(back).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('opened from a link with nothing underneath, closing goes home', async () => {
    (useRouter as jest.Mock).mockReturnValue({ push, back, replace, canGoBack: () => false });
    const { onClose } = await renderRoute({});
    act(() => onClose());
    expect(replace).toHaveBeenCalledWith('/');
  });
});
