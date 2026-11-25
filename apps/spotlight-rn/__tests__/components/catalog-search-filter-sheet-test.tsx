import { fireEvent, screen } from '@testing-library/react-native';

import type { CardGame } from '@spotlight/api-client';

import {
  CatalogSearchFilterSheet,
  type SearchFilters,
} from '@/features/catalog/components/catalog-search-filter-sheet';

import { renderWithProviders } from '../test-utils';

const GAMES: readonly CardGame[] = ['pokemon', 'onepiece', 'lorcana'];
const DEFAULT_FILTERS: SearchFilters = { game: 'all', rarity: null };

function renderSheet(props: Partial<React.ComponentProps<typeof CatalogSearchFilterSheet>> = {}) {
  const onApply = jest.fn();
  const onClose = jest.fn();
  const element = (overrides: Partial<React.ComponentProps<typeof CatalogSearchFilterSheet>> = {}) => (
    <CatalogSearchFilterSheet
      active={DEFAULT_FILTERS}
      games={GAMES}
      onApply={onApply}
      onClose={onClose}
      visible
      {...props}
      {...overrides}
    />
  );
  const utils = renderWithProviders(element());
  return { ...utils, onApply, onClose, element };
}

const isSelected = (testID: string) => screen.getByTestId(testID).props.accessibilityState?.selected === true;

describe('CatalogSearchFilterSheet', () => {
  it('shows All plus each game, with All selected by default', () => {
    renderSheet();
    expect(screen.getByText('GAME')).toBeTruthy();
    for (const option of ['all', ...GAMES]) {
      expect(screen.getByTestId(`search-filter-sheet-game-${option}`)).toBeTruthy();
    }
    expect(isSelected('search-filter-sheet-game-all')).toBe(true);
    for (const game of GAMES) {
      expect(isSelected(`search-filter-sheet-game-${game}`)).toBe(false);
    }
  });

  it('APPLY sends the picked game with the unchanged rarity', () => {
    const { onApply } = renderSheet({ active: { game: 'all', rarity: 'sir' } });
    fireEvent.press(screen.getByTestId('search-filter-sheet-game-onepiece'));
    expect(isSelected('search-filter-sheet-game-onepiece')).toBe(true);
    expect(isSelected('search-filter-sheet-game-all')).toBe(false);
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('search-filter-sheet-apply'));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({ game: 'onepiece', rarity: 'sir' });
  });

  it('toggling a rarity chip twice clears it', () => {
    const { onApply } = renderSheet();
    const chip = 'search-filter-sheet-rarity-chip-secret';
    fireEvent.press(screen.getByTestId(chip));
    expect(isSelected(chip)).toBe(true);
    fireEvent.press(screen.getByTestId(chip));
    expect(isSelected(chip)).toBe(false);

    fireEvent.press(screen.getByTestId('search-filter-sheet-apply'));
    expect(onApply).toHaveBeenCalledWith({ game: 'all', rarity: null });
  });

  it('CANCEL discards the draft; reopening shows the committed values', () => {
    const active: SearchFilters = { game: 'pokemon', rarity: 'shiny' };
    const { onApply, onClose, rerender, element } = renderSheet({ active });

    fireEvent.press(screen.getByTestId('search-filter-sheet-game-lorcana'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-rarity-chip-sir'));
    expect(isSelected('search-filter-sheet-game-lorcana')).toBe(true);

    fireEvent.press(screen.getByTestId('search-filter-sheet-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();

    // The parent closes then reopens the sheet with the same committed filters.
    rerender(element({ visible: false }));
    rerender(element({ visible: true }));

    expect(isSelected('search-filter-sheet-game-pokemon')).toBe(true);
    expect(isSelected('search-filter-sheet-game-lorcana')).toBe(false);
    expect(isSelected('search-filter-sheet-rarity-chip-shiny')).toBe(true);
    expect(isSelected('search-filter-sheet-rarity-chip-sir')).toBe(false);

    fireEvent.press(screen.getByTestId('search-filter-sheet-apply'));
    expect(onApply).toHaveBeenCalledWith(active);
  });

  it('has no Sealed chip', () => {
    renderSheet();
    expect(screen.queryByTestId('search-filter-sheet-sealed-chip')).toBeNull();
    expect(screen.queryByText(/sealed/i)).toBeNull();
    expect(screen.getByTestId('search-filter-sheet-rarity-chip-sir')).toBeTruthy();
  });
});
