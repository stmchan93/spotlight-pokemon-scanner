import { act, render, waitFor } from '@testing-library/react-native';

import { getProEntitlementEntry, __resetProEntitlementsForTests } from '@/features/monetization/pro-entitlement-store';
import { __resetPurchasesBridgeForTests, PurchasesBridge } from '@/features/monetization/purchases-bridge';
import { identifyPurchasesUser, logOutPurchasesUser } from '@/features/monetization/purchases';

let mockAuth: { currentSession: { user: { id: string } } | null; isGuest: boolean } = { currentSession: null, isGuest: false };
let mockOwnerKey = 'signed-out';
const mockGetEntitlements = jest.fn<Promise<{ pro: boolean } | null>, []>(async () => null);
const mockRefreshEntitlements = jest.fn(async () => ({ pro: true }));
const mockRepository = { getEntitlements: mockGetEntitlements, refreshEntitlements: mockRefreshEntitlements };

jest.mock('@/providers/auth-provider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/providers/app-providers', () => ({
  useAppServices: () => ({ sessionOwnerKey: mockOwnerKey, spotlightRepository: mockRepository }),
}));
jest.mock('@/features/monetization/purchases', () => ({
  getPurchasesPro: jest.fn(async () => null),
  identifyPurchasesUser: jest.fn(async () => true),
  isPurchasesAvailable: jest.fn(() => true),
  logOutPurchasesUser: jest.fn(async () => undefined),
  onPurchasesProChange: jest.fn(() => () => undefined),
}));

beforeEach(() => {
  __resetPurchasesBridgeForTests();
  __resetProEntitlementsForTests();
  jest.clearAllMocks();
});

describe('PurchasesBridge', () => {
  it('identifies the signed-in Supabase user and mirrors their RevenueCat Pro', async () => {
    mockAuth = { currentSession: { user: { id: 'user-1' } }, isGuest: false };
    mockOwnerKey = 'user-1';
    render(<PurchasesBridge />);
    await waitFor(() => expect(identifyPurchasesUser).toHaveBeenCalledWith('user-1'));
    await waitFor(() => expect(getProEntitlementEntry('user-1').revenueCatPro).toBe(true));
    expect(mockGetEntitlements).toHaveBeenCalled();
  });

  it.each([[false, 1], [true, 0]])('RevenueCat Pro with server pro=%p re-checks the server %d time(s)', async (serverPro, times) => {
    mockGetEntitlements.mockResolvedValue({ pro: serverPro });
    mockAuth = { currentSession: { user: { id: 'user-1' } }, isGuest: false };
    mockOwnerKey = 'user-1';
    render(<PurchasesBridge />);
    await waitFor(() => expect(getProEntitlementEntry('user-1').revenueCatPro).toBe(true));
    await act(async () => undefined);
    expect(mockRefreshEntitlements).toHaveBeenCalledTimes(times);
    expect(getProEntitlementEntry('user-1').server?.pro).toBe(true);
  });

  it('never identifies a guest', async () => {
    mockAuth = { currentSession: { user: { id: 'anon-1' } }, isGuest: true };
    mockOwnerKey = 'anon-1';
    render(<PurchasesBridge />);
    await act(async () => undefined);
    expect(identifyPurchasesUser).not.toHaveBeenCalled();
  });

  it('logs RevenueCat out on sign-out, even across the provider remount', async () => {
    mockAuth = { currentSession: { user: { id: 'user-1' } }, isGuest: false };
    mockOwnerKey = 'user-1';
    const first = render(<PurchasesBridge />);
    await waitFor(() => expect(getProEntitlementEntry('user-1').revenueCatPro).toBe(true));
    first.unmount();

    mockAuth = { currentSession: null, isGuest: false };
    mockOwnerKey = 'signed-out';
    render(<PurchasesBridge />);
    await waitFor(() => expect(logOutPurchasesUser).toHaveBeenCalledTimes(1));
    expect(getProEntitlementEntry('user-1').revenueCatPro).toBeNull();
  });
});
