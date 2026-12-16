import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Linking, Platform, Share } from 'react-native';

import {
  buildAssistantSendBody,
  mockAssistantCards,
  mockAssistantUsage,
  parseAssistantAction,
  type AssistantMessage,
  type AssistantProposedAction,
  type AssistantSendPayload,
  type AssistantSendResult,
} from '@spotlight/api-client';

import {
  isAssistantLinkAction,
  isExecutedAssistantAction,
  refreshAfterExecutedAdd,
  runAssistantAction,
} from '@/features/assistant/assistant-action-runner';
import { assistantListingText } from '@/features/assistant/components/assistant-link-action';
import { AssistantScreen } from '@/features/assistant/screens/assistant-screen';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async () => true),
}));

const mockInvalidate = jest.fn();
jest.mock('@/features/cards/card-detail-prefetch', () => ({
  ...jest.requireActual('@/features/cards/card-detail-prefetch'),
  invalidateCardDetailCache: (...args: unknown[]) => mockInvalidate(...args),
}));

const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

jest.mock('@/features/auth/use-guest-gate', () => ({
  useGuestGate: () => ({
    ensureGuestSession: jest.fn(async () => ({ access_token: 'guest' })),
    gate: (fn: () => void) => fn,
    isGuest: false,
    openLogin: jest.fn(),
  }),
}));

function reply(actions: AssistantProposedAction[], overrides: Partial<AssistantMessage> = {}): AssistantSendResult {
  const base = { threadId: 'thr_1', createdAt: '2026-12-15T10:00:00Z', status: 'ok' as const };
  return {
    threadId: 'thr_1',
    userMessage: { ...base, id: 'u1', role: 'user', text: 'q', cards: [], actions: [] },
    message: { ...base, id: 'a1', role: 'assistant', text: 'Here you go.', cards: [mockAssistantCards.celebi], actions, ...overrides },
    usage: mockAssistantUsage(1),
  };
}

function renderScreen(sendAssistantMessage: jest.Mock, repoOverrides: Parameters<typeof createTestSpotlightRepository>[0] = {}) {
  const repository = createTestSpotlightRepository({
    listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
    sendAssistantMessage,
    ...repoOverrides,
  });
  renderWithProviders(<AssistantScreen onBack={jest.fn()} onOpenCard={jest.fn()} source="home" />, {
    spotlightRepository: repository,
  });
  return repository;
}

async function ask(text: string) {
  fireEvent.changeText(screen.getByTestId('assistant-input'), text);
  fireEvent.press(screen.getByTestId('assistant-send'));
}

const openSettingsWire = { type: 'open_settings', state: 'ready', label: 'Open Settings' };
const copyListingWire = {
  type: 'copy_listing',
  state: 'ready',
  card_id: 'xyp-111',
  title: 'Celebi XY Promos 111 NM',
  description: 'Near mint, pulled fresh, sleeved.',
  price_usd: 37.5,
  marketplace_url: 'https://www.ebay.com/sl/sell',
};
const shareLinkWire = { type: 'share_link', state: 'ready', url: 'https://ekalight.com/c/abc', label: 'Share my collection' };

const parsed = (wire: unknown) => parseAssistantAction(wire) as AssistantProposedAction;

beforeEach(() => {
  mockCapture.mockClear();
  mockInvalidate.mockClear();
  (Clipboard.setStringAsync as jest.Mock).mockClear();
});

describe('link action wire', () => {
  it('parses the three link actions from flat fields (or params) and derives an id', () => {
    expect(parsed(openSettingsWire)).toMatchObject({ type: 'open_settings', params: { label: 'Open Settings' } });
    expect(parsed(copyListingWire)).toMatchObject({
      type: 'copy_listing',
      params: {
        cardId: 'xyp-111',
        title: 'Celebi XY Promos 111 NM',
        description: 'Near mint, pulled fresh, sleeved.',
        priceUsd: 37.5,
        marketplaceUrl: 'https://www.ebay.com/sl/sell',
      },
    });
    expect(parsed({ id: 'act_s', type: 'share_link', params: { url: 'https://ekalight.com/c/abc' } }))
      .toMatchObject({ id: 'act_s', type: 'share_link', params: { url: 'https://ekalight.com/c/abc', label: 'Share' } });
    expect(parsed(openSettingsWire).id).toBeTruthy();
  });

  it('drops malformed link actions and unknown types', () => {
    expect(parseAssistantAction({ type: 'share_link', url: 'javascript:alert(1)' })).toBeNull();
    expect(parseAssistantAction({ type: 'copy_listing', price_usd: 3 })).toBeNull();
    expect(parseAssistantAction({ id: 'x', type: 'teleport_card', params: {} })).toBeNull();
    // A non-http marketplace link is dropped; the listing still shows (Copy only).
    expect(parsed({ ...copyListingWire, marketplace_url: 'ftp://nope' })).toMatchObject({ params: { marketplaceUrl: null } });
  });

  it('link actions are neither executed writes nor confirmable', async () => {
    const action = parsed(openSettingsWire);
    expect(isAssistantLinkAction(action)).toBe(true);
    expect(isExecutedAssistantAction(action)).toBe(false);
    const refreshData = jest.fn();
    refreshAfterExecutedAdd(action, { refreshData });
    expect(refreshData).not.toHaveBeenCalled();
  });

  it('server-executed moves, new collections and updates parse as done', () => {
    const move = parsed({
      id: 'act_m', type: 'move_holding', state: 'done', summary: 'Moved',
      params: { holding_id: 'entry-1', card_id: 'xyp-111', collection_id: 'col-extras', collection_name: 'Extras' },
    });
    expect(move.state).toBe('done');
    expect(isExecutedAssistantAction(move)).toBe(true);
    expect(isExecutedAssistantAction(parsed({ id: 'c', type: 'create_collection', state: 'done', params: { name: 'Extras' } }))).toBe(true);
  });

  it('the send body carries origin only when set', () => {
    const payload: AssistantSendPayload = { threadId: null, clientMessageId: 'cm1', text: 'hi' };
    expect(buildAssistantSendBody(payload).origin).toBeUndefined();
    expect(buildAssistantSendBody({ ...payload, origin: 'app_prompt' }).origin).toBe('app_prompt');
    expect(buildAssistantSendBody({ ...payload, origin: 'typed' }).origin).toBe('typed');
  });

  it('listing text is title, price, description', () => {
    const action = parsed(copyListingWire) as Extract<AssistantProposedAction, { type: 'copy_listing' }>;
    expect(assistantListingText(action.params)).toBe('Celebi XY Promos 111 NM\n\n$37.50\n\nNear mint, pulled fresh, sleeved.');
    expect(assistantListingText({ ...action.params, priceUsd: null, description: '' })).toBe('Celebi XY Promos 111 NM');
  });
});

describe('server-executed collection writes', () => {
  const moveDone: AssistantProposedAction = {
    id: 'act_move',
    type: 'move_holding',
    summary: 'Moved Celebi to Extras',
    state: 'done',
    params: { holdingId: 'entry-1', cardId: 'xyp-111', collectionId: 'col-extras', collectionName: 'Extras', quantity: null },
  };

  it('refresh invalidates the moved card and refreshes data (pickers re-read collections on open)', () => {
    const refreshData = jest.fn();
    refreshAfterExecutedAdd(moveDone, { refreshData });
    expect(mockInvalidate).toHaveBeenCalledWith('xyp-111');
    expect(refreshData).toHaveBeenCalledTimes(1);
  });

  it('a done create_collection / update_holding maps holdings to cards through the inventory cache', () => {
    const refreshData = jest.fn();
    const inventoryEntriesCache = [{ id: 'entry-7', cardId: 'sv2-232' }] as never;
    refreshAfterExecutedAdd(
      { id: 'c', type: 'create_collection', summary: '', state: 'done', params: { name: 'Extras', holdingIds: ['entry-7'] } },
      { refreshData, inventoryEntriesCache },
    );
    refreshAfterExecutedAdd(
      { id: 'u', type: 'update_holding', summary: '', state: 'done', params: { holdingId: 'entry-7', quantity: 2, condition: null } },
      { refreshData, inventoryEntriesCache },
    );
    expect(mockInvalidate).toHaveBeenCalledWith('sv2-232');
    expect(refreshData).toHaveBeenCalledTimes(2);
  });

  it('a done move in the chat shows no Confirm, never writes from the app, and counts as direct', async () => {
    const movePortfolioEntry = jest.fn();
    renderScreen(jest.fn(async () => reply([moveDone], { text: 'Moved Celebi to Extras.' })), { movePortfolioEntry });
    await ask('move my celebi to extras');
    expect(await screen.findByText('Moved Celebi to Extras.')).toBeTruthy();
    expect(screen.queryByTestId('assistant-action-act_move-confirm')).not.toBeOnTheScreen();
    expect(screen.queryByText('Confirm')).not.toBeOnTheScreen();
    expect(movePortfolioEntry).not.toHaveBeenCalled();
    expect(mockInvalidate).toHaveBeenCalledWith('xyp-111');
    expect(mockCapture).toHaveBeenCalledWith('assistant_action_confirmed', { type: 'move_holding', direct: true });
  });

  it('running a link action is a no-op success (never a write)', async () => {
    const repository = createTestSpotlightRepository({});
    await expect(runAssistantAction(parsed(openSettingsWire), {
      repository,
      activeCollectionID: 'all',
      inventoryEntriesCache: null,
      prependOptimisticInventoryEntry: jest.fn(),
      removeOptimisticInventoryEntries: jest.fn(),
      refreshData: jest.fn(),
      watchlistStore: { markStale: jest.fn() } as never,
      cards: [],
    })).resolves.toEqual({ status: 'done' });
  });
});

describe('link action buttons in the chat', () => {
  it('Open Settings opens the app settings', async () => {
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    renderScreen(jest.fn(async () => reply([parsed(openSettingsWire)], { text: 'Turn on Camera in Settings.' })));
    await ask("it won't let me take a picture");
    fireEvent.press(await screen.findByTestId('assistant-link-open_settings'));
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith('assistant_open_settings_tapped');
    expect(screen.queryByText('Confirm')).not.toBeOnTheScreen();
    openSettings.mockRestore();
  });

  it('Copy listing copies the listing and Open marketplace opens its url', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    renderScreen(jest.fn(async () => reply([parsed(copyListingWire)])));
    await ask('where can I sell my raw celebi?');
    expect(await screen.findByTestId('assistant-link-copy_listing-title')).toHaveTextContent('Celebi XY Promos 111 NM');
    expect(screen.getByTestId('assistant-link-copy_listing-price')).toHaveTextContent('Suggested price $37.50');

    fireEvent.press(screen.getByTestId('assistant-link-copy_listing-copy'));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Celebi XY Promos 111 NM\n\n$37.50\n\nNear mint, pulled fresh, sleeved.');
    expect(mockCapture).toHaveBeenCalledWith('assistant_listing_copied', { card_id: 'xyp-111' });
    expect(await screen.findByText('Copied')).toBeTruthy();

    fireEvent.press(screen.getByTestId('assistant-link-copy_listing-open'));
    expect(openURL).toHaveBeenCalledWith('https://www.ebay.com/sl/sell');
    expect(mockCapture).toHaveBeenCalledWith('assistant_marketplace_opened', { card_id: 'xyp-111' });
    openURL.mockRestore();
  });

  it('Share opens the share sheet with the link', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    renderScreen(jest.fn(async () => reply([parsed(shareLinkWire)])));
    await ask('how do I share my collection?');
    fireEvent.press(await screen.findByTestId('assistant-link-share_link'));
    expect(share).toHaveBeenCalledWith(
      Platform.OS === 'ios' ? { url: 'https://ekalight.com/c/abc', message: '' } : { message: 'https://ekalight.com/c/abc' },
    );
    expect(mockCapture).toHaveBeenCalledWith('assistant_share_link_tapped');
    share.mockRestore();
  });

  it('an unknown action type from a newer server is ignored and the answer still renders', async () => {
    const wireReply = {
      ...reply([]),
      message: { ...reply([]).message, actions: [parseAssistantAction({ id: 'z', type: 'teleport_card', params: {} })].filter(Boolean) as AssistantProposedAction[] },
    };
    renderScreen(jest.fn(async () => wireReply));
    await ask('hello');
    expect(await screen.findByText('Here you go.')).toBeTruthy();
    expect(screen.queryByText('Confirm')).not.toBeOnTheScreen();
  });
});

describe('question origin', () => {
  it('typed questions send origin typed; starter chips send app_prompt', async () => {
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply([]));
    renderScreen(sendAssistantMessage);
    fireEvent.press(await screen.findByTestId('assistant-suggestion-0'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].origin).toBe('app_prompt');
    expect(mockCapture).toHaveBeenCalledWith('assistant_question_sent', expect.objectContaining({ origin: 'app_prompt' }));

    await screen.findByText('Here you go.');
    await ask('what is my best card?');
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(2));
    expect(sendAssistantMessage.mock.calls[1][0].origin).toBe('typed');
  });

  it('an app-written initial prompt (the grading button) sends app_prompt', async () => {
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply([]));
    const repository = createTestSpotlightRepository({
      listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
      sendAssistantMessage,
    });
    renderWithProviders(
      <AssistantScreen
        initialPrompt="Is my Celebi worth grading with PSA? Help me pick a tier."
        initialPromptOrigin="app_prompt"
        onBack={jest.fn()}
        onOpenCard={jest.fn()}
        source="home"
      />,
      { spotlightRepository: repository },
    );
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].origin).toBe('app_prompt');
  });
});
