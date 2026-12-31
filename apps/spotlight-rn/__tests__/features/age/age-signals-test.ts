import { requestAgeAccess, resolveAgeAccess } from '@/features/age/age-signals';

const mockRequest = jest.fn();
let mockAppEnv = 'production';
jest.mock('@/lib/runtime-config', () => ({
  ...jest.requireActual('@/lib/runtime-config'),
  resolveRuntimeAppEnv: () => mockAppEnv,
}));
jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  requireOptionalNativeModule: () => ({ requestAgeRange: (alwaysAsk: boolean) => mockRequest(alwaysAsk) }),
}));

describe('requestAgeAccess', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockRequest.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('asks again when the store had no answer yet', async () => {
    mockRequest.mockResolvedValueOnce({ status: 'unavailable' }).mockResolvedValueOnce({ status: 'shared', upper: 12 });
    const access = requestAgeAccess();
    await jest.advanceTimersByTimeAsync(2000);
    expect((await access).access).toBe('blocked');
  });

  it.each([
    ['production', false],
    ['staging', false],
  ])('%s asks people no age law applies to: %s', async (appEnv, asks) => {
    mockAppEnv = appEnv;
    mockRequest.mockResolvedValue({ status: 'notRequired' });
    expect((await requestAgeAccess()).access).toBe('exempt');
    expect(mockRequest).toHaveBeenCalledWith(asks);
  });

  it.each([
    [false, true],
    [true, false],
    [null, false],
  ])('Google Play parent answer %s -> needsParent %s', async (parentApproved, needsParent) => {
    mockRequest.mockResolvedValue({ status: 'shared', lower: 13, upper: 15, parentApproved });
    expect(await requestAgeAccess()).toEqual({ access: 'limited', needsParent });
  });

  it('gives up after three tries', async () => {
    mockRequest.mockRejectedValue(new Error('offline'));
    const access = requestAgeAccess();
    await jest.advanceTimersByTimeAsync(5000);
    expect((await access).access).toBe('unknown');
    expect(mockRequest).toHaveBeenCalledTimes(3);
  });
});

describe('resolveAgeAccess', () => {
  it.each([
    // iOS has no lower bound under the first age; Play sends 0-12.
    [{ status: 'shared', upper: 12 }, 'blocked'],
    [{ status: 'shared', upper: 13 }, 'blocked'],
    [{ status: 'shared', lower: 0, upper: 12 }, 'blocked'],
    [{ status: 'shared', lower: 13, upper: 15 }, 'limited'],
    [{ status: 'shared', lower: 16, upper: 17 }, 'limited'],
    [{ status: 'shared', lower: 18 }, 'adult'],
    [{ status: 'shared', lower: 18, upper: null }, 'adult'],
    // Shared but empty: treat as a minor, never as an adult.
    [{ status: 'shared', lower: null, upper: null }, 'limited'],
    [{ status: 'declined' }, 'limited'],
    [{ status: 'notRequired' }, 'exempt'],
    [{ status: 'unavailable' }, 'unknown'],
  ] as const)('%j -> %s', (result, expected) => {
    expect(resolveAgeAccess(result)).toBe(expected);
  });
});
