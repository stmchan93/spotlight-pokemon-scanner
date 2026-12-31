import { render, screen } from '@testing-library/react-native';

import { SpotlightThemeProvider } from '@spotlight/design-system';

import ProPaywallRoute from '@/app/(sheet)/pro';

let mockNeedsParent = false;
let mockIsPro = false;

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
}));
jest.mock('@/features/age/age-gate', () => ({ useNeedsParentForPro: () => mockNeedsParent }));
jest.mock('@/features/monetization/screens/paywall-screen', () => {
  const { Text } = jest.requireActual('react-native');
  return { PaywallScreen: () => <Text>plans</Text> };
});
jest.mock('@/features/monetization/use-pro-entitlement', () => ({
  parsePaywallHeadline: () => null,
  parsePaywallSource: () => 'settings',
  useProEntitlement: () => ({ answered: true, isPro: mockIsPro, paywallEnabled: true }),
}));

it.each([
  [true, false, false],
  [true, true, true],
  [false, false, true],
])('needsParent=%s isPro=%s -> plans shown: %s', (needsParent, isPro, plans) => {
  mockNeedsParent = needsParent;
  mockIsPro = isPro;
  render(
    <SpotlightThemeProvider>
      <ProPaywallRoute />
    </SpotlightThemeProvider>,
  );
  expect(screen.queryByText('plans') != null).toBe(plans);
  expect(screen.queryByTestId('parent-approval-screen') != null).toBe(!plans);
});
