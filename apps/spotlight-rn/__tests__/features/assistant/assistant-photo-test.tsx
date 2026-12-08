import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { deleteAsync } from 'expo-file-system/legacy';
import { Alert } from 'react-native';

import {
  mockAssistantCards,
  mockAssistantUsage,
  type AssistantSendPayload,
  type BinderPagePrepareResult,
  type AssistantSendResult,
  type CatalogSearchResult,
  type ScannerCapturePayload,
  type ScannerMatchResult,
} from '@spotlight/api-client';

import {
  assistantPhotoCardLabel,
  assistantPhotoScanPayload,
  centeredCardCrop,
} from '@/features/assistant/assistant-photo-scan';
import { AssistantComposer } from '@/features/assistant/components/assistant-composer';
import { AssistantScreen } from '@/features/assistant/screens/assistant-screen';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('@/features/auth/use-guest-gate', () => ({
  useGuestGate: () => ({
    ensureGuestSession: jest.fn(async () => ({ access_token: 'guest' })),
    gate: (fn: () => void) => fn,
    isGuest: false,
    openLogin: jest.fn(),
  }),
}));

function candidate(cardId: string, name: string, setName: string, cardNumber: string): CatalogSearchResult {
  return { id: cardId, cardId, name, setName, cardNumber, imageUrl: `https://img.example/${cardId}.png` };
}

const CANDIDATES = [
  candidate('base1-4', 'Charizard', 'Base Set', '#4/102'),
  candidate('base2-4', 'Charizard', 'Base Set 2', '#4/130'),
  candidate('lc-3', 'Charizard', 'Legendary Collection', '#3/110'),
];

function matchResult(candidates = CANDIDATES): ScannerMatchResult {
  return { scanID: 'scan-1', candidates };
}

/** The backend found `count` cards in the photo (one pocket each). */
function prepared(count: number): BinderPagePrepareResult {
  return {
    pageToken: 'tok',
    pocketCount: count,
    expiresInSeconds: 600,
    emptyPocketIndexes: [],
    cards: Array.from({ length: count }, (_, index) => ({
      pocketIndexes: [index],
      box: [index / count, 0, (index + 1) / count, 1] as [number, number, number, number],
      inferred: false,
    })),
  };
}

function reply(userId = 'u1'): AssistantSendResult {
  const base = { threadId: 'thr_1', createdAt: '2026-11-21T10:00:00Z', status: 'ok' as const };
  return {
    threadId: 'thr_1',
    userMessage: { ...base, id: userId, role: 'user', text: 'q', cards: [], actions: [] },
    message: {
      ...base, id: `a-${userId}`, role: 'assistant', text: 'The card in your photo is **Celebi**.',
      cards: [mockAssistantCards.celebi], actions: [],
    },
    usage: mockAssistantUsage(1),
  };
}

const launchLibrary = ImagePicker.launchImageLibraryAsync as jest.Mock;
const launchCamera = ImagePicker.launchCameraAsync as jest.Mock;

function renderScreen(overrides: Parameters<typeof createTestSpotlightRepository>[0], props = {}) {
  const repository = createTestSpotlightRepository({
    listAssistantThreads: async () => ({ threads: [], nextCursor: null }),
    ...overrides,
  });
  renderWithProviders(
    <AssistantScreen onBack={jest.fn()} onOpenCard={jest.fn()} source="home" {...props} />,
    { spotlightRepository: repository },
  );
  return repository;
}

async function attachFromLibrary() {
  fireEvent.press(screen.getByTestId('assistant-attach'));
  expect(screen.getByTestId('assistant-photo-menu')).toBeTruthy();
  fireEvent.press(screen.getByTestId('assistant-photo-menu-library'));
}

beforeEach(() => {
  launchLibrary.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///picked.jpg', width: 1080, height: 1080 }] });
  launchCamera.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///camera.jpg', width: 1080, height: 1080 }] });
  (deleteAsync as jest.Mock).mockClear();
});

afterEach(() => {
  launchLibrary.mockReset();
  launchLibrary.mockResolvedValue({ canceled: true, assets: null });
  launchCamera.mockReset();
  launchCamera.mockResolvedValue({ canceled: true, assets: null });
});

describe('photo in chat helpers', () => {
  it('labels a match "Charizard · Base Set 4/102"', () => {
    expect(assistantPhotoCardLabel(CANDIDATES[0])).toBe('Charizard · Base Set 4/102');
    expect(assistantPhotoCardLabel({ name: 'Pikachu', setName: '', cardNumber: '' })).toBe('Pikachu');
  });

  it('crops the largest centred 5:7 rect (iOS square crop → card shape)', () => {
    expect(centeredCardCrop(1000, 1000)).toEqual({ originX: 142, originY: 0, width: 715, height: 1000 });
    expect(centeredCardCrop(700, 2000)).toEqual({ originX: 0, originY: 511, width: 700, height: 977 });
  });

  it('scans as a raw-lane chat photo with no training artifact and the default game', () => {
    const payload = assistantPhotoScanPayload('file:///crop.jpg', null);
    expect(payload).toMatchObject({
      mode: 'raw', game: 'pokemon', fileUri: 'file:///crop.jpg', width: 630, height: 880, captureSource: 'assistant_photo',
    });
    expect(payload.normalizedImage).toBeUndefined();
    expect(payload.sourceImage).toBeUndefined();
  });
});

describe('AssistantComposer "+"', () => {
  it('opens Take photo / Choose photo and reports the choice, then closes', () => {
    const onAttachPhoto = jest.fn();
    render(
      <AssistantComposer
        isSending={false} maxLength={500} onAttachPhoto={onAttachPhoto} onChangeText={jest.fn()} onSend={jest.fn()} value=""
      />,
    );
    expect(screen.queryByTestId('assistant-photo-menu')).not.toBeOnTheScreen();
    fireEvent.press(screen.getByTestId('assistant-attach'));
    expect(screen.getByText('Take photo')).toBeTruthy();
    expect(screen.getByText('Choose photo')).toBeTruthy();
    fireEvent.press(screen.getByTestId('assistant-photo-menu-camera'));
    expect(onAttachPhoto).toHaveBeenCalledWith('camera');
    expect(screen.queryByTestId('assistant-photo-menu')).not.toBeOnTheScreen();
  });

  it('has no "+" without onAttachPhoto, and sendBlocked disables send', () => {
    render(<AssistantComposer isSending={false} maxLength={500} onChangeText={jest.fn()} onSend={jest.fn()} sendBlocked value="hi" />);
    expect(screen.queryByTestId('assistant-attach')).not.toBeOnTheScreen();
    expect(screen.getByTestId('assistant-send')).toBeDisabled();
  });
});

describe('AssistantScreen photo in chat', () => {
  it('a library photo attaches with no guessed card; send alone asks what is in it and sends the best match', async () => {
    const matchScannerCapture = jest.fn(async (_payload: ScannerCapturePayload) => matchResult());
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply());
    const prepareBinderPage = jest.fn(async (_page: { detectCards?: boolean }) => prepared(1));
    renderScreen({ matchScannerCapture, prepareBinderPage, sendAssistantMessage }, { game: 'pokemon' });

    await attachFromLibrary();
    expect(await screen.findByTestId('assistant-photo-ready')).toBeTruthy();
    expect(screen.queryByTestId('assistant-photo-change')).not.toBeOnTheScreen();
    // The whole photo goes up: no crop step.
    expect(launchLibrary).toHaveBeenCalledWith(expect.objectContaining({ allowsEditing: false }));
    expect(prepareBinderPage.mock.calls[0][0]).toMatchObject({ detectCards: true });
    expect(matchScannerCapture).toHaveBeenCalledTimes(1);
    expect(matchScannerCapture.mock.calls[0][0]).toMatchObject({
      mode: 'raw', game: 'pokemon', width: 630, height: 880, binderPage: { pageToken: 'tok', pocketIndex: 0 },
    });

    // No text needed: the photo alone sends.
    expect(screen.getByTestId('assistant-send')).not.toBeDisabled();
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].text).toBe('What cards are in this photo?');
    expect(sendAssistantMessage.mock.calls[0][0].context).toEqual({ source: 'home', game: 'pokemon', attachedCardIds: ['base1-4'] });
    // The photo moves from the composer to the sent bubble.
    expect(await screen.findByTestId('assistant-photo-bubble')).toBeTruthy();
    expect(screen.queryByTestId('assistant-photo-chip')).not.toBeOnTheScreen();
  });

  it('the sent question keeps its photo thumbnail while sending and after the reply lands', async () => {
    let resolveSend: (value: AssistantSendResult) => void = () => undefined;
    const sendAssistantMessage = jest.fn(
      (_payload: AssistantSendPayload) => new Promise<AssistantSendResult>((resolve) => { resolveSend = resolve; }),
    );
    renderScreen({ matchScannerCapture: async () => matchResult(), prepareBinderPage: async () => prepared(1), sendAssistantMessage });

    await attachFromLibrary();
    await screen.findByTestId('assistant-photo-ready');
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'worth it?');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));

    // Optimistic: the photo sits on the question before any answer.
    expect(screen.getByTestId('assistant-pending-question')).toBeTruthy();
    const pendingThumb = screen.getByTestId('assistant-photo-bubble');
    const uri = screen.getAllByLabelText('Attached photo').at(-1)?.props.source?.uri;
    expect(uri).toMatch(/^file:\/\//);
    expect(pendingThumb).toBeTruthy();

    // The server's user_message replaces the optimistic one; the local photo carries over.
    await act(async () => resolveSend(reply('u-photo')));
    expect(await screen.findByTestId('assistant-card-xyp-111')).toBeTruthy();
    expect(screen.queryByTestId('assistant-pending-question')).not.toBeOnTheScreen();
    expect(screen.getByTestId('assistant-photo-bubble')).toBeTruthy();
    expect(screen.getAllByLabelText('Attached photo').at(-1)?.props.source?.uri).toBe(uri);
    expect(screen.queryByTestId('assistant-photo-bubble-placeholder')).not.toBeOnTheScreen();
    // Never deleted while the bubble shows it.
    expect(deleteAsync).not.toHaveBeenCalledWith(uri, expect.anything());
  });

  it('a thread reopened from history shows a Photo placeholder for a question sent with a photo', async () => {
    const base = { threadId: 'thr_old', createdAt: '2026-11-21T10:00:00Z', status: 'ok' as const };
    const getAssistantThreadMessages = jest.fn(async (_threadId: string) => [
      { ...base, id: 'u-old', role: 'user' as const, text: 'What cards are in this photo?', cards: [], actions: [], photoCardCount: 2 },
      { ...base, id: 'a-old', role: 'assistant' as const, text: 'Two cards.', cards: [], actions: [] },
      { ...base, id: 'u-plain', role: 'user' as const, text: 'thanks', cards: [], actions: [] },
    ]);
    renderScreen({ getAssistantThreadMessages }, { initialThreadId: 'thr_old' });

    expect(await screen.findByText('Two cards.')).toBeTruthy();
    // One placeholder (the photo turn only), no stale local thumbnail.
    expect(screen.getAllByTestId('assistant-photo-bubble-placeholder')).toHaveLength(1);
    expect(screen.getByLabelText('Photo')).toBeTruthy();
    expect(screen.queryByTestId('assistant-photo-bubble')).not.toBeOnTheScreen();
  });

  it('a photo can ride a FOLLOW-UP turn, beside nothing else', async () => {
    let sends = 0;
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply(`u${(sends += 1)}`));
    renderScreen({ matchScannerCapture: async () => matchResult(), sendAssistantMessage });
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'hello');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    await screen.findByTestId('assistant-card-xyp-111');

    await attachFromLibrary();
    await screen.findByTestId('assistant-photo-ready');
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'What about this one?');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(2));
    expect(sendAssistantMessage.mock.calls[1][0]).toMatchObject({
      threadId: 'thr_1',
      context: { source: 'home', attachedCardIds: ['base1-4'] },
    });
    expect(sendAssistantMessage.mock.calls[1][0].context?.cardIds).toBeUndefined();
  });

  it('keeps the scan tray ids on the first question when a photo is attached too', async () => {
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply());
    renderScreen(
      { matchScannerCapture: async () => matchResult(), sendAssistantMessage },
      { source: 'scanner', cardIds: ['xyp-111'] },
    );
    await attachFromLibrary();
    await screen.findByTestId('assistant-photo-ready');
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'Compare these');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].context).toEqual({
      source: 'scanner', cardIds: ['xyp-111'], attachedCardIds: ['base1-4'],
    });
  });

  it('a failed match offers Try again; X removes and deletes the crop', async () => {
    let resolveMatch: (value: ScannerMatchResult) => void = () => undefined;
    const matchScannerCapture = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise<ScannerMatchResult>((resolve) => { resolveMatch = resolve; }));
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply());
    renderScreen({ matchScannerCapture, prepareBinderPage: async () => prepared(1), sendAssistantMessage });

    fireEvent.press(screen.getByTestId('assistant-attach'));
    fireEvent.press(screen.getByTestId('assistant-photo-menu-camera'));
    expect(await screen.findByTestId('assistant-photo-failed')).toBeTruthy();
    expect(launchCamera).toHaveBeenCalled();

    // A failed photo alone can't send.
    expect(screen.getByTestId('assistant-send')).toBeDisabled();
    fireEvent.press(screen.getByTestId('assistant-photo-retry'));
    expect(await screen.findByTestId('assistant-photo-identifying')).toBeTruthy();
    await act(async () => resolveMatch(matchResult()));
    expect(await screen.findByTestId('assistant-photo-ready')).toBeTruthy();
    expect(screen.getByTestId('assistant-send')).not.toBeDisabled();
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'worth it?');

    fireEvent.press(screen.getByTestId('assistant-photo-remove'));
    expect(screen.queryByTestId('assistant-photo-chip')).not.toBeOnTheScreen();
    expect(deleteAsync).toHaveBeenCalledWith(expect.stringMatching(/^file:\/\/\/mock-normalized-/), { idempotent: true });
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].context?.attachedCardIds).toBeUndefined();
  });

  it('nothing sends until the photo is read: send is off while finding cards, on once ready', async () => {
    let resolveMatch: (value: ScannerMatchResult) => void = () => undefined;
    const matchScannerCapture = jest.fn(() => new Promise<ScannerMatchResult>((resolve) => { resolveMatch = resolve; }));
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply());
    renderScreen({ matchScannerCapture, prepareBinderPage: async () => prepared(1), sendAssistantMessage });

    await attachFromLibrary();
    expect(await screen.findByTestId('assistant-photo-identifying')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('assistant-input'), 'worth it?');
    expect(screen.getByTestId('assistant-send')).toBeDisabled();
    fireEvent.press(screen.getByTestId('assistant-send'));
    expect(sendAssistantMessage).not.toHaveBeenCalled();

    await act(async () => resolveMatch(matchResult()));
    expect(await screen.findByTestId('assistant-photo-ready')).toBeTruthy();
    expect(screen.getByTestId('assistant-send')).not.toBeDisabled();
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].context?.attachedCardIds).toEqual(['base1-4']);
  });

  it('a photo of several cards sends every card found', async () => {
    const pikachu = candidate('base1-58', 'Pikachu', 'Base Set', '#58/102');
    const priced = (card: CatalogSearchResult, marketPrice: number) => ({ ...card, marketPrice, currencyCode: 'USD' });
    const byPocket: Record<number, CatalogSearchResult[]> = {
      0: [priced(CANDIDATES[0], 300), priced(CANDIDATES[1], 120)],
      1: [priced(pikachu, 10)],
      2: [priced(CANDIDATES[2], 50)],
    };
    const matchScannerCapture = jest.fn(async (payload: ScannerCapturePayload) => (
      matchResult(byPocket[payload.binderPage?.pocketIndex ?? -1] ?? [])
    ));
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply());
    renderScreen({ matchScannerCapture, prepareBinderPage: async () => prepared(3), sendAssistantMessage });

    await attachFromLibrary();
    expect(await screen.findByTestId('assistant-photo-ready')).toBeTruthy();
    expect(matchScannerCapture).toHaveBeenCalledTimes(3);

    fireEvent.changeText(screen.getByTestId('assistant-input'), 'What are these worth?');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].context?.attachedCardIds).toEqual(['base1-4', 'base1-58', 'lc-3']);
  });

  it('a sideways card keeps the better of its two upright guesses; an empty grid spot is dropped', async () => {
    const pikachu = { ...candidate('base1-58', 'Pikachu', 'Base Set', '#58/102'), matchScore: 0.8 };
    const weak = { ...CANDIDATES[0], matchScore: 0.4 };
    const matchScannerCapture = jest.fn(async (payload: ScannerCapturePayload): Promise<ScannerMatchResult> => {
      const pocket = payload.binderPage?.pocketIndex;
      if (pocket === 2) {
        return { ...matchResult([weak]), emptyPocket: true };
      }
      return matchResult([pocket === 1 ? pikachu : weak]);
    });
    const prepareBinderPage = jest.fn(async (): Promise<BinderPagePrepareResult> => ({
      ...prepared(0),
      pocketCount: 3,
      cards: [
        { pocketIndexes: [0, 1], box: [0, 0, 0.5, 1], inferred: false },
        { pocketIndexes: [2], box: [0.5, 0, 1, 1], inferred: true },
      ],
    }));
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply());
    renderScreen({ matchScannerCapture, prepareBinderPage, sendAssistantMessage });
    await attachFromLibrary();
    await screen.findByTestId('assistant-photo-ready');
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].context?.attachedCardIds).toEqual(['base1-58']);
  });

  it('no card edge found: the photo is read as one card (old single-card match)', async () => {
    const matchScannerCapture = jest.fn(async (_payload: ScannerCapturePayload) => matchResult());
    const sendAssistantMessage = jest.fn(async (_payload: AssistantSendPayload) => reply());
    renderScreen({ matchScannerCapture, prepareBinderPage: async () => prepared(0), sendAssistantMessage });
    await attachFromLibrary();
    await screen.findByTestId('assistant-photo-ready');
    expect(matchScannerCapture).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() => expect(sendAssistantMessage).toHaveBeenCalledTimes(1));
    expect(sendAssistantMessage.mock.calls[0][0].context?.attachedCardIds).toEqual(['base1-4']);
    expect(matchScannerCapture.mock.calls[0][0].binderPage).toBeUndefined();
  });

  it('the library opens even with Photos access denied (system picker needs none)', async () => {
    (ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false });
    launchLibrary.mockResolvedValueOnce({ canceled: true, assets: null });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    renderScreen({ matchScannerCapture: jest.fn(async () => matchResult()) });
    await attachFromLibrary();
    await waitFor(() => expect(launchLibrary).toHaveBeenCalled());
    expect(alert).not.toHaveBeenCalledWith('Photos access needed', expect.anything());
    alert.mockRestore();
  });

  it('a cancelled pick changes nothing; a missing picker says update needed', async () => {
    launchLibrary.mockResolvedValueOnce({ canceled: true, assets: null });
    const matchScannerCapture = jest.fn(async () => matchResult());
    renderScreen({ matchScannerCapture });
    await attachFromLibrary();
    await waitFor(() => expect(launchLibrary).toHaveBeenCalled());
    expect(screen.queryByTestId('assistant-photo-chip')).not.toBeOnTheScreen();
    expect(matchScannerCapture).not.toHaveBeenCalled();

    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValueOnce({ granted: false });
    fireEvent.press(screen.getByTestId('assistant-attach'));
    fireEvent.press(screen.getByTestId('assistant-photo-menu-camera'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Camera access needed', expect.any(String)));
    alert.mockRestore();
  });
});
