import { fireEvent, screen } from '@testing-library/react-native';

import type { CatalogSearchResult } from '@spotlight/api-client';

import { SearchRailTile, sealedPreorderLabel } from '@/features/catalog/components/search-rail-tile';

import { renderWithProviders } from '../../test-utils';

const presale: CatalogSearchResult = {
  id: 'tcgp-sealed-736730',
  cardId: 'tcgp-sealed-736730',
  productKind: 'sealed',
  sealedProductType: 'Booster Box',
  sealedSetCode: 'OP19',
  sealedReleaseDate: '2027-03-05',
  name: 'Come In, World Booster Box',
  cardNumber: '',
  setName: 'OP19: Come In, World',
  imageUrl: '',
  smallImageUrl: null,
};

describe('SearchRailTile sealed with no photo', () => {
  it('labels a future release PRE-ORDER with its month, and nothing once released', () => {
    const today = new Date(2026, 11, 6);
    expect(sealedPreorderLabel('2027-03-05', today)).toBe('PRE-ORDER · MAR 2027');
    expect(sealedPreorderLabel('2026-12-06', today)).toBeNull();
    expect(sealedPreorderLabel('2025-01-17', today)).toBeNull();
    expect(sealedPreorderLabel(null, today)).toBeNull();
  });

  it('draws the set code and product type instead of a blank box, plus the PRE-ORDER tag', () => {
    renderWithProviders(<SearchRailTile onPress={jest.fn()} placement="grid" result={presale} testID="tile" />);
    expect(screen.getByTestId('tile-stand-in')).toHaveTextContent('OP19BOOSTER BOX');
    expect(screen.getByTestId('tile-preorder')).toHaveTextContent(/^PRE-ORDER · /);
  });

  it('a photo that fails to load falls back to the same stand-in', () => {
    const released = { ...presale, sealedReleaseDate: '2025-01-17', smallImageUrl: 'https://cdn.example/x.jpg' };
    renderWithProviders(<SearchRailTile onPress={jest.fn()} result={released} testID="tile" />);
    expect(screen.queryByTestId('tile-stand-in')).toBeNull();
    fireEvent(screen.UNSAFE_getByType(require('react-native').Image), 'error');
    expect(screen.getByTestId('tile-stand-in')).toBeTruthy();
    expect(screen.queryByTestId('tile-preorder')).toBeNull();
  });
});
