import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { SpotlightThemeProvider } from '@spotlight/design-system';

import { AgeGate, useAgeAccess } from '@/features/age/age-gate';
import { requestAgeAccess } from '@/features/age/age-signals';
import { setPostHogCollectionAllowed } from '@/lib/observability/posthog';

const mockRpc = jest.fn(async (..._args: unknown[]) => ({ data: null, error: null }));
let mockUser: { id: string } | null = { id: 'user-1' };

jest.mock('@/features/age/age-signals', () => ({ requestAgeAccess: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock('@/lib/observability/posthog', () => ({ setPostHogCollectionAllowed: jest.fn() }));
jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ currentUser: mockUser, signOut: jest.fn() }),
}));
jest.mock('@/providers/app-providers', () => ({
  useAppServices: () => ({ spotlightRepository: { deleteAccount: jest.fn() } }),
}));

const mockRequest = jest.mocked(requestAgeAccess);

function Child() {
  return <Text>app:{useAgeAccess()}</Text>;
}

async function renderGate() {
  render(
    <SpotlightThemeProvider>
      <AgeGate>
        <Child />
      </AgeGate>
    </SpotlightThemeProvider>,
  );
  await act(async () => {});
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { id: 'user-1' };
});

it('closes the app and stops analytics under 13', async () => {
  mockRequest.mockResolvedValue('blocked');
  await renderGate();
  expect(screen.getByTestId('under-age-screen')).toBeTruthy();
  expect(screen.queryByText(/^app:/)).toBeNull();
  expect(setPostHogCollectionAllowed).toHaveBeenLastCalledWith(false);
  expect(mockRpc).toHaveBeenCalledWith('set_my_dm_limit', { p_limited: true });
});

it('stays closed when a re-check gets no answer, and opens on a corrected age', async () => {
  mockRequest.mockResolvedValueOnce('blocked').mockResolvedValueOnce('unknown').mockResolvedValueOnce('adult');
  await renderGate();
  fireEvent.press(screen.getByTestId('under-age-check-again'));
  await act(async () => {});
  expect(screen.getByTestId('under-age-screen')).toBeTruthy();
  fireEvent.press(screen.getByTestId('under-age-check-again'));
  await waitFor(() => expect(screen.getByText('app:adult')).toBeTruthy());
  expect(setPostHogCollectionAllowed).toHaveBeenLastCalledWith(true);
});

it.each([
  ['limited', true],
  ['adult', false],
] as const)('%s keeps the app open and sends limited=%s', async (access, limited) => {
  mockRequest.mockResolvedValue(access);
  await renderGate();
  expect(screen.getByText(`app:${access}`)).toBeTruthy();
  expect(mockRpc).toHaveBeenCalledWith('set_my_dm_limit', { p_limited: limited });
});

it.each(['exempt', 'unknown'] as const)('%s never changes the saved limit', async (access) => {
  mockRequest.mockResolvedValue(access);
  await renderGate();
  expect(mockRpc).not.toHaveBeenCalled();
});

it('offers no account deletion when signed out', async () => {
  mockUser = null;
  mockRequest.mockResolvedValue('blocked');
  await renderGate();
  expect(screen.queryByTestId('under-age-delete')).toBeNull();
});
