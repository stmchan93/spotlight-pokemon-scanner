import AsyncStorage from '@react-native-async-storage/async-storage';

import { onParentAnswer, runChangeNotice } from '@/features/age/change-notice';

let mockAppEnv = 'production';
jest.mock('@/lib/runtime-config', () => ({
  ...jest.requireActual('@/lib/runtime-config'),
  resolveRuntimeAppEnv: () => mockAppEnv,
}));
let mockInstalled = new Date('2026-11-01');

// The module is read at import time, so the fake lives inside the factory.
jest.mock('expo-modules-core', () => {
  const native = {
    addListener: jest.fn(),
    askParentAboutChange: jest.fn(async () => {}),
    getChangeNoticeKind: jest.fn(async () => 'none'),
    showAdultChangeNotice: jest.fn(async () => {}),
  };
  return {
    ...jest.requireActual('expo-modules-core'),
    native,
    requireOptionalNativeModule: () => native,
  };
});
jest.mock('expo-application', () => ({ getInstallationTimeAsync: async () => mockInstalled }));
jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    clear: async () => store.clear(),
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => void store.set(key, value),
  };
});

const mockNative = jest.requireMock('expo-modules-core').native as Record<string, jest.Mock>;

beforeEach(async () => {
  jest.clearAllMocks();
  mockAppEnv = 'production';
  await AsyncStorage.clear();
  mockInstalled = new Date('2026-11-01');
  mockNative.askParentAboutChange.mockResolvedValue(undefined);
});

it('tells an adult once', async () => {
  mockNative.getChangeNoticeKind.mockResolvedValue('adult');
  expect(await runChangeNotice()).toBe(false);
  expect(await runChangeNotice()).toBe(false);
  expect(mockNative.showAdultChangeNotice).toHaveBeenCalledTimes(1);
});

it('tells an adult again if the notice failed to show', async () => {
  mockNative.getChangeNoticeKind.mockResolvedValue('adult');
  mockNative.showAdultChangeNotice.mockRejectedValueOnce(new Error('no window'));
  expect(await runChangeNotice()).toBe(false);
  await runChangeNotice();
  expect(mockNative.showAdultChangeNotice).toHaveBeenCalledTimes(2);
});

it('asks a parent once, keeps Pro locked, and unlocks on yes', async () => {
  mockNative.getChangeNoticeKind.mockResolvedValue('parent');
  expect(await runChangeNotice()).toBe(true);
  expect(await runChangeNotice()).toBe(true);
  expect(mockNative.askParentAboutChange).toHaveBeenCalledTimes(1);

  const listener = jest.fn();
  onParentAnswer(listener);
  mockNative.addListener.mock.calls[0][1]({ approved: true });
  await Promise.resolve();
  expect(listener).toHaveBeenCalledWith(true);
  expect(await runChangeNotice()).toBe(false);
});

it('keeps Pro locked when Apple errors after a parent was asked', async () => {
  mockNative.getChangeNoticeKind.mockResolvedValueOnce('parent');
  await runChangeNotice();
  mockNative.getChangeNoticeKind.mockRejectedValueOnce(new Error('offline'));
  expect(await runChangeNotice()).toBe(true);
});

it.each([
  ['no law applies', 'none', '2026-11-01'],
  ['they installed after Pro launched', 'adult', '2027-01-05'],
])('shows nothing when %s', async (_name, kind, installed) => {
  mockInstalled = new Date(installed);
  mockNative.getChangeNoticeKind.mockResolvedValue(kind);
  expect(await runChangeNotice()).toBe(false);
  expect(mockNative.showAdultChangeNotice).not.toHaveBeenCalled();
  expect(mockNative.askParentAboutChange).not.toHaveBeenCalled();
});

it('shows the adult notice on the beta even where no law applies', async () => {
  mockAppEnv = 'staging';
  mockInstalled = new Date('2027-01-05');
  mockNative.getChangeNoticeKind.mockResolvedValue('none');
  expect(await runChangeNotice()).toBe(false);
  expect(mockNative.showAdultChangeNotice).toHaveBeenCalledTimes(1);
});
