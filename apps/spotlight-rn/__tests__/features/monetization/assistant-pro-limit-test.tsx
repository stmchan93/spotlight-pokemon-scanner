import { act, fireEvent, screen } from '@testing-library/react-native';

import {
  AssistantRequestError,
  assistantErrorFromResponse,
  mockAssistantUsage,
  type ProEntitlements,
} from '@spotlight/api-client';
import { AssistantScreen } from '@/features/assistant/screens/assistant-screen';
import { __resetProEntitlementsForTests } from '@/features/monetization/pro-entitlement-store';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));
jest.mock('@/features/auth/use-guest-gate', () => ({
  useGuestGate: () => ({
    ensureGuestSession: jest.fn(async () => ({ access_token: 'token' })),
    gate: (fn: () => void) => fn,
    isGuest: false,
    openLogin: jest.fn(),
  }),
}));
const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

function entitlements(paywallEnabled: boolean, pro = false): ProEntitlements {
  return {
    pro,
    source: pro ? 'revenuecat' : null,
    expiresAt: null,
    paywallEnabled,
    limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
    usage: { chatToday: 3, priceAlertCards: 0 },
  };
}

function renderAssistant(options: { paywall: boolean; flag: boolean; pro?: boolean }) {
  const repository = createTestSpotlightRepository({
    listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
    getEntitlements: async () => entitlements(options.flag, options.pro),
    sendAssistantMessage: jest.fn(async () => {
      throw new AssistantRequestError('daily_limit', 'daily_limit', 429, mockAssistantUsage(3), options.paywall);
    }),
  });
  renderWithProviders(<AssistantScreen onBack={jest.fn()} onOpenCard={jest.fn()} source="home" />, {
    spotlightRepository: repository,
  });
}

async function ask() {
  fireEvent.changeText(await screen.findByTestId('assistant-input'), 'one more?');
  fireEvent.press(screen.getByTestId('assistant-send'));
}

beforeEach(() => {
  __resetProEntitlementsForTests();
  mockPush.mockClear();
  mockCapture.mockClear();
});

describe('Ask Ekalight daily limit (Ekalight Pro)', () => {
  it('a free user whose limit carries paywall:true gets "Get Ekalight Pro"', async () => {
    renderAssistant({ paywall: true, flag: true });
    await ask();
    const limit = await screen.findByTestId('assistant-limit');
    expect(limit).toHaveTextContent(/today's 3 free questions/);
    fireEvent.press(screen.getByTestId('assistant-limit-pro'));
    expect(mockCapture).toHaveBeenCalledWith('pro_gate_hit', { gate: 'chat_limit' });
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/pro', params: { source: 'chat_limit' } });
  });

  it('flag off: the plain limit card, no paywall', async () => {
    renderAssistant({ paywall: false, flag: false });
    await ask();
    await screen.findByTestId('assistant-limit');
    expect(screen.queryByTestId('assistant-limit-pro')).toBeNull();
    expect(screen.queryByText(/free questions/)).toBeNull();
  });

  it('flag off: no Pro offer even when the server marked the limit paywall:true', async () => {
    renderAssistant({ paywall: true, flag: false });
    await ask();
    const limit = await screen.findByTestId('assistant-limit');
    expect(screen.queryByTestId('assistant-limit-pro')).toBeNull();
    expect(limit).not.toHaveTextContent(/Pro/);
    expect(limit).not.toHaveTextContent(/free questions/);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("a Pro user's fair-use ceiling (no paywall flag) is a plain limit", async () => {
    renderAssistant({ paywall: false, flag: true, pro: true });
    await ask();
    await screen.findByTestId('assistant-limit');
    expect(screen.queryByTestId('assistant-limit-pro')).toBeNull();
  });

  it("a second photo of the day opens the paywall instead of the photo library", async () => {
    const used = entitlements(true);
    const repository = createTestSpotlightRepository({
      listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
      getEntitlements: async () => ({
        ...used, limits: { ...used.limits, photosPerDay: 1 }, usage: { ...used.usage, photosToday: 1 },
      }),
    });
    renderWithProviders(<AssistantScreen onBack={jest.fn()} onOpenCard={jest.fn()} source="home" />, {
      spotlightRepository: repository,
    });
    await screen.findByTestId('assistant-input');
    await act(async () => {});
    fireEvent.press(screen.getByTestId('assistant-attach'));
    fireEvent.press(screen.getByTestId('assistant-photo-menu-library'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/pro', params: { source: 'chat_photos' } });
  });

  it('parses paywall:true off the 429 body', () => {
    const error = assistantErrorFromResponse(429, { error: 'daily_limit', usage: { limit: 3, used_today: 3, remaining_today: 0 }, paywall: true });
    expect(error.code).toBe('daily_limit');
    expect(error.paywall).toBe(true);
    expect(assistantErrorFromResponse(429, { error: 'daily_limit' }).paywall).toBe(false);
  });
});
