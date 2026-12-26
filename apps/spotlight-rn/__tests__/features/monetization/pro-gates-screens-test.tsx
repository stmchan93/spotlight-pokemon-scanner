import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { NavigationContext } from '@react-navigation/native';
import { useRouter } from 'expo-router';

import { MockSpotlightRepository, SpotlightRepositoryRequestError, type ProEntitlements } from '@spotlight/api-client';
import { GradingAnalysisSheet, clearGradingAnalysisCache } from '@/features/cards/components/grading-analysis-sheet';
import { resetGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { resetGradingPlanJobs } from '@/features/grading/grading-plan-jobs';
import { setPlanGradingPrefer } from '@/features/grading/grading-prefer-store';
import { GradingCardScreen } from '@/features/grading/screens/grading-card-screen';
import { GradingPlanScreen, unlockRowLabel } from '@/features/grading/screens/grading-plan-screen';
import { isPastFreePhotos } from '@/features/monetization/pro-gates';
import { __resetProEntitlementsForTests, recheckProEntitlements, setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';
import { AlertSettingsSection } from '@/features/notifications/components/alert-settings-section';

import { renderWithProviders } from '../../test-utils';

jest.mock('expo-router', () => ({ useRouter: jest.fn() }));
const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));
const mockUpdatePrefs = jest.fn();
jest.mock('@/features/notifications/use-push-registration', () => ({
  usePushPermissionPrompt: () => ({
    enablePushNotifications: jest.fn(async () => true),
    isBusy: false,
    isEnabled: true,
    refresh: jest.fn(async () => undefined),
  }),
}));
jest.mock('@/features/notifications/push-notifications', () => ({ resolveDeviceTimeZone: () => 'UTC' }));

const push = jest.fn();
const FLAG_ON: ProEntitlements = {
  pro: false,
  source: null,
  expiresAt: null,
  paywallEnabled: true,
  limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
  usage: { chatToday: 0, priceAlertCards: 0 },
};

/** The stock mock with grading on; `flag` turns the Pro paywall on for a free user. */
function repository(flag: 'on' | 'off' | 'pro') {
  const mock = new MockSpotlightRepository();
  mock.gradingAgentEnabled = true;
  mock.proEntitlements = flag === 'off'
    ? { ...FLAG_ON, paywallEnabled: false }
    : flag === 'pro' ? { ...FLAG_ON, pro: true, source: 'grant' } : FLAG_ON;
  const updateAlertPreferences = mock.updateAlertPreferences.bind(mock);
  mock.updateAlertPreferences = (patch) => {
    mockUpdatePrefs(patch);
    return updateAlertPreferences(patch);
  };
  return mock;
}

/**
 * The server still applies its Pro gates (locked rows, one grader, preferLocked)
 * but tells the app the paywall flag is off: the app shows no Pro UI at all.
 */
function serverGatedFlagOff() {
  const mock = repository('on');
  mock.getEntitlements = async () => ({ ...FLAG_ON, paywallEnabled: false });
  return mock;
}

beforeEach(() => {
  __resetProEntitlementsForTests();
  (useRouter as jest.Mock).mockReturnValue({ push, replace: jest.fn(), back: jest.fn() });
});

afterEach(() => {
  setPlanGradingPrefer('psa');
  resetGradingPlanAvailability();
  resetGradingPlanJobs();
  clearGradingAnalysisCache();
  jest.clearAllMocks();
});

const LIMIT_ERROR = new SpotlightRepositoryRequestError(
  "You've used your 3 free grading checks this month.", 'request_failed', 429, 'daily_limit',
);

const paywall = (source: string) => ({ pathname: '/pro', params: { source } });

function renderPlan(flag: 'on' | 'off' | 'pro') {
  return renderWithProviders(
    <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} rawCardCount={87} source="collection" />,
    { spotlightRepository: repository(flag) },
  );
}

describe('Grade my collection gate', () => {
  it('flag on, free: 3 GRADE rows + "N more cards worth grading · about $X profit" opens the paywall', async () => {
    renderPlan('on');
    const unlock = await screen.findByTestId('grading-plan-unlock');
    // The mock holds 4 GRADE rows; Celebi (+$22 at a 9) is held back.
    expect(unlock).toHaveTextContent(/1 more card worth grading · about \$22 profit/);
    expect(screen.queryByTestId('grading-plan-row-xyp-111')).toBeNull();
    fireEvent.press(unlock);
    expect(mockCapture).toHaveBeenCalledWith('pro_gate_hit', { gate: 'grading_plan' });
    expect(push).toHaveBeenCalledWith(paywall('grading_plan'));
  });

  it('flag on, free: Best Value Grader opens the paywall and stays on PSA', async () => {
    renderPlan('on');
    await screen.findByTestId('grading-plan-unlock');
    fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    expect(push).toHaveBeenCalledWith(paywall('best_value_grader'));
    expect(mockCapture).not.toHaveBeenCalledWith('grading_grader_pref_changed', expect.anything());
  });

  it('flag off: the full plan, no unlock row, Best Value Grader just switches', async () => {
    renderPlan('off');
    await screen.findByTestId('grading-plan-row-xyp-111');
    expect(screen.queryByTestId('grading-plan-unlock')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    });
    expect(push).not.toHaveBeenCalled();
    expect(mockCapture).toHaveBeenCalledWith('grading_grader_pref_changed', { prefer: 'best' });
    // Demand before launch: the rows past the free 3, and Best Value Grader.
    expect(mockCapture).toHaveBeenCalledWith('pro_limit_would_hit', expect.objectContaining({
      gate: 'grading_plan', trigger: 'plan_shown', is_guest: false,
    }));
    expect(mockCapture).toHaveBeenCalledWith('pro_limit_would_hit', { gate: 'best_value_grader', is_guest: false });
  });

  it('flag off: no unlock row, no Pro copy and no paywall even when the server sent a lock', async () => {
    renderWithProviders(
      <GradingPlanScreen onClose={jest.fn()} onOpenCard={jest.fn()} rawCardCount={87} source="collection" />,
      { spotlightRepository: serverGatedFlagOff() },
    );
    await screen.findByTestId('grading-plan-group-grade');
    await act(async () => {});
    // The server did cut the list (Celebi held back); the app just offers no way in.
    expect(screen.queryByTestId('grading-plan-row-xyp-111')).toBeNull();
    expect(screen.queryByTestId('grading-plan-unlock')).toBeNull();
    expect(screen.queryByText(/\bPro\b/)).toBeNull();
    // The server answers Best Value Grader as PSA (preferLocked): back to PSA, no paywall.
    await act(async () => {
      fireEvent.press(screen.getByTestId('grading-plan-prefer-best'));
    });
    await act(async () => {});
    expect(push).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalledWith('pro_gate_hit', expect.anything());
  });

  it('Pro: the full plan', async () => {
    renderPlan('pro');
    await screen.findByTestId('grading-plan-row-xyp-111');
    expect(screen.queryByTestId('grading-plan-unlock')).toBeNull();
    expect(mockCapture).not.toHaveBeenCalledWith('pro_limit_would_hit', expect.anything());
  });

  it('words the unlock row', () => {
    expect(unlockRowLabel({ count: 9, expectedProfitUsd: 1240 })).toBe('9 more cards worth grading · about $1,240 profit');
    expect(unlockRowLabel({ count: 1, expectedProfitUsd: null })).toBe('1 more card worth grading');
    // A couple of dollars sells nothing: just the count.
    expect(unlockRowLabel({ count: 1, expectedProfitUsd: 2.3 })).toBe('1 more card worth grading');
  });
});

function renderCard(flag: 'on' | 'off') {
  return renderWithProviders(
    <GradingCardScreen
      cardId="swsh7-215"
      cardNumber="215/203"
      imageUrl={null}
      name="Umbreon VMAX"
      onClose={jest.fn()}
      setName="Evolving Skies"
      source="card"
      variant="Holofoil"
    />,
    { spotlightRepository: repository(flag) },
  );
}

describe('Monthly grading checks', () => {
  function limited(flag: 'on' | 'off') {
    const mock = repository(flag);
    mock.getCardGradingPlan = async () => {
      throw LIMIT_ERROR;
    };
    return mock;
  }

  it('paywall on: past the allowance, the card screen goes straight to the paywall and closes behind it', async () => {
    const onClose = jest.fn();
    const listeners: Record<string, () => void> = {};
    const navigation = {
      isFocused: () => true,
      addListener: (event: string, listener: () => void) => {
        listeners[event] = listener;
        return () => undefined;
      },
    };
    renderWithProviders(
      <NavigationContext.Provider value={navigation as never}>
        <GradingCardScreen
          cardId="swsh7-215" cardNumber="215/203" imageUrl={null} name="Umbreon VMAX" onClose={onClose}
          setName="Evolving Skies" source="card" variant="Holofoil"
        />
      </NavigationContext.Provider>,
      { spotlightRepository: limited('on') },
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith(paywall('grading_checks')));
    expect(push).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith('pro_gate_hit', { gate: 'grading_checks' });
    expect(screen.queryByTestId('grading-card-limit')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // Back from the paywall without buying.
    act(() => listeners.focus?.());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('just bought: the card screen waits for the server, then loads the check', async () => {
    const mock = limited('on');
    renderWithProviders(
      <GradingCardScreen
        cardId="swsh7-215" cardNumber="215/203" imageUrl={null} name="Umbreon VMAX" onClose={jest.fn()}
        setName="Evolving Skies" source="card" variant="Holofoil"
      />,
      { spotlightRepository: mock },
    );
    await waitFor(() => expect(push).toHaveBeenCalled());
    act(() => setRevenueCatPro('anonymous', true));
    expect(screen.queryByTestId('grading-card-limit')).toBeNull();
    expect(screen.getByTestId('grading-card-loading')).toBeTruthy();
    const plan = await repository('pro').getCardGradingPlan({ cardId: 'swsh7-215', variant: 'Holofoil' });
    mock.getCardGradingPlan = async () => plan;
    mock.proEntitlements = { ...FLAG_ON, pro: true, source: 'revenuecat' };
    await act(async () => {
      await recheckProEntitlements(mock, 'anonymous');
    });
    expect(await screen.findByTestId('grading-plan-card-graders-toggle')).toBeTruthy();
  });

  it('paywall on: the card page sheet closes and opens the paywall', async () => {
    const onClose = jest.fn();
    renderWithProviders(
      <GradingAnalysisSheet
        animated={false} cardId="swsh7-215" cardName="Umbreon VMAX" cardNumber="215/203" game="pokemon"
        onClose={onClose} setName="Evolving Skies" variant="Holofoil" visible
      />,
      { spotlightRepository: limited('on') },
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith(paywall('grading_checks')));
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId('grading-analysis-sheet-limit')).toBeNull();
  });

  it('paywall off: the plain limit card, no paywall', async () => {
    renderWithProviders(
      <GradingCardScreen
        cardId="swsh7-215" cardNumber="215/203" imageUrl={null} name="Umbreon VMAX" onClose={jest.fn()}
        setName="Evolving Skies" source="card" variant="Holofoil"
      />,
      { spotlightRepository: limited('off') },
    );
    await screen.findByTestId('grading-card-limit');
    await act(async () => {});
    expect(push).not.toHaveBeenCalled();
  });
});

describe('free photos', () => {
  it.each([[0, 1, false], [1, 1, true], [2, 1, true], [null, 1, false], [3, null, false]])(
    '%p used of %p a day -> needs Pro: %p', (used, perDay, needsPro) => {
      expect(isPastFreePhotos(used, perDay)).toBe(needsPro);
    });
});

describe('Compare graders gate', () => {
  it('flag on, free: Compare graders is a Pro row that opens the paywall', async () => {
    renderCard('on');
    const toggle = await screen.findByTestId('grading-plan-card-graders-toggle');
    expect(toggle).toHaveTextContent(/Compare graders · Pro/);
    expect(screen.getByTestId('grading-plan-card-graders-locked')).toBeTruthy();
    fireEvent.press(toggle);
    expect(push).toHaveBeenCalledWith(paywall('compare_graders'));
    expect(screen.queryByTestId('grading-plan-card-graders-header')).toBeNull();
    // The "CGC: +$180 more" hint is a way in too.
    fireEvent.press(screen.getByTestId('grading-plan-card-alternative'));
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('flag off: Compare graders opens as today', async () => {
    renderCard('off');
    fireEvent.press(await screen.findByTestId('grading-plan-card-graders-toggle'));
    expect(screen.getByTestId('grading-plan-card-graders-header')).toBeTruthy();
    expect(screen.queryByTestId('grading-plan-card-graders-locked')).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(mockCapture).toHaveBeenCalledWith('pro_limit_would_hit', { gate: 'compare_graders', is_guest: false });
  });
});

describe('Compare graders, flag off with a server lock', () => {
  it('shows a plain Compare graders row and never the paywall', async () => {
    renderWithProviders(
      <GradingCardScreen
        cardId="swsh7-215"
        cardNumber="215/203"
        imageUrl={null}
        name="Umbreon VMAX"
        onClose={jest.fn()}
        setName="Evolving Skies"
        source="card"
        variant="Holofoil"
      />,
      { spotlightRepository: serverGatedFlagOff() },
    );
    const toggle = await screen.findByTestId('grading-plan-card-graders-toggle');
    await act(async () => {});
    expect(toggle).not.toHaveTextContent(/Pro/);
    expect(screen.queryByTestId('grading-plan-card-graders-locked')).toBeNull();
    expect(screen.queryByText(/Ekalight Pro/)).toBeNull();
    fireEvent.press(toggle);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByTestId('grading-plan-card-graders-header')).toBeTruthy();
  });
});

describe('eBay listing alerts gate', () => {
  it('flag on, free: the switch reads off and turning it on opens the paywall', async () => {
    renderWithProviders(<AlertSettingsSection />, { spotlightRepository: repository('on') });
    await waitFor(() => expect(screen.getByText(/Watched cards listed well below market · Pro/)).toBeTruthy());
    const toggle = screen.getByTestId('alert-settings-deals');
    expect(toggle.props.value).toBe(false);
    await act(async () => {
      fireEvent(toggle, 'valueChange', true);
    });
    expect(push).toHaveBeenCalledWith(paywall('listing_alerts'));
    expect(mockUpdatePrefs).not.toHaveBeenCalled();
  });

  it('flag off: the switch works as today', async () => {
    renderWithProviders(<AlertSettingsSection />, { spotlightRepository: repository('off') });
    const toggle = await screen.findByTestId('alert-settings-deals');
    await waitFor(() => expect(toggle.props.value).toBe(true));
    expect(screen.queryByText(/· Pro/)).toBeNull();
    await act(async () => {
      fireEvent(toggle, 'valueChange', false);
    });
    expect(push).not.toHaveBeenCalled();
    expect(mockUpdatePrefs).toHaveBeenCalledWith({ dealAlertsEnabled: false, timezone: 'UTC' });
  });
});
