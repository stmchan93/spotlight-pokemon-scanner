import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import Constants from 'expo-constants';
import type { ComponentProps } from 'react';
import { AppState, Keyboard, LayoutAnimation, StyleSheet } from 'react-native';

import { SpotlightRepositoryRequestError } from '@spotlight/api-client';

import { clearCardDetailCache } from '@/features/cards/card-detail-prefetch';
import { colors, textStyles } from '@spotlight/design-system';

import { TabsPageContext } from '@/contexts/tabs-page-context';
import { rawScannerTrayEmptyPeekHeight } from '@/features/scanner/raw-scanner-capture-surface';
import { ScannerScreen } from '@/features/scanner/screens/scanner-screen';
import {
  clearScanCandidateReviewSessions,
  getScanCandidateReviewSession,
} from '@/features/scanner/scan-candidate-review-session';
import { __resetScannerTargetConfigForTests } from '@/features/scanner/use-scanner-target-config';
import { getScanTrayAssistantBridge } from '@/features/scanner/scan-tray-assistant-bridge';

import { createTestSpotlightRepository, renderWithProviders } from './test-utils';

// Tray row testIDs carry the capture id, not the position; these resolve the
// nth row ON SCREEN (newest first) to its id-based testIDs. The tray is a
// recycled FlashList, so tree order is cell order, not list order — sort by
// the `top` FlashList gives each cell.
const trayRowTestIdPattern = /^scanner-tray-row-/;

type TestNode = { parent: TestNode | null; props: { style?: unknown } };

function cellTop(node: TestNode): number {
  for (let current: TestNode | null = node; current; current = current.parent) {
    const style = StyleSheet.flatten(current.props.style as never) as { position?: string; top?: unknown } | undefined;
    if (style?.position === 'absolute' && typeof style.top === 'number') {
      return style.top;
    }
  }
  return Number.POSITIVE_INFINITY;
}

function queryTrayRow(position: number) {
  const rows = screen.queryAllByTestId(trayRowTestIdPattern);
  const ordered = rows
    .map((row, treeIndex) => ({ row, top: cellTop(row as unknown as TestNode), treeIndex }))
    .sort((a, b) => a.top - b.top || a.treeIndex - b.treeIndex);
  return ordered[position]?.row ?? null;
}

function trayRow(position: number) {
  const row = queryTrayRow(position);
  if (!row) {
    throw new Error(`No scan tray row at position ${position}`);
  }
  return row;
}

function trayTestId(part: string, position: number, suffix = '') {
  const captureId = String(trayRow(position).props.testID).replace(trayRowTestIdPattern, '');
  return `scanner-tray-${part}-${captureId}${suffix}`;
}

function findTrayElement(part: string, position: number, suffix = '') {
  return waitFor(() => screen.getByTestId(trayTestId(part, position, suffix)));
}

const { activateKeepAwakeAsync } = jest.requireMock('expo-keep-awake') as {
  activateKeepAwakeAsync: jest.Mock;
};

const mockLoadRawScannerSmokeFixture = jest.fn(async () => ({
  nativeSourceImageDimensions: { height: 880, width: 630 },
  normalizationRotationDegrees: 0,
  normalizedImageBase64: 'c21va2UtZml4dHVyZS1iYXNlNjQ=',
  normalizedImageDimensions: { height: 880, width: 630 },
  normalizedImageUri: 'file:///scanner-smoke-fixture.jpg',
  sourceImageCrop: { height: 880, width: 630, x: 0, y: 0 },
}));
const mockAnalyzeSlabCapture = jest.fn(async (_imageUri: string): Promise<any> => ({
  parsed: {
    unsupportedReason: null,
  },
  scannerMatchFields: {
    slabGrader: 'PSA',
    slabGrade: '9',
    slabCertNumber: '12345678',
    slabBarcodePayloads: ['12345678'],
    slabParsedLabelText: ['PSA 9 Mega Dragonite ex 232/193 M2a'],
    slabCardNumberRaw: '232/193',
    slabGraderConfidence: 0.98,
    slabGradeConfidence: 0.94,
    slabCertConfidence: 0.99,
    slabClassifierReasons: ['barcode_cert_match', 'psa_label_detected'],
    slabRecommendedLookupPath: 'psa_cert' as const,
    ocrAnalysis: {
      slabEvidence: {
        titleTextPrimary: 'Mega Dragonite ex',
        cardNumber: '232/193',
        setHints: ['m2a'],
        grader: 'PSA',
        grade: '9',
        cert: '12345678',
        labelWideText: 'PSA 9 Mega Dragonite ex 232/193 M2a',
      },
    },
  },
}));

jest.mock('@/features/scanner/scanner-smoke-fixtures', () => ({
  loadRawScannerSmokeFixture: () => mockLoadRawScannerSmokeFixture(),
}));

jest.mock('@/features/scanner/slab-native-analysis', () => ({
  analyzePSASlabCapture: (imageUri: string) => mockAnalyzeSlabCapture(imageUri),
}));

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockCanGoBack = jest.fn(() => false);
const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
const mockConfigureNext = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(jest.fn());
const keyboardDismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
const mockedConstants = Constants as any;

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');

  return {
    useFocusEffect: (effect: () => void | (() => void)) => {
      React.useEffect(() => effect(), [effect]);
    },
    useRouter: () => ({
      back: mockBack,
      canGoBack: mockCanGoBack,
      push: mockPush,
      replace: mockReplace,
      dismissTo: mockDismissTo,
    }),
  };
});

// Guest mode: `isGuest` flips the scanner into the first-launch experience, and
// `ensureGuestSession` is the deferred Supabase anonymous-user mint (a billable
// MAU) the capture path must pay for exactly once, and only on a real scan.
const mockGuestSession = { access_token: 'anon-token', user: { id: 'guest-1', is_anonymous: true } };
const mockEnsureGuestSession = jest.fn(async () => mockGuestSession as any);
let mockIsGuest = false;

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({
    currentUser: {
      adminEnabled: false,
      avatarURL: null,
      displayName: 'UI Test User',
      email: 'ui-tests@spotlight.local',
      id: '00000000-0000-0000-0000-000000000001',
      labelerEnabled: true,
      providers: ['ui-tests'],
    },
    ensureGuestSession: mockEnsureGuestSession,
    isGuest: mockIsGuest,
  }),
}));

function renderScannerScreen(
  options?: Parameters<typeof renderWithProviders>[1],
  props?: ComponentProps<typeof ScannerScreen>,
) {
  return renderWithProviders(<ScannerScreen {...props} />, options);
}

async function waitForScannerReady() {
  await waitFor(() => {
    expect(screen.getByTestId('scanner-preview').props.accessibilityState?.disabled).toBe(false);
  });
}

// NOTE: Slab/graded scanning is intentionally gated off — grading moved to the
// PDP, so the scanner is raw/visual only and no longer exposes a Graded toggle.
// The slab lane code is kept dormant; its UI-driven tests were removed with it.

describe('ScannerScreen', () => {
  const originalExtra = mockedConstants.expoConfig?.extra
    ? { ...mockedConstants.expoConfig.extra }
    : {};
  const originalScannerSmokeEnv = process.env.EXPO_PUBLIC_SPOTLIGHT_SCANNER_SMOKE_ENABLED;

  beforeEach(() => {
    // The pricing matrix is cached module-wide for 60s, so one test's printings
    // would otherwise be served to the next one for the same card id.
    clearCardDetailCache();
    mockIsGuest = false;
    mockEnsureGuestSession.mockClear();
    mockEnsureGuestSession.mockImplementation(async () => mockGuestSession as any);
    activateKeepAwakeAsync.mockClear();
    mockBack.mockReset();
    mockCanGoBack.mockReset();
    mockCanGoBack.mockReturnValue(false);
    mockPush.mockReset();
    mockReplace.mockReset();
    mockDismissTo.mockReset();
    mockConfigureNext.mockClear();
    keyboardDismissSpy.mockClear();
    mockLoadRawScannerSmokeFixture.mockClear();
    mockAnalyzeSlabCapture.mockClear();
    __resetScannerTargetConfigForTests();
    if (!mockedConstants.expoConfig) {
      mockedConstants.expoConfig = { extra: {}, name: 'Spotlight', slug: 'spotlight' };
    }
    mockedConstants.expoConfig.extra = { ...originalExtra };
    delete process.env.EXPO_PUBLIC_SPOTLIGHT_SCANNER_SMOKE_ENABLED;
    clearScanCandidateReviewSessions();
  });

  afterAll(() => {
    if (originalScannerSmokeEnv == null) {
      delete process.env.EXPO_PUBLIC_SPOTLIGHT_SCANNER_SMOKE_ENABLED;
    } else {
      process.env.EXPO_PUBLIC_SPOTLIGHT_SCANNER_SMOKE_ENABLED = originalScannerSmokeEnv;
    }
    keyboardDismissSpy.mockRestore();
  });

  it('renders the scanner camera UI', () => {
    renderScannerScreen();

    expect(activateKeepAwakeAsync).toHaveBeenCalledWith('scanner-screen');

    expect(screen.getByTestId('scanner-camera')).toBeTruthy();
    expect(screen.getByTestId('scanner-preview')).toBeTruthy();
    // The frame's own treatment (closed outline, colours, the pocket grid
    // nested inside it) is covered in `scanner-reticle-frame-test.tsx`.
    expect(screen.getByTestId('scanner-reticle')).toBeTruthy();
    // Ask Ekalight is the app-wide floating bubble now, not a scanner button.
    expect(screen.queryByTestId('scanner-assistant-button')).toBeNull();
    expect(screen.queryByTestId('scanner-back-button')).toBeNull();
    expect(screen.queryByTestId('scanner-account-button')).toBeNull();
    expect(screen.queryByTestId('scanner-slab-guide')).toBeNull();
    const previewStyle = StyleSheet.flatten(screen.getByTestId('scanner-preview').props.style);
    const reticleStyle = StyleSheet.flatten(screen.getByTestId('scanner-reticle').props.style);
    expect(previewStyle).toMatchObject({
      height: reticleStyle.height,
      left: reticleStyle.left,
      position: 'absolute',
      top: reticleStyle.top,
      width: reticleStyle.width,
    });
    expect(previewStyle.bottom).toBeUndefined();
    expect(previewStyle.right).toBeUndefined();
  });


  it('keeps the camera mounted (inactive) offscreen with granted permission, without a permission card', () => {
    // Regression guard: the camera must stay MOUNTED when the scanner is paged
    // offscreen (activePage=portfolio) and only pause via isActive. Conditionally
    // unmounting it here tore down/rebuilt the native session on every page swipe,
    // which hard-crashed the app on the portfolio->scanner return.
    renderWithProviders(
      <TabsPageContext.Provider value={{ activePage: 'portfolio', chartScrubLockRef: { current: false }, collectionEditing: false, setCollectionEditing: () => {} }}>
        <ScannerScreen />
      </TabsPageContext.Provider>,
    );

    expect(screen.getByTestId('scanner-camera')).toBeTruthy();
    expect(screen.queryByTestId('scanner-camera-fallback')).toBeNull();
    expect(screen.queryByTestId('scanner-permission-card')).toBeNull();
    expect(screen.queryByText('Camera access needed')).toBeNull();
  });

  it('shows the camera-denied card only after the system prompt says no, never behind it', async () => {
    let answer: (granted: boolean) => void = () => {};
    const visionCamera = jest.requireMock('react-native-vision-camera');
    const spy = jest.spyOn(visionCamera, 'useCameraPermission').mockReturnValue({
      hasPermission: false,
      requestPermission: jest.fn(() => new Promise<boolean>((resolve) => { answer = resolve; })),
    });
    try {
      renderScannerScreen();
      // The system prompt is up: no second "turn it on in Settings" card behind it.
      expect(screen.queryByTestId('scanner-camera-denied')).toBeNull();
      await act(async () => answer(false));
      expect(screen.getByTestId('scanner-camera-denied')).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it('pauses the capture session while backgrounded and restores it on foreground', async () => {
    // Regression guard for the "app is stuck after it sits idle" bug: when the OS
    // backgrounds/locks the app, the camera session must pause (so it cleanly
    // restarts on return) and the capture button must hide; coming back to the
    // foreground must re-arm capture. Before the AppState wiring, the session was
    // never told to stop, so the preview returned frozen and capture stayed dead.
    const addEventListenerSpy = jest.spyOn(AppState, 'addEventListener');
    renderScannerScreen();
    await waitForScannerReady();
    expect(screen.getByTestId('scanner-preview')).toBeTruthy();

    const changeHandlers = addEventListenerSpy.mock.calls
      .filter(([eventType]) => eventType === 'change')
      .map(([, handler]) => handler as (state: string) => void);
    expect(changeHandlers.length).toBeGreaterThan(0);

    const emitAppState = (state: string) => {
      act(() => {
        changeHandlers.forEach((handler) => handler(state));
      });
    };

    emitAppState('background');
    // The <Camera> stays mounted (no remount thrash), but isActive/capture pause:
    // the reticle capture button is gone because shouldMountCamera went false.
    expect(screen.getByTestId('scanner-camera')).toBeTruthy();
    expect(screen.queryByTestId('scanner-preview')).toBeNull();

    // Returning to the foreground re-activates the session (shouldMountCamera true)
    // so the capture surface comes back. In the real app the native session
    // restart re-fires onStarted to re-arm the capture gate.
    emitAppState('active');
    expect(screen.getByTestId('scanner-preview')).toBeTruthy();

    addEventListenerSpy.mockRestore();
  });

  it('resets top-level swipe handling to enabled on unmount', () => {
    const onTopLevelSwipeEnabledChange = jest.fn();
    const view = renderScannerScreen(undefined, { onTopLevelSwipeEnabledChange });

    expect(onTopLevelSwipeEnabledChange).toHaveBeenCalledWith(true);

    view.unmount();

    expect(onTopLevelSwipeEnabledChange).toHaveBeenLastCalledWith(true);
  });

  it('has no catalog search button in the scanner header (Search is a tab)', () => {
    renderScannerScreen();

    expect(screen.queryByTestId('scanner-search-button')).toBeNull();
  });

  it('renders an empty recent scans tray with no placeholder rows', () => {
    renderScannerScreen();

    expect(screen.getByTestId('scanner-tray')).toBeTruthy();
    expect(screen.getByTestId('scanner-tray-header')).toBeTruthy();
    expect(screen.getByTestId('scanner-tray-handle')).toBeTruthy();
    expect(screen.getByTestId('scanner-tray-header').props.hitSlop).toEqual({
      bottom: 10,
      left: 12,
      right: 12,
      top: 12,
    });
    expect(screen.getByTestId('scanner-tray-body')).toBeTruthy();
    expect(screen.getByTestId('scanner-tray-empty-fill')).toBeTruthy();
    expect(screen.getByTestId('scanner-recent-title')).toBeTruthy();
    expect(screen.getByTestId('scanner-value-pill-text')).toBeTruthy();
    expect(screen.queryByText('CLEAR')).toBeNull();
    expect(screen.queryByTestId('scanner-matches-button')).toBeNull();
    expect(screen.queryByTestId('scanner-tray-viewport')).toBeNull();
    expect(screen.queryByTestId('scanner-tray-toggle')).toBeNull();
    expect(screen.queryByTestId('scanner-tray-row-pending')).toBeNull();
    expect(screen.queryByTestId('scanner-tray-row-review')).toBeNull();
    expect(screen.queryByTestId('scanner-tray-row-expand')).toBeNull();
    expect(StyleSheet.flatten(screen.getByTestId('scanner-tray-body').props.style)).toMatchObject({
      minHeight: rawScannerTrayEmptyPeekHeight,
    });
    expect(StyleSheet.flatten(screen.getByTestId('scanner-tray-empty-fill').props.style)).toMatchObject({
      minHeight: rawScannerTrayEmptyPeekHeight,
    });
    expect(StyleSheet.flatten(screen.getByTestId('scanner-recent-title').props.style)).toMatchObject({
      // Figma 6150:6731: SemiBold 12 white on the gray900 chip.
      fontSize: textStyles.captionStrong.fontSize,
      lineHeight: textStyles.captionStrong.lineHeight,
    });
    expect(StyleSheet.flatten(screen.getByTestId('scanner-value-pill-text').props.style)).toMatchObject({
      fontSize: textStyles.captionStrong.fontSize,
      lineHeight: textStyles.captionStrong.lineHeight,
    });
    expect(screen.queryByTestId('scanner-smoke-fixture-trigger')).toBeNull();
  });

  it('keeps reticle geometry stable after the first scan', async () => {
    renderScannerScreen();

    const initialReticleStyle = StyleSheet.flatten(screen.getByTestId('scanner-reticle').props.style);
    const initialPreviewStyle = StyleSheet.flatten(screen.getByTestId('scanner-preview').props.style);

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    expect(StyleSheet.flatten(screen.getByTestId('scanner-reticle').props.style)).toMatchObject({
      height: initialReticleStyle.height,
      left: initialReticleStyle.left,
      top: initialReticleStyle.top,
      width: initialReticleStyle.width,
    });
    expect(StyleSheet.flatten(screen.getByTestId('scanner-preview').props.style)).toMatchObject({
      height: initialPreviewStyle.height,
      left: initialPreviewStyle.left,
      top: initialPreviewStyle.top,
      width: initialPreviewStyle.width,
    });
  });

  it('captures a scan photo when the preview is tapped', async () => {
    renderScannerScreen();

    expect(screen.getByTestId('scanner-prompt')).toHaveTextContent('TAP TO SCAN');

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    expect(screen.getByText('Oshawott')).toBeTruthy();
    expect(screen.queryByText('Potential match')).toBeNull();
    expect(screen.getByTestId(trayTestId('image', 0))).toBeTruthy();
    expect(screen.getByTestId(trayTestId('image', 0)).props.source).toEqual({
      uri: 'https://images.pokemontcg.io/mcdonalds25/21.png',
    });
    expect(screen.getByText("#21/25 · McDonald's Collection 2021")).toBeTruthy();
    expect(screen.queryByTestId('scanner-matches-button')).toBeNull();
    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.56');
    expect(screen.getByTestId(trayTestId('swipe', 0, '-delete-button'), {
      includeHiddenElements: true,
    })).toBeTruthy();
    expect(screen.getByTestId(trayTestId('swipe', 0, '-delete-button'), {
      includeHiddenElements: true,
    }).props.accessibilityState).toMatchObject({
      disabled: true,
    });

    // The tray shell renders; its expand/collapse swipe is now a
    // gesture-handler GestureDetector (no inspectable JS responder props).
    expect(screen.getByTestId('scanner-tray')).toBeTruthy();
  });

  it('shows a dash instead of $0.00 when a matched card has no market price', async () => {
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-poncho-pikachu',
        candidates: [{
          id: 'xy-promo-poncho-pikachu',
          cardId: 'xy-promo-poncho-pikachu',
          name: 'Poncho Pikachu',
          cardNumber: '#202/XY-P',
          setName: 'XY Promo',
          imageUrl: 'https://images.pokemontcg.io/xyp/202.png',
          marketPrice: null,
          currencyCode: 'USD',
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    expect(screen.getByText('Poncho Pikachu')).toBeTruthy();
    // No raw sales means no headline price: render an em-dash, never "$0.00".
    expect(screen.getByTestId(trayTestId('price', 0))).toHaveTextContent('—');
    expect(screen.queryByText('$0.00')).toBeNull();
  });

  it('locks the POKÉMON EN picker while the tray is open, and unlocks it when it closes', async () => {
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-lock',
        candidates: [{
          id: 'xy-promo-poncho-pikachu', cardId: 'xy-promo-poncho-pikachu', name: 'Poncho Pikachu',
          cardNumber: '#202/XY-P', setName: 'XY Promo', imageUrl: 'https://images.pokemontcg.io/xyp/202.png',
          marketPrice: 10, currencyCode: 'USD',
        }],
      }),
    });
    renderScannerScreen({ spotlightRepository });
    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => expect(trayRow(0)).toBeTruthy());

    const wrap = () => screen.getByTestId('scanner-target-pill-wrap', { includeHiddenElements: true });
    expect(wrap().props.pointerEvents).toBe('auto');
    fireEvent.press(screen.getByTestId('scanner-tray-header'));
    await waitFor(() => expect(wrap().props.pointerEvents).toBe('none'));
    fireEvent.press(screen.getByTestId('scanner-tray-header'));
    await waitFor(() => expect(wrap().props.pointerEvents).toBe('auto'));
  });

  it('sends a normalized reticle target to scanner matching', async () => {
    const payloads: {
      height: number;
      fileUri: string | null | undefined;
      jpegBase64: string | null | undefined;
      width: number;
    }[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push({
          height: payload.height,
          fileUri: payload.fileUri,
          jpegBase64: payload.jpegBase64,
          width: payload.width,
        });

        return {
          scanID: 'scan-oshawott',
          candidates: [{
            id: 'mcdonalds25-21',
            cardId: 'mcdonalds25-21',
            name: 'Oshawott',
            cardNumber: '#21/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
            marketPrice: 0.56,
            currencyCode: 'USD',
          }],
        };
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });

    // The scan hot path passes the normalized target as a FILE URI (multipart
    // streaming) and performs no base64 read at all.
    expect(payloads[0]).toEqual({
      height: 880,
      fileUri: expect.stringContaining('file:///mock-normalized-'),
      jpegBase64: undefined,
      width: 630,
    });
  });

  it('attaches source and normalized images to the raw match payload so the backend can persist scan artifacts', async () => {
    const payloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);

        return {
          scanID: 'scan-raw-artifacts',
          candidates: [{
            id: 'mcdonalds25-21',
            cardId: 'mcdonalds25-21',
            name: 'Oshawott',
            cardNumber: '#21/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
            marketPrice: 0.56,
            currencyCode: 'USD',
          }],
        };
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });

    expect(payloads[0]).toMatchObject({
      mode: 'raw',
      cardLanguage: 'english',
      captureSource: 'camera',
      cameraZoomFactor: 1.5, // the scanner opens at 1.5x
      sourceImage: {
        fileUri: 'file:///mock-scan.jpg',
      },
    });
    expect(payloads[0].sourceImage.jpegBase64).toBeUndefined();
    expect(payloads[0].sourceImage.width).toBeGreaterThan(0);
    expect(payloads[0].sourceImage.height).toBeGreaterThan(0);
    expect(payloads[0].normalizedImage).toEqual(expect.objectContaining({
      fileUri: payloads[0].fileUri,
      width: payloads[0].width,
      height: payloads[0].height,
    }));
    expect(payloads[0].normalizedImage.jpegBase64).toBeUndefined();
    expect(typeof payloads[0].submittedAt).toBe('string');
    expect(payloads[0].slabAnalysis).toBeUndefined();

    // The JSON+base64 fallback reads lazily through the payload's reader —
    // it must resolve real bytes for both the source photo and the normalized
    // target without having been called during the default (multipart) flow.
    expect(typeof payloads[0].readFileAsBase64).toBe('function');
    await expect(payloads[0].readFileAsBase64('file:///mock-scan.jpg'))
      .resolves.toBe('bW9jay1zY2FuLWJhc2U2NA==');
  });

  it('threads the selected Pokémon JP card type into the match payload language', async () => {
    const payloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);
        return { scanID: 'scan-jp', candidates: [] };
      },
    });

    renderScannerScreen({ spotlightRepository });

    fireEvent.press(screen.getByTestId('scanner-target-pill'));
    // Selecting a language now closes the sheet in one tap (no separate dismiss).
    fireEvent.press(screen.getByTestId('scanning-for-sheet-type-pokemon-jp'));

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });

    expect(payloads[0]).toMatchObject({
      mode: 'raw',
      cardLanguage: 'japanese',
      // Still the Pokémon index — JP is a LANGUAGE, not a different game.
      game: 'pokemon',
    });
  });

  // --- Multi-game lanes ------------------------------------------------------
  // The backend resolves a separate visual index per game from the payload's
  // `game`, so a lane that doesn't send it is silently matched against Pokémon.
  it('sends the default Pokémon lane unchanged', async () => {
    const payloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);
        return { scanID: 'scan-pokemon-default', candidates: [] };
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });

    // 'pokemon' is exactly what the backend infers from an absent field, so a
    // Pokémon EN scan resolves identically to how it did before multi-game.
    expect(payloads[0]).toMatchObject({
      mode: 'raw',
      game: 'pokemon',
      cardLanguage: 'english',
    });
  });

  it('threads the selected One Piece lane into the match payload game', async () => {
    const payloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);
        return { scanID: 'scan-onepiece', candidates: [] };
      },
    });

    renderScannerScreen({ spotlightRepository });

    fireEvent.press(screen.getByTestId('scanner-target-pill'));
    fireEvent.press(screen.getByTestId('scanning-for-sheet-type-onepiece'));

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });

    expect(payloads[0]).toMatchObject({ mode: 'raw', game: 'onepiece' });
    // One Piece has no per-language catalog, so the user never chose a
    // language and we send no language hint for the backend to filter on.
    expect(payloads[0].cardLanguage).toBeNull();
  });

  it('shows only the collection selector above the frame (Figma 7189:12203)', async () => {
    renderScannerScreen();

    expect(screen.queryByTestId('scanner-chat-pill')).toBeNull();
    expect(screen.getByTestId('scanner-target-pill')).toBeTruthy();
  });

  it('names the active game in the scan-target pill', async () => {
    renderScannerScreen();

    expect(screen.getByTestId('scanner-target-pill')).toHaveTextContent('POKÉMON EN');

    fireEvent.press(screen.getByTestId('scanner-target-pill'));
    fireEvent.press(screen.getByTestId('scanning-for-sheet-type-lorcana'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-target-pill')).toHaveTextContent('DISNEY LORCANA EN');
    });
    expect(within(screen.getByTestId('scanner-target-pill')).getByTestId('round-flag-en')).toBeTruthy();
  });

  it('explains a lane whose visual index is not built yet instead of a bare failure', async () => {
    // A game with no index makes the backend raise at scan time, which reaches
    // the client as a 500. Surface it as the lane being unavailable.
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => {
        throw new SpotlightRepositoryRequestError('Visual scan match failed', 'request_failed', 500);
      },
    });

    renderScannerScreen({ spotlightRepository });

    fireEvent.press(screen.getByTestId('scanner-target-pill'));
    fireEvent.press(screen.getByTestId('scanning-for-sheet-type-riftbound'));

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(
        screen.getByText("Riftbound scanning isn't available yet. Switch lanes and try again."),
      ).toBeTruthy();
    });
  });

  it('threads the selected camera zoom factor into the match payload', async () => {
    const payloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);
        return { scanID: 'scan-zoom', candidates: [] };
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    // Default is 1×; switch to 2× before capturing.
    fireEvent.press(screen.getByTestId('scanner-zoom-2x'));
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });

    expect(payloads[0]).toMatchObject({ cameraZoomFactor: 2 });
  });

  it('shows the scanner smoke fixture trigger when staging smoke is enabled', () => {
    if (!mockedConstants.expoConfig) {
      mockedConstants.expoConfig = { extra: {}, name: 'Spotlight', slug: 'spotlight' };
    }
    mockedConstants.expoConfig.extra = {
      ...mockedConstants.expoConfig.extra,
      spotlightAppEnv: 'staging',
      spotlightScannerSmokeEnabled: '1',
    };

    renderScannerScreen();
    expect(screen.getByTestId('scanner-smoke-fixture-trigger')).toBeTruthy();
  });

  it('runs a fixture-backed smoke scan through the real match flow', async () => {
    const payloads: import('@spotlight/api-client').ScannerCapturePayload[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);

        return {
          scanID: 'scan-smoke-fixture',
          candidates: [{
            id: 'base1-14',
            cardId: 'base1-14',
            name: 'Dark Weezing',
            cardNumber: '#14/82',
            setName: 'Team Rocket',
            imageUrl: 'https://cdn.spotlight.test/dark-weezing.png',
            marketPrice: 1.23,
            currencyCode: 'USD',
          }],
        };
      },
    });

    if (!mockedConstants.expoConfig) {
      mockedConstants.expoConfig = { extra: {}, name: 'Spotlight', slug: 'spotlight' };
    }
    mockedConstants.expoConfig.extra = {
      ...mockedConstants.expoConfig.extra,
      spotlightAppEnv: 'staging',
      spotlightScannerSmokeEnabled: '1',
    };

    renderScannerScreen({ spotlightRepository });

    fireEvent.press(screen.getByTestId('scanner-smoke-fixture-trigger'));

    await waitFor(() => {
      expect(screen.getByText('Dark Weezing')).toBeTruthy();
    });

    expect(mockLoadRawScannerSmokeFixture).toHaveBeenCalledTimes(1);
    // The fixture carries both transports: fileUri for the default multipart
    // lane and inline base64 so the JSON fallback stays read-free.
    // …and the ACTIVE LANE's game, so the fixture smoke-tests the lane the user
    // is actually in rather than always Pokémon. It still sends no
    // `cardLanguage`, so the fixture keeps matching without a language filter.
    expect(payloads).toEqual([{
      height: 880,
      fileUri: 'file:///scanner-smoke-fixture.jpg',
      game: 'pokemon',
      jpegBase64: 'c21va2UtZml4dHVyZS1iYXNlNjQ=',
      mode: 'raw',
      width: 630,
    }]);

    fireEvent.press(screen.getByTestId(trayTestId('open-card', 0)));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/cards/[cardId]',
        params: {
          cardId: 'base1-14',
          fromScan: '1',
          previewId: expect.any(String),
          scanReviewId: expect.any(String),
        },
      });
    });

    const pushedRoute = mockPush.mock.calls.at(-1)?.[0] as { params?: { scanReviewId?: string } };
    const scanReviewSession = getScanCandidateReviewSession(pushedRoute.params?.scanReviewId);
    expect(scanReviewSession?.normalizedImageUri).toBe('file:///scanner-smoke-fixture.jpg');
    expect(scanReviewSession?.sourceImageCrop).toEqual({
      height: 880,
      width: 630,
      x: 0,
      y: 0,
    });
  });

  it('surfaces a clear error when the scanner smoke fixture cannot load', async () => {
    mockLoadRawScannerSmokeFixture.mockRejectedValueOnce(new Error('fixture_missing'));
    if (!mockedConstants.expoConfig) {
      mockedConstants.expoConfig = { extra: {}, name: 'Spotlight', slug: 'spotlight' };
    }
    mockedConstants.expoConfig.extra = {
      ...mockedConstants.expoConfig.extra,
      spotlightAppEnv: 'staging',
      spotlightScannerSmokeEnabled: '1',
    };

    renderScannerScreen();

    fireEvent.press(screen.getByTestId('scanner-smoke-fixture-trigger'));

    await waitFor(() => {
      expect(screen.getByText('Scanner smoke fixture could not load.')).toBeTruthy();
    });
  });

  it('keeps the hidden delete action inactive until the row is swiped open', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-delete-button'), {
      includeHiddenElements: true,
    }));

    expect(trayRow(0)).toBeTruthy();
    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.56');
  });

  it('disables top-level scanner swipe while a tray action rail is open and restores it when closed', async () => {
    const handleTopLevelSwipeEnabledChange = jest.fn();
    renderScannerScreen(undefined, {
      onTopLevelSwipeEnabledChange: handleTopLevelSwipeEnabledChange,
    });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-reveal-actions'), {
      includeHiddenElements: true,
    }));

    await waitFor(() => {
      expect(handleTopLevelSwipeEnabledChange).toHaveBeenCalledWith(false);
    });

    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-collapse-delete'), {
      includeHiddenElements: true,
    }));

    await waitFor(() => {
      expect(handleTopLevelSwipeEnabledChange).toHaveBeenCalledWith(true);
    });
  });

  it('allows a single scan tray to expand and keeps it expanded when deleting down to one scan', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    expect(screen.getByTestId('scanner-tray-header')).toBeTruthy();
    expect(screen.getByTestId('scanner-tray-handle')).toBeTruthy();
    fireEvent.press(screen.getByTestId('scanner-tray-header'));

    let expandedViewportHeight = 0;
    await waitFor(() => {
      expandedViewportHeight = StyleSheet.flatten(screen.getByTestId('scanner-tray-viewport').props.style)?.height ?? 0;
      expect(expandedViewportHeight).toBeGreaterThanOrEqual(88);
    });

    fireEvent.press(screen.getByTestId('scanner-tray-header'));

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('scanner-tray-header'));

    await waitFor(() => {
      expect(trayRow(1)).toBeTruthy();
    });

    expandedViewportHeight = StyleSheet.flatten(screen.getByTestId('scanner-tray-viewport').props.style)?.height ?? 0;
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-reveal-actions'), {
      includeHiddenElements: true,
    }));

    await waitFor(() => {
      expect(screen.getByTestId(trayTestId('swipe', 0, '-delete-button'), {
        includeHiddenElements: true,
      }).props.accessibilityState).toMatchObject({
        disabled: false,
      });
    });

    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-delete-button'), {
      includeHiddenElements: true,
    }));

    await waitFor(() => {
      expect(queryTrayRow(1)).not.toBeOnTheScreen();
    });

    expect(trayRow(0)).toBeTruthy();
    expect(screen.getByTestId('scanner-tray-header')).toBeTruthy();
    // Tray viewport fits content (captureRowHeight) when only one row remains.
    expect(StyleSheet.flatten(screen.getByTestId('scanner-tray-viewport').props.style)?.height).toBeGreaterThanOrEqual(102);
    // Verify the tray is still in the expanded state (not collapsed back).
    expect(screen.getByTestId('scanner-tray-header').props.accessibilityLabel).toBe('Collapse recent scans');
    // Avoid an unused-variable lint by referencing the saved expanded height.
    expect(expandedViewportHeight).toBeGreaterThanOrEqual(102);
  });

  it('shows the CLEAR ALL control only when the tray is expanded', async () => {
    renderScannerScreen();

    // Empty tray: no CLEAR ALL.
    expect(screen.queryByTestId('scanner-tray-clear-all')).toBeNull();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    // Collapsed with a scan: the LIST's CLEAR ALL is still expanded-only. The
    // SCAN pill's ✕ is the always-reachable one.
    expect(screen.queryByTestId('scanner-tray-clear-all')).toBeNull();
    expect(screen.getByTestId('scanner-tray-clear-all-header')).toBeTruthy();

    fireEvent.press(screen.getByTestId('scanner-tray-header'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-tray-clear-all')).toBeTruthy();
    });
    expect(screen.getByText('CLEAR ALL')).toBeTruthy();
  });

  // Vending at a show: a stack gets a percentage off for the customer in front
  // of you, and the deal ends with one tap so the next customer's total starts
  // at zero. Neither touches what a card is worth.
  it('discounts the tray TOTAL for a deal and clears it with the scans', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    const fullTotal = screen.getByTestId('scanner-value-pill-text').props.children;
    expect(screen.queryByTestId('scanner-tray-discount-tag')).toBeNull();

    fireEvent.press(screen.getByTestId('scanner-tray-discount-trigger'));
    fireEvent.press(await screen.findByTestId('discount-menu-20'));

    await waitFor(() => {
      // Worded as a share of market, the way a show floor talks.
      expect(screen.getByTestId('scanner-tray-discount-tag').props.children).toBe('80%');
    });
    expect(screen.getByTestId('scanner-value-pill-text').props.children).not.toBe(fullTotal);

    // Clearing the deal clears its discount: the next customer starts clean.
    fireEvent.press(screen.getByTestId('scanner-tray-clear-all-header'));
    // The SAME confirm the ADD ALL menu's Clear row opens.
    expect((await screen.findByTestId('scan-bulk-confirm-sheet-title')).props.children)
      .toContain('CLEAR');
    fireEvent.press(screen.getByTestId('scan-bulk-confirm-sheet-confirm'));

    await waitFor(() => {
      expect(queryTrayRow(0)).not.toBeOnTheScreen();
    });
    expect(screen.queryByTestId('scanner-tray-discount-tag')).toBeNull();
  });

  // The preset rows do not cover every handshake, so a typed share of market
  // has to land the same way: 80 on a $100 stack means the customer pays $80.
  it('takes a typed share of market for the deal total', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('scanner-tray-discount-trigger'));
    fireEvent.press(await screen.findByTestId('discount-menu-custom'));

    const input = await screen.findByTestId('custom-discount-sheet-input');
    fireEvent.changeText(input, '72');
    fireEvent.press(screen.getByTestId('custom-discount-sheet-apply'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-tray-discount-tag').props.children).toBe('72%');
    });
  });

  it('shows the rate on its own, without naming the tray total', async () => {
    /*
      A help line read "What the customer pays, as a share of $90.53", which
      restated the field and pinned the number to one tray total. It is a RATE
      — it applies to whatever is in the tray (user, 2026-09-11). The empty
      field's placeholder also has to read as a placeholder: the default grey
      was dark enough that "80" looked already typed.
    */
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('scanner-tray-discount-trigger'));
    fireEvent.press(await screen.findByTestId('discount-menu-custom'));

    expect(await screen.findByText('PERCENT OF MARKET')).toBeTruthy();
    expect(screen.queryByText(/What the customer pays/)).toBeNull();
    expect(screen.queryByText(/share of \$/)).toBeNull();

    const input = screen.getByTestId('custom-discount-sheet-input');
    expect(input.props.placeholder).toBe('80');
    // Lighter than the body text it sits in, or it reads as a value.
    expect(input.props.placeholderTextColor).toBe('#BEBEBE');
  });

  // Vendor buy/sell pricing was deleted (owner, 2026-12-01).
  it('the TOTAL menu has no MY BUY / MY SELL PRICE rows', async () => {
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-vendor',
        candidates: [{
          id: 'vendor-candidate',
          cardId: 'sv3pt5-6',
          name: 'Charizard ex',
          cardNumber: '006/165',
          setName: '151',
          imageUrl: 'https://cdn.spotlight.test/charizard.png',
          marketPrice: 60,
          currencyCode: 'USD',
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'sv3pt5-6',
        currencyCode: 'USD',
        variants: [{
          variant: 'Holofoil',
          variantKey: 'holofoil',
          conditions: [{ code: 'NM', label: 'Near Mint', market: 60, low: null, mid: null, high: null }],
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });
    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Charizard ex')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId(trayTestId('offer', 0))).toBeNull();

    fireEvent.press(screen.getByTestId('scanner-tray-discount-trigger'));
    expect(await screen.findByTestId('discount-menu-custom')).toBeTruthy();
    expect(screen.queryByTestId('discount-menu-vendor-buy')).toBeNull();
    expect(screen.queryByTestId('discount-menu-vendor-sell')).toBeNull();
    expect(screen.queryByText('MY BUY PRICE')).toBeNull();
    expect(screen.queryByText('MY SELL PRICE')).toBeNull();
  });

  it('writes the printing the row shows when a scan is added', async () => {
    const addPayloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      createInventoryEntry: async (payload: any) => {
        addPayloads.push(payload);
        return {
          deckEntryID: 'entry-1',
          cardID: payload.cardID,
          variantName: payload.variantName ?? null,
          condition: payload.condition,
          confirmationID: 'confirmation-1',
          sourceScanID: payload.sourceScanID,
          addedAt: payload.addedAt,
        };
      },
      matchScannerCapture: async () => ({
        scanID: 'scan-maui',
        candidates: [{
          id: 'maui-candidate',
          cardId: 'lorcana~FBL-106',
          name: 'Maui',
          cardNumber: '106/204',
          setName: 'Fabled',
          imageUrl: 'https://cdn.spotlight.test/maui.png',
          marketPrice: 12,
          currencyCode: 'USD',
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'lorcana~FBL-106',
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Normal',
            variantKey: 'normal',
            conditions: [{ code: 'NM', label: 'Near Mint', market: 12, low: null, mid: null, high: null }],
          },
          {
            variant: 'Cold Foil',
            variantKey: 'coldFoil',
            conditions: [{ code: 'NM', label: 'Near Mint', market: 40, low: null, mid: null, high: null }],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Maui')).toBeTruthy();

    // Untouched row: the write carries the row's default printing (the
    // matrix's first) once the matrix has landed.
    await act(async () => {
      await Promise.resolve();
    });
    // ADD files straight into the collection — no menu in between.
    fireEvent.press(screen.getByTestId(trayTestId('add', 0)));
    expect(screen.queryByTestId('scanner-row-add-menu')).toBeNull();

    await waitFor(() => {
      expect(addPayloads).toHaveLength(1);
    });
    expect(addPayloads[0].variantName).toBe('Normal');
    expect(addPayloads[0].condition).toBe('near_mint');
    expect(addPayloads[0].slabContext).toBeNull();
  });

  const froakieAddAllRepository = (
    favoritePayloads: { cardId: string; isFavorite: boolean }[],
  ) => createTestSpotlightRepository({
    setCardFavorite: async (cardId: string, isFavorite?: boolean | null) => {
      const next = isFavorite ?? true;
      favoritePayloads.push({ cardId, isFavorite: next });
      return {
        cardId,
        favoritedAt: next ? '2026-05-15T00:00:00.000Z' : null,
        isFavorite: next,
      };
    },
    matchScannerCapture: async () => ({
      scanID: 'scan-froakie',
      candidates: [{
        id: 'froakie-candidate',
        cardId: 'mcdonalds25-22',
        name: 'Froakie',
        cardNumber: '#22/25',
        setName: "McDonald's Collection 2021",
        imageUrl: 'https://cdn.spotlight.test/froakie.png',
        marketPrice: 55,
        currencyCode: 'USD',
      }],
    }),
  });

  it('shows ADD ALL whenever scans exist — collapsed tray included', async () => {
    renderScannerScreen();

    // No scans: no ADD ALL.
    expect(screen.queryByTestId('scanner-tray-add-all')).toBeNull();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    // Collapsed with a scan: ADD ALL is available without swiping the tray up.
    expect(screen.getByTestId('scanner-tray-add-all')).toBeTruthy();

    fireEvent.press(screen.getByTestId('scanner-tray-header'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-tray-add-all')).toBeTruthy();
    });
  });

  it('ADD ALL offers Collection and Clear only — no Watchlist', async () => {
    renderScannerScreen({ spotlightRepository: froakieAddAllRepository([]) });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('scanner-tray-header'));
    fireEvent.press(await screen.findByTestId('scanner-tray-add-all'));
    expect(await screen.findByTestId('add-all-menu-collection')).toBeTruthy();
    expect(screen.getByTestId('add-all-menu-remove')).toBeTruthy();
    expect(screen.queryByTestId('add-all-menu-wishlist')).toBeNull();

    fireEvent.press(screen.getByTestId('add-all-menu-collection'));
    // The confirm opens once the menu's exit animation finishes.
    expect((await screen.findByTestId('scan-bulk-confirm-sheet-title', {}, { timeout: 2500 })).props.children)
      .toBe('ADD 1 ITEM TO COLLECTIONS?');
  });

  it('ADD ALL to Collection sends ONE bulk request, not one per scan', async () => {
    /*
      This looped `createInventoryEntry` sequentially, so 45 scans were 45 round
      trips — the cards trickled into the Collection one at a time with the
      balance recomputing between each (user, 2026-09-11). The wire time was the
      smaller half: every write bumps the portfolio's data-version token, so the
      add invalidated every cached dashboard once per card and the refresh at the
      end landed on a completely cold backend.

      Asserted on the CALL SHAPE rather than on timing, which is the only part a
      test can hold onto.
    */
    const bulkCalls: unknown[][] = [];
    const singleCalls: unknown[] = [];
    const repository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 55,
          currencyCode: 'USD',
        }],
      }),
      createInventoryEntry: async (payload: any) => {
        singleCalls.push(payload);
        return {
          deckEntryID: 'single-entry',
          cardID: 'mcdonalds25-22',
          confirmationID: null,
          sourceScanID: null,
          addedAt: '2026-09-11T00:00:00.000Z',
        };
      },
      createInventoryEntriesBulk: async (entries: any[]) => {
        bulkCalls.push(entries);
        return {
          results: entries.map((_entry, index) => ({
            index,
            deckEntryID: `bulk-entry-${index}`,
            addedAt: '2026-09-11T00:00:00.000Z',
          })),
          createdCount: entries.length,
          failedCount: 0,
        };
      },
    });

    renderScannerScreen({ spotlightRepository: repository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('scanner-tray-header'));
    fireEvent.press(await screen.findByTestId('scanner-tray-add-all'));
    fireEvent.press(await screen.findByTestId('add-all-menu-collection'));
    fireEvent.press(await screen.findByTestId('scan-bulk-confirm-sheet-confirm'));

    await waitFor(() => {
      expect(bulkCalls).toHaveLength(1);
    });
    expect(bulkCalls[0]).toHaveLength(1);
    // The loop this replaced would have gone through here instead.
    expect(singleCalls).toHaveLength(0);
  });

  it('cancels ADD ALL without adding or clearing the tray', async () => {
    const favoritePayloads: { cardId: string; isFavorite: boolean }[] = [];
    renderScannerScreen({ spotlightRepository: froakieAddAllRepository(favoritePayloads) });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    fireEvent.press(screen.getByTestId('scanner-tray-header'));
    fireEvent.press(await screen.findByTestId('scanner-tray-add-all'));
    fireEvent.press(await screen.findByTestId('add-all-menu-collection'));
    fireEvent.press(await screen.findByTestId('scan-bulk-confirm-sheet-cancel'));

    // The sheet unmounts from the completion callback of its 200ms JS-driven
    // close animation, so "gone" is gated on real elapsed time, not a state
    // flush. waitFor's 1s default is enough when this file runs alone but not
    // when the whole suite runs in parallel workers — same 2500 used elsewhere
    // in this file for animation-gated waits.
    await waitFor(
      () => {
        expect(screen.queryByTestId('scan-bulk-confirm-sheet')).not.toBeOnTheScreen();
      },
      { timeout: 2500 },
    );
    expect(favoritePayloads).toHaveLength(0);
    expect(screen.getByTestId('scanner-recent-title').props.children).toBe('SCAN: 1');
  });

  it('shows the pending tray row immediately before scanner matches resolve', async () => {
    let resolveMatch: ((value: any) => void) | undefined;
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => {
        return new Promise((resolve) => {
          resolveMatch = resolve;
        });
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(trayRow(0)).toBeTruthy();
    expect(screen.getByText('FINDING MATCH')).toBeTruthy();
    expect(screen.queryByText(/QUEUED FOR SCAN REVIEW/i)).toBeNull();
    expect(screen.queryByText(/USUALLY TAKES/i)).toBeNull();

    await waitFor(() => {
      expect(resolveMatch).toBeTruthy();
    });

    const resolvePendingMatch = resolveMatch;
    if (!resolvePendingMatch) {
      throw new Error('Scanner match promise did not initialize.');
    }

    resolvePendingMatch({
      scanID: 'scan-oshawott',
      candidates: [{
        id: 'mcdonalds25-21',
        cardId: 'mcdonalds25-21',
        name: 'Oshawott',
        cardNumber: '#21/25',
        setName: "McDonald's Collection 2021",
        imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
        marketPrice: 0.56,
        currencyCode: 'USD',
      }],
    });

    expect(await screen.findByText('Oshawott')).toBeTruthy();
  });

  it('allows another scan while earlier scans are still processing', async () => {
    const pendingResolvers: ((value: any) => void)[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => {
        return new Promise((resolve) => {
          pendingResolvers.push(resolve);
        });
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(trayRow(0)).toBeTruthy();
    expect(screen.getByText('FINDING MATCH')).toBeTruthy();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(screen.getByTestId('scanner-tray-header')).toBeTruthy();
    await waitFor(() => {
      expect(pendingResolvers).toHaveLength(2);
    });

    fireEvent.press(screen.getByTestId('scanner-tray-header'));

    await waitFor(() => {
      expect(trayRow(1)).toBeTruthy();
    });

    pendingResolvers[0]?.({
      scanID: 'scan-one',
      candidates: [{
        id: 'mcdonalds25-21',
        cardId: 'mcdonalds25-21',
        name: 'Oshawott',
        cardNumber: '#21/25',
        setName: "McDonald's Collection 2021",
        imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
        marketPrice: 0.56,
        currencyCode: 'USD',
      }],
    });
    pendingResolvers[1]?.({
      scanID: 'scan-two',
      candidates: [{
        id: 'mcdonalds25-16',
        cardId: 'mcdonalds25-16',
        name: 'Scorbunny',
        cardNumber: '#16/25',
        setName: "McDonald's Collection 2021",
        imageUrl: 'https://images.pokemontcg.io/mcdonalds25/16.png',
        marketPrice: 0.38,
        currencyCode: 'USD',
      }],
    });

    expect(await screen.findByText('Scorbunny')).toBeTruthy();
  });

  it('swaps the active candidate when one is picked in the change card picker', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Oshawott')).toBeTruthy();
    expect(screen.queryByText('Potential match')).toBeNull();

    fireEvent.press(screen.getByTestId(trayTestId('change', 0)));

    fireEvent.press(await screen.findByTestId('change-card-picker-row-1'));

    await waitFor(() => {
      // The redesigned card-detail screen renders the name in both the header
      // and the identity block, so the swapped candidate can appear more than once.
      expect(screen.getAllByText('Scorbunny').length).toBeGreaterThan(0);
    });

    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.38');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('shows the match percentage on the top match only, and prices the tray on a picked printing', async () => {
    const repository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-oshawott',
        candidates: [
          {
            id: 'mcdonalds25-21',
            cardId: 'mcdonalds25-21',
            name: 'Oshawott',
            cardNumber: '#21/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
            marketPrice: 0.56,
            currencyCode: 'USD',
            matchScore: 0.91,
          },
          {
            id: 'mcdonalds25-16',
            cardId: 'mcdonalds25-16',
            name: 'Scorbunny',
            cardNumber: '#16/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/16.png',
            marketPrice: 0.38,
            currencyCode: 'USD',
            matchScore: 0.44,
          },
        ],
      }),
      getRawPricingMatrix: async (cardId: string) => ({
        cardID: cardId,
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Normal',
            variantKey: 'normal',
            conditions: [
              { code: 'NM', label: 'Near Mint', low: null, mid: null, market: 0.56, high: null },
            ],
          },
          {
            variant: 'Reverse Holofoil',
            variantKey: 'reverseholofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', low: null, mid: null, market: 4.2, high: null },
            ],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository: repository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Oshawott')).toBeTruthy();
    fireEvent.press(screen.getByTestId(trayTestId('change', 0)));

    // The sheet reads CHANGE, not SWITCH (the tray's own CHANGE chip is still mounted behind it).
    expect((await screen.findAllByText('CHANGE')).length).toBeGreaterThan(0);
    expect(screen.queryByText('SWITCH')).toBeNull();

    // Exactly one percentage on screen: the hero. The 44% candidate row below
    // it carries no badge of its own.
    expect(screen.getAllByText(/% MATCH$/)).toHaveLength(1);
    expect(screen.getByText('91% MATCH')).toBeTruthy();
    expect(screen.queryByText('44% MATCH')).toBeNull();

    // Printing chips hang off the selected row only.
    expect(await screen.findByTestId('change-card-picker-variants-0')).toBeTruthy();
    expect(screen.queryByTestId('change-card-picker-variants-1')).toBeNull();

    fireEvent.press(screen.getByTestId('change-card-picker-variant-reverseholofoil'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $4.20');
    });
  });

  it('drops a picked printing when the matched card itself is changed', async () => {
    const repository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-oshawott',
        candidates: [
          {
            id: 'mcdonalds25-21',
            cardId: 'mcdonalds25-21',
            name: 'Oshawott',
            cardNumber: '#21/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
            marketPrice: 0.56,
            currencyCode: 'USD',
          },
          {
            id: 'mcdonalds25-16',
            cardId: 'mcdonalds25-16',
            name: 'Scorbunny',
            cardNumber: '#16/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/16.png',
            marketPrice: 0.38,
            currencyCode: 'USD',
          },
        ],
      }),
      getRawPricingMatrix: async (cardId: string) => ({
        cardID: cardId,
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Normal',
            variantKey: 'normal',
            conditions: [
              { code: 'NM', label: 'Near Mint', low: null, mid: null, market: 0.56, high: null },
            ],
          },
          {
            variant: 'Reverse Holofoil',
            variantKey: 'reverseholofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', low: null, mid: null, market: 4.2, high: null },
            ],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository: repository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Oshawott')).toBeTruthy();
    fireEvent.press(screen.getByTestId(trayTestId('change', 0)));

    fireEvent.press(await screen.findByTestId('change-card-picker-variant-reverseholofoil'));
    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $4.20');
    });

    // Swapping the matched card must not carry the old card's printing price.
    fireEvent.press(screen.getByTestId('change-card-picker-row-1'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.38');
    });
  });

  it('opens card detail when the recent scan text area is tapped', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Oshawott')).toBeTruthy();

    fireEvent.press(screen.getByTestId(trayTestId('open-card', 0)));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/cards/[cardId]',
        params: {
          cardId: 'mcdonalds25-21',
          fromScan: '1',
          previewId: expect.any(String),
          scanReviewId: expect.any(String),
        },
      });
    });

    const pushedRoute = mockPush.mock.calls[0]?.[0] as {
      params?: { scanReviewId?: string };
    };
    const scanReviewSession = getScanCandidateReviewSession(pushedRoute.params?.scanReviewId);
    expect(scanReviewSession?.normalizedImageUri).toEqual(expect.stringContaining('file:///mock-normalized-'));
    expect(scanReviewSession?.normalizedImageDimensions).toEqual({
      height: 880,
      width: 630,
    });
    expect(scanReviewSession?.sourceImageCrop).not.toBeNull();
    expect(scanReviewSession?.sourceImageCrop?.width).toBeGreaterThan(0);
    expect(scanReviewSession?.sourceImageCrop?.height).toBeGreaterThan(0);
    expect(scanReviewSession?.sourceImageDimensions).toBeTruthy();
    expect(scanReviewSession?.sourceImageDimensions?.height).toBeGreaterThan(
      scanReviewSession?.sourceImageDimensions?.width ?? 0,
    );
  });

  it('keeps the tray collapsed to the newest scan until expanded, then opens a calm half-screen viewport', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    for (let index = 0; index < 2; index += 1) {
      fireEvent.press(screen.getByTestId('scanner-preview'));
      // Let the mocked camera request settle before the next capture.
      // The newest row remains row 0 even after multiple captures.
      await waitFor(() => {
        expect(trayRow(0)).toBeTruthy();
      });
      await waitForScannerReady();
    }

    expect(screen.getByTestId('scanner-tray-header')).toBeTruthy();
    // Collapsed shows EXACTLY one card (the newest, row 0): every row stays
    // mounted (so toggling never churns the row set), but the viewport is
    // clipped to a single full row so only row 0 is visible.
    expect(trayRow(0)).toBeTruthy();
    const collapsedViewportHeight =
      StyleSheet.flatten(screen.getByTestId('scanner-tray-viewport').props.style)?.height ?? 0;
    expect(collapsedViewportHeight).toBe(102); // exactly one full row, no peek

    fireEvent.press(screen.getByTestId('scanner-tray-header'));
    // Toggling springs the tray height via a Reanimated shared value (NOT a
    // classic LayoutAnimation, which crashed when run over the Reanimated tray
    // rows). The classic LayoutAnimation path must no longer fire.
    expect(mockConfigureNext).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByTestId('scanner-tray-scroll')).toBeTruthy();
      expect(screen.getByTestId('scanner-tray-viewport')).toBeTruthy();
      expect(trayRow(1)).toBeTruthy();
    });

    const viewportHeight = StyleSheet.flatten(screen.getByTestId('scanner-tray-viewport').props.style)?.height ?? 0;
    expect(viewportHeight).toBeGreaterThanOrEqual(184);
    expect(viewportHeight).toBeLessThanOrEqual(428);

    // While expanded, scanner-preview is intentionally not rendered so taps on
    // the camera surface fall through to scanner-tray-collapse-backdrop (which
    // collapses the tray). Verify that contract.
    expect(screen.queryByTestId('scanner-preview')).toBeNull();
    expect(screen.getByTestId('scanner-tray-collapse-backdrop')).toBeTruthy();
  });

  it('keeps the scan-target pill in the top bar and hides only the zoom dock when the tray expands', async () => {
    renderScannerScreen();

    // The pill alone spans the top bar (Figma Scan-1 6642:5222, minus the
    // AI + search bubbles); the zoom dock has the bottom controls row to itself.
    expect(screen.getByTestId('scanner-target-pill')).toBeTruthy();
    expect(screen.getByTestId('scanner-zoom-control')).toBeTruthy();
    expect(screen.queryByTestId('scanner-assistant-button')).toBeNull();
    expect(screen.queryByTestId('scanner-search-button')).toBeNull();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    expect(screen.getByTestId('scanner-target-pill')).toBeTruthy();

    // The top bar stays through tray expansion (Figma 4046:20297); only the
    // bottom zoom dock leaves.
    fireEvent.press(screen.getByTestId('scanner-tray-header'));
    await waitFor(() => {
      expect(screen.getByTestId('scanner-tray-collapse-backdrop')).toBeTruthy();
    });
    expect(screen.getByTestId('scanner-target-pill')).toBeTruthy();
    expect(screen.queryByTestId('scanner-zoom-control')).toBeNull();
  });

  it('stacks the zoom factors 16 apart, the chip factor at Medium 12 and bare ones at 13 (Figma 6813:14928)', () => {
    renderScannerScreen();

    const dock = screen.getByTestId('scanner-zoom-control');
    expect(StyleSheet.flatten(dock.props.style).gap).toBe(16);
    // The column holding the dock and the layout dropdown uses the same 16.
    expect(StyleSheet.flatten(dock.parent!.props.style).gap).toBe(16);

    const labelStyle = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style) as Record<string, unknown>;
    // Opens at 1.5x: that one sits on the chip.
    expect(labelStyle('1.5×')).toMatchObject({ fontFamily: textStyles.overlineMedium.fontFamily, fontSize: 12 });
    expect(labelStyle('2×')).toMatchObject({ fontFamily: textStyles.captionMedium.fontFamily, fontSize: 13 });
    expect(labelStyle('1×')).toMatchObject({ fontFamily: textStyles.captionMedium.fontFamily, fontSize: 13 });
  });

  it('draws every chrome surface in the scrim when Liquid Glass is unavailable', async () => {
    /*
      All of this chrome renders through `GlassSurface`: real Liquid Glass on
      iOS 26, and `scannerChromeFill` everywhere else. `jest.setup` forces glass
      OFF, so this is the Android / iOS < 26 path — the one almost every device
      actually draws, and the one nobody sees while developing on an iOS 26
      simulator. Pinning it is what stops the scrim rotting silently.
    */
    renderScannerScreen();

    const fillOf = (testID: string) =>
      (
        StyleSheet.flatten(screen.getByTestId(testID).props.style as never) as Record<
          string,
          unknown
        >
      )?.backgroundColor;

    // Frost chrome with no glass to tint: the selected zoom chip falls back to
    // solid gray0; unselected factors are bare labels (Figma 4911:8850/8853).
    // The collection selector is plain text (Figma 7189:12203), no surface.
    expect(screen.queryByTestId('scanner-target-pill-surface')).toBeNull();
    // The scanner opens at 1.5x, so that chip carries the surface.
    expect(fillOf('scanner-zoom-1.5x-surface')).toBe(colors.gray0);
    expect(screen.queryByTestId('scanner-zoom-2x-surface')).toBeNull();
    // Even padding either side of "1.5×": symmetric horizontal padding, centred
    // label, proportional digits (a tabular "1" pads its own left side).
    const zoomSurface = StyleSheet.flatten(screen.getByTestId('scanner-zoom-1.5x-surface').props.style as never) as Record<string, unknown>;
    expect(zoomSurface.paddingHorizontal).toBeDefined();
    expect(zoomSurface.paddingLeft).toBeUndefined();
    expect(zoomSurface.paddingRight).toBeUndefined();
    const zoomLabel = StyleSheet.flatten(screen.getByText('1.5×').props.style) as Record<string, unknown>;
    expect(zoomLabel.textAlign).toBe('center');
    expect(zoomLabel.fontVariant).not.toContain('tabular-nums');

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });

    // Collapsed tray chips: solid gray900 on every platform (Figma 6150:6730).
    expect(fillOf('scanner-recent-title-surface')).toBe(colors.gray900);
    expect(fillOf('scanner-value-pill-surface')).toBe(colors.gray900);

    /*
      The tray backdrop is the SAME frosted dim on every platform now (Figma
      3594:25846: blur over rgba(0,0,0,0.15)). iOS 26 briefly swapped in real
      Liquid Glass here and it warped the live viewfinder behind it — glass
      stays for the small chrome, never for a large panel over moving video.
    */
    expect(screen.queryByTestId('scanner-tray-glass')).toBeNull();
  });

  it('renders no search field or bubble in the top bar', async () => {
    renderScannerScreen();

    expect(screen.queryByTestId('scanner-search-button')).toBeNull();
    expect(screen.queryByText('Search Cards')).toBeNull();
  });

  it('floats the toolbar over the camera with no dark strip behind it', async () => {
    renderScannerScreen();

    /*
      The header used to carry a full-width `rgba(0, 0, 0, 0.25)` scrim. The
      frame has the glass controls straight over the viewfinder — each carries
      its own contrast, which is the point of the material.
    */
    await waitForScannerReady();
    expect(screen.getByTestId('scanner-target-pill')).toBeTruthy();
    expect(screen.queryByTestId('scanner-top-chrome-backdrop')).toBeNull();
  });

  it('adds a scanned card into inventory from the tray', async () => {
    let inventoryEntries: any[] = [];
    const addPayloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      createInventoryEntry: async (payload) => {
        addPayloads.push(payload);
        inventoryEntries = [
          {
            id: 'entry-froakie',
            cardId: payload.cardID,
            name: 'Froakie',
            cardNumber: '#22/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://cdn.spotlight.test/froakie.png',
            marketPrice: 55,
            hasMarketPrice: true,
            currencyCode: 'USD',
            quantity: 1,
            addedAt: payload.addedAt,
            kind: 'raw',
            conditionCode: 'near_mint',
            conditionLabel: 'Near Mint',
            conditionShortLabel: 'NM',
            costBasisPerUnit: null,
            costBasisTotal: 0,
          },
        ];

        return {
          deckEntryID: 'entry-froakie',
          cardID: payload.cardID,
          variantName: null,
          condition: payload.condition,
          confirmationID: 'confirmation-froakie',
          sourceScanID: payload.sourceScanID,
          addedAt: payload.addedAt,
        };
      },
      getInventoryEntries: async () => inventoryEntries,
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 55,
          currencyCode: 'USD',
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Froakie')).toBeTruthy();

    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-reveal-actions'), {
      hidden: true,
    }));
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-collection-button')));

    await waitFor(() => {
      expect(addPayloads).toHaveLength(1);
    });
    expect(addPayloads[0]).toEqual(expect.objectContaining({
      sourceScanID: 'scan-froakie',
      selectionSource: 'top',
      selectedRank: 1,
      wasTopPrediction: true,
    }));

    // Once a card is added to the collection it should leave the recent-scans
    // tray (after a brief "ADDED" confirmation) rather than lingering.
    await waitFor(() => {
      expect(queryTrayRow(0)).not.toBeOnTheScreen();
    }, { timeout: 2500 });
  });

  it('slides a deleted row out in place while SCAN and TOTAL update at once', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });
    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    await waitFor(() => {
      expect(trayRow(1)).toBeTruthy();
    });
    expect(screen.getByTestId('scanner-recent-title').props.children).toBe('SCAN: 2');

    const deletedRowTestId = String(trayRow(0).props.testID);
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-reveal-actions'), {
      includeHiddenElements: true,
    }));
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-delete-button'), {
      includeHiddenElements: true,
    }));

    // The store (count, TOTAL) drops it immediately; the row stays drawn for
    // its exit, untouchable, then leaves.
    expect(screen.getByTestId('scanner-recent-title').props.children).toBe('SCAN: 1');
    type PointerNode = { parent: PointerNode | null; props: { pointerEvents?: string } };
    let node: PointerNode | null = screen.getByTestId(deletedRowTestId) as unknown as PointerNode;
    let blocked = false;
    while (node) {
      blocked = blocked || node.props.pointerEvents === 'none';
      node = node.parent;
    }
    expect(blocked).toBe(true);
    await waitFor(() => {
      expect(screen.queryByTestId(deletedRowTestId)).not.toBeOnTheScreen();
    });
    expect(trayRow(0)).toBeTruthy();
  });

  it('the row ADD is a plain button that adds to the collection, then slides the row out', async () => {
    const createInventoryEntry = jest.fn(async (payload: any) => ({
      deckEntryID: 'entry-froakie',
      cardID: payload.cardID,
      variantName: null,
      condition: payload.condition,
      confirmationID: null,
      sourceScanID: payload.sourceScanID,
      addedAt: payload.addedAt,
    }));
    const spotlightRepository = createTestSpotlightRepository({
      createInventoryEntry,
      getInventoryEntries: async () => [],
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 55,
          currencyCode: 'USD',
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Froakie')).toBeTruthy();

    const addPill = await findTrayElement('add', 0);
    expect(addPill).toHaveTextContent('ADD');
    expect(addPill).not.toHaveTextContent('ADD ITEM');
    fireEvent.press(addPill);

    await waitFor(() => {
      expect(createInventoryEntry).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(queryTrayRow(0)).not.toBeOnTheScreen();
    }, { timeout: 2500 });
  });

  it('does not send a synthetic capture id when scanner add has no backend scan id', async () => {
    const addPayloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      createInventoryEntry: async (payload) => {
        addPayloads.push(payload);

        return {
          deckEntryID: 'entry-froakie',
          cardID: payload.cardID,
          variantName: null,
          condition: payload.condition,
          confirmationID: null,
          sourceScanID: payload.sourceScanID,
          addedAt: payload.addedAt,
        };
      },
      getInventoryEntries: async () => [],
      matchScannerCapture: async () => ({
        scanID: null,
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 55,
          currencyCode: 'USD',
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Froakie')).toBeTruthy();
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-reveal-actions'), {
      hidden: true,
    }));
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-collection-button')));

    await waitFor(() => {
      expect(addPayloads).toHaveLength(1);
    });
    expect(addPayloads[0]?.sourceScanID).toBeNull();
  });

  // A correction is the only free training label the scanner gets: the user
  // says which card the matcher should have picked. The analytics event carries
  // rank alone, so without this the pair never reaches scan_events.
  it('reports a hand-picked candidate to the scan log as a correction', async () => {
    const feedbackPayloads: Parameters<
      ReturnType<typeof createTestSpotlightRepository>['submitScanFeedback']
    >[0][] = [];
    const repository = createTestSpotlightRepository({
      submitScanFeedback: async (payload) => {
        feedbackPayloads.push(payload);
      },
      matchScannerCapture: async () => ({
        scanID: 'scan-oshawott',
        candidates: [
          {
            id: 'mcdonalds25-21',
            cardId: 'mcdonalds25-21',
            name: 'Oshawott',
            cardNumber: '#21/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
            marketPrice: 0.56,
            currencyCode: 'USD',
          },
          {
            id: 'mcdonalds25-16',
            cardId: 'mcdonalds25-16',
            name: 'Scorbunny',
            cardNumber: '#16/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/16.png',
            marketPrice: 0.38,
            currencyCode: 'USD',
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository: repository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Oshawott')).toBeTruthy();
    fireEvent.press(screen.getByTestId(trayTestId('change', 0)));
    fireEvent.press(await screen.findByTestId('change-card-picker-row-1'));

    await waitFor(() => {
      expect(feedbackPayloads).toHaveLength(1);
    });
    expect(feedbackPayloads[0]).toMatchObject({
      scanID: 'scan-oshawott',
      selectedCardID: 'mcdonalds25-16',
      correctionType: 'choseAlternative',
      selectionSource: 'alternate',
      // scan_events ranks from 1; the second row is rank 2.
      selectedRank: 2,
      wasTopPrediction: false,
    });
  });

  // Without this the scan log cannot tell a scan the user threw away from one
  // nobody ever resolved — both are just rows with no selected card.
  it('reports a dismissed row to the scan log as abandoned', async () => {
    const feedbackPayloads: Parameters<
      ReturnType<typeof createTestSpotlightRepository>['submitScanFeedback']
    >[0][] = [];
    const repository = createTestSpotlightRepository({
      submitScanFeedback: async (payload) => {
        feedbackPayloads.push(payload);
      },
      matchScannerCapture: async () => ({
        scanID: 'scan-oshawott',
        candidates: [{
          id: 'mcdonalds25-21',
          cardId: 'mcdonalds25-21',
          name: 'Oshawott',
          cardNumber: '#21/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
          marketPrice: 0.56,
          currencyCode: 'USD',
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository: repository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Oshawott')).toBeTruthy();
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-reveal-actions'), { hidden: true }));
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-delete-button')));

    await waitFor(() => {
      expect(feedbackPayloads).toHaveLength(1);
    });
    expect(feedbackPayloads[0]).toMatchObject({
      scanID: 'scan-oshawott',
      selectedCardID: null,
      correctionType: 'abandoned',
      selectionSource: 'abandoned',
    });
  });

  it('cycles candidates and then opens card detail for the active result', async () => {
    const repository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-oshawott',
        candidates: [
          {
            id: 'mcdonalds25-21',
            cardId: 'mcdonalds25-21',
            name: 'Oshawott',
            cardNumber: '#21/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
            marketPrice: 0.56,
            currencyCode: 'USD',
            ownedQuantity: 2,
          },
          {
            id: 'mcdonalds25-16',
            cardId: 'mcdonalds25-16',
            name: 'Scorbunny',
            cardNumber: '#16/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/16.png',
            marketPrice: 0.38,
            currencyCode: 'USD',
            ownedQuantity: 1,
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository: repository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Oshawott')).toBeTruthy();
    fireEvent.press(screen.getByTestId(trayTestId('change', 0)));

    fireEvent.press(await screen.findByTestId('change-card-picker-row-1'));

    await waitFor(() => {
      // The redesigned card-detail screen renders the name in both the header
      // and the identity block, so the swapped candidate can appear more than once.
      expect(screen.getAllByText('Scorbunny').length).toBeGreaterThan(0);
    });

    fireEvent.press(screen.getByTestId(trayTestId('open-card', 0)));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/cards/[cardId]',
        params: {
          cardId: 'mcdonalds25-16',
          fromScan: '1',
          previewId: expect.any(String),
          scanReviewId: expect.any(String),
        },
      });
    });
  });

  // The #1 complaint across competitor scanners: a card silently lands on the
  // wrong printing (1st Edition / holo / non-holo) and the user never sees it.
  // Every raw row shows its printings as chips, so the printing the price
  // assumes is on screen and one tap from being changed.
  it('shows the printing on the tray row and prices from the sheet condition', async () => {
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 0.55,
          currencyCode: 'USD',
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'mcdonalds25-22',
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Holofoil',
            variantKey: 'holofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', market: 0.55, low: null, mid: null, high: null },
              { code: 'LP', label: 'Lightly Played', market: 0.42, low: null, mid: null, high: null },
            ],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Froakie')).toBeTruthy();

    // A raw row's two dropdowns: grading RAW, condition NM. No printing link
    // and no CHANGE chip any more.
    expect(screen.getByTestId(trayTestId('grader', 0, '-label')).props.children).toBe('RAW');
    expect(screen.getByTestId(trayTestId('detail', 0, '-label')).props.children).toBe('NM');
    expect(screen.queryByText('CHANGE')).toBeNull();
    expect(screen.queryByTestId(trayTestId('printing', 0))).toBeNull();

    // The condition can still be picked in the price sheet, reachable from the price.
    fireEvent.press(screen.getByTestId(trayTestId('price', 0)));
    fireEvent.press(await screen.findByTestId('scan-price-sheet-row-holofoil-LP'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.42');
    });
    expect(screen.getByTestId(trayTestId('detail', 0, '-label')).props.children).toBe('LP');
  });

  // The second dropdown on a RAW row is the condition, priced off the row's
  // default printing in the matrix; it reprices the row and the tray TOTAL.
  it('prices a row from a condition picked in the tray dropdown', async () => {
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 0.55,
          currencyCode: 'USD',
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'mcdonalds25-22',
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Holofoil',
            variantKey: 'holofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', market: 0.55, low: null, mid: null, high: null },
              { code: 'MP', label: 'Moderately Played', market: 0.3, low: null, mid: null, high: null },
            ],
          },
          {
            variant: 'Reverse Holofoil',
            variantKey: 'reverse-holofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', market: 4.2, low: null, mid: null, high: null },
              { code: 'MP', label: 'Moderately Played', market: 3, low: null, mid: null, high: null },
            ],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Froakie')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.press(screen.getByTestId(trayTestId('detail', 0)));
    fireEvent.press(await screen.findByTestId('scanner-row-grading-menu-MP'));

    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.30');
    });
    expect(screen.getByTestId(trayTestId('detail', 0, '-label')).props.children).toBe('MP');
    expect(screen.getByTestId(trayTestId('price', 0, '-value')).props.children).toBe('$0.30');
  });

  // Grader dropdown: picking PSA turns the second dropdown into grades and
  // reprices the row + TOTAL from the stored graded price; RAW returns to the
  // condition price.
  it('reprices a row and the TOTAL from a grader + grade pick, and back on RAW', async () => {
    const getCardPriceTrends = jest.fn(async (query: { cardId: string; mode: string; grader?: string | null }) => ({
      mode: 'graded' as const,
      provider: 'ebay' as const,
      rows: query.grader === 'PSA'
        ? [
          { label: 'PSA 10', key: 'PSA 10', currentPrice: 120, currencyCode: 'USD', points: [] },
          { label: 'PSA 9', key: 'PSA 9', currentPrice: 45, currencyCode: 'USD', points: [] },
          // Unconverted yen is never shown.
          { label: 'PSA 8', key: 'PSA 8', currentPrice: 4000, currencyCode: 'JPY', points: [] },
        ]
        : [],
    }));
    const spotlightRepository = createTestSpotlightRepository({
      getCardPriceTrends,
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 0.55,
          currencyCode: 'USD',
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'mcdonalds25-22',
        currencyCode: 'USD',
        variants: [{
          variant: 'Holofoil',
          variantKey: 'holofoil',
          conditions: [{ code: 'NM', label: 'Near Mint', market: 0.55, low: null, mid: null, high: null }],
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Froakie')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.press(screen.getByTestId(trayTestId('grader', 0)));
    fireEvent.press(await screen.findByTestId('scanner-row-grading-menu-PSA'));

    await waitFor(() => {
      expect(screen.getByTestId(trayTestId('grader', 0, '-label')).props.children).toBe('PSA');
    });
    expect(screen.getByTestId(trayTestId('detail', 0, '-label')).props.children).toBe('10');
    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $120.00');
    });
    expect(screen.getByTestId(trayTestId('price', 0, '-value')).props.children).toBe('$120.00');
    // One stored-price read per card + grader: graded lane, base printing.
    expect(getCardPriceTrends).toHaveBeenCalledWith(expect.objectContaining({
      cardId: 'mcdonalds25-22',
      grader: 'PSA',
      mode: 'graded',
    }));

    // The second dropdown now lists grades, half grades included.
    fireEvent.press(screen.getByTestId(trayTestId('detail', 0)));
    expect(await screen.findByTestId('scanner-row-grading-menu-9.5')).toBeTruthy();
    expect(screen.queryByTestId('scanner-row-grading-menu-LP')).toBeNull();
    fireEvent.press(screen.getByTestId('scanner-row-grading-menu-9'));
    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $45.00');
    });

    // A grade whose only price is yen shows "—" and leaves the TOTAL.
    fireEvent.press(screen.getByTestId(trayTestId('detail', 0)));
    fireEvent.press(await screen.findByTestId('scanner-row-grading-menu-8'));
    await waitFor(() => {
      expect(screen.getByTestId(trayTestId('price', 0, '-value')).props.children).toBe('—');
    });
    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.00');

    fireEvent.press(screen.getByTestId(trayTestId('grader', 0)));
    fireEvent.press(await screen.findByTestId('scanner-row-grading-menu-RAW'));
    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.55');
    });
    expect(screen.getByTestId(trayTestId('detail', 0, '-label')).props.children).toBe('NM');
  });

  it('ADD with PSA 9 picked files a graded holding: slabContext, no condition', async () => {
    const addPayloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      createInventoryEntry: async (payload: any) => {
        addPayloads.push(payload);
        return {
          deckEntryID: 'entry-froakie',
          cardID: payload.cardID,
          variantName: null,
          condition: payload.condition,
          confirmationID: null,
          sourceScanID: payload.sourceScanID,
          addedAt: payload.addedAt,
        };
      },
      getInventoryEntries: async () => [],
      getCardPriceTrends: async () => ({
        mode: 'graded' as const,
        provider: 'ebay' as const,
        rows: [{ label: 'PSA 9', key: 'PSA 9', currentPrice: 45, currencyCode: 'USD', points: [] }],
      }),
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 0.55,
          currencyCode: 'USD',
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Froakie')).toBeTruthy();

    fireEvent.press(screen.getByTestId(trayTestId('grader', 0)));
    fireEvent.press(await screen.findByTestId('scanner-row-grading-menu-PSA'));
    await waitFor(() => {
      expect(screen.getByTestId(trayTestId('detail', 0, '-label')).props.children).toBe('10');
    });
    fireEvent.press(screen.getByTestId(trayTestId('detail', 0)));
    fireEvent.press(await screen.findByTestId('scanner-row-grading-menu-9'));
    await waitFor(() => {
      expect(screen.getByTestId(trayTestId('price', 0, '-value')).props.children).toBe('$45.00');
    });

    fireEvent.press(screen.getByTestId(trayTestId('add', 0)));
    await waitFor(() => {
      expect(addPayloads).toHaveLength(1);
    });
    expect(addPayloads[0].condition).toBeNull();
    expect(addPayloads[0].slabContext).toEqual(expect.objectContaining({ grader: 'PSA', grade: '9' }));
  });



  // The backend names the alt-art printing the photo matched; the row starts on
  // it (when the matrix prices it), and the user's own pick still wins.
  it('defaults a row to the matched printing', async () => {
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 0.55,
          currencyCode: 'USD',
          matchedVariant: {
            label: 'reverse  holofoil',
            tcgplayerProductId: '527026',
            imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/527026_in_1000x1000.jpg',
            source: 'tcgplayer',
          },
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'mcdonalds25-22',
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Holofoil',
            variantKey: 'holofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', market: 0.55, low: null, mid: null, high: null },
            ],
          },
          {
            variant: 'Reverse Holofoil',
            variantKey: 'reverse-holofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', market: 4.2, low: null, mid: null, high: null },
            ],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Froakie')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $4.20');
    });
    // The thumb shows the matched version's art (default on), and the card
    // page opens on that printing.
    const thumbUri = () => screen.getByTestId(trayTestId('image', 0)).props.source?.uri;
    expect(thumbUri()).toBe('https://tcgplayer-cdn.tcgplayer.com/product/527026_in_1000x1000.jpg');
    fireEvent.press(screen.getByTestId(trayTestId('open-card', 0)));
    await waitFor(() => {
      expect(mockPush).toHaveBeenLastCalledWith(expect.objectContaining({
        params: expect.objectContaining({ cardId: 'mcdonalds25-22', variant: 'Reverse Holofoil' }),
      }));
    });

  });

  // With no matrix row for the matched version the row keeps its default
  // printing, but still depicts and names the version it matched.
  it('names the matched version on the number line when the printing link does not', async () => {
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async () => ({
        scanID: 'scan-rebecca',
        candidates: [{
          id: 'rebecca-candidate',
          cardId: 'onepiece~op05-091',
          name: 'Rebecca',
          cardNumber: 'OP05-091',
          setName: 'Awakening of the New Era',
          imageUrl: 'https://cdn.spotlight.test/rebecca.png',
          marketPrice: 1.2,
          currencyCode: 'USD',
          matchedVariant: {
            label: 'Special Alt Art',
            tcgplayerProductId: '541670',
            imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/541670_in_1000x1000.jpg',
            source: 'tcgplayer',
          },
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'onepiece~op05-091',
        currencyCode: 'USD',
        variants: [{
          variant: 'Normal',
          variantKey: 'normal',
          conditions: [{ code: 'NM', label: 'Near Mint', market: 1.2, low: null, mid: null, high: null }],
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Rebecca')).toBeTruthy();
    expect(await screen.findByText('#OP05-091 · Special Alt Art · Awakening of the New Era')).toBeTruthy();
    expect(screen.getByTestId(trayTestId('image', 0)).props.source?.uri)
      .toBe('https://tcgplayer-cdn.tcgplayer.com/product/541670_in_1000x1000.jpg');
  });

  it('passes the condition selected in the price sheet through to inventory add', async () => {
    const addPayloads: any[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      createInventoryEntry: async (payload) => {
        addPayloads.push(payload);
        return {
          deckEntryID: 'entry-froakie',
          cardID: payload.cardID,
          variantName: null,
          condition: payload.condition,
          confirmationID: null,
          sourceScanID: payload.sourceScanID,
          addedAt: payload.addedAt,
        };
      },
      getInventoryEntries: async () => [],
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 0.55,
          currencyCode: 'USD',
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'mcdonalds25-22',
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Holofoil',
            variantKey: 'holofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', market: 0.55, low: null, mid: null, high: null },
              { code: 'LP', label: 'Lightly Played', market: 0.42, low: null, mid: null, high: null },
            ],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Froakie')).toBeTruthy();

    fireEvent.press(screen.getByTestId(trayTestId('price', 0)));

    const lpRow = await screen.findByTestId('scan-price-sheet-row-holofoil-LP');
    fireEvent.press(lpRow);

    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-reveal-actions'), {
      hidden: true,
    }));
    fireEvent.press(screen.getByTestId(trayTestId('swipe', 0, '-collection-button')));

    await waitFor(() => {
      expect(addPayloads).toHaveLength(1);
    });
    expect(addPayloads[0]).toEqual(expect.objectContaining({
      condition: 'lightly_played',
    }));
  });

  // Supabase bills per Monthly Active User and an anonymous user is one, so a
  // guest who opens the app, warms the camera and browses must cost nothing.
  // The scan dispatch is the first thing that genuinely needs a server identity.
  it('GUEST: opening the scanner mints no Supabase user; the first capture mints exactly one', async () => {
    mockIsGuest = true;
    const payloads: unknown[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);
        return {
          scanID: 'scan-guest-1',
          candidates: [{
            id: 'mcdonalds25-21',
            cardId: 'mcdonalds25-21',
            name: 'Oshawott',
            cardNumber: '#21/25',
            setName: "McDonald's Collection 2021",
            imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
            marketPrice: 0.56,
            currencyCode: 'USD',
          }],
        };
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    expect(mockEnsureGuestSession).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(payloads).toHaveLength(1);
    });
    // One capture, one mint — and it happened BEFORE the match request.
    expect(mockEnsureGuestSession).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Oshawott')).toBeTruthy();
  });

  it('GUEST: a failed mint fails the capture instead of firing an unauthenticated match', async () => {
    mockIsGuest = true;
    // Anonymous sign-ins disabled / offline: the provider keeps the user in
    // guest mode and resolves null rather than throwing them out.
    mockEnsureGuestSession.mockImplementation(async () => null as any);

    const payloads: unknown[] = [];
    const spotlightRepository = createTestSpotlightRepository({
      matchScannerCapture: async (payload) => {
        payloads.push(payload);
        throw new Error('should not reach the backend without a session');
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    // The row lands in the tray and leaves its "FINDING MATCH" state through the
    // normal scan-failure path — no crash, no dropped capture, no doomed 401.
    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.queryByText('FINDING MATCH')).not.toBeOnTheScreen();
    });
    expect(mockEnsureGuestSession).toHaveBeenCalledTimes(1);
    expect(payloads).toHaveLength(0);
  });

  it('SIGNED IN: a capture never touches the guest mint', async () => {
    renderScannerScreen();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    await waitFor(() => {
      expect(trayRow(0)).toBeTruthy();
    });
    expect(mockEnsureGuestSession).not.toHaveBeenCalled();
  });

  it('keeps the tray TOTAL equal to the row price after a non-NM condition is picked', async () => {
    // Dealers price a stack off the header TOTAL, so it must be the sum of the
    // numbers on the rows above it. The row honors the price-sheet selection
    // (Lightly Played, $0.42); the TOTAL used to ignore the selection entirely
    // and sum the raw candidate market price ($0.55), so every non-NM card in a
    // tray silently made the header disagree with its own rows.
    const spotlightRepository = createTestSpotlightRepository({
      getInventoryEntries: async () => [],
      matchScannerCapture: async () => ({
        scanID: 'scan-froakie',
        candidates: [{
          id: 'froakie-candidate',
          cardId: 'mcdonalds25-22',
          name: 'Froakie',
          cardNumber: '#22/25',
          setName: "McDonald's Collection 2021",
          imageUrl: 'https://cdn.spotlight.test/froakie.png',
          marketPrice: 0.55,
          currencyCode: 'USD',
        }],
      }),
      getRawPricingMatrix: async () => ({
        cardID: 'mcdonalds25-22',
        currencyCode: 'USD',
        variants: [
          {
            variant: 'Holofoil',
            variantKey: 'holofoil',
            conditions: [
              { code: 'NM', label: 'Near Mint', market: 0.55, low: null, mid: null, high: null },
              { code: 'LP', label: 'Lightly Played', market: 0.42, low: null, mid: null, high: null },
            ],
          },
        ],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Froakie')).toBeTruthy();
    expect(screen.getByTestId(trayTestId('price', 0))).toHaveTextContent('$0.55');
    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.55');

    fireEvent.press(screen.getByTestId(trayTestId('price', 0)));
    fireEvent.press(await screen.findByTestId('scan-price-sheet-row-holofoil-LP'));

    await waitFor(() => {
      expect(screen.getByTestId(trayTestId('price', 0))).toHaveTextContent('$0.42');
    });
    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.42');
  });

  it('leaves captures with no finite price out of the tray TOTAL', async () => {
    // A matched card with no market price renders an em-dash, not "$0.00" — so
    // it must contribute nothing to the TOTAL rather than counting as zero.
    let matchCount = 0;
    const spotlightRepository = createTestSpotlightRepository({
      getInventoryEntries: async () => [],
      matchScannerCapture: async () => {
        matchCount += 1;
        return matchCount === 1
          ? {
            scanID: 'scan-oshawott',
            candidates: [{
              id: 'mcdonalds25-21',
              cardId: 'mcdonalds25-21',
              name: 'Oshawott',
              cardNumber: '#21/25',
              setName: "McDonald's Collection 2021",
              imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
              marketPrice: 0.56,
              currencyCode: 'USD',
            }],
          }
          : {
            scanID: 'scan-poncho-pikachu',
            candidates: [{
              id: 'xy-promo-poncho-pikachu',
              cardId: 'xy-promo-poncho-pikachu',
              name: 'Poncho Pikachu',
              cardNumber: '#202/XY-P',
              setName: 'XY Promo',
              imageUrl: 'https://images.pokemontcg.io/xyp/202.png',
              marketPrice: null,
              currencyCode: 'USD',
            }],
          };
      },
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Oshawott')).toBeTruthy();

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));
    expect(await screen.findByText('Poncho Pikachu')).toBeTruthy();

    expect(screen.getByTestId('scanner-recent-title').props.children).toBe('SCAN: 2');
    // Newest capture is prepended, so the unpriced Poncho Pikachu is row 0.
    expect(screen.getByTestId(trayTestId('price', 0))).toHaveTextContent('—');
    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.56');
  });

  it('drops a non-USD candidate from the tray TOTAL instead of summing it as USD', async () => {
    // The tray prices in USD only. A ¥4,000 row folded into a USD sum would read
    // as $4,000 — a ~25x overstatement a dealer could act on financially — so an
    // unsupported currency is excluded from the TOTAL and reported to PostHog.
    // The row itself still shows the card's own price honestly.
    //
    // Reachability of this path is a SERVER-side gap, tracked separately: the
    // backend normalizes pricing to USD only when it holds an FX snapshot
    // (`fx_rates.decorate_pricing_summary_with_fx` returns the pricing untouched
    // on a snapshot miss) and the client mapper preserves whatever arrives.
    const spotlightRepository = createTestSpotlightRepository({
      getInventoryEntries: async () => [],
      matchScannerCapture: async () => ({
        scanID: 'scan-jp-promo',
        candidates: [{
          id: 'jp-promo-gastly',
          cardId: 'jp-promo-gastly',
          name: 'Gastly',
          cardNumber: '#014',
          setName: 'JP Promo',
          imageUrl: 'https://cdn.spotlight.test/gastly.png',
          marketPrice: 4000,
          currencyCode: 'JPY',
        }],
      }),
    });

    renderScannerScreen({ spotlightRepository });

    await waitForScannerReady();
    fireEvent.press(screen.getByTestId('scanner-preview'));

    expect(await screen.findByText('Gastly')).toBeTruthy();
    expect(screen.getByTestId(trayTestId('price', 0))).toHaveTextContent('¥4,000.00');
    expect(screen.getByTestId('scanner-value-pill-text').props.children).toBe('TOTAL: $0.00');
  });

  describe('Ask Ekalight on the scan tray', () => {
    const charizards = [
      {
        id: 'cand-151', cardId: 'sv3pt5-199', name: 'Charizard ex', cardNumber: '199/165', setName: '151',
        imageUrl: 'https://cdn.spotlight.test/c151.png', marketPrice: 300, currencyCode: 'USD',
      },
      {
        id: 'cand-obf', cardId: 'sv3-223', name: 'Charizard ex', cardNumber: '223/197', setName: 'Obsidian Flames',
        imageUrl: 'https://cdn.spotlight.test/obf.png', marketPrice: 90, currencyCode: 'USD',
      },
    ];

    const scanCharizard = async (overrides: Parameters<typeof createTestSpotlightRepository>[0] = {}) => {
      const spotlightRepository = createTestSpotlightRepository({
        matchScannerCapture: async () => ({ scanID: 'scan-zard', candidates: charizards }),
        ...overrides,
      });
      renderScannerScreen({ spotlightRepository });
      await waitForScannerReady();
      fireEvent.press(screen.getByTestId('scanner-preview'));
      expect((await screen.findAllByText('Charizard ex')).length).toBeGreaterThan(0);
    };

    // The purple Ask Ekalight chip beside TOTAL was removed (owner, 2026-11-24);
    // the top bar's Chat pill carries the tray as context instead.
    it('has no Ask Ekalight chip in the tray header once cards are scanned', async () => {
      await scanCharizard();
      expect(screen.queryByTestId('scanner-tray-ask-ekalight')).toBeNull();
    });

    it('applies chat tray actions through the tray\'s own paths', async () => {
      const bulkCalls: any[][] = [];
      await scanCharizard({
        createInventoryEntriesBulk: async (entries: any[]) => {
          bulkCalls.push(entries);
          return {
            results: entries.map((_entry, index) => ({ index, deckEntryID: `e-${index}`, addedAt: 'now' })),
            createdCount: entries.length,
            failedCount: 0,
          };
        },
      });
      const bridge = getScanTrayAssistantBridge();
      expect(bridge).not.toBeNull();
      const [row] = bridge!.rows();
      expect(row).toEqual(expect.objectContaining({ cardId: 'sv3pt5-199', condition: 'NM', grader: null, quantity: 1 }));

      // A stale row ref is refused honestly.
      expect(bridge!.swapCard({ rowRef: 'gone', fromCardId: 'sv3pt5-199', toCardId: 'sv3-223', toCard: null }))
        .toEqual({ status: 'failed', message: "That card isn't in your scan tray anymore." });

      // Swap to an existing candidate: the row's change-match, candidates kept.
      act(() => {
        expect(bridge!.swapCard({ rowRef: row.rowRef, fromCardId: 'sv3pt5-199', toCardId: 'sv3-223', toCard: null }))
          .toEqual({ status: 'done' });
      });
      await waitFor(() => expect(bridge!.rows()[0].cardId).toBe('sv3-223'));

      // Swap to a card the matcher never returned: appended, then picked.
      act(() => {
        bridge!.swapCard({
          rowRef: row.rowRef, fromCardId: 'sv3-223', toCardId: 'sv4pt5-54',
          toCard: {
            cardId: 'sv4pt5-54', name: 'Charizard ex', setName: 'Paldean Fates', number: '54/91', language: 'English',
            imageSmallUrl: null, priceUsd: 20, variant: null, grader: null, grade: null, quantityOwned: null, appUrl: null,
          },
        });
      });
      await waitFor(() => expect(bridge!.rows()[0].cardId).toBe('sv4pt5-54'));
      // The from-card must match the live row: the old id is refused now.
      expect(bridge!.removeRow({ rowRef: row.rowRef, cardId: 'sv3pt5-199' }).status).toBe('failed');

      // Add: the scanner's own bulk add, with the scan id (confirmation), and the row leaves.
      let outcome: unknown;
      await act(async () => {
        outcome = await bridge!.addRows([{ row: 1, rowRef: row.rowRef, cardId: 'sv4pt5-54', quantity: 1, condition: 'NM', variantName: null, grader: null, grade: null }]);
      });
      expect(outcome).toEqual({ status: 'done' });
      expect(bulkCalls).toHaveLength(1);
      expect(bulkCalls[0][0]).toEqual(expect.objectContaining({
        cardID: 'sv4pt5-54', sourceScanID: 'scan-zard', condition: 'near_mint', selectionSource: 'alternate', selectedRank: 3,
      }));
      await waitFor(() => expect(bridge!.rows()).toEqual([]));
    });
  });

});
