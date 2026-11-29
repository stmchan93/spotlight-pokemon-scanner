import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { CardListRow, SpotlightThemeProvider } from '@spotlight/design-system';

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

  it('stacks a footer under the row, keeping the row content', () => {
    renderRow({ footer: <Text testID="custom-footer">$6 away</Text> });
    expect(screen.getByTestId('row-footer')).toBeTruthy();
    expect(screen.getByTestId('custom-footer')).toBeTruthy();
    expect(screen.getByText('Charizard ex')).toBeTruthy();
    expect(screen.getByText('$129,198.30')).toBeTruthy();
  });

  it('draws a target line on the sparkline beside the dashed baseline', () => {
    renderRow({ sparkBaseline: 10, sparkPoints: [10, 12, 11], sparkTarget: 8 });
    expect(screen.getByTestId('row-sparkline-target')).toBeTruthy();
    expect(screen.getByTestId('row-sparkline-baseline')).toBeTruthy();
  });

  it('draws a dashed reference line in the given color, kept in frame', () => {
    // 5 is below every point: the range has to stretch to include it.
    renderRow({ sparkPoints: [10, 12, 11], sparkReferenceLine: { value: 5, dashed: true, color: '#123456' } });
    const line = screen.getByTestId('row-sparkline-reference');
    // react-native-svg processes the color; it is not the raw string any more.
    expect(line.props.stroke).toBeTruthy();
    expect(line.props.strokeDasharray).toEqual(['3', '2']);
    // Bottom of the 22pt box minus the 2pt inset → inside the frame.
    expect(line.props.d).toBe('M 0 20 L 62 20');
  });

  it('draws no reference line without sparkline points', () => {
    renderRow({ sparkReferenceLine: { value: 5, dashed: true } });
    expect(screen.queryByTestId('row-sparkline-reference')).toBeNull();
  });

  it('rolls the price with animatePrice, labelled with the formatted value', () => {
    renderRow({ animatePrice: true, marketPrice: 46 });
    expect(screen.getByTestId('row-price').props.accessibilityLabel).toBe('$46.00');
    expect(screen.getByTestId('row-price-d0', { includeHiddenElements: true })).toBeTruthy();
  });

  it('falls back to the plain dash when unpriced, even with animatePrice', () => {
    renderRow({ animatePrice: true, marketPrice: null });
    expect(screen.getByTestId('row-price')).toHaveTextContent('—');
  });

  it('draws an accent rule and tint when given one', () => {
    renderRow({ accent: { color: '#9A5B00', tint: '#FFF1D6' } });
    const rule = StyleSheet.flatten(screen.getByTestId('row-accent').props.style);
    expect(rule.backgroundColor).toBe('#9A5B00');
    expect(rule.borderCurve).toBe('continuous');
  });

  it('draws no accent by default', () => {
    renderRow();
    expect(screen.queryByTestId('row-accent')).toBeNull();
  });
});
