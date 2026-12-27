import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { Alert, Linking as NativeLinking, Platform, StyleSheet } from 'react-native';

import { AccountScreen } from '@/features/auth/screens/account-screen';
import { __resetProEntitlementsForTests } from '@/features/monetization/pro-entitlement-store';
import { useAuth } from '@/providers/auth-provider';

import { createTestSpotlightRepository, renderWithProviders } from '../test-utils';

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
}));

jest.mock('expo-linking', () => ({
  canOpenURL: jest.fn(async () => true),
  openURL: jest.fn(async () => true),
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async () => true),
}));

const mockCanOpenURL = Linking.canOpenURL as jest.MockedFunction<typeof Linking.canOpenURL>;
const mockOpenURL = Linking.openURL as jest.MockedFunction<typeof Linking.openURL>;
const mockSetStringAsync = Clipboard.setStringAsync as jest.MockedFunction<
  typeof Clipboard.setStringAsync
>;

jest.mock('@/providers/auth-provider', () => ({
  useAuth: jest.fn(),
}));

describe('AccountScreen', () => {
  const push = jest.fn();
  const back = jest.fn();
  const signOut = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    __resetProEntitlementsForTests();

    (useRouter as jest.Mock).mockReturnValue({
      back,
      push,
    });
    (useAuth as jest.Mock).mockReturnValue({
      appleSignInAvailable: true,
      configurationIssue: null,
      currentUser: {
        adminEnabled: false,
        avatarURL: null,
        displayName: 'Collector',
        email: 'collector@example.com',
        id: 'user-1',
        labelerEnabled: false,
        providers: ['apple'],
      },
      errorMessage: null,
      isBusy: false,
      isConfigured: true,
      profileDraftName: '',
      setProfileDraftName: jest.fn(),
      signInWithApple: jest.fn(),
      signInWithGoogle: jest.fn(),
      signOut,
      state: 'authenticated',
      submitProfile: jest.fn(),
    });
  });

  it('has no export or import actions (export moved to Settings; imports removed)', () => {
    renderWithProviders(<AccountScreen />);

    expect(screen.queryByText('Done')).toBeNull();
    expect(screen.queryByText('Signed in with apple')).toBeNull();
    // Export lives on the Settings screen now — one place, not two. The
    // Collectr/TCGplayer import entry points were removed (code/backend remain).
    expect(screen.queryByTestId('account-export-csv')).toBeNull();
    expect(screen.queryByText('Export collection')).toBeNull();
    expect(screen.queryByTestId('account-import-tcgplayer')).toBeNull();
    expect(screen.queryByTestId('account-import-collectr')).toBeNull();
    expect(screen.queryByText('Import from TCGplayer')).toBeNull();
    expect(screen.queryByText('Import from Collectr')).toBeNull();
    // Control labels are Figma Body-medium (Medium 14) since the type-scale re-cut.
    expect(StyleSheet.flatten(screen.getByText('Sign out').props.style)).toMatchObject({
      fontFamily: 'SpotlightBodyMedium',
      fontSize: 14,
      lineHeight: 18,
    });
    expect(screen.queryByTestId('account-label-session')).toBeNull();
  });

  // App Store Guideline 1.2: a UGC app has to publish a contact method for
  // objectionable-content reports. These three tests are the guardrail on that
  // row — it must render, it must open mail, and it must never dead-end.
  it('renders the contact & support row', () => {
    renderWithProviders(<AccountScreen />);

    expect(screen.getByTestId('account-contact-support')).toBeTruthy();
    expect(screen.getByText('CONTACT & SUPPORT')).toBeTruthy();
    expect(screen.getByText('Contact support')).toBeTruthy();
    // The raw address stays hidden until we know mail can't be opened.
    expect(screen.queryByTestId('account-support-email')).not.toBeOnTheScreen();
  });

  it('routes to the blocked-accounts list — the only way to lift a block', () => {
    renderWithProviders(<AccountScreen />);

    expect(screen.getByText('SAFETY')).toBeTruthy();
    fireEvent.press(screen.getByTestId('account-blocked-accounts'));
    expect(push).toHaveBeenCalledWith('/account/blocked');
  });

  it('routes to the Use with AI screen', () => {
    renderWithProviders(<AccountScreen />);

    expect(screen.getByText('USE WITH AI')).toBeTruthy();
    fireEvent.press(screen.getByTestId('account-use-with-ai'));
    expect(push).toHaveBeenCalledWith('/account/ai');
  });

  it('opens a prefilled support mailto when a mail client exists', async () => {
    mockCanOpenURL.mockResolvedValue(true);

    renderWithProviders(<AccountScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('account-contact-support'));
    });

    // Subject carries app name + version so triage has context; body stays
    // empty because it would otherwise ship user PII to our inbox.
    const expectedUrl = `mailto:team@ekalight.com?subject=${encodeURIComponent(
      'Spotlight 1.0.0 — Support',
    )}`;
    await waitFor(() => {
      expect(mockOpenURL).toHaveBeenCalledWith(expectedUrl);
    });
    expect(screen.queryByTestId('account-support-email')).not.toBeOnTheScreen();
  });

  it('reveals a copyable address when no mail client can handle the mailto', async () => {
    mockCanOpenURL.mockResolvedValue(false);

    renderWithProviders(<AccountScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('account-contact-support'));
    });

    // The whole point of the fallback: the address is still reachable.
    const address = await screen.findByTestId('account-support-email');
    expect(address).toHaveTextContent('team@ekalight.com');
    expect(address.props.selectable).toBe(true);
    expect(mockOpenURL).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByTestId('account-support-copy'));
    });

    await waitFor(() => {
      expect(mockSetStringAsync).toHaveBeenCalledWith('team@ekalight.com');
    });
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('reveals the address when opening the mailto throws', async () => {
    mockCanOpenURL.mockResolvedValue(true);
    mockOpenURL.mockRejectedValue(new Error('no handler'));

    renderWithProviders(<AccountScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('account-contact-support'));
    });

    expect(await screen.findByTestId('account-support-email')).toHaveTextContent(
      'team@ekalight.com',
    );
  });

  // App Store Guideline 1.2 / 5.1.1: Terms and Privacy must be reachable from
  // inside the app, not only from the sign-up footer.
  it('opens the hosted Terms and Privacy pages from the Legal section', () => {
    renderWithProviders(<AccountScreen />);

    expect(screen.getByText('LEGAL')).toBeTruthy();

    fireEvent.press(screen.getByTestId('account-terms'));
    expect(mockOpenURL).toHaveBeenCalledWith(
      'https://ekalight.com/terms/',
    );

    fireEvent.press(screen.getByTestId('account-privacy'));
    expect(mockOpenURL).toHaveBeenCalledWith('https://ekalight.com/privacy/');
  });

  it('uses the shared left-aligned back button chrome', () => {
    renderWithProviders(<AccountScreen />);

    fireEvent.press(screen.getByTestId('account-close'));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('renders a destructive Delete Account action', () => {
    renderWithProviders(<AccountScreen />);

    expect(screen.getByTestId('account-delete')).toBeTruthy();
    expect(screen.getByText('Delete Account')).toBeTruthy();
  });

  it('deletes the account then signs out after confirming the alert', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const deleteAccount = jest.fn().mockResolvedValue({ deleted: true });
    const spotlightRepository = createTestSpotlightRepository({ deleteAccount });

    renderWithProviders(<AccountScreen />, { spotlightRepository });

    fireEvent.press(screen.getByTestId('account-delete'));

    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2];
    const destructiveButton = buttons?.find((button) => button.style === 'destructive');
    expect(destructiveButton).toBeDefined();

    await act(async () => {
      destructiveButton?.onPress?.();
    });

    await waitFor(() => {
      expect(deleteAccount).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1);
    });

    alertSpy.mockRestore();
  });

  describe('delete alert and Ekalight Pro', () => {
    const originalOS = Platform.OS;
    const BASE = 'This permanently deletes your account and your whole portfolio. This can’t be undone.';
    let alertSpy: jest.SpyInstance;
    beforeEach(() => {
      alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    });
    afterEach(() => {
      Platform.OS = originalOS;
      alertSpy.mockRestore();
    });

    async function pressDelete(pro: boolean, source: 'revenuecat' | 'grant' | null) {
      const getEntitlements = jest.fn(async () => ({
        pro,
        source,
        expiresAt: null,
        paywallEnabled: true,
        limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
        usage: { chatToday: 0, priceAlertCards: 0 },
      }));
      renderWithProviders(<AccountScreen />, { spotlightRepository: createTestSpotlightRepository({ getEntitlements }) });
      await waitFor(() => expect(getEntitlements).toHaveBeenCalled());
      await act(async () => undefined);
      fireEvent.press(screen.getByTestId('account-delete'));
      const [, message, buttons] = alertSpy.mock.calls[0] as Parameters<typeof Alert.alert>;
      return { message, buttons: buttons ?? [] };
    }

    it.each([
      ['ios', 'Apple', 'https://apps.apple.com/account/subscriptions'],
      ['android', 'Google', 'https://play.google.com/store/account/subscriptions'],
    ] as const)('warns a paying subscriber on %s that %s keeps billing, and opens the store page', async (os, store, url) => {
      Platform.OS = os;
      const openURL = jest.spyOn(NativeLinking, 'openURL').mockResolvedValue(true);
      const { message, buttons } = await pressDelete(true, 'revenuecat');
      expect(message).toBe(
        `${BASE}\n\nDeleting your account does not cancel Ekalight Pro. ${store} keeps billing you until you cancel the subscription.`,
      );
      expect(buttons.map((button) => button.text)).toEqual(['Cancel', 'Manage subscription', 'Delete']);
      await act(async () => buttons[1]?.onPress?.());
      expect(openURL).toHaveBeenCalledWith(url);
      openURL.mockRestore();
    });

    it.each([[false, null], [true, 'grant']] as const)('keeps the plain alert for pro=%p source=%p', async (pro, source) => {
      const { message, buttons } = await pressDelete(pro, source);
      expect(message).toBe(BASE);
      expect(buttons.map((button) => button.text)).toEqual(['Cancel', 'Delete']);
    });
  });

  it('hides the admin show-mode toggle AND whitelist editor for non-admin users', () => {
    renderWithProviders(<AccountScreen />);

    expect(screen.queryByTestId('account-show-mode-toggle')).toBeNull();
    expect(screen.queryByTestId('account-whitelist-input')).toBeNull();
    expect(screen.queryByTestId('account-whitelist-add')).toBeNull();
  });

  it('shows the card show mode toggle for the admin email and toggles it', async () => {
    (useAuth as jest.Mock).mockReturnValue({
      appleSignInAvailable: true,
      configurationIssue: null,
      currentUser: {
        adminEnabled: true,
        avatarURL: null,
        displayName: 'Stephen',
        email: 'stmchan8953@gmail.com',
        id: 'admin-1',
        labelerEnabled: true,
        providers: ['email'],
      },
      errorMessage: null,
      isBusy: false,
      isConfigured: true,
      profileDraftName: '',
      setProfileDraftName: jest.fn(),
      signInWithApple: jest.fn(),
      signInWithGoogle: jest.fn(),
      signOut,
      state: 'authenticated',
      submitProfile: jest.fn(),
    });

    const getAccessStatus = jest.fn().mockResolvedValue({
      accessOpen: true,
      allowed: true,
      isAdmin: true,
      showMode: { active: true, until: null, remainingSeconds: 0 },
    });
    const setCardShowMode = jest.fn().mockResolvedValue({ accessOpen: false });
    const spotlightRepository = createTestSpotlightRepository({
      getAccessStatus,
      setCardShowMode,
    });

    renderWithProviders(<AccountScreen />, { spotlightRepository });

    const toggle = await screen.findByTestId('account-show-mode-toggle');
    expect(toggle).toBeTruthy();

    await waitFor(() => {
      expect(getAccessStatus).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(toggle.props.value).toBe(true);
    });

    await act(async () => {
      fireEvent(toggle, 'valueChange', false);
    });

    await waitFor(() => {
      expect(setCardShowMode).toHaveBeenCalledWith(false);
    });
  });

  it('lets the admin whitelist a user by email', async () => {
    (useAuth as jest.Mock).mockReturnValue({
      appleSignInAvailable: true,
      configurationIssue: null,
      currentUser: {
        adminEnabled: true,
        avatarURL: null,
        displayName: 'Stephen',
        email: 'stmchan8953@gmail.com',
        id: 'admin-1',
        labelerEnabled: true,
        providers: ['email'],
      },
      errorMessage: null,
      isBusy: false,
      isConfigured: true,
      profileDraftName: '',
      setProfileDraftName: jest.fn(),
      signInWithApple: jest.fn(),
      signInWithGoogle: jest.fn(),
      signOut,
      state: 'authenticated',
      submitProfile: jest.fn(),
    });

    const getAccessWhitelist = jest.fn().mockResolvedValue({ emails: [] });
    const addAccessWhitelistEmail = jest
      .fn()
      .mockResolvedValue({ emails: ['friend@example.com'] });
    const spotlightRepository = createTestSpotlightRepository({
      getAccessWhitelist,
      addAccessWhitelistEmail,
    });

    renderWithProviders(<AccountScreen />, { spotlightRepository });

    const input = await screen.findByTestId('account-whitelist-input');
    fireEvent.changeText(input, 'friend@example.com');
    await act(async () => {
      fireEvent.press(screen.getByTestId('account-whitelist-add'));
    });

    await waitFor(() => {
      expect(addAccessWhitelistEmail).toHaveBeenCalledWith('friend@example.com');
    });
    expect(await screen.findByText('friend@example.com')).toBeTruthy();
  });

  it('does not sign out when account deletion fails', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const deleteAccount = jest.fn().mockRejectedValue(new Error('boom'));
    const spotlightRepository = createTestSpotlightRepository({ deleteAccount });

    renderWithProviders(<AccountScreen />, { spotlightRepository });

    fireEvent.press(screen.getByTestId('account-delete'));
    const destructiveButton = alertSpy.mock.calls[0][2]?.find(
      (button) => button.style === 'destructive',
    );
    await act(async () => {
      destructiveButton?.onPress?.();
    });

    await waitFor(() => {
      expect(deleteAccount).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledTimes(2);
    });
    expect(signOut).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });
});
