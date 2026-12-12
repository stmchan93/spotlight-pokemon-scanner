import { fireEvent, render, screen } from '@testing-library/react-native';

import { CardListRow, SpotlightThemeProvider, colors, textStyles } from '@spotlight/design-system';
import type { InventoryCardEntry } from '@spotlight/api-client';

import {
  CollectionListRow,
  qualityLabelFor,
} from '@/features/portfolio/components/collection-list-view';

import * as mockApiClient from '../mock-api-client';

jest.mock('@spotlight/api-client', () => mockApiClient);

type RenderOptions = Partial<React.ComponentProps<typeof CardListRow>>;

function renderRow(overrides: RenderOptions = {}) {
  const props: React.ComponentProps<typeof CardListRow> = {
    imageUrl: 'https://example.com/card.png',
    name: 'Charizard ex',
    cardNumber: '100/101',
    setName: 'Dragon Frontiers',
    gradeLabel: 'PSA 10',
    marketPrice: 129198.3,
    trendChangePercent: 2.26,
    quantity: 2,
    onPress: jest.fn(),
    testID: 'row',
    ...overrides,
  };

  const utils = render(
    <SpotlightThemeProvider>
      <CardListRow {...props} />
    </SpotlightThemeProvider>,
  );

  return { ...utils, props };
}

describe('CardListRow', () => {
  it('renders the name, number · set, grade label, price, and quantity', () => {
    renderRow();

    expect(screen.getByText('Charizard ex')).toBeTruthy();
    expect(screen.getByText('100/101 · Dragon Frontiers')).toBeTruthy();
    expect(screen.getByText('PSA 10')).toBeTruthy();
    expect(screen.getByText('$129,198.30')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('invokes onPress when the row is pressed', () => {
    const onPress = jest.fn();
    renderRow({ onPress });

    fireEvent.press(screen.getByTestId('row'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('hides the trend line when trendChangePercent is null', () => {
    renderRow({ trendChangePercent: null });

    expect(screen.queryByTestId('row-trend')).toBeNull();
  });

  it('renders a quiet gray 0.00% when trendChangePercent is exactly 0 (tracked but flat)', () => {
    renderRow({ trendChangePercent: 0 });

    const label = screen.getByText('0.00%');
    const flat = (Array.isArray(label.props.style)
      ? label.props.style.flat(Infinity)
      : [label.props.style]
    ).filter(Boolean);
    const colors = flat
      .map((s: { color?: string } | null | undefined) => s && s.color)
      .filter(Boolean);
    // gray600 — flat is information, not direction
    expect(colors).toContain('#717171');
  });

  it('suppresses the trend line entirely for penny cards (marketPrice < $1)', () => {
    renderRow({ marketPrice: 0.04, trendChangePercent: -50 });

    // A −50% on $0.04 is technically true but misleads — render nothing.
    expect(screen.queryByTestId('row-trend')).toBeNull();
    expect(screen.queryByText('-50.00%')).toBeNull();
    // The price itself still renders.
    expect(screen.getByText('$0.04')).toBeTruthy();
  });

  it('keeps the trend when marketPrice is exactly $1 (guard is strictly < 1)', () => {
    renderRow({ marketPrice: 1, trendChangePercent: 2.26 });

    expect(screen.getByTestId('row-trend')).toBeTruthy();
    expect(screen.getByText('+2.26%')).toBeTruthy();
  });

  it('renders a signed green percent under the price when positive', () => {
    renderRow({ trendChangePercent: 2.26 });

    expect(screen.getByTestId('row-trend')).toBeTruthy();
    const label = screen.getByText('+2.26%');
    const flat = (Array.isArray(label.props.style)
      ? label.props.style.flat(Infinity)
      : [label.props.style]
    ).filter(Boolean);
    const colors = flat
      .map((s: { color?: string } | null | undefined) => s && s.color)
      .filter(Boolean);
    // green400 — matches the balance header's up color
    expect(colors).toContain('#4CAF6E');
  });

  it('renders a signed red percent when negative', () => {
    renderRow({ trendChangePercent: -12.5 });

    const label = screen.getByText('-12.50%');
    const flat = (Array.isArray(label.props.style)
      ? label.props.style.flat(Infinity)
      : [label.props.style]
    ).filter(Boolean);
    const colors = flat
      .map((s: { color?: string } | null | undefined) => s && s.color)
      .filter(Boolean);
    // red400 — matches the balance header's down color
    expect(colors).toContain('#E0524C');
  });

  it('renders the thumbnail at the Figma dimensions (58x80, radius 2)', () => {
    renderRow();

    const thumbnail = screen.getByTestId('row-thumbnail');
    const flat = (Array.isArray(thumbnail.props.style)
      ? thumbnail.props.style.flat(Infinity)
      : [thumbnail.props.style]
    ).filter(Boolean);
    const merged = Object.assign({}, ...flat);
    expect(merged.width).toBe(58);
    expect(merged.height).toBe(80);
    expect(merged.borderRadius).toBe(2);
    // no thumbnail border in the Figma spec
    expect(merged.borderWidth).toBeUndefined();
  });

  it('omits the thumbnail when showThumbnail is false (wishlist row, Figma 992:10052)', () => {
    renderRow({ showThumbnail: false });

    expect(screen.queryByTestId('row-thumbnail')).toBeNull();
    expect(screen.queryByTestId('row-image')).toBeNull();
  });

  function mergedRowStyle() {
    const row = screen.getByTestId('row');
    const flat = (Array.isArray(row.props.style)
      ? row.props.style.flat(Infinity)
      : [row.props.style]
    ).filter(Boolean);
    return Object.assign({}, ...flat);
  }

  it('draws only a bottom hairline by default so adjacent rows share one divider', () => {
    renderRow();

    // 1pt gray-300 rule. The 0.5pt `rule` token read too faint on device, so
    // the rows were deliberately moved to containerRule (a30c4f02,
    // 2026-09-03) — this pins that decision. Figma rows (Wishlist 4173:82045,
    // Collection 4134:50940).
    const merged = mergedRowStyle();
    expect(merged.borderBottomWidth).toBe(1);
    expect(merged.borderBottomColor).toBe('#D4D4D4');
    // No top border by default — the previous row's bottom hairline serves as
    // the divider, so stacked rows don't double their borders.
    expect(merged.borderTopWidth).toBeUndefined();
  });

  it('adds a top hairline when firstInSection so the list has a framed top edge', () => {
    renderRow({ firstInSection: true });

    const merged = mergedRowStyle();
    expect(merged.borderBottomWidth).toBe(1);
    expect(merged.borderBottomColor).toBe('#D4D4D4');
    expect(merged.borderTopWidth).toBe(1);
    expect(merged.borderTopColor).toBe('#D4D4D4');
  });

  it('renders the CARD placeholder when imageUrl is null and does not crash', () => {
    renderRow({ imageUrl: null });

    expect(screen.getByTestId('row-thumbnail-placeholder')).toBeTruthy();
    expect(screen.getByText('CARD')).toBeTruthy();
    expect(screen.queryByTestId('row-image')).toBeNull();
  });

  it('renders a dash in the price slot when marketPrice is null', () => {
    renderRow({ marketPrice: null });

    expect(screen.getByTestId('row-price')).toHaveTextContent('—');
  });

  it('omits the grade line when gradeLabel is null', () => {
    renderRow({ gradeLabel: null });

    expect(screen.queryByText('PSA 10')).toBeNull();
  });

  it('honors a non-USD currencyCode when formatting the price', () => {
    renderRow({ marketPrice: 10, currencyCode: 'EUR' });

    expect(screen.getByTestId('row-price')).toBeTruthy();
    // Intl output for EUR in en-US is typically "€10.00"
    expect(screen.getByText(/€\s?10\.00/)).toBeTruthy();
  });

  it('keeps the ".00" on whole-dollar prices (designer-confirmed; Figma "$1,100" is mock content)', () => {
    renderRow({ marketPrice: 1100 });

    expect(screen.getByText(/\$\s?1,100\.00/)).toBeTruthy();
  });

  it('renders quantity in the left copy stack under the grade line', () => {
    renderRow({ quantity: 3 });

    expect(screen.getByTestId('row-quantity')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('hides quantity when showQuantity is false (wishlist rows)', () => {
    renderRow({ showQuantity: false });

    expect(screen.queryByTestId('row-quantity')).toBeNull();
  });

  it('renders the sparkline between the copy block and the price column when sparkPoints are provided', () => {
    renderRow({ sparkPoints: [1, 2, 1.5, 3], sparkTrendPct: 12 });

    expect(screen.getByTestId('row-sparkline')).toBeTruthy();
    // The rest of the row is unchanged.
    expect(screen.getByText('Charizard ex')).toBeTruthy();
    expect(screen.getByTestId('row-price')).toBeTruthy();
  });

  it('renders the footnote as its own line under number · set, leaving the grade line alone', () => {
    renderRow({ footnote: 'Target $40.00' });

    expect(screen.getByTestId('row-footnote')).toBeTruthy();
    expect(screen.getByText('Target $40.00')).toBeTruthy();
    // The condition/grade line is untouched — the whole point of the slot is
    // that a target stops being crammed onto it as "PSA 10 · Target $40.00".
    expect(screen.getByText('PSA 10')).toBeTruthy();
    expect(screen.queryByText('PSA 10 · Target $40.00')).toBeNull();
    // And the meta line it sits under is unchanged.
    expect(screen.getByText('100/101 · Dragon Frontiers')).toBeTruthy();
  });

  it('renders nothing for an absent, null, or blank footnote (existing callers unaffected)', () => {
    const bare = renderRow();
    expect(screen.queryByTestId('row-footnote')).toBeNull();
    bare.unmount();

    const nulled = renderRow({ footnote: null });
    expect(screen.queryByTestId('row-footnote')).toBeNull();
    nulled.unmount();

    // Whitespace is not content: a caller joining empty parts must not open a
    // blank line under the meta.
    renderRow({ footnote: '   ' });
    expect(screen.queryByTestId('row-footnote')).toBeNull();
  });

  it('leaves every other line in place when a footnote is added', () => {
    renderRow({ footnote: 'Target $40.00' });

    expect(screen.getByText('Charizard ex')).toBeTruthy();
    expect(screen.getByText('$129,198.30')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByTestId('row-trend')).toBeTruthy();
  });

  it('renders no sparkline when sparkPoints are absent or empty', () => {
    const bare = renderRow();
    expect(screen.queryByTestId('row-sparkline')).toBeNull();
    bare.unmount();

    renderRow({ sparkPoints: [] });
    expect(screen.queryByTestId('row-sparkline')).toBeNull();
  });

  it('draws a target line on the sparkline beside the dashed baseline', () => {
    renderRow({ sparkBaseline: 10, sparkPoints: [10, 12, 11], sparkTarget: 8 });
    expect(screen.getByTestId('row-sparkline-target')).toBeTruthy();
    expect(screen.getByTestId('row-sparkline-baseline')).toBeTruthy();
  });
});

function flatStyle(node: { props: { style?: unknown } }) {
  const style = node.props.style;
  const list = (Array.isArray(style) ? style.flat(Infinity) : [style]).filter(Boolean);
  return Object.assign({}, ...list) as Record<string, unknown>;
}

describe('CardListRow default variant (other callers unchanged)', () => {
  it('keeps the quantity in the right column, caps the grade, and the signed trend + suffix on one line', () => {
    renderRow({ gradeLabel: 'Holofoil · Near Mint', trendChangeAmount: 3.99, trendSuffix: 'since added' });

    expect(screen.getByText('HOLOFOIL · NEAR MINT')).toBeTruthy();
    expect(screen.getByTestId('row-trend')).toHaveTextContent('+$3.99 since added');
    expect(screen.queryByTestId('row-trend-suffix')).toBeNull();
    expect(screen.queryByTestId('row-trend-arrow-up')).toBeNull();
    expect(screen.queryByTestId('row-quantity-icon')).toBeNull();
    expect(screen.getByTestId('iconoir-box-iso')).toBeTruthy();
  });
});

describe('CardListRow collectionList variant (Figma 7259:6242)', () => {
  it('writes the quantity out on the quality line ("PSA 10 · QTY 1"), no box icon, Regular 12 gray-600', () => {
    renderRow({ gradeLabel: 'PSA 10', quantity: 1, trendChangePercent: null, variant: 'collectionList' });

    const quality = screen.getByTestId('row-quality');
    expect(quality).toHaveTextContent('PSA 10 · QTY 1');
    expect(flatStyle(quality)).toMatchObject({ fontSize: 12, fontFamily: textStyles.overline.fontFamily });
    expect(flatStyle(quality).color).toBe(colors.gray600);
    expect(screen.queryByTestId('row-quantity-icon')).toBeNull();
    expect(screen.queryByTestId('iconoir-box-iso')).toBeNull();
  });

  it('reads just "QTY 2" without a grade, and no QTY when showQuantity is false', () => {
    const { unmount } = renderRow({ gradeLabel: null, quantity: 2, variant: 'collectionList' });
    expect(screen.getByTestId('row-quality')).toHaveTextContent('QTY 2');
    unmount();
    renderRow({ gradeLabel: 'NEAR MINT', showQuantity: false, variant: 'collectionList' });
    expect(screen.getByTestId('row-quality')).toHaveTextContent('NEAR MINT');
    expect(screen.queryByText(/QTY/)).toBeNull();
  });

  it('pads 16 x 8 and separates rows with 2pt gray-50 rules', () => {
    renderRow({ firstInSection: true, onPress: jest.fn(), variant: 'collectionList' });
    const row = flatStyle(screen.getByTestId('row'));
    expect(row).toMatchObject({
      borderBottomColor: colors.gray50,
      borderBottomWidth: 2,
      borderTopColor: colors.gray50,
      borderTopWidth: 2,
      paddingHorizontal: 16,
      paddingVertical: 8,
    });
  });

  it('holds the 50:80 card in a 58x80 slot, 4pt in', () => {
    renderRow({ variant: 'collectionList' });

    const thumbnail = flatStyle(screen.getByTestId('row-thumbnail'));
    expect(thumbnail.width).toBe(50);
    expect(thumbnail.height).toBe(80);
    expect(thumbnail.borderCurve).toBe('continuous');
  });

  it('shows a green up triangle + unsigned amount and the since date under the price', () => {
    renderRow({ marketPrice: 1450.12, trendChangeAmount: 3.99, trendSuffix: 'since MAR 26’', variant: 'collectionList' });

    expect(screen.getByText('$1,450.12')).toBeTruthy();
    expect(screen.getByTestId('row-trend-arrow-up')).toBeTruthy();
    const amount = screen.getByText('$3.99');
    expect(flatStyle(amount).color).toBe('#2D9148');
    const suffix = screen.getByTestId('row-trend-suffix');
    expect(suffix).toHaveTextContent('SINCE MAR 26’');
    expect(flatStyle(suffix).color).toBe('#2D9148');
    expect(screen.queryByText('+$3.99')).toBeNull();
  });

  it('turns red with a down triangle when the card lost value', () => {
    renderRow({ marketPrice: 40, trendChangeAmount: -12.5, trendSuffix: 'since added', variant: 'collectionList' });

    expect(screen.getByTestId('row-trend-arrow-down')).toBeTruthy();
    expect(flatStyle(screen.getByText('$12.50')).color).toBe('#D93025');
  });

  it('hides the change and caption when there is no change value or no price', () => {
    renderRow({ trendChangeAmount: null, trendChangePercent: null, trendSuffix: 'since added', variant: 'collectionList' });
    expect(screen.queryByTestId('row-trend')).toBeNull();
    expect(screen.queryByText('SINCE ADDED')).toBeNull();
  });

  it('ignores sparkline props', () => {
    renderRow({ sparkPoints: [1, 2, 3], variant: 'collectionList' });
    expect(screen.queryByTestId('row-sparkline')).toBeNull();
  });
});

function inventoryEntry(overrides: Partial<InventoryCardEntry> = {}): InventoryCardEntry {
  return {
    id: 'e1',
    cardId: 'gengar',
    name: 'Gengar ex',
    cardNumber: '100/101',
    setName: 'Dragon Frontiers',
    imageUrl: 'https://example.com/card.png',
    marketPrice: 1450.12,
    hasMarketPrice: true,
    currencyCode: 'USD',
    quantity: 1,
    addedAt: '2026-05-01T00:00:00.000Z',
    kind: 'raw',
    conditionLabel: 'Near Mint',
    conditionShortLabel: 'NM',
    ...overrides,
  };
}

describe('qualityLabelFor', () => {
  it('reads just the capitalized condition for the normal printing', () => {
    expect(qualityLabelFor(inventoryEntry({ variantName: 'Normal' }))).toBe('NEAR MINT');
    expect(qualityLabelFor(inventoryEntry({ variantName: 'Holofoil' }))).toBe('NEAR MINT');
    expect(qualityLabelFor(inventoryEntry({ variantName: null }))).toBe('NEAR MINT');
  });

  it('leads with a non-default variant', () => {
    expect(qualityLabelFor(inventoryEntry({ variantName: 'Reverse Holofoil' }))).toBe('Reverse Holofoil · NEAR MINT');
    expect(qualityLabelFor(inventoryEntry({ variantName: '1st Edition Holofoil' }))).toBe('1st Edition Holofoil · NEAR MINT');
  });

  it('reads the grade for slabs, with the same variant rule', () => {
    const slab = (variantName: string | null) => inventoryEntry({
      kind: 'graded',
      slabContext: { grader: 'PSA', grade: '10', certNumber: null, variantName },
    });
    expect(qualityLabelFor(slab('Holofoil'))).toBe('PSA 10');
    expect(qualityLabelFor(slab('Reverse Holofoil'))).toBe('Reverse Holofoil · PSA 10');
  });
});

describe('CollectionListRow', () => {
  function renderCollectionRow(overrides: Partial<InventoryCardEntry> = {}) {
    return render(
      <SpotlightThemeProvider>
        <CollectionListRow entry={inventoryEntry(overrides)} firstInSection onPress={jest.fn()} />
      </SpotlightThemeProvider>,
    );
  }

  it('renders the Figma row: "PSA 10 · QTY 1", price, the change dated "SINCE MAR 26’", no sparkline', () => {
    renderCollectionRow({
      kind: 'graded',
      slabContext: { grader: 'PSA', grade: '10', certNumber: null, variantName: null },
      sinceAddedChangeAmount: 3.99,
      sinceAddedBaselineDate: '2026-03-12',
      sinceAddedPoints: [1, 2, 3],
      sinceAddedBaselinePrice: 1446.13,
    });

    expect(screen.getByTestId('card-list-row-gengar-quality')).toHaveTextContent('PSA 10 · QTY 1');
    expect(screen.getByTestId('card-list-row-gengar-slab-frame')).toBeTruthy();
    expect(screen.getByText('$3.99')).toBeTruthy();
    expect(screen.getByText('SINCE MAR 26’')).toBeTruthy();
    expect(screen.queryByTestId('card-list-row-gengar-sparkline')).toBeNull();
  });

  it('falls back to "SINCE ADDED" when the entry carries no usable date', () => {
    renderCollectionRow({ addedAt: '', sinceAddedBaselineDate: null, sinceAddedChangeAmount: 3.99 });
    expect(screen.getByTestId('card-list-row-gengar-trend-suffix')).toHaveTextContent('SINCE ADDED');
  });

  it('hides since added without a baseline', () => {
    renderCollectionRow({ sinceAddedChangeAmount: null });
    expect(screen.getByTestId('card-list-row-gengar-quality')).toHaveTextContent('NEAR MINT · QTY 1');
    expect(screen.queryByTestId('card-list-row-gengar-trend')).toBeNull();
    expect(screen.queryByText(/^SINCE/)).toBeNull();
  });

  it('hides since added and keeps the withheld-price footnote when the price is withheld', () => {
    renderCollectionRow({ hasMarketPrice: false, priceStatus: 'stale', sinceAddedChangeAmount: 5 });
    expect(screen.getByTestId('card-list-row-gengar-price')).toHaveTextContent('—');
    expect(screen.getByTestId('card-list-row-gengar-footnote')).toBeTruthy();
    expect(screen.queryByTestId('card-list-row-gengar-trend')).toBeNull();
  });
});
