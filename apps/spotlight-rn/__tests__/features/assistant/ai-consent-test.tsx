import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { Alert, type AlertButton } from 'react-native';

import {
  AssistantRequestError,
  mockAssistantUsage,
  type AssistantSendPayload,
  type AssistantSendResult,
  type ProEntitlements,
} from '@spotlight/api-client';
import {
  aiConsentStorageKey,
  requestAiConsent,
  resetAiConsentForTests,
} from '@/features/assistant/ai-consent';
import { AssistantScreen } from '@/features/assistant/screens/assistant-screen';
import { __resetProEntitlementsForTests } from '@/features/monetization/pro-entitlement-store';
import { WhosThatPokemonScreen } from '@/features/whos-that-pokemon/screens/whos-that-pokemon-screen';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
    removeItem: jest.fn(async (key: string) => { mockStore.delete(key); }),
  },
}));

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
}));
let mockIsGuest = false;
jest.mock('@/features/auth/use-guest-gate', () => ({
  useGuestGate: () => ({
    ensureGuestSession: jest.fn(async () => ({ access_token: 'token' })),
    gate: (fn: () => void) => fn,
    isGuest: mockIsGuest,
    openLogin: jest.fn(),
  }),
}));

const TITLE = 'Before you ask';
let alertSpy: jest.SpyInstance;
const prompts = () => alertSpy.mock.calls.filter(([title]) => title === TITLE);

/** Presses a button on the newest AI permission prompt. */
async function answer(label: 'Agree' | 'Not now', count = 1) {
  await waitFor(() => expect(prompts()).toHaveLength(count));
  const buttons = prompts()[count - 1][2] as AlertButton[];
  await act(async () => { buttons.find((button) => button.text === label)?.onPress?.(); });
}

function reply(id: string): AssistantSendResult {
  const base = { threadId: 'thr_1', createdAt: '2026-12-26T10:00:00Z', status: 'ok' as const, cards: [], actions: [] };
  return {
    threadId: 'thr_1',
    userMessage: { ...base, id: `u-${id}`, role: 'user', text: 'q' },
    message: { ...base, id: `a-${id}`, role: 'assistant', text: `Answer ${id}` },
    usage: mockAssistantUsage(1),
  };
}

const send = jest.fn<Promise<AssistantSendResult>, [AssistantSendPayload]>();

function renderChat(
  overrides: Parameters<typeof createTestSpotlightRepository>[0] = {},
  props: Partial<React.ComponentProps<typeof AssistantScreen>> = {},
) {
  renderWithProviders(<AssistantScreen onBack={jest.fn()} onOpenCard={jest.fn()} source="home" {...props} />, {
    spotlightRepository: createTestSpotlightRepository({
      listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
      sendAssistantMessage: send,
      ...overrides,
    }),
  });
}

async function ask(text: string) {
  fireEvent.changeText(await screen.findByTestId('assistant-input'), text);
  await act(async () => { fireEvent.press(screen.getByTestId('assistant-send')); });
}

const outOfQuestions: Parameters<typeof createTestSpotlightRepository>[0] = {
  getAssistantUsage: async () => mockAssistantUsage(3),
  getEntitlements: async (): Promise<ProEntitlements> => ({
    pro: false,
    source: null,
    expiresAt: null,
    paywallEnabled: true,
    limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
    usage: { chatToday: 3, priceAlertCards: 0 },
  }),
};

beforeEach(() => {
  mockStore.clear();
  mockIsGuest = false;
  mockPush.mockClear();
  resetAiConsentForTests();
  __resetProEntitlementsForTests();
  let sent = 0;
  send.mockReset();
  send.mockImplementation(async () => reply(String((sent += 1))));
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  alertSpy.mockRestore();
});

describe('requestAiConsent', () => {
  it('remembers Agree across restarts, per owner', async () => {
    const first = requestAiConsent('owner-a');
    await answer('Agree');
    expect(await first).toBe(true);
    expect(mockStore.get(aiConsentStorageKey('owner-a'))).toBe('1');

    resetAiConsentForTests(); // app restart
    expect(await requestAiConsent('owner-a')).toBe(true);
    expect(prompts()).toHaveLength(1);

    const other = requestAiConsent('owner-b');
    await answer('Not now', 2);
    expect(await other).toBe(false);
  });

  it('asks once when storage is broken', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    const first = requestAiConsent('owner-a');
    await answer('Agree');
    expect(await first).toBe(true);
    expect(await requestAiConsent('owner-a')).toBe(true);
    expect(prompts()).toHaveLength(1);
  });

  it('dismissing the prompt (Android back) is Not now, and a second call never stacks a prompt', async () => {
    const first = requestAiConsent('owner-a');
    expect(await requestAiConsent('owner-a')).toBe(false);
    await waitFor(() => expect(prompts()).toHaveLength(1));
    prompts()[0][3].onDismiss();
    expect(await first).toBe(false);
  });
});

describe('chat', () => {
  it('Not now sends nothing and keeps the text; Agree sends it; the next question does not ask', async () => {
    renderChat();
    await ask('worth grading?');
    await answer('Not now');
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('assistant-input').props.value).toBe('worth grading?');

    await act(async () => { fireEvent.press(screen.getByTestId('assistant-send')); });
    await answer('Agree', 2);
    expect(await screen.findByText('Answer 1')).toBeTruthy();
    expect(send.mock.calls[0][0].text).toBe('worth grading?');

    await ask('and this one?');
    expect(await screen.findByText('Answer 2')).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);
    expect(prompts()).toHaveLength(2);
  });

  it('a question from search asks first; Not now leaves it in the composer', async () => {
    renderChat({}, { initialPrompt: 'should I grade my umbreon?' });
    await answer('Not now');
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('assistant-input').props.value).toBe('should I grade my umbreon?');
    expect(prompts()).toHaveLength(1);
  });

  it('a starter chip asks first and sends after Agree', async () => {
    renderChat();
    await act(async () => { fireEvent.press(await screen.findByTestId('assistant-suggestion-0')); });
    expect(send).not.toHaveBeenCalled();
    await answer('Agree');
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it('a photo asks before the picker opens', async () => {
    const launch = ImagePicker.launchImageLibraryAsync as jest.Mock;
    launch.mockClear();
    const prepareBinderPage = jest.fn();
    renderChat({ prepareBinderPage });
    const choosePhoto = async () => {
      fireEvent.press(await screen.findByTestId('assistant-attach'));
      await act(async () => { fireEvent.press(screen.getByTestId('assistant-photo-menu-library')); });
    };
    await choosePhoto();
    await answer('Not now');
    expect(launch).not.toHaveBeenCalled();
    expect(prepareBinderPage).not.toHaveBeenCalled();
    await choosePhoto();
    await answer('Agree', 2);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('out of questions: the paywall opens with no AI prompt', async () => {
    renderChat(outOfQuestions);
    await screen.findByTestId('assistant-input');
    await act(async () => undefined);
    await ask('one more?');
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/pro', params: { source: 'chat_limit' } });
    expect(prompts()).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('out of questions, asked from search: the paywall opens with no AI prompt', async () => {
    renderChat(outOfQuestions, { initialPrompt: 'one more?' });
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith({ pathname: '/pro', params: { source: 'chat_limit' } }));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('assistant-input').props.value).toBe('one more?');
    expect(prompts()).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('Retry asks when there is no yes yet', async () => {
    send.mockRejectedValueOnce(new AssistantRequestError('boom', 'assistant_failed', 502));
    resetAiConsentForTests(['anonymous']);
    renderChat();
    await ask('hello');
    const retry = await screen.findByTestId('assistant-retry');
    resetAiConsentForTests();
    await act(async () => { fireEvent.press(retry); });
    await answer('Not now');
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.press(screen.getByTestId('assistant-retry')); });
    await answer('Agree', 2);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it('a guest never sees the prompt', async () => {
    mockIsGuest = true;
    renderChat({}, { initialPrompt: 'hi' });
    await act(async () => undefined);
    expect(prompts()).toHaveLength(0);
  });
});

describe("Who's That Pokémon", () => {
  it('Not now sends no photo and stays on the camera; Agree sends it', async () => {
    const whosThatPokemon = jest.fn(async () => ({
      matches: [{ species: 'Pikachu', pokedexId: 25, confidence: 0.9, reason: 'Bright-eyed.' }],
      personCutoutUri: null,
    }));
    renderWithProviders(<WhosThatPokemonScreen />, {
      spotlightRepository: createTestSpotlightRepository({ whosThatPokemon }),
    });
    await act(async () => { fireEvent.press(await screen.findByTestId('wtp-shutter')); });
    await answer('Not now');
    expect(whosThatPokemon).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(screen.getByTestId('wtp-shutter')); });
    await answer('Agree', 2);
    await waitFor(() => expect(whosThatPokemon).toHaveBeenCalledTimes(1));
  });
});
