import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import {
  AssistantRequestError,
  assistantErrorFromResponse,
  mockAssistantUsage,
  type ProEntitlements,
} from '@spotlight/api-client';
import { AssistantScreen } from '@/features/assistant/screens/assistant-screen';
import { __resetProEntitlementsForTests, recheckProEntitlements, setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';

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
const mockSend = jest.fn();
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
    sendAssistantMessage: mockSend.mockImplementation(async () => {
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
  mockSend.mockReset();
  mockCapture.mockClear();
});

describe('Ask Ekalight daily limit (Ekalight Pro)', () => {
  it.each([
    ['one left', mockAssistantUsage(2), false, true],
    ['two left', mockAssistantUsage(1), false, false],
    ['none left', mockAssistantUsage(3), false, false],
    ['one left, Pro', mockAssistantUsage(99, 100), true, false],
  ])('says "1 question left today" only for the last free question: %s', async (_name, usage, pro, shown) => {
    renderWithProviders(<AssistantScreen onBack={jest.fn()} onOpenCard={jest.fn()} source="home" />, {
      spotlightRepository: createTestSpotlightRepository({
        listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
        getEntitlements: async () => entitlements(true, pro),
        getAssistantUsage: async () => usage,
      }),
    });
    await screen.findByTestId('assistant-input');
    await act(async () => {});
    expect(screen.queryByTestId('assistant-last-question') != null).toBe(shown);
  });

  it('past the free questions, sending opens the paywall and keeps the question in the composer', async () => {
    renderAssistant({ paywall: true, flag: true });
    await ask();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/pro', params: { source: 'chat_limit' } }));
    expect(mockCapture).toHaveBeenCalledWith('pro_gate_hit', { gate: 'chat_limit' });
    expect(screen.queryByTestId('assistant-limit')).toBeNull();
    expect(screen.getByTestId('assistant-input').props.value).toBe('one more?');
    // Known to be out now: the next send opens it without asking the server.
    fireEvent.press(screen.getByTestId('assistant-send'));
    expect(mockPush).toHaveBeenCalledTimes(2);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('just bought: the composer never turns into the limit card, and the Pro count loads once the server knows', async () => {
    let usage = mockAssistantUsage(3);
    const getAssistantUsage = jest.fn(async () => usage);
    const repository = createTestSpotlightRepository({
      listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
      getEntitlements: async () => entitlements(true),
      refreshEntitlements: async () => entitlements(true, true),
      getAssistantUsage,
      sendAssistantMessage: mockSend,
    });
    renderWithProviders(<AssistantScreen onBack={jest.fn()} onOpenCard={jest.fn()} source="home" />, {
      spotlightRepository: repository,
    });
    await screen.findByTestId('assistant-input');
    await act(async () => {});
    getAssistantUsage.mockClear();
    // RevenueCat answers first; the server still counts the free questions.
    act(() => setRevenueCatPro('anonymous', true));
    expect(screen.queryByTestId('assistant-limit')).toBeNull();
    expect(screen.getByTestId('assistant-input')).toBeTruthy();
    expect(getAssistantUsage).not.toHaveBeenCalled();
    usage = mockAssistantUsage(3, 100);
    await act(async () => {
      await recheckProEntitlements(repository, 'anonymous');
    });
    expect(getAssistantUsage).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('assistant-limit')).toBeNull();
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
