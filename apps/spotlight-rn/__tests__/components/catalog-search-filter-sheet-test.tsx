import { fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import type { CardGame } from '@spotlight/api-client';
import { colors, textStyles as typography } from '@spotlight/design-system';

import { CatalogSearchFilterSheet } from '@/features/catalog/components/catalog-search-filter-sheet';
import { DEFAULT_SEARCH_FILTERS, type SearchFilters } from '@/features/catalog/search-filters';

import { renderWithProviders } from '../test-utils';

const GAMES: readonly CardGame[] = ['pokemon', 'onepiece', 'lorcana'];
const ID = 'search-filter-sheet';

function renderSheet(props: Partial<React.ComponentProps<typeof CatalogSearchFilterSheet>> = {}) {
  const onApply = jest.fn();
  const onClose = jest.fn();
  const element = (overrides: Partial<React.ComponentProps<typeof CatalogSearchFilterSheet>> = {}) => (
    <CatalogSearchFilterSheet
      active={DEFAULT_SEARCH_FILTERS}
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
const isChecked = (testID: string) => screen.getByTestId(testID).props.accessibilityState?.checked === true;
const isDisabled = (testID: string) => screen.getByTestId(testID).props.accessibilityState?.disabled === true;
const press = (suffix: string) => fireEvent.press(screen.getByTestId(`${ID}-${suffix}`));

describe('CatalogSearchFilterSheet', () => {
  it('shows CANCEL · FILTER · RESET, SORT BY, CATEGORY with the rarity row, LANGUAGE, CONDITION and PRICE', () => {
    renderSheet();
    for (const label of ['CANCEL', 'FILTER', 'RESET', 'SORT BY', 'CATEGORY', 'LANGUAGE', 'CONDITION', 'PRICE', 'CONFIRM']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    for (const sort of ['price_asc', 'price_desc', 'trending', 'newest']) {
      expect(isSelected(`${ID}-sort-${sort}`)).toBe(false);
    }
    for (const game of GAMES) {
      expect(screen.getByTestId(`${ID}-game-${game}`)).toBeTruthy();
    }
    // Owner: rarity stays, as a second CATEGORY row.
    expect(screen.getByTestId(`${ID}-rarity-chip-sir`)).toBeTruthy();
    expect(screen.queryByText(/sealed/i)).toBeNull();
    expect(isSelected(`${ID}-condition-all`)).toBe(true);
    expect(isSelected(`${ID}-language-en`)).toBe(false);
    expect(isSelected(`${ID}-language-ja`)).toBe(false);
    // Nothing changed yet: CONFIRM is off.
    expect(isDisabled(`${ID}-confirm`)).toBe(true);
  });

  it('titles sections in Caption-medium 13 and draws option chips at Regular 12 with no 32 min height (Figma 6808:13145)', () => {
    renderSheet();
    const title = StyleSheet.flatten(screen.getByText('SORT BY').props.style);
    expect(title.fontSize).toBe(typography.captionMedium.fontSize);
    expect(title.fontFamily).toBe(typography.captionMedium.fontFamily);
    const label = StyleSheet.flatten(within(screen.getByTestId(`${ID}-sort-newest`)).getByText('NEWEST').props.style);
    expect(label.fontSize).toBe(typography.overline.fontSize);
    expect(StyleSheet.flatten(screen.getByTestId(`${ID}-sort-newest`).props.style).minHeight).toBe(0);
  });

  it('draws the muted CONDITION toggle labels at 13: SemiBold selected, Regular unselected (Figma 6876:4274)', () => {
    renderSheet();
    const all = StyleSheet.flatten(within(screen.getByTestId(`${ID}-condition`)).getByText('ALL').props.style);
    expect(all.fontSize).toBe(13);
    expect(all.fontFamily).toBe(typography.labelStrong.fontFamily);
    press('condition-graded');
    const ungraded = StyleSheet.flatten(
      within(screen.getByTestId(`${ID}-condition`)).getByText('UNGRADED').props.style,
    );
    expect(ungraded.fontSize).toBe(13);
    expect(ungraded.fontFamily).toBe(typography.caption.fontFamily);
  });

  it('CONFIRM applies the draft: single-select sort, multi-select games, rarity and a price range', () => {
    const { onApply } = renderSheet();
    press('sort-price_asc');
    press('sort-trending');
    expect(isSelected(`${ID}-sort-price_asc`)).toBe(false);
    expect(isSelected(`${ID}-sort-trending`)).toBe(true);
    press('game-pokemon');
    press('game-onepiece');
    press('rarity-chip-secret');
    // MIN/MAX eyebrows are gray-500 (Figma 216:147).
    for (const eyebrow of ['MIN', 'MAX']) {
      expect(StyleSheet.flatten(screen.getByText(eyebrow).props.style).color).toBe(colors.gray500);
    }
    fireEvent.changeText(screen.getByTestId(`${ID}-price-min`), '$10');
    fireEvent.changeText(screen.getByTestId(`${ID}-price-max`), '1,255');
    expect(screen.getByTestId(`${ID}-price-min`).props.value).toBe('$10');
    expect(onApply).not.toHaveBeenCalled();

    press('confirm');
    expect(onApply).toHaveBeenCalledWith({
      ...DEFAULT_SEARCH_FILTERS,
      games: ['pokemon', 'onepiece'],
      priceMax: 1255,
      priceMin: 10,
      rarity: 'secret',
      sort: 'trending',
    });
  });

  it('UNGRADED lists the conditions; SELECT ALL checks every one', () => {
    const { onApply } = renderSheet();
    expect(screen.queryByTestId(`${ID}-conditions`)).toBeNull();
    press('condition-ungraded');
    for (const label of ['SELECT ALL', 'NEAR MINT', 'LIGHTLY PLAYED', 'MODERATELY PLAYED', 'HEAVILY PLAYED', 'DAMAGED']) {
      // Checklist labels are Caption 13 (Figma 6808:13146), 16 under the segmented control (8 group gap + 8).
      expect(StyleSheet.flatten(screen.getByText(label).props.style).fontSize).toBe(13);
    }
    expect(StyleSheet.flatten(screen.getByTestId(`${ID}-conditions`).props.style).marginTop).toBe(8);
    press('condition-NM');
    press('condition-LP');
    expect(isChecked(`${ID}-condition-NM`)).toBe(true);
    expect(isChecked(`${ID}-condition-select-all`)).toBe(false);
    press('condition-select-all');
    for (const code of ['NM', 'LP', 'MP', 'HP', 'DMG']) {
      expect(isChecked(`${ID}-condition-${code}`)).toBe(true);
    }
    press('condition-select-all');
    expect(isChecked(`${ID}-condition-NM`)).toBe(false);

    press('condition-MP');
    press('confirm');
    expect(onApply).toHaveBeenCalledWith({ ...DEFAULT_SEARCH_FILTERS, condition: 'ungraded', conditions: ['MP'] });
  });

  it('GRADED lists PSA, CGC and BGS (no TAG); checking a grader reveals its grade chips', () => {
    const { onApply } = renderSheet();
    press('condition-graded');
    expect(screen.getByText('PSA')).toBeTruthy();
    expect(screen.getByText('CGC')).toBeTruthy();
    expect(screen.getByText('BGS')).toBeTruthy();
    expect(screen.queryByText('TAG')).toBeNull();
    expect(screen.queryByTestId(`${ID}-grades-PSA`)).toBeNull();

    press('grader-PSA');
    expect(isChecked(`${ID}-grader-PSA`)).toBe(true);
    for (const grade of ['10', '9.5', '9', '8.5', '8', '7-']) {
      expect(screen.getByTestId(`${ID}-grade-PSA-${grade}`)).toBeTruthy();
    }
    expect(screen.getByText('≤7')).toBeTruthy();
    // Grade chips share the xs shell (no 32pt floor): 30pt in Figma 6808:13377.
    expect(StyleSheet.flatten(screen.getByTestId(`${ID}-grade-PSA-10`).props.style).minHeight).toBe(0);
    expect(screen.queryByTestId(`${ID}-grades-CGC`)).toBeNull();
    press('grade-PSA-10');
    press('grade-PSA-9.5');
    expect(isSelected(`${ID}-grade-PSA-10`)).toBe(true);

    // Unchecking hides the chips; SELECT ALL checks all three graders.
    press('grader-PSA');
    expect(screen.queryByTestId(`${ID}-grades-PSA`)).toBeNull();
    press('grader-select-all');
    for (const grader of ['PSA', 'CGC', 'BGS']) {
      expect(isChecked(`${ID}-grader-${grader}`)).toBe(true);
    }
    press('grader-select-all');
    press('grader-PSA');
    press('grade-PSA-10');
    press('grade-PSA-9.5');

    press('confirm');
    expect(onApply).toHaveBeenCalledWith({ ...DEFAULT_SEARCH_FILTERS, condition: 'graded', grades: { PSA: ['10', '9.5'] } });
  });

  it('LANGUAGE is two single-select chips (Figma 6808:13146); tapping the selected one clears it', () => {
    const { onApply, rerender, element } = renderSheet();
    press('language-ja');
    expect(isSelected(`${ID}-language-ja`)).toBe(true);
    expect(isSelected(`${ID}-language-en`)).toBe(false);
    press('confirm');
    expect(onApply).toHaveBeenLastCalledWith({ ...DEFAULT_SEARCH_FILTERS, language: 'ja' });

    rerender(element({ active: { ...DEFAULT_SEARCH_FILTERS, language: 'en' }, visible: true }));
    expect(isSelected(`${ID}-language-en`)).toBe(true);
    press('language-en');
    press('confirm');
    expect(onApply).toHaveBeenLastCalledWith(DEFAULT_SEARCH_FILTERS);
  });

  it('CANCEL discards the draft; reopening shows the applied values', () => {
    const active: SearchFilters = { ...DEFAULT_SEARCH_FILTERS, games: ['pokemon'], rarity: 'shiny', sort: 'newest' };
    const { onApply, onClose, rerender, element } = renderSheet({ active });

    press('game-lorcana');
    press('rarity-chip-sir');
    press('condition-graded');
    press('cancel');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();

    rerender(element({ visible: false }));
    rerender(element({ visible: true }));
    expect(isSelected(`${ID}-game-pokemon`)).toBe(true);
    expect(isSelected(`${ID}-game-lorcana`)).toBe(false);
    expect(isSelected(`${ID}-rarity-chip-shiny`)).toBe(true);
    expect(isSelected(`${ID}-sort-newest`)).toBe(true);
    expect(isSelected(`${ID}-condition-all`)).toBe(true);
    expect(isDisabled(`${ID}-confirm`)).toBe(true);
  });

  it('RESET clears the draft; CONFIRM then applies no filters', () => {
    const active: SearchFilters = {
      ...DEFAULT_SEARCH_FILTERS,
      condition: 'graded',
      games: ['onepiece'],
      grades: { PSA: ['10'] },
      priceMin: 5,
      sort: 'price_asc',
    };
    const { onApply } = renderSheet({ active });
    expect(screen.getByTestId(`${ID}-price-min`).props.value).toBe('$5');
    press('reset');
    expect(isSelected(`${ID}-sort-price_asc`)).toBe(false);
    expect(isSelected(`${ID}-game-onepiece`)).toBe(false);
    expect(isSelected(`${ID}-condition-all`)).toBe(true);
    expect(screen.getByTestId(`${ID}-price-min`).props.value).toBe('');
    expect(onApply).not.toHaveBeenCalled();
    press('confirm');
    expect(onApply).toHaveBeenCalledWith(DEFAULT_SEARCH_FILTERS);
  });
});
