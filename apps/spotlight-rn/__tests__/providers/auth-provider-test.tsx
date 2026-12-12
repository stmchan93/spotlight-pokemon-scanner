describe('AuthProvider', () => {
  const originalEnv = process.env;

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
    jest.resetModules();
    jest.unmock('expo-linking');
    jest.unmock('@/features/auth/auth-service');
    jest.unmock('@/features/auth/guest-first-launch');
    jest.unmock('@/features/scanner/recent-captures-persistence');
    jest.unmock('@/lib/observability/posthog');
    jest.unmock('@/lib/supabase');
  });

  function renderAuthProvider({
    nodeEnv = 'development',
    authServiceOverrides,
    initialURL = null,
    // Default to a device that has signed in before, i.e. the ordinary
    // signed-out login flow. First-launch/guest tests opt into `false`, which
    // now (deferred mint on) means pending-guest rather than signed-out.
    hasSignedInBefore = true,
    // Deferring the mint is the shipped DEFAULT; the flag only exists as an
    // emergency rollback, so tests of the legacy eager mint must turn it off
    // explicitly (which also proves the rollback switch still works).
    deferGuestSession = true,
    // The scan-tray persistence module the provider hands a guest's tray off
    // through. Stubbed by default; pass the real module to test the hand-off
    // end to end against the fake tray DB.
    trayPersistence,
  }: {
    nodeEnv?: string;
    authServiceOverrides?: Record<string, unknown>;
    initialURL?: string | null;
    hasSignedInBefore?: boolean;
    deferGuestSession?: boolean;
    trayPersistence?: { handOffGuestTrayToAccount: (...args: any[]) => Promise<boolean> };
  } = {}) {
    process.env = {
      ...originalEnv,
      NODE_ENV: nodeEnv,
      EXPO_PUBLIC_SPOTLIGHT_DEFER_GUEST_SESSION: deferGuestSession ? '1' : '0',
    } as NodeJS.ProcessEnv;

    const capturePostHogEvent = jest.fn();
    const markHasSignedIn = jest.fn(async () => {});
    const linkRemove = jest.fn();
    const authUnsubscribe = jest.fn();
    let authStateChangeHandler:
      | ((event: string, session: any) => void)
      | null = null;
    let linkURLHandler: ((event: { url: string }) => void) | null = null;

    const defaultSession = {
      access_token: 'access-token',
      user: {
        email: 'collector@example.com',
        id: 'user-1',
      },
    } as any;

    class MockAuthCanceledError extends Error {}

    const authService = {
      AuthCanceledError: MockAuthCanceledError,
      bootstrapProfileIfNeeded: jest.fn(async () => {}),
      checkAppleSignInAvailability: jest.fn(async () => false),
      getAccessToken: jest.fn((session) => (session ? 'access-token' : null)),
      getConfigurationIssue: jest.fn(() => null),
      getCurrentSession: jest.fn(async () => null),
      getIsConfigured: jest.fn(() => true),
      getNeedsProfile: jest.fn((user) => !user.displayName),
      isAnonymousSession: jest.fn((session) => session?.user?.is_anonymous === true),
      isAuthCanceledError: jest.fn((error) => error instanceof MockAuthCanceledError),
      // Mirrors the real detector so URL-handler fallback tests behave like prod.
      isIdentityAlreadyLinkedError: jest.fn((error) =>
        error?.code === 'identity_already_exists'
        || (typeof error?.message === 'string' && error.message.toLowerCase().includes('already linked'))),
      fetchAuthUserError: jest.fn(async () => null),
      fetchProfile: jest.fn(async () => null),
      clearStoredSession: jest.fn(async () => {}),
      signInAnonymously: jest.fn(async () => null),
      signUpWithEmail: jest.fn(async () => ({ needsCode: true, session: null })),
      verifySignupCode: jest.fn(async () => null),
      convertAnonymousUserToEmailAccount: jest.fn(async () => ({ needsCode: true })),
      verifyAnonymousEmailConversion: jest.fn(async () => null),
      linkOAuthIdentityToCurrentUser: jest.fn(async () => null),
      linkAppleIdentityToCurrentUser: jest.fn(async () => null),
      resolveAppUserFromSession: jest.fn(async (session) => ({
        adminEnabled: false,
        avatarURL: null,
        displayName: 'Collector',
        email: session?.user?.email ?? 'collector@example.com',
        id: session?.user?.id ?? 'user-1',
        labelerEnabled: true,
        providers: ['google'],
      })),
      resolveEmailAuthMethod: jest.fn(async (): Promise<string> => 'password'),
      restoreSessionFromUrl: jest.fn(async () => null),
      signInWithApple: jest.fn(async () => null),
      signInWithGoogle: jest.fn(async () => null),
      signOut: jest.fn(async () => {}),
      updateProfile: jest.fn(async () => null),
      upsertProfile: jest.fn(async () => {}),
      ...authServiceOverrides,
    };

    jest.doMock('expo-linking', () => ({
      addEventListener: jest.fn((_event, callback) => {
        linkURLHandler = callback;
        return {
          callback,
          remove: linkRemove.mockImplementation(() => undefined),
        };
      }),
      getInitialURL: jest.fn(async () => initialURL),
    }));
    jest.doMock('@/features/auth/auth-service', () => authService);
    const tray = trayPersistence ?? { handOffGuestTrayToAccount: jest.fn(async () => true) };
    jest.doMock('@/features/scanner/recent-captures-persistence', () => tray);
    jest.doMock('@/lib/observability/posthog', () => ({
      capturePostHogEvent,
    }));
    jest.doMock('@/features/auth/guest-first-launch', () => ({
      hasEverSignedIn: jest.fn(async () => hasSignedInBefore),
      markHasSignedIn,
    }));
    jest.doMock('@/lib/supabase', () => ({
      supabase: {
        auth: {
          onAuthStateChange: jest.fn((callback) => {
            authStateChangeHandler = callback;
            return {
              data: {
                subscription: {
                  unsubscribe: authUnsubscribe,
                },
              },
            };
          }),
        },
      },
    }));

    let testingLibrary: typeof import('@testing-library/react-native/pure');
    let authModule: typeof import('@/providers/auth-provider');
    let view: ReturnType<typeof import('@testing-library/react-native/pure')['render']>;

    jest.isolateModules(() => {
      const React = require('react') as typeof import('react');
      const ReactNative = require('react-native') as typeof import('react-native');
      testingLibrary = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
      authModule = require('@/providers/auth-provider') as typeof import('@/providers/auth-provider');

      const { Pressable, Text, View } = ReactNative;
      const { AuthProvider, useAuth } = authModule;

      function Probe() {
        const auth = useAuth();
        const [emailMethod, setEmailMethod] = React.useState('unset');

        return React.createElement(
          View,
          null,
          React.createElement(Text, { testID: 'state' }, `state:${auth.state}`),
          React.createElement(Text, { testID: 'user' }, `user:${auth.currentUser?.id ?? 'none'}`),
          React.createElement(Text, { testID: 'handle' }, `handle:${auth.currentUser?.handle ?? 'none'}`),
          React.createElement(Text, { testID: 'followers' }, `followers:${auth.currentUser?.followerCount ?? 'unset'}`),
          React.createElement(Text, { testID: 'following' }, `following:${auth.currentUser?.followingCount ?? 'unset'}`),
          React.createElement(Text, { testID: 'cover' }, `cover:${auth.currentUser?.coverURL ?? 'none'}`),
          React.createElement(Text, { testID: 'profile' }, `profile:${auth.profileDraftName || '<empty>'}`),
          React.createElement(Text, { testID: 'error' }, `error:${auth.errorMessage ?? 'none'}`),
          React.createElement(Text, { testID: 'apple' }, `apple:${String(auth.appleSignInAvailable)}`),
          React.createElement(Text, { testID: 'configured' }, `configured:${String(auth.isConfigured)}`),
          React.createElement(Text, { testID: 'config-issue' }, `config:${auth.configurationIssue ?? 'none'}`),
          React.createElement(Text, { testID: 'token' }, `token:${auth.accessToken ?? 'none'}`),
          React.createElement(Text, { testID: 'live-token' }, `live-token:${auth.getAccessToken() ?? 'none'}`),
          React.createElement(Text, { testID: 'guest' }, `guest:${String(auth.isGuest)}`),
          React.createElement(Pressable, {
            testID: 'sign-up-email',
            onPress: () => {
              void auth.signUpEmail({
                email: 'new@example.com',
                fullName: 'New Trainer',
                password: 'hunter2hunter2',
              }).catch(() => {});
            },
          }),
          React.createElement(Pressable, {
            testID: 'verify-code',
            onPress: () => {
              void auth.verifyCode({
                code: '123456',
                email: 'new@example.com',
                fullName: 'New Trainer',
                password: 'hunter2hunter2',
              }).catch(() => {});
            },
          }),
          React.createElement(Pressable, {
            testID: 'ensure-guest-session',
            // Fired twice on purpose: the mint must be single-flight, or a burst
            // of gated actions would bill several anonymous MAUs for one device.
            onPress: () => {
              void auth.ensureGuestSession();
              void auth.ensureGuestSession();
            },
          }),
          React.createElement(Text, { testID: 'email-method' }, `method:${emailMethod}`),
          React.createElement(Pressable, {
            testID: 'resolve-email-method',
            onPress: () => {
              void auth.resolveEmailMethod('ash@example.com').then((method) => setEmailMethod(String(method)));
            },
          }),
          React.createElement(Pressable, { testID: 'sign-in-apple', onPress: () => { void auth.signInWithApple(); } }),
          React.createElement(Pressable, { testID: 'sign-in-google', onPress: () => { void auth.signInWithGoogle(); } }),
          React.createElement(Pressable, { testID: 'sign-out', onPress: () => { void auth.signOut(); } }),
          React.createElement(Pressable, { testID: 'set-empty-name', onPress: () => auth.setProfileDraftName('   ') }),
          React.createElement(Pressable, { testID: 'set-profile-name', onPress: () => auth.setProfileDraftName('  Misty  ') }),
          React.createElement(Pressable, { testID: 'submit-profile', onPress: () => { void auth.submitProfile(); } }),
          React.createElement(Pressable, { testID: 'submit-handle', onPress: () => { void auth.submitHandle('misty'); } }),
          React.createElement(Pressable, { testID: 'refresh-user', onPress: () => { void auth.refreshCurrentUser(); } }),
          React.createElement(Pressable, { testID: 'follow-one', onPress: () => auth.applyFollowingDelta(1) }),
        );
      }

      view = testingLibrary.render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(Probe),
        ),
      );
    });

    return {
      ...view!,
      act: testingLibrary!.act,
      authModule: authModule!,
      authService,
      authStateChangeHandler,
      authUnsubscribe,
      capturePostHogEvent,
      defaultSession,
      fireEvent: testingLibrary!.fireEvent,
      // Getter, not the value: the listener registers in an effect after render.
      getLinkURLHandler: () => linkURLHandler,
      linkRemove,
      markHasSignedIn,
      tray,
      waitFor: testingLibrary!.waitFor,
    };
  }

  it('bypasses auth in test runtime with a deterministic signed-in user', () => {
    const { authService, getByText } = renderAuthProvider({
      nodeEnv: 'test',
    });

    expect(getByText('state:signedIn')).toBeTruthy();
    expect(getByText('user:00000000-0000-0000-0000-000000000001')).toBeTruthy();
    expect(getByText('profile:UI Test User')).toBeTruthy();
    expect(getByText('token:none')).toBeTruthy();
    expect(authService.getCurrentSession).not.toHaveBeenCalled();
  });

  it('loads an existing session from the auth callback URL and cleans up subscriptions', async () => {
    const currentSession = {
      access_token: 'restored-token',
      user: {
        email: 'collector@example.com',
        id: 'collector-1',
      },
    } as any;
    const { authService, authUnsubscribe, getByText, linkRemove, unmount, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      initialURL: 'spotlight://login-callback',
      authServiceOverrides: {
        checkAppleSignInAvailability: jest.fn(async () => true),
        getConfigurationIssue: jest.fn(() => 'config issue'),
        getCurrentSession: jest.fn(async () => currentSession),
        getIsConfigured: jest.fn(() => false),
        getNeedsProfile: jest.fn(() => true),
        resolveAppUserFromSession: jest.fn(async () => ({
          adminEnabled: false,
          avatarURL: null,
          displayName: null,
          email: 'collector@example.com',
          id: 'collector-1',
          labelerEnabled: true,
          providers: ['google'],
        })),
        restoreSessionFromUrl: jest.fn(async () => currentSession),
      },
    });

    await waitFor(() => {
      expect(getByText('state:needsProfile')).toBeTruthy();
    });

    expect(getByText('apple:true')).toBeTruthy();
    expect(getByText('configured:false')).toBeTruthy();
    expect(getByText('config:config issue')).toBeTruthy();
    expect(getByText('token:access-token')).toBeTruthy();
    expect(getByText('profile:<empty>')).toBeTruthy();
    expect(authService.restoreSessionFromUrl).toHaveBeenCalledWith('spotlight://login-callback');

    unmount();
    expect(linkRemove).toHaveBeenCalledTimes(1);
    expect(authUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it('signs in with Google, handles auth subscription updates, and signs out cleanly', async () => {
    jest.useFakeTimers();

    const currentSession = {
      access_token: 'google-token',
      user: {
        email: 'trainer@example.com',
        id: 'trainer-1',
      },
    } as any;
    const resolveAppUserFromSession = jest.fn(async () => ({
      adminEnabled: false,
      avatarURL: null,
      displayName: 'Trainer',
      email: 'trainer@example.com',
      id: 'trainer-1',
      labelerEnabled: true,
      providers: ['google'],
    }));

    const {
      act,
      authService,
      authStateChangeHandler,
      capturePostHogEvent,
      fireEvent,
      getByTestId,
      getByText,
      waitFor,
    } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession,
        signInWithGoogle: jest.fn(async () => currentSession),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });

    expect(authService.bootstrapProfileIfNeeded).toHaveBeenCalledWith(currentSession.user, null, null);
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_succeeded', {
      provider: 'google',
    });

    await act(async () => {
      const nextHandler = authStateChangeHandler as ((event: string, session: any) => void) | null;
      if (nextHandler) {
        nextHandler('TOKEN_REFRESHED', currentSession);
      }
      jest.runAllTimers();
    });

    await waitFor(() => {
      expect(resolveAppUserFromSession).toHaveBeenCalledWith(
        currentSession,
        expect.objectContaining({ onLateProfile: expect.any(Function) }),
      );
    });

    fireEvent.press(getByTestId('sign-out'));

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    expect(authService.signOut).toHaveBeenCalledTimes(1);
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_out');
  });

  it('signs in with Apple and records the success event', async () => {
    const currentSession = {
      access_token: 'apple-token',
      user: {
        email: 'apple@example.com',
        id: 'apple-1',
      },
    } as any;
    const { authService, capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession: jest.fn(async () => ({
          adminEnabled: false,
          avatarURL: null,
          displayName: 'Apple Trainer',
          email: 'apple@example.com',
          id: 'apple-1',
          labelerEnabled: true,
          providers: ['apple'],
        })),
        signInWithApple: jest.fn(async () => currentSession),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    await fireEvent.press(getByTestId('sign-in-apple'));

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });

    expect(authService.signInWithApple).toHaveBeenCalledTimes(1);
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_succeeded', {
      provider: 'apple',
    });
  });

  it('suppresses auth errors for canceled Apple sign-in attempts', async () => {
    const canceledError = new Error('canceled');
    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        isAuthCanceledError: jest.fn((error) => error === canceledError),
        signInWithApple: jest.fn(async () => {
          throw canceledError;
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    await fireEvent.press(getByTestId('sign-in-apple'));

    await waitFor(() => {
      expect(getByText('error:none')).toBeTruthy();
    });
    expect(capturePostHogEvent).not.toHaveBeenCalledWith('auth_sign_in_failed', expect.anything());
  });

  it('surfaces sign-in failures and records the PostHog failure event', async () => {
    const captureError = new Error('google boom');
    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        signInWithGoogle: jest.fn(async () => {
          throw captureError;
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));

    await waitFor(() => {
      expect(getByText('error:google boom')).toBeTruthy();
    });

    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_failed', {
      provider: 'google',
      reason_class: 'Error',
      error_code: null,
      error_message: 'google boom',
    });
  });

  it('logs the native Google error code, and nothing on a Google cancel', async () => {
    const nativeError = Object.assign(new Error("Google sign-in didn't work on this device. Try again, or use email instead."), {
      name: 'GoogleNativeSignInError',
      code: 'google_native:10',
    });
    let cancelNext = false;
    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor, authService } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        signInWithGoogle: jest.fn(async () => {
          throw cancelNext ? new authService.AuthCanceledError() : nativeError;
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));
    await waitFor(() => {
      expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_failed', {
        provider: 'google',
        reason_class: 'GoogleNativeSignInError',
        error_code: 'google_native:10',
        error_message: nativeError.message,
      });
    });

    capturePostHogEvent.mockClear();
    cancelNext = true;
    fireEvent.press(getByTestId('sign-in-google'));
    await waitFor(() => {
      expect(getByText('error:none')).toBeTruthy();
    });
    expect(capturePostHogEvent).not.toHaveBeenCalledWith('auth_sign_in_failed', expect.anything());
  });

  it('ERR_REQUEST_UNKNOWN: says Apple is not set up on this iPhone and logs the code', async () => {
    // Apple's native sheet fails on-device with a coded error (never reaches Supabase).
    const appleError = Object.assign(new Error('The authorization attempt failed for an unknown reason'), {
      code: 'ERR_REQUEST_UNKNOWN',
    });
    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        signInWithApple: jest.fn(async () => {
          throw appleError;
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-apple'));

    await waitFor(() => {
      expect(getByText("error:Apple sign-in isn't set up on this iPhone. Check Settings › your name, or continue with Google.")).toBeTruthy();
    });
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_failed', {
      provider: 'apple',
      reason_class: 'Error',
      error_code: 'ERR_REQUEST_UNKNOWN',
      error_message: 'The authorization attempt failed for an unknown reason',
    });
  });

  it('other Apple failures keep the generic try-another-method message', async () => {
    const appleError = Object.assign(new Error('The operation couldn’t be completed. (AuthorizationError error 1004.)'), {
      code: 'ERR_REQUEST_FAILED',
    });
    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        signInWithApple: jest.fn(async () => {
          throw appleError;
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-apple'));

    await waitFor(() => {
      expect(getByText("error:Apple sign-in didn't work on this device. Try Google or email instead.")).toBeTruthy();
    });
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_failed', expect.objectContaining({
      provider: 'apple',
      error_code: 'ERR_REQUEST_FAILED',
    }));
  });

  it('GUEST: ERR_REQUEST_UNKNOWN from the Apple link path shows the not-set-up message', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const { authService, capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => guestSession),
        getNeedsProfile: jest.fn(() => false),
        linkAppleIdentityToCurrentUser: jest.fn(async () => {
          throw Object.assign(new Error('The authorization attempt failed for an unknown reason'), {
            code: 'ERR_REQUEST_UNKNOWN',
          });
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-apple'));

    await waitFor(() => {
      expect(getByText("error:Apple sign-in isn't set up on this iPhone. Check Settings › your name, or continue with Google.")).toBeTruthy();
    });
    expect(authService.signInWithApple).not.toHaveBeenCalled();
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_failed', expect.objectContaining({
      provider: 'apple',
      error_code: 'ERR_REQUEST_UNKNOWN',
    }));
  });

  it('resolveEmailMethod returns the RPC method and records it without the email', async () => {
    const { authService, capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        resolveEmailAuthMethod: jest.fn(async () => 'google'),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('resolve-email-method'));

    await waitFor(() => {
      expect(getByText('method:google')).toBeTruthy();
    });
    expect(authService.resolveEmailAuthMethod).toHaveBeenCalledWith('ash@example.com');
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_email_method_resolved', { method: 'google' });
  });

  it('resolveEmailMethod resolves null (no error shown) when the RPC fails', async () => {
    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        resolveEmailAuthMethod: jest.fn(async () => {
          throw new Error('Could not find the function public.email_auth_method');
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('resolve-email-method'));

    await waitFor(() => {
      expect(getByText('method:null')).toBeTruthy();
    });
    expect(getByText('error:none')).toBeTruthy();
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_email_method_resolved', { method: 'unavailable' });
  });

  it('surfaces restore-session callback failures from the incoming auth URL', async () => {
    const { getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      initialURL: 'spotlight://login-callback',
      authServiceOverrides: {
        restoreSessionFromUrl: jest.fn(async () => {
          throw new Error('callback restore failed');
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('error:callback restore failed')).toBeTruthy();
    });
  });

  it('falls back to the signed-out state when initial session bootstrap throws', async () => {
    const { getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => {
          throw new Error('secure store unavailable');
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
      expect(getByText('error:secure store unavailable')).toBeTruthy();
    });
  });

  it('signs out silently (no error banner) when the refresh token has expired', async () => {
    const { getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => {
          throw new Error('Invalid Refresh Token: Refresh Token Not Found');
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
      // Expected logout — no scary notification on the sign-in screen.
      expect(getByText('error:none')).toBeTruthy();
    });
  });

  it('validates blank profile submissions and completes profile setup when a name is provided', async () => {
    const currentSession = {
      access_token: 'profile-token',
      user: {
        email: 'misty@example.com',
        id: 'misty-1',
      },
    } as any;
    const resolveAppUserFromSession = jest.fn()
      .mockResolvedValueOnce({
        adminEnabled: false,
        avatarURL: 'https://cdn.spotlight.test/misty.png',
        displayName: null,
        email: 'misty@example.com',
        id: 'misty-1',
        labelerEnabled: true,
        providers: ['google'],
      })
      .mockResolvedValueOnce({
        adminEnabled: false,
        avatarURL: 'https://cdn.spotlight.test/misty.png',
        displayName: 'Misty',
        email: 'misty@example.com',
        id: 'misty-1',
        labelerEnabled: true,
        providers: ['google'],
      });

    const { authService, capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => currentSession),
        getNeedsProfile: jest.fn((user) => !user.displayName),
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('state:needsProfile')).toBeTruthy();
    });

    fireEvent.press(getByTestId('set-empty-name'));
    fireEvent.press(getByTestId('submit-profile'));

    expect(getByText('error:Enter a display name to continue.')).toBeTruthy();

    fireEvent.press(getByTestId('set-profile-name'));
    fireEvent.press(getByTestId('submit-profile'));

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });

    expect(authService.upsertProfile).toHaveBeenCalledWith(
      'misty-1',
      'Misty',
      'https://cdn.spotlight.test/misty.png',
    );
    expect(getByText('profile:  Misty  ')).toBeTruthy();
    expect(capturePostHogEvent).toHaveBeenCalledWith('profile_completed');
  });

  it('returns early when submitProfile is triggered without a current user', async () => {
    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('submit-profile'));

    expect(authService.upsertProfile).not.toHaveBeenCalled();
    expect(getByText('state:signedOut')).toBeTruthy();
  });

  it('surfaces sign-out failures through the shared auth action wrapper', async () => {
    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signOut: jest.fn(async () => {
          throw new Error('sign out failed');
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-out'));

    await waitFor(() => {
      expect(getByText('error:sign out failed')).toBeTruthy();
    });
    expect(capturePostHogEvent).not.toHaveBeenCalledWith('auth_sign_out');
  });

  it('lands an anonymous (guest) session on signedIn as a synthetic Guest, skipping the profile fetch', async () => {
    jest.useFakeTimers();
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const resolveAppUserFromSession = jest.fn();

    const { act, authStateChangeHandler, getByText, waitFor } = renderAuthProvider({
      nodeEnv: 'development',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    await act(async () => {
      const handler = authStateChangeHandler as ((event: string, session: any) => void) | null;
      handler?.('SIGNED_IN', guestSession);
      jest.runAllTimers();
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });
    // Synthetic Guest user; the profile fetch is skipped for anonymous sessions
    // (a guest has no display-name source and must not be trapped on the
    // profile-completion screen).
    expect(getByText('user:guest-1')).toBeTruthy();
    expect(resolveAppUserFromSession).not.toHaveBeenCalled();
  });

  it('ROLLBACK (flag off): first launch signs in anonymously and lands on the guest scanner', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const signInAnonymously = jest.fn(async () => guestSession);
    const resolveAppUserFromSession = jest.fn();

    const { getByText, markHasSignedIn, waitFor } = renderAuthProvider({
      deferGuestSession: false,
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously,
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });
    expect(signInAnonymously).toHaveBeenCalledTimes(1);
    expect(getByText('user:guest-1')).toBeTruthy();
    // A guest does NOT get a profile fetch, and does NOT set the has-signed-in
    // flag (so it only ever flips on a real login).
    expect(resolveAppUserFromSession).not.toHaveBeenCalled();
    expect(markHasSignedIn).not.toHaveBeenCalled();
  });

  // Supabase bills per Monthly Active User and an anonymous user is a billable
  // MAU, so opening the app must not create one.
  it('DEFAULT: first launch enters guest mode WITHOUT creating an anonymous user', async () => {
    const signInAnonymously = jest.fn(async () => {
      throw new Error('signInAnonymously must not run on app open');
    });

    const { getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });
    expect(signInAnonymously).not.toHaveBeenCalled();
    // Guest mode is fully live in the UI, it just has no server identity yet.
    expect(getByText('guest:true')).toBeTruthy();
    expect(getByText('token:none')).toBeTruthy();
  });

  it('DEFERRED MINT: ensureGuestSession mints exactly once and lands the guest session', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const signInAnonymously = jest.fn(async () => guestSession);

    const { fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });

    fireEvent.press(getByTestId('ensure-guest-session'));

    await waitFor(() => {
      expect(getByText('user:guest-1')).toBeTruthy();
    });
    // Two concurrent calls, ONE anonymous user.
    expect(signInAnonymously).toHaveBeenCalledTimes(1);
    expect(getByText('guest:true')).toBeTruthy();
    expect(getByText('token:access-token')).toBeTruthy();
  });

  // The anonymous-identity churn metric is hooked in exactly ONE place —
  // `signInAnonymously()` in auth-service, the only function that mints an
  // anonymous user. A second hook here would double-count every mint (and the
  // eager rollback path would still be missed), so the provider must stay silent.
  it('DEFERRED MINT: the provider does not report the mint itself (single hook point)', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;

    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously: jest.fn(async () => guestSession),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });

    fireEvent.press(getByTestId('ensure-guest-session'));

    await waitFor(() => {
      expect(getByText('user:guest-1')).toBeTruthy();
    });

    expect(capturePostHogEvent).not.toHaveBeenCalledWith(
      'auth_anonymous_identity_minted',
      expect.anything(),
    );
    // Same rule, restated for the guest-funnel work: the provider must not grow
    // its own mint event either. `auth_anonymous_identity_minted` is the one.
    expect(capturePostHogEvent).not.toHaveBeenCalledWith(
      'guest_session_minted',
      expect.anything(),
    );
  });

  /*
    ─────────────────────────────────────────────────────────────────────────
    THE GUEST FUNNEL IS A BILLING QUESTION.
    ─────────────────────────────────────────────────────────────────────────
    An anonymous user is a billable Supabase MAU, so a guest who is minted and
    never converts is a cost with nothing on the other side. These lock the two
    ends of that measurement: the free denominator, and the return.
  */
  it('GUEST FUNNEL: entering guest mode reports the free denominator', async () => {
    const { capturePostHogEvent, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });
    expect(capturePostHogEvent).toHaveBeenCalledWith('guest_mode_entered');
  });

  it('GUEST FUNNEL: a pending guest who converts before ever minting cost nothing', async () => {
    const realSession = {
      access_token: 'google-token',
      user: { email: 'trainer@example.com', id: 'trainer-1' },
    } as any;

    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        getNeedsProfile: jest.fn(() => false),
        signInWithGoogle: jest.fn(async () => realSession),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));

    await waitFor(() => {
      expect(getByText('user:trainer-1')).toBeTruthy();
    });

    expect(capturePostHogEvent).toHaveBeenCalledWith(
      'guest_converted',
      expect.objectContaining({
        // Nothing was ever minted, so there is no duplicate to worry about and
        // this conversion never appeared on a Supabase bill as a guest.
        had_minted_session: false,
        preserved_identity: true,
        provider: 'google',
      }),
    );
  });

  /*
    THE EXPENSIVE MISTAKE THIS WATCHES FOR. Converting a guest by creating a NEW
    user instead of upgrading the anonymous one bills the same human twice.

    The shipped path does the right thing — a minted guest signing in with
    Google goes through `linkOAuthIdentityToCurrentUser`, which keeps the same
    Supabase uuid — and this pins that, so `preserved_identity` reads true.

    That is exactly why the property is worth sending. It costs nothing while
    the path stays correct, and it is the only thing that would notice from the
    outside if a future change quietly swapped the link for a fresh sign-up.
    If the ratio in PostHog is ever below ~1.0, this is what broke.
  */
  it('GUEST FUNNEL: converting a minted guest keeps the same Supabase user', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;

    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => guestSession),
        getNeedsProfile: jest.fn(() => false),
        linkOAuthIdentityToCurrentUser: jest.fn(async () => ({
          access_token: 'linked-token',
          user: { id: 'guest-1', email: 'linked@example.com', is_anonymous: false },
        })),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));

    await waitFor(() => {
      expect(capturePostHogEvent).toHaveBeenCalledWith(
        'guest_converted',
        expect.objectContaining({
          // They cost a billable MAU as a guest, and that same user is now a
          // real account — one person, one Supabase user, converted.
          had_minted_session: true,
          preserved_identity: true,
        }),
      );
    });
    expect(getByText('user:guest-1')).toBeTruthy();
  });

  it('GUEST FUNNEL: guest_converted fires ONCE when the sign-in delivers the session several times', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const linkedSession = {
      access_token: 'linked-token',
      user: { id: 'guest-1', email: 'linked@example.com', is_anonymous: false },
    } as any;
    // A slow profile read: every auth event lands while the first is awaiting it.
    let releaseProfile: () => void = () => {};
    const profileGate = new Promise<void>((resolve) => {
      releaseProfile = resolve;
    });
    const resolveAppUserFromSession = jest.fn(async (session: any) => {
      await profileGate;
      return {
        adminEnabled: false,
        avatarURL: null,
        displayName: 'Collector',
        email: session.user.email,
        id: session.user.id,
        labelerEnabled: false,
        providers: ['google'],
      };
    });

    const { act, authStateChangeHandler, capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => guestSession),
        getNeedsProfile: jest.fn(() => false),
        linkOAuthIdentityToCurrentUser: jest.fn(async () => linkedSession),
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));
    await act(async () => {
      const handler = authStateChangeHandler as ((event: string, session: any) => void) | null;
      handler?.('SIGNED_IN', linkedSession);
      handler?.('USER_UPDATED', linkedSession);
      handler?.('TOKEN_REFRESHED', linkedSession);
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await act(async () => {
      releaseProfile();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    await waitFor(() => {
      expect(getByText('user:guest-1')).toBeTruthy();
    });
    const conversions = capturePostHogEvent.mock.calls.filter(([name]) => name === 'guest_converted');
    expect(conversions).toHaveLength(1);
    expect(conversions[0][1]).toEqual(expect.objectContaining({ preserved_identity: true }));
    // The burst shared one profile read for the same user.
    expect(resolveAppUserFromSession).toHaveBeenCalledTimes(1);
  });

  it('GUEST FUNNEL: an ordinary signed-out login is NOT a conversion', async () => {
    const realSession = {
      access_token: 'google-token',
      user: { email: 'trainer@example.com', id: 'trainer-1' },
    } as any;

    const { capturePostHogEvent, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: true,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        getNeedsProfile: jest.fn(() => false),
        signInWithGoogle: jest.fn(async () => realSession),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));
    await waitFor(() => {
      expect(getByText('user:trainer-1')).toBeTruthy();
    });

    expect(capturePostHogEvent).not.toHaveBeenCalledWith(
      'guest_converted',
      expect.anything(),
    );
  });

  it('DEFERRED MINT: a failed mint keeps the user in guest mode instead of ejecting to login', async () => {
    const signInAnonymously = jest.fn(async () => {
      throw new Error('Anonymous sign-ins are disabled');
    });

    const { fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });

    fireEvent.press(getByTestId('ensure-guest-session'));

    await waitFor(() => {
      expect(signInAnonymously).toHaveBeenCalled();
    });
    expect(getByText('state:signedIn')).toBeTruthy();
    expect(getByText('guest:true')).toBeTruthy();
  });

  it('DEFERRED MINT: a returning device still goes straight to the login screen', async () => {
    const signInAnonymously = jest.fn();

    const { getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: true,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });
    expect(signInAnonymously).not.toHaveBeenCalled();
    expect(getByText('guest:false')).toBeTruthy();
  });

  it('RETURNING USER (has signed in before): shows the login screen and does NOT create a guest', async () => {
    const signInAnonymously = jest.fn(async () => {
      throw new Error('signInAnonymously must not be called for a returning device');
    });

    const { getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: true,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });
    expect(signInAnonymously).not.toHaveBeenCalled();
  });

  it('ROLLBACK (flag off): anonymous sign-in failure (dashboard toggle off) drops to the login screen', async () => {
    const signInAnonymously = jest.fn(async () => {
      throw new Error('Anonymous sign-ins are disabled');
    });

    const { getByText, waitFor } = renderAuthProvider({
      deferGuestSession: false,
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });
    expect(signInAnonymously).toHaveBeenCalledTimes(1);
  });

  it('marks the has-signed-in flag when a real (non-anonymous) session is observed', async () => {
    jest.useFakeTimers();
    const realSession = {
      access_token: 'real-token',
      user: { id: 'trainer-1', email: 'trainer@example.com', is_anonymous: false },
    } as any;

    const { act, authStateChangeHandler, getByText, markHasSignedIn, waitFor } = renderAuthProvider({
      hasSignedInBefore: true,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession: jest.fn(async () => ({
          adminEnabled: false,
          avatarURL: null,
          displayName: 'Trainer',
          email: 'trainer@example.com',
          id: 'trainer-1',
          labelerEnabled: false,
          providers: ['email'],
        })),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    await act(async () => {
      const handler = authStateChangeHandler as ((event: string, session: any) => void) | null;
      handler?.('SIGNED_IN', realSession);
      jest.runAllTimers();
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });
    expect(markHasSignedIn).toHaveBeenCalled();
  });

  // The token has to be readable the INSTANT the session lands: the scan that
  // triggered the mint is already running inside a closure built before it, so a
  // render-snapshot token would send that first guest scan out unauthenticated.
  it('DEFERRED MINT: getAccessToken() reports the minted token without waiting for a render', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;

    const { fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        signInAnonymously: jest.fn(async () => guestSession),
      },
    });

    await waitFor(() => {
      expect(getByText('live-token:none')).toBeTruthy();
    });

    fireEvent.press(getByTestId('ensure-guest-session'));

    await waitFor(() => {
      expect(getByText('live-token:access-token')).toBeTruthy();
    });
  });

  it('GUEST SIGNUP: converts the anonymous user in place and never calls signUp', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    // Same uuid, no longer anonymous — that is the whole point of the flow.
    const convertedSession = {
      access_token: 'converted-token',
      user: { id: 'guest-1', email: 'new@example.com', is_anonymous: false },
    } as any;

    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => guestSession),
        getNeedsProfile: jest.fn(() => false),
        verifyAnonymousEmailConversion: jest.fn(async () => convertedSession),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-up-email'));

    await waitFor(() => {
      expect(authService.convertAnonymousUserToEmailAccount).toHaveBeenCalledWith({
        email: 'new@example.com',
        fullName: 'New Trainer',
      });
    });
    // signUp() would mint a SECOND uuid, orphaning every scan this guest owns.
    expect(authService.signUpWithEmail).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('verify-code'));

    await waitFor(() => {
      expect(getByText('guest:false')).toBeTruthy();
    });
    expect(authService.verifyAnonymousEmailConversion).toHaveBeenCalledWith({
      code: '123456',
      email: 'new@example.com',
      fullName: 'New Trainer',
      password: 'hunter2hunter2',
    });
    expect(authService.verifySignupCode).not.toHaveBeenCalled();
    // Same uuid before and after: the guest keeps their scans.
    expect(getByText('user:guest-1')).toBeTruthy();
  });

  it('GUEST SIGNUP: links Apple and Google to the existing anonymous user', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const linkedSession = {
      access_token: 'linked-token',
      user: { id: 'guest-1', email: 'linked@example.com', is_anonymous: false },
    } as any;

    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => guestSession),
        getNeedsProfile: jest.fn(() => false),
        linkAppleIdentityToCurrentUser: jest.fn(async () => linkedSession),
        linkOAuthIdentityToCurrentUser: jest.fn(async () => linkedSession),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    await fireEvent.press(getByTestId('sign-in-apple'));

    await waitFor(() => {
      expect(authService.linkAppleIdentityToCurrentUser).toHaveBeenCalledTimes(1);
    });
    expect(authService.signInWithApple).not.toHaveBeenCalled();
    expect(getByText('user:guest-1')).toBeTruthy();
  });

  it('GUEST SIGNUP: Google links to the anonymous user instead of signing in fresh', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;

    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => guestSession),
        getNeedsProfile: jest.fn(() => false),
        linkOAuthIdentityToCurrentUser: jest.fn(async () => ({
          access_token: 'linked-token',
          user: { id: 'guest-1', email: 'linked@example.com', is_anonymous: false },
        })),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));

    await waitFor(() => {
      expect(authService.linkOAuthIdentityToCurrentUser).toHaveBeenCalledWith('google', expect.anything());
    });
    expect(authService.signInWithGoogle).not.toHaveBeenCalled();
    expect(getByText('user:guest-1')).toBeTruthy();
  });

  // A signed-out visitor is NOT a guest: signUp is correct for them, and the
  // conversion helpers (which mutate the current user) must stay away.
  it('SIGNED-OUT SIGNUP: still creates a brand new account, untouched by the guest path', async () => {
    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-up-email'));

    await waitFor(() => {
      expect(authService.signUpWithEmail).toHaveBeenCalledTimes(1);
    });
    expect(authService.convertAnonymousUserToEmailAccount).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('verify-code'));

    await waitFor(() => {
      expect(authService.verifySignupCode).toHaveBeenCalledTimes(1);
    });
    expect(authService.verifyAnonymousEmailConversion).not.toHaveBeenCalled();
  });

  // A PENDING guest owns nothing (no Supabase user was ever minted), so there is
  // nothing to preserve — and taking the normal signup path means they never
  // cost an anonymous MAU at all.
  it('PENDING GUEST SIGNUP: takes the normal signup path, no anonymous user involved', async () => {
    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      hasSignedInBefore: false,
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-up-email'));

    await waitFor(() => {
      expect(authService.signUpWithEmail).toHaveBeenCalledTimes(1);
    });
    expect(authService.signInAnonymously).not.toHaveBeenCalled();
    expect(authService.convertAnonymousUserToEmailAccount).not.toHaveBeenCalled();
  });

  /*
    ANDROID OAUTH-AFTER-SCAN (checklist line 97). On Android the OAuth result
    arrives on the DEEP LINK, not the awaited browser session. When the
    guest→account link fails because the Google identity already belongs to an
    existing account, the URL handler must run the same fallback the awaited
    iOS path has: abandon the guest, sign into the account that initiated.
  */
  it('ANDROID DEEP LINK: an identity-already-linked callback falls back to a plain provider sign-in', async () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const accountSession = {
      access_token: 'account-token',
      user: { id: 'owner-1', email: 'owner@example.com' },
    } as any;

    const {
      act,
      authService,
      capturePostHogEvent,
      fireEvent,
      getByTestId,
      getByText,
      getLinkURLHandler,
      waitFor,
    } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => guestSession),
        getNeedsProfile: jest.fn(() => false),
        // Browser takeover: the awaited path resolves null; the result arrives
        // on the deep link below.
        linkOAuthIdentityToCurrentUser: jest.fn(async () => null),
        restoreSessionFromUrl: jest.fn(async () => {
          throw new Error('Identity is already linked to another user');
        }),
        signInWithGoogle: jest.fn(async () => accountSession),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });

    fireEvent.press(getByTestId('sign-in-google'));

    await waitFor(() => {
      expect(authService.linkOAuthIdentityToCurrentUser).toHaveBeenCalledWith('google', expect.anything());
    });

    await act(async () => {
      getLinkURLHandler()?.({
        url: 'spotlight://login-callback?error=server_error&error_description=Identity+is+already+linked+to+another+user',
      });
    });

    await waitFor(() => {
      expect(getByText('user:owner-1')).toBeTruthy();
    });
    // The fallback is the PLAIN provider sign-in — the account wins, the guest
    // is abandoned — and lands signed in with no error banner.
    expect(authService.signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(authService.bootstrapProfileIfNeeded).toHaveBeenCalledWith(accountSession.user, null, null);
    expect(getByText('state:signedIn')).toBeTruthy();
    expect(getByText('error:none')).toBeTruthy();
    expect(capturePostHogEvent).toHaveBeenCalledWith('auth_sign_in_succeeded', {
      provider: 'google',
    });
  });

  /*
    GUEST → EXISTING ACCOUNT (2026-11-21 repro): a guest with scans taps ADD,
    then "Continue with Google" with a Google account that already has an
    Ekalight account. One Google prompt, and the tray comes along.
  */
  describe('GUEST → EXISTING ACCOUNT', () => {
    const guestSession = {
      access_token: 'anon-token',
      user: { id: 'guest-1', is_anonymous: true },
    } as any;
    const accountSession = {
      access_token: 'account-token',
      user: { id: 'owner-1', email: 'owner@example.com' },
    } as any;

    it('native: the service signs in with the same token; no second sign-in, tray handed off', async () => {
      const { authService, capturePostHogEvent, fireEvent, getByTestId, getByText, tray, waitFor } = renderAuthProvider({
        authServiceOverrides: {
          getCurrentSession: jest.fn(async () => guestSession),
          getNeedsProfile: jest.fn(() => false),
          // What the native path does on a link conflict: flag it, then sign in.
          linkOAuthIdentityToCurrentUser: jest.fn(async (_provider: string, options: any) => {
            options?.onExistingAccountDetected?.();
            return accountSession;
          }),
        },
      });

      await waitFor(() => {
        expect(getByText('guest:true')).toBeTruthy();
      });
      fireEvent.press(getByTestId('sign-in-google'));

      await waitFor(() => {
        expect(getByText('user:owner-1')).toBeTruthy();
      });
      expect(authService.linkOAuthIdentityToCurrentUser).toHaveBeenCalledTimes(1);
      expect(authService.signInWithGoogle).not.toHaveBeenCalled();
      expect(tray.handOffGuestTrayToAccount).toHaveBeenCalledTimes(1);
      expect(tray.handOffGuestTrayToAccount).toHaveBeenCalledWith('guest-1', 'owner-1');
      expect(capturePostHogEvent).toHaveBeenCalledWith('guest_converted', expect.objectContaining({
        existing_account: true,
        had_minted_session: true,
        preserved_identity: false,
      }));
      expect(getByText('error:none')).toBeTruthy();
    });

    it('the guest\'s scan tray rows are there for the account after sign-in (real tray DB)', async () => {
      const persistence = require('@/features/scanner/recent-captures-persistence') as typeof import('@/features/scanner/recent-captures-persistence');
      const { seedTrayRows } = require('../../test-support/scan-tray-db') as typeof import('../../test-support/scan-tray-db');
      persistence.__resetRecentCapturesPersistenceForTests();
      await seedTrayRows('guest-1', [
        { id: 'scan-row-2', mode: 'raw', candidates: [], activeCandidateIndex: 0, scanID: 'scan-2', normalizedImageUri: 'file:///scans/2.jpg', uri: '' },
        { id: 'scan-row-1', mode: 'raw', candidates: [], activeCandidateIndex: 0, scanID: 'scan-1', normalizedImageUri: 'file:///scans/1.jpg', uri: '' },
      ]);
      persistence.setRecentCapturesOwner('guest-1');

      const { fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
        trayPersistence: persistence,
        authServiceOverrides: {
          getCurrentSession: jest.fn(async () => guestSession),
          getNeedsProfile: jest.fn(() => false),
          linkOAuthIdentityToCurrentUser: jest.fn(async (_provider: string, options: any) => {
            options?.onExistingAccountDetected?.();
            return accountSession;
          }),
        },
      });
      await waitFor(() => {
        expect(getByText('guest:true')).toBeTruthy();
      });
      fireEvent.press(getByTestId('sign-in-google'));
      await waitFor(() => {
        expect(getByText('user:owner-1')).toBeTruthy();
      });

      // What the remounted scanner does for the new owner.
      persistence.setRecentCapturesOwner('owner-1');
      const loaded = await persistence.loadPersistedTraySnapshot();
      expect(loaded.items.map((item) => item.id)).toEqual(['scan-row-2', 'scan-row-1']);
      expect(loaded.items.map((item) => item.scanID)).toEqual([null, null]);
      persistence.__resetRecentCapturesPersistenceForTests();
    });

    it('browser fallback: a rejected link runs ONE plain sign-in and still hands the tray off', async () => {
      const { authService, capturePostHogEvent, fireEvent, getByTestId, getByText, tray, waitFor } = renderAuthProvider({
        authServiceOverrides: {
          getCurrentSession: jest.fn(async () => guestSession),
          getNeedsProfile: jest.fn(() => false),
          linkOAuthIdentityToCurrentUser: jest.fn(async () => {
            throw Object.assign(new Error('Identity is already linked to another user'), { code: 'identity_already_exists' });
          }),
          signInWithGoogle: jest.fn(async () => accountSession),
        },
      });

      await waitFor(() => {
        expect(getByText('guest:true')).toBeTruthy();
      });
      fireEvent.press(getByTestId('sign-in-google'));

      await waitFor(() => {
        expect(getByText('user:owner-1')).toBeTruthy();
      });
      // The browser link hands back no credential, so this second round trip
      // is the one unavoidable extra prompt — and there is exactly one.
      expect(authService.signInWithGoogle).toHaveBeenCalledTimes(1);
      expect(tray.handOffGuestTrayToAccount).toHaveBeenCalledWith('guest-1', 'owner-1');
      expect(capturePostHogEvent).toHaveBeenCalledWith('guest_converted', expect.objectContaining({
        existing_account: true,
        preserved_identity: false,
      }));
    });

    it('a uuid-preserving link moves no tray rows and is not an existing-account sign-in', async () => {
      const { capturePostHogEvent, fireEvent, getByTestId, getByText, tray, waitFor } = renderAuthProvider({
        authServiceOverrides: {
          getCurrentSession: jest.fn(async () => guestSession),
          getNeedsProfile: jest.fn(() => false),
          linkOAuthIdentityToCurrentUser: jest.fn(async () => ({
            access_token: 'linked-token',
            user: { id: 'guest-1', email: 'linked@example.com', is_anonymous: false },
          })),
        },
      });

      await waitFor(() => {
        expect(getByText('guest:true')).toBeTruthy();
      });
      fireEvent.press(getByTestId('sign-in-google'));

      await waitFor(() => {
        expect(capturePostHogEvent).toHaveBeenCalledWith('guest_converted', expect.objectContaining({
          existing_account: false,
          preserved_identity: true,
        }));
      });
      expect(tray.handOffGuestTrayToAccount).not.toHaveBeenCalled();
    });

    it('an ordinary signed-out login never hands off a tray', async () => {
      const { fireEvent, getByTestId, getByText, tray, waitFor } = renderAuthProvider({
        authServiceOverrides: {
          getNeedsProfile: jest.fn(() => false),
          signInWithGoogle: jest.fn(async () => accountSession),
        },
      });

      await waitFor(() => {
        expect(getByText('state:signedOut')).toBeTruthy();
      });
      fireEvent.press(getByTestId('sign-in-google'));
      await waitFor(() => {
        expect(getByText('user:owner-1')).toBeTruthy();
      });
      expect(tray.handOffGuestTrayToAccount).not.toHaveBeenCalled();
    });
  });

  it('ANDROID DEEP LINK: an already-linked error with NO pending link surfaces as an error only', async () => {
    const { authService, getByText, waitFor } = renderAuthProvider({
      initialURL: 'spotlight://login-callback',
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => null),
        restoreSessionFromUrl: jest.fn(async () => {
          throw new Error('Identity is already linked to another user');
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('error:Identity is already linked to another user')).toBeTruthy();
    });
    // No link was initiated from this app run, so no fallback sign-in fires.
    expect(authService.signInWithGoogle).not.toHaveBeenCalled();
    expect(authService.signInWithApple).not.toHaveBeenCalled();
  });

  /*
    AUTH-GATE WHITE SCREEN (checklist line 94). A restored session is trusted
    from local storage, so a server-side revoked/deleted user used to land on a
    signed-in shell whose every request 401s — blank app. The background user
    check must bounce them to login, silently.
  */
  it('REVOKED RESTORED SESSION: a failed server user check lands on signedOut with no error banner', async () => {
    const restoredSession = {
      // Matches the harness getAccessToken mock, so the provider's
      // same-session guard sees this session as still current.
      access_token: 'access-token',
      user: { id: 'gone-1', email: 'gone@example.com' },
    } as any;
    const revokedError = Object.assign(
      new Error('User from sub claim in JWT does not exist'),
      { name: 'AuthApiError' },
    );

    const { authService, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => restoredSession),
        getNeedsProfile: jest.fn(() => false),
        fetchAuthUserError: jest.fn(async () => revokedError),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });
    expect(authService.clearStoredSession).toHaveBeenCalledTimes(1);
    // Silent redirect to login — a revoked session is not the user's mistake.
    expect(getByText('error:none')).toBeTruthy();
  });

  it('OFFLINE RESTORED SESSION: a transport failure on the user check does NOT bounce to login', async () => {
    const restoredSession = {
      access_token: 'access-token',
      user: { id: 'trainer-1', email: 'trainer@example.com' },
    } as any;
    const transportError = Object.assign(
      new Error('Network request failed'),
      { name: 'AuthRetryableFetchError' },
    );

    const { authService, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => restoredSession),
        getNeedsProfile: jest.fn(() => false),
        fetchAuthUserError: jest.fn(async () => transportError),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });
    await waitFor(() => {
      expect(authService.fetchAuthUserError).toHaveBeenCalledTimes(1);
    });
    // Offline is not revoked: the session survives the blip.
    expect(authService.clearStoredSession).not.toHaveBeenCalled();
    expect(getByText('state:signedIn')).toBeTruthy();
  });

  it('HANDLE CLAIM: submitHandle saves the handle and refreshes the current user', async () => {
    const currentSession = {
      access_token: 'access-token',
      user: { email: 'collector@example.com', id: 'user-1' },
    } as any;
    const baseUser = {
      adminEnabled: false,
      avatarURL: null,
      displayName: 'Collector',
      email: 'collector@example.com',
      id: 'user-1',
      labelerEnabled: false,
      providers: ['google'],
      handleKnown: true,
    };
    const resolveAppUserFromSession = jest.fn()
      .mockResolvedValueOnce({ ...baseUser, handle: null })
      .mockResolvedValueOnce({ ...baseUser, handle: 'misty' });

    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => currentSession),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('handle:none')).toBeTruthy();
    });

    fireEvent.press(getByTestId('submit-handle'));

    // The re-resolve after the save is what drops the claim gate.
    await waitFor(() => {
      expect(getByText('handle:misty')).toBeTruthy();
    });
    expect(authService.updateProfile).toHaveBeenCalledWith('user-1', { handle: 'misty' });
    expect(getByText('error:none')).toBeTruthy();
  });

  it('HANDLE CLAIM: a taken handle surfaces its message without rethrowing at the screen', async () => {
    const currentSession = {
      access_token: 'access-token',
      user: { email: 'collector@example.com', id: 'user-1' },
    } as any;
    const updateProfile = jest.fn(async () => {
      // Same shape the real ProfileUpdateError('handle-taken') carries.
      throw new Error('That handle is already taken.');
    });

    const { authService, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => currentSession),
        getNeedsProfile: jest.fn(() => false),
        updateProfile,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });

    fireEvent.press(getByTestId('submit-handle'));

    await waitFor(() => {
      expect(getByText('error:That handle is already taken.')).toBeTruthy();
    });
    // The failed save must not have refreshed the handle.
    expect(getByText('handle:none')).toBeTruthy();
    expect(authService.updateProfile).toHaveBeenCalledWith('user-1', { handle: 'misty' });
  });

  /*
    THE COLD-LAUNCH HEADER BUG. `resolveAppUserFromSession` caps its profile read
    so launch never stalls, and when the cap wins the user lands with zero
    counts and no cover. The service hands the row back late through
    `onLateProfile`; these pin that the provider overlays it onto the RIGHT
    user and leaves anyone else alone.
  */
  function bareUser(session: any) {
    return {
      adminEnabled: false,
      avatarURL: null,
      displayName: 'Collector' as string | null,
      email: session?.user?.email ?? 'collector@example.com',
      id: session?.user?.id ?? 'user-1',
      labelerEnabled: false,
      providers: ['google'],
      handleKnown: false,
      handle: null,
      coverURL: null,
      followerCount: 0,
      followingCount: 0,
      reputation: 0,
    };
  }

  const LATE_PROFILE = {
    userID: 'user-1',
    displayName: 'Collector',
    avatarURL: null,
    labelerEnabled: false,
    adminEnabled: false,
    handleKnown: true,
    handle: 'collector',
    coverURL: 'https://cdn.test/cover.jpg',
    followerCount: 12,
    followingCount: 7,
    reputation: 340,
  };

  // Captures the service's late-profile hook per session so a test can fire it
  // whenever it likes, as the real fetch would once Supabase finally answers.
  function timedOutResolver() {
    const lateHandlers = new Map<string, (profile: unknown) => void>();
    const resolveAppUserFromSession = jest.fn(async (session: any, options?: { onLateProfile?: (profile: unknown) => void }) => {
      if (options?.onLateProfile) {
        lateHandlers.set(session.user.id, options.onLateProfile);
      }
      return bareUser(session);
    });
    return { lateHandlers, resolveAppUserFromSession };
  }

  it('LATE PROFILE: a row that lands after the launch timeout fills in the counts and cover', async () => {
    const { lateHandlers, resolveAppUserFromSession } = timedOutResolver();
    const { act, defaultSession, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => defaultSession),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });
    // Launch did not wait: the header renders from the bare user…
    expect(getByText('followers:0')).toBeTruthy();
    expect(getByText('cover:none')).toBeTruthy();
    expect(getByText('handle:none')).toBeTruthy();

    // …and the row is overlaid the moment the still-running read settles.
    await act(async () => {
      lateHandlers.get('user-1')!(LATE_PROFILE);
    });

    expect(getByText('followers:12')).toBeTruthy();
    expect(getByText('following:7')).toBeTruthy();
    expect(getByText('cover:https://cdn.test/cover.jpg')).toBeTruthy();
    expect(getByText('handle:collector')).toBeTruthy();
    expect(getByText('state:signedIn')).toBeTruthy();
  });

  it('LATE PROFILE: re-evaluates the profile-completion gate from the real row', async () => {
    const { lateHandlers, resolveAppUserFromSession } = timedOutResolver();
    const { act, defaultSession, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => defaultSession),
        // The bare user has no display name → gate; the late row brings one.
        resolveAppUserFromSession: resolveAppUserFromSession.mockImplementation(async (session: any, options?: any) => {
          lateHandlers.set(session.user.id, options.onLateProfile);
          return { ...bareUser(session), displayName: null };
        }),
      },
    });

    await waitFor(() => {
      expect(getByText('state:needsProfile')).toBeTruthy();
    });

    await act(async () => {
      lateHandlers.get('user-1')!({ ...LATE_PROFILE, displayName: 'Ash Ketchum' });
    });

    expect(getByText('state:signedIn')).toBeTruthy();
    expect(getByText('profile:Ash Ketchum')).toBeTruthy();
  });

  it('LATE PROFILE: a row from an EARLIER session never lands on the account signed in now', async () => {
    const { lateHandlers, resolveAppUserFromSession } = timedOutResolver();
    const { act, authStateChangeHandler, defaultSession, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => defaultSession),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('user:user-1')).toBeTruthy();
    });

    // Account switch while user-1's profile read is still in flight.
    const nextSession = {
      access_token: 'next-token',
      user: { email: 'misty@example.com', id: 'user-2' },
    } as any;
    const emitAuthChange = authStateChangeHandler as ((event: string, session: any) => void) | null;
    await act(async () => {
      emitAuthChange!('SIGNED_IN', nextSession);
    });
    await waitFor(() => {
      expect(getByText('user:user-2')).toBeTruthy();
    });

    await act(async () => {
      lateHandlers.get('user-1')!(LATE_PROFILE);
    });

    // user-2 keeps their own (bare) profile; user-1's row went nowhere.
    expect(getByText('user:user-2')).toBeTruthy();
    expect(getByText('followers:0')).toBeTruthy();
    expect(getByText('cover:none')).toBeTruthy();
    expect(getByText('handle:none')).toBeTruthy();
  });

  it('LATE PROFILE: a row that lands after sign-out is dropped', async () => {
    const { lateHandlers, resolveAppUserFromSession } = timedOutResolver();
    const { act, defaultSession, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        getCurrentSession: jest.fn(async () => defaultSession),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession,
      },
    });

    await waitFor(() => {
      expect(getByText('user:user-1')).toBeTruthy();
    });
    await act(async () => {
      fireEvent.press(getByTestId('sign-out'));
    });
    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });

    await act(async () => {
      lateHandlers.get('user-1')!(LATE_PROFILE);
    });

    expect(getByText('user:none')).toBeTruthy();
    expect(getByText('state:signedOut')).toBeTruthy();
  });

  it('REFRESH: refreshCurrentUser re-reads the row and patches the counts, server winning', async () => {
    const fetchProfile = jest.fn(async () => LATE_PROFILE);
    const { act, authService, defaultSession, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        fetchProfile,
        getCurrentSession: jest.fn(async () => defaultSession),
        getNeedsProfile: jest.fn(() => false),
        resolveAppUserFromSession: jest.fn(async (session: any) => bareUser(session)),
      },
    });

    await waitFor(() => {
      expect(getByText('state:signedIn')).toBeTruthy();
    });
    expect(getByText('followers:0')).toBeTruthy();

    // A local follow moved the count optimistically…
    await act(async () => {
      fireEvent.press(getByTestId('follow-one'));
    });
    expect(getByText('following:1')).toBeTruthy();

    // …the server's number replaces it, as the source of truth.
    await act(async () => {
      fireEvent.press(getByTestId('refresh-user'));
    });

    await waitFor(() => {
      expect(getByText('followers:12')).toBeTruthy();
    });
    expect(getByText('following:7')).toBeTruthy();
    expect(getByText('cover:https://cdn.test/cover.jpg')).toBeTruthy();
    expect(fetchProfile).toHaveBeenCalledWith('user-1');
    expect(authService.resolveAppUserFromSession).toHaveBeenCalledTimes(1);
  });

  it('REFRESH: guests and signed-out users never hit Supabase', async () => {
    const fetchProfile = jest.fn(async () => LATE_PROFILE);
    const guestSession = {
      access_token: 'guest-token',
      user: { email: null, id: 'anon-1', is_anonymous: true },
    } as any;
    const { act, fireEvent, getByTestId, getByText, waitFor } = renderAuthProvider({
      authServiceOverrides: {
        fetchProfile,
        getCurrentSession: jest.fn(async () => guestSession),
      },
    });

    await waitFor(() => {
      expect(getByText('guest:true')).toBeTruthy();
    });
    await act(async () => {
      fireEvent.press(getByTestId('refresh-user'));
    });
    expect(fetchProfile).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(getByTestId('sign-out'));
    });
    await waitFor(() => {
      expect(getByText('state:signedOut')).toBeTruthy();
    });
    await act(async () => {
      fireEvent.press(getByTestId('refresh-user'));
    });
    expect(fetchProfile).not.toHaveBeenCalled();
  });

  // Owner key = data isolation; remount key = how much of the tree survives a
  // transition. They are deliberately different, and only for guests.
  it('keys the provider tree per account, collapsing ONLY the pending-guest → guest mint', () => {
    const { authModule } = renderAuthProvider();
    const {
      PENDING_GUEST_USER_ID,
      resolveProviderRemountKey,
      resolveSessionOwnerKey,
    } = authModule;

    const pendingGuestOwnerKey = resolveSessionOwnerKey(null, true);
    const guestOwnerKey = resolveSessionOwnerKey('anon-uuid', true);
    const accountAOwnerKey = resolveSessionOwnerKey('user-a', false);
    const accountBOwnerKey = resolveSessionOwnerKey('user-b', false);
    const signedOutOwnerKey = resolveSessionOwnerKey(null, false);

    // Owner keys stay per-uuid — this is what scopes caches and persisted data.
    expect(pendingGuestOwnerKey).toBe(PENDING_GUEST_USER_ID);
    expect(guestOwnerKey).toBe('anon-uuid');
    expect(accountAOwnerKey).toBe('user-a');
    expect(signedOutOwnerKey).toBe('signed-out');

    // The mint must NOT remount (an in-flight scan is riding on it)…
    expect(resolveProviderRemountKey(pendingGuestOwnerKey, true))
      .toBe(resolveProviderRemountKey(guestOwnerKey, true));

    // …but every real account boundary still does.
    expect(resolveProviderRemountKey(accountAOwnerKey, false))
      .not.toBe(resolveProviderRemountKey(accountBOwnerKey, false));
    expect(resolveProviderRemountKey(guestOwnerKey, true))
      .not.toBe(resolveProviderRemountKey(accountAOwnerKey, false));
    expect(resolveProviderRemountKey(accountAOwnerKey, false))
      .not.toBe(resolveProviderRemountKey(signedOutOwnerKey, false));
  });

  it('throws when useAuth is read outside the provider', () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'development',
    } as NodeJS.ProcessEnv;

    jest.isolateModules(() => {
      const React = require('react') as typeof import('react');
      const testingLibrary = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
      const { useAuth } = require('@/providers/auth-provider') as typeof import('@/providers/auth-provider');

      function Probe() {
        useAuth();
        return null;
      }

      expect(() => testingLibrary.render(React.createElement(Probe))).toThrow(
        'useAuth must be used within AuthProvider.',
      );
    });
  });
});

describe('isNewAccountConversion', () => {
  const now = Date.parse('2026-11-23T12:00:00Z');
  it('counts a fresh account, not a returning sign-in', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isNewAccountConversion } = require('@/providers/auth-provider') as typeof import('@/providers/auth-provider');
    expect(isNewAccountConversion({ existingAccount: false, hadMintedSession: false, userCreatedAt: '2026-11-23T11:58:00Z', now })).toBe(true);
    expect(isNewAccountConversion({ existingAccount: false, hadMintedSession: false, userCreatedAt: '2026-08-01T00:00:00Z', now })).toBe(false);
    expect(isNewAccountConversion({ existingAccount: false, hadMintedSession: false, userCreatedAt: undefined, now })).toBe(false);
    expect(isNewAccountConversion({ existingAccount: false, hadMintedSession: true, userCreatedAt: '2026-08-01T00:00:00Z', now })).toBe(true);
    expect(isNewAccountConversion({ existingAccount: true, hadMintedSession: true, userCreatedAt: '2026-11-23T11:59:00Z', now })).toBe(false);
  });
});
