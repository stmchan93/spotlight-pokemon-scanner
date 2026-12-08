import { act, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  __resetRecentCapturesPersistenceForTests,
  RECENT_CAPTURES_DIR,
} from '@/features/scanner/recent-captures-persistence';
import { ScannerScreen } from '@/features/scanner/screens/scanner-screen';
import { __resetScannerTargetConfigForTests } from '@/features/scanner/use-scanner-target-config';

import { seedTrayRows } from '../test-support/scan-tray-db';
import { createTestSpotlightRepository, renderWithProviders } from './test-utils';

/*
  Restoring the tray: rows whose `scans/` image is gone are dropped and logged
  (`scan_tray_rows_pruned`), and the low-memory cap keeps only the newest rows.
*/

const mockCapturePostHogEvent = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapturePostHogEvent(...args),
}));

let mockRowCap: number | null = null;
jest.mock('@/features/scanner/tray-row-cap', () => ({
  ...jest.requireActual('@/features/scanner/tray-row-cap'),
  // The cap ships off; these tests exercise the code path it gates.
  TRAY_ROW_CAP_ENABLED: true,
  resolveRestoredTrayRowCap: () => mockRowCap,
}));

const mockMissingFiles = new Set<string>();

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn((key: string) => Promise.resolve(store.has(key) ? store.get(key)! : null)),
      setItem: jest.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve();
      }),
      removeItem: jest.fn((key: string) => {
        store.delete(key);
        return Promise.resolve();
      }),
      clear: jest.fn(() => {
        store.clear();
        return Promise.resolve();
      }),
    },
  };
});

jest.mock('expo-file-system/legacy', () => ({
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  readAsStringAsync: jest.fn(async () => 'bW9jay1zY2FuLWJhc2U2NA=='),
  writeAsStringAsync: jest.fn(async () => {}),
  getInfoAsync: jest.fn(async (uri: string) => ({ exists: !mockMissingFiles.has(uri), uri, isDirectory: uri.endsWith('/') })),
  deleteAsync: jest.fn(async () => {}),
  makeDirectoryAsync: jest.fn(async () => {}),
  copyAsync: jest.fn(async () => {}),
  readDirectoryAsync: jest.fn(async () => []),
  documentDirectory: 'file:///mock-docs/',
  cacheDirectory: 'file:///mock-cache/',
}));

const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    useFocusEffect: (effect: () => void | (() => void)) => {
      React.useEffect(() => effect(), [effect]);
    },
    useRouter: () => ({
      back: jest.fn(),
      canGoBack: jest.fn(() => false),
      push: mockPush,
      replace: jest.fn(),
      dismissTo: jest.fn(),
    }),
  };
});

const OWNER_ID = '00000000-0000-0000-0000-00000000000c';

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({
    currentSession: { access_token: 'token', user: { id: OWNER_ID, is_anonymous: false } },
    currentUser: {
      adminEnabled: false,
      avatarURL: null,
      displayName: 'UI Test User',
      email: 'ui-tests@spotlight.local',
      id: OWNER_ID,
      labelerEnabled: false,
      providers: ['ui-tests'],
    },
    ensureGuestSession: jest.fn(),
    isGuest: false,
  }),
}));


function persistedRow(id: string, marketPrice: number) {
  return {
    id,
    scanID: `server-${id}`,
    mode: 'raw',
    uri: `${RECENT_CAPTURES_DIR}${id}.jpg`,
    normalizedImageUri: `${RECENT_CAPTURES_DIR}${id}.jpg`,
    candidates: [{
      id: `card-${id}`,
      cardId: `card-${id}`,
      name: `Card ${id}`,
      cardNumber: '#1/100',
      setName: 'Test Set',
      imageUrl: `https://cdn.spotlight.test/${id}.png`,
      marketPrice,
      currencyCode: 'USD',
    }],
    activeCandidateIndex: 0,
    totalCandidateCount: 1,
    matchReviewDisposition: null,
    matchReviewReason: null,
    slabContext: null,
    normalizedImageDimensions: null,
    sourceImageCrop: null,
    sourceImageDimensions: null,
    sourceImageRotationDegrees: 0,
  };
}

function prunedEvents() {
  return mockCapturePostHogEvent.mock.calls.filter(([name]) => name === 'scan_tray_rows_pruned');
}

async function renderRestoredTray(rowIds: string[]) {
  await seedTrayRows(OWNER_ID, rowIds.map((id, index) => persistedRow(id, index + 1)));
  const spotlightRepository = createTestSpotlightRepository({
    getRawPricingMatrix: async (cardId: string) => ({ cardID: cardId, currencyCode: 'USD', variants: [] }),
  });
  renderWithProviders(<ScannerScreen />, { spotlightRepository });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}

describe('ScannerScreen tray restore pruning', () => {
  beforeEach(async () => {
    __resetRecentCapturesPersistenceForTests();
    __resetScannerTargetConfigForTests();
    await AsyncStorage.clear();
    mockCapturePostHogEvent.mockReset();
    mockMissingFiles.clear();
    mockRowCap = null;
  });

  it('drops rows whose scan image is gone and logs scan_tray_rows_pruned', async () => {
    mockMissingFiles.add(`${RECENT_CAPTURES_DIR}scan-c.jpg`);
    await renderRestoredTray(['scan-a', 'scan-b', 'scan-c']);

    await waitFor(() => {
      expect(prunedEvents()).toEqual([['scan_tray_rows_pruned', {
        count: 1,
        loaded_count: 3,
        reason: 'missing_image',
        tray_row_count: 2,
      }]]);
    });
    expect(screen.queryByTestId('scanner-tray-swipe-scan-c')).toBeNull();
    expect(screen.getByTestId('scanner-tray-swipe-scan-a')).toBeTruthy();
  });

  it('keeps only the newest rows under the low-memory cap', async () => {
    mockRowCap = 2;
    // Seeded newest first.
    await renderRestoredTray(['scan-a', 'scan-b', 'scan-c', 'scan-d']);

    await waitFor(() => {
      expect(prunedEvents()).toEqual([['scan_tray_rows_pruned', {
        count: 2,
        loaded_count: 4,
        reason: 'low_memory_cap',
        tray_row_count: 2,
      }]]);
    });
    expect(screen.getByTestId('scanner-tray-swipe-scan-a')).toBeTruthy();
    expect(screen.getByTestId('scanner-tray-swipe-scan-b')).toBeTruthy();
    expect(screen.queryByTestId('scanner-tray-swipe-scan-c')).toBeNull();
    expect(screen.queryByTestId('scanner-tray-swipe-scan-d')).toBeNull();
  });

  it('logs nothing when every row is intact and under the cap', async () => {
    await renderRestoredTray(['scan-a', 'scan-b']);
    await waitFor(() => {
      expect(screen.getByTestId('scanner-tray-swipe-scan-b')).toBeTruthy();
    });
    expect(prunedEvents()).toEqual([]);
  });
});
