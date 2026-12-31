import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import type { ProEntitlements, SpotlightRepository } from '@spotlight/api-client';
import {
  __resetProEntitlementsForTests,
  clearProEntitlements,
  getProEntitlementEntry,
  loadProEntitlements,
  recheckProEntitlements,
  resolveProEntitlementState,
  setRevenueCatPro,
} from '@/features/monetization/pro-entitlement-store';
import { isNewTargetPastFreeAlerts } from '@/features/monetization/pro-gates';
import { __setPurchasesModuleForTests } from '@/features/monetization/purchases';
import { useProEntitlement, useProGate } from '@/features/monetization/use-pro-entitlement';
import { capturePostHogEvent } from '@/lib/observability/posthog';

const mockPush = jest.fn();
let mockIsGuest = false;
let mockRepository: Partial<SpotlightRepository> = {};

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));
jest.mock('@/providers/auth-provider', () => ({ useAuth: () => ({ isGuest: mockIsGuest }) }));
jest.mock('@/providers/app-providers', () => ({
  useAppServices: () => ({ sessionOwnerKey: 'owner-1', spotlightRepository: mockRepository }),
}));

function entitlements(overrides: Partial<ProEntitlements> = {}): ProEntitlements {
  return {
    pro: false,
    source: null,
    expiresAt: null,
    paywallEnabled: true,
    limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
    usage: { chatToday: 1, priceAlertCards: 2 },
    ...overrides,
  };
}

function Wrapper({ children }: PropsWithChildren) {
  return <>{children}</>;
}

beforeEach(() => {
  __resetProEntitlementsForTests();
  mockIsGuest = false;
  mockPush.mockClear();
  (capturePostHogEvent as jest.Mock).mockClear();
});

describe('useProEntitlement', () => {
  it('is free with the paywall off until the server answers, and when it cannot', async () => {
    mockRepository = { getEntitlements: jest.fn(async () => null) };
    const { result } = renderHook(() => useProEntitlement(), { wrapper: Wrapper });
    expect(result.current).toMatchObject({ isPro: false, paywallEnabled: false, gateActive: false });
    await waitFor(() => expect(mockRepository.getEntitlements).toHaveBeenCalled());
    expect(result.current).toMatchObject({ isPro: false, paywallEnabled: false, gateActive: false });
  });

  it('turns the gate on for a free user once the flag is on', async () => {
    mockRepository = { getEntitlements: jest.fn(async () => entitlements()) };
    const { result } = renderHook(() => useProEntitlement(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.gateActive).toBe(true));
    expect(result.current.limits?.priceAlertCards).toBe(3);
    expect(result.current.usage?.priceAlertCards).toBe(2);
  });

  it('server Pro or RevenueCat Pro lifts the gate', async () => {
    mockRepository = { getEntitlements: jest.fn(async () => entitlements({ pro: true, source: 'grant' })) };
    const { result } = renderHook(() => useProEntitlement(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isPro).toBe(true));
    expect(result.current.gateActive).toBe(false);

    act(() => __resetProEntitlementsForTests());
    mockRepository = { getEntitlements: jest.fn(async () => entitlements()) };
    const second = renderHook(() => useProEntitlement(), { wrapper: Wrapper });
    await waitFor(() => expect(second.result.current.gateActive).toBe(true));
    act(() => setRevenueCatPro('owner-1', true));
    expect(second.result.current).toMatchObject({ isPro: true, gateActive: false });
  });

  it('a guest is never Pro', async () => {
    mockIsGuest = true;
    mockRepository = { getEntitlements: jest.fn(async () => entitlements({ pro: true })) };
    const { result } = renderHook(() => useProEntitlement(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.paywallEnabled).toBe(true));
    expect(result.current.isPro).toBe(false);
  });

  it('refresh({ recheck }) asks the server to re-check RevenueCat', async () => {
    const refreshEntitlements = jest.fn(async () => entitlements({ pro: true, source: 'revenuecat' }));
    mockRepository = { getEntitlements: jest.fn(async () => entitlements()), refreshEntitlements };
    const { result } = renderHook(() => useProEntitlement(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.gateActive).toBe(true));
    await act(async () => {
      await result.current.refresh({ recheck: true });
    });
    expect(refreshEntitlements).toHaveBeenCalledTimes(1);
    expect(result.current.isPro).toBe(true);
  });
});

describe('a failed entitlement read', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('is asked again until the server answers, so the free limits apply', async () => {
    const getEntitlements = jest.fn<Promise<ProEntitlements | null>, []>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(entitlements());
    const repository = { getEntitlements } as unknown as SpotlightRepository;
    await loadProEntitlements(repository, 'owner-r');
    expect(getProEntitlementEntry('owner-r').server).toBeNull();
    await jest.advanceTimersByTimeAsync(3_000);
    expect(getEntitlements).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(getProEntitlementEntry('owner-r').server?.paywallEnabled).toBe(true);
    await jest.advanceTimersByTimeAsync(120_000);
    expect(getEntitlements).toHaveBeenCalledTimes(3);
  });

  it('gives up after three tries, asks again when a screen needs it, and stops on sign-out', async () => {
    const getEntitlements = jest.fn(async () => null);
    const repository = { getEntitlements } as unknown as SpotlightRepository;
    await loadProEntitlements(repository, 'owner-r');
    await jest.advanceTimersByTimeAsync(300_000);
    expect(getEntitlements).toHaveBeenCalledTimes(4);
    await loadProEntitlements(repository, 'owner-r');
    expect(getEntitlements).toHaveBeenCalledTimes(5);

    await loadProEntitlements(repository, 'owner-s');
    clearProEntitlements('owner-s');
    await jest.advanceTimersByTimeAsync(300_000);
    expect(getEntitlements).toHaveBeenCalledTimes(6);
  });
});

describe('pro entitlement store', () => {
  it('tells the server whether this build can buy', async () => {
    const getEntitlements = jest.fn(async () => entitlements());
    const refreshEntitlements = jest.fn(async () => entitlements());
    const repository = { getEntitlements, refreshEntitlements } as unknown as SpotlightRepository;
    await loadProEntitlements(repository, 'owner-a');
    expect(getEntitlements).toHaveBeenLastCalledWith({ purchasesAvailable: false });
    const key = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
    process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'appl_test_key';
    __setPurchasesModuleForTests({ configure: jest.fn() } as never);
    try {
      await loadProEntitlements(repository, 'owner-a', { force: true });
      await recheckProEntitlements(repository, 'owner-a');
    } finally {
      __setPurchasesModuleForTests(undefined);
      if (key === undefined) {
        delete process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
      } else {
        process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = key;
      }
    }
    expect(getEntitlements).toHaveBeenLastCalledWith({ purchasesAvailable: true });
    expect(refreshEntitlements).toHaveBeenLastCalledWith({ purchasesAvailable: true });
  });

  it('keeps owners apart and drops one on sign-out', async () => {
    const repository = { getEntitlements: jest.fn(async () => entitlements({ pro: true })) } as unknown as SpotlightRepository;
    await loadProEntitlements(repository, 'owner-a');
    expect(getProEntitlementEntry('owner-a').server?.pro).toBe(true);
    expect(getProEntitlementEntry('owner-b').server).toBeNull();
    clearProEntitlements('owner-a');
    expect(getProEntitlementEntry('owner-a').server).toBeNull();
  });

  it('reuses a fresh read and keeps the last good answer when a read fails', async () => {
    const getEntitlements = jest.fn(async () => entitlements());
    const repository = { getEntitlements } as unknown as SpotlightRepository;
    await loadProEntitlements(repository, 'owner-a');
    await loadProEntitlements(repository, 'owner-a');
    expect(getEntitlements).toHaveBeenCalledTimes(1);
    getEntitlements.mockRejectedValueOnce(new Error('offline'));
    await expect(loadProEntitlements(repository, 'owner-a', { force: true })).resolves.toMatchObject({ paywallEnabled: true });
  });

  it('a repository without the route reads as paywall off', async () => {
    await expect(loadProEntitlements({} as SpotlightRepository, 'owner-a')).resolves.toBeNull();
    expect(resolveProEntitlementState({ server: null, loadedAt: 1, loading: false, revenueCatPro: null }, false))
      .toMatchObject({ isPro: false, paywallEnabled: false, gateActive: false });
  });
});

describe('useProGate', () => {
  it('never blocks while the flag is off, but logs pro_limit_would_hit for a free user', async () => {
    mockRepository = { getEntitlements: jest.fn(async () => entitlements({ paywallEnabled: false })) };
    const { result } = renderHook(() => useProGate(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.limits != null).toBe(true));
    let blocked = true;
    act(() => {
      blocked = result.current.requirePro('compare_graders');
    });
    expect(blocked).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();
    expect(capturePostHogEvent).toHaveBeenCalledWith('pro_limit_would_hit', { gate: 'compare_graders', is_guest: false });
    expect(capturePostHogEvent).not.toHaveBeenCalledWith('pro_gate_hit', expect.anything());
  });

  it('logs no would-hit for Pro, before the server answers, or once the flag is on', async () => {
    mockRepository = { getEntitlements: jest.fn(async () => entitlements({ paywallEnabled: false, pro: true })) };
    const pro = renderHook(() => useProGate(), { wrapper: Wrapper });
    act(() => pro.result.current.noteWouldHit('chat_limit'));
    await waitFor(() => expect(pro.result.current.isPro).toBe(true));
    act(() => pro.result.current.noteWouldHit('chat_limit'));
    pro.unmount();

    __resetProEntitlementsForTests();
    mockRepository = { getEntitlements: jest.fn(async () => entitlements()) };
    const on = renderHook(() => useProGate(), { wrapper: Wrapper });
    await waitFor(() => expect(on.result.current.gateActive).toBe(true));
    act(() => on.result.current.noteWouldHit('price_alert'));

    expect(capturePostHogEvent).not.toHaveBeenCalledWith('pro_limit_would_hit', expect.anything());
  });

  it('opens the paywall and logs pro_gate_hit when the flag is on', async () => {
    mockRepository = { getEntitlements: jest.fn(async () => entitlements()) };
    const { result } = renderHook(() => useProGate(), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.gateActive).toBe(true));
    let blocked = false;
    act(() => {
      blocked = result.current.requirePro('best_value_grader');
    });
    expect(blocked).toBe(true);
    expect(capturePostHogEvent).toHaveBeenCalledWith('pro_gate_hit', { gate: 'best_value_grader' });
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/pro', params: { source: 'best_value_grader' } });
  });
});

describe('isNewTargetPastFreeAlerts', () => {
  it('only counts a NEW target, and trusts the row lock when the server sent one', () => {
    const base = { hadTarget: false, hasTarget: true, otherTargetedCards: 3, freeCards: 3 };
    expect(isNewTargetPastFreeAlerts(base)).toBe(true);
    expect(isNewTargetPastFreeAlerts({ ...base, otherTargetedCards: 2 })).toBe(false);
    expect(isNewTargetPastFreeAlerts({ ...base, hadTarget: true })).toBe(false);
    expect(isNewTargetPastFreeAlerts({ ...base, hasTarget: false })).toBe(false);
    expect(isNewTargetPastFreeAlerts({ ...base, rowLocked: false })).toBe(false);
    expect(isNewTargetPastFreeAlerts({ ...base, otherTargetedCards: 0, rowLocked: true })).toBe(true);
    expect(isNewTargetPastFreeAlerts({ ...base, freeCards: null })).toBe(true);
  });
});
