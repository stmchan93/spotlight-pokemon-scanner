import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';

import type { CatalogSearchResult } from '@spotlight/api-client';
import { colors } from '@spotlight/design-system';

import { ChangeCardPicker } from '@/features/scanner/screens/change-card-picker';

import { createTestSpotlightRepository, renderWithProviders } from './test-utils';

jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));

function candidate(index: number): CatalogSearchResult {
  return {
    id: `cand-${index}`,
    cardId: `sv1-${index}`,
    name: `Card ${index}`,
    cardNumber: `${index}`,
    setName: 'Scarlet & Violet',
    imageUrl: `https://example.com/${index}.png`,
    matchScore: 1 - index / 100,
  };
}

const CANDIDATES = [candidate(0), candidate(1), candidate(2)];

function variant(variantKey: string, label: string) {
  return {
    variant: label,
    variantKey,
    conditions: [{ code: 'NM', market: 1 }],
  };
}

function renderPicker(overrides: Partial<Parameters<typeof ChangeCardPicker>[0]> = {}) {
  const props = {
    visible: true,
    candidates: CANDIDATES,
    activeCandidateIndex: 0,
    mode: 'raw' as const,
    onClose: jest.fn(),
    onSelectCandidate: jest.fn(),
    ...overrides,
  };
  const view = renderWithProviders(<ChangeCardPicker {...props} />, {
    spotlightRepository: createTestSpotlightRepository({
      getRawPricingMatrix: async (cardID: string) => ({
        cardID,
        currencyCode: 'USD',
        variants: [variant('normal', 'Normal'), variant('reverseholofoil', 'Reverse Holofoil')],
      }),
    } as never),
  });
  return { ...view, props };
}

/*
  Session replays (Android): a tapped row barely changed and users re-tapped it
  over and over, never finding swipe-down to finish. The sheet now marks the
  pick with a check + tinted row and pins a "Use this card" commit button.
*/
describe('change card picker selection', () => {
  it('marks the tapped row with a check and selected state', async () => {
    const { props } = renderPicker();
    await screen.findByTestId('change-card-picker-variants-0');

    expect(screen.getByTestId('change-card-picker-row-0-check')).toBeTruthy();
    expect(screen.queryByTestId('change-card-picker-row-1-check')).toBeNull();

    fireEvent.press(screen.getByTestId('change-card-picker-row-1'));

    expect(props.onSelectCandidate).toHaveBeenCalledWith(1);
    expect(Haptics.selectionAsync).toHaveBeenCalled();
    expect(screen.getByTestId('change-card-picker-row-1-check')).toBeTruthy();
    expect(screen.getByTestId('change-card-picker-row-1-selected')).toBeTruthy();
    expect(screen.queryByTestId('change-card-picker-row-0-check')).toBeNull();
    expect(screen.getByTestId('change-card-picker-row-1').props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: true }));
    // Printings follow the selected row.
    expect(await screen.findByTestId('change-card-picker-variants-1')).toBeTruthy();
    expect(screen.queryByTestId('change-card-picker-variants-0')).toBeNull();
  });

  it('does not re-send the pick when the selected row is tapped again', async () => {
    const { props } = renderPicker();
    await screen.findByTestId('change-card-picker-variants-0');

    fireEvent.press(screen.getByTestId('change-card-picker-row-0'));
    expect(props.onSelectCandidate).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('change-card-picker-row-2'));
    fireEvent.press(screen.getByTestId('change-card-picker-row-2'));
    fireEvent.press(screen.getByTestId('change-card-picker-row-2'));
    expect(props.onSelectCandidate).toHaveBeenCalledTimes(1);
    expect(props.onSelectCandidate).toHaveBeenCalledWith(2);
  });

  it('renders printing chips under the selected row with the chosen one selected', async () => {
    renderPicker({ selectedVariantKey: 'reverseholofoil' });

    expect(await screen.findByTestId('change-card-picker-variants-0')).toBeTruthy();
    expect(screen.getByTestId('change-card-picker-variant-reverseholofoil').props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByTestId('change-card-picker-variant-normal').props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: false }));
  });

  it('"Use this card" is the app\'s Ekalight purple (purple500), like ADD', () => {
    renderPicker({ mode: 'slabs' });
    const style = StyleSheet.flatten(screen.getByTestId('change-card-picker-use-card').props.style);
    expect(style.backgroundColor).toBe(colors.purple500);
  });

  it('"Use this card" closes the sheet', async () => {
    jest.useFakeTimers();
    try {
      const { props } = renderPicker({ mode: 'slabs' });

      fireEvent.press(screen.getByTestId('change-card-picker-row-1'));
      fireEvent.press(screen.getByTestId('change-card-picker-use-card'));
      act(() => {
        jest.advanceTimersByTime(500);
      });

      expect(props.onClose).toHaveBeenCalledTimes(1);
      expect(props.onSelectCandidate).toHaveBeenCalledWith(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
