import { fireEvent, screen } from '@testing-library/react-native';

import { ScanPill } from '@/components/scan-pill';

import { renderWithProviders } from '../test-utils';

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), navigate: mockNavigate, push: jest.fn(), replace: jest.fn() }),
}));

/** The top-left SCAN pill on Search and Watchlist (Figma 6769:10710). */
describe('ScanPill', () => {
  it('reads SCAN and opens the scanner tab', () => {
    renderWithProviders(<ScanPill testID="pill" />);
    expect(screen.getByText('SCAN')).toBeTruthy();
    fireEvent.press(screen.getByTestId('pill'));
    expect(mockNavigate).toHaveBeenCalledWith('/scan');
  });
});
