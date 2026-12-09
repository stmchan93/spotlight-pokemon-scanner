import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { InventoryCardTile, SpotlightThemeProvider, colors, fontFamilies, textStyles } from '@spotlight/design-system';

import * as mockApiClient from '../mock-api-client';

jest.mock('@spotlight/api-client', () => mockApiClient);

type RenderOptions = Partial<React.ComponentProps<typeof InventoryCardTile>>;

function renderTile(overrides: RenderOptions = {}) {
  const props: React.ComponentProps<typeof InventoryCardTile> = {
    imageUrl: 'https://example.com/card.png',
    name: 'Charizard ex',
    setName: 'Perfect Order',
    cardNumber: '193/162',
    kind: 'raw',
    conditionLabel: 'Near Mint',
    quantity: 2,
    priceLabel: '$450.12',
    isFavorite: false,
    onPress: jest.fn(),
    testID: 'tile',
    ...overrides,
  };

  const utils = render(
    <SpotlightThemeProvider>
      <InventoryCardTile {...props} />
    </SpotlightThemeProvider>,
  );

  return { ...utils, props };
}

describe('InventoryCardTile', () => {
  it('renders the name, number · set, variant, condition, quantity, and price', () => {
    renderTile({
      kind: 'raw',
      variantName: 'Holofoil',
      conditionLabel: 'Lightly Played',
      quantity: 4,
      priceLabel: '$12.50',
    });

    expect(screen.getByText('Charizard ex')).toBeTruthy();
    expect(screen.getByText('193/162 · Perfect Order')).toBeTruthy();
    // Variant renders ABOVE the condition line; both lines are caps labels.
    expect(screen.getByText('HOLOFOIL')).toBeTruthy();
    expect(screen.getByText('LIGHTLY PLAYED')).toBeTruthy();
    // Quantity renders at the right edge of the price row (count + box icon,
    // Figma 2489:6459) — the old top-left corner chip is gone.
    expect(screen.getByTestId('tile-quantity')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.queryByText('Qty: 4')).toBeNull();
    expect(screen.getByText('$12.50')).toBeTruthy();
  });

  it('hides the quantity readout when showQuantity is false', () => {
    renderTile({ showQuantity: false });

    expect(screen.queryByTestId('tile-quantity')).toBeNull();
  });

  it('strips a leading # from cardNumber so the metadata line has no hash', () => {
    renderTile({ cardNumber: '#No.003', setName: 'Dark Challenge' });

    expect(screen.getByText('No.003 · Dark Challenge')).toBeTruthy();
    expect(screen.queryByText(/#/)).toBeNull();
  });

  it('renders only the card number when setName is empty', () => {
    renderTile({ cardNumber: '193/162', setName: '' });

    expect(screen.getByText('193/162')).toBeTruthy();
  });

  it('renders only the set name when cardNumber is null', () => {
    renderTile({ cardNumber: null, setName: 'Perfect Order' });

    expect(screen.getByText('Perfect Order')).toBeTruthy();
  });

  it('renders the grader and grade as the quality line for a slab entry', () => {
    renderTile({
      kind: 'slab',
      conditionLabel: null,
      graderLabel: 'PSA',
      gradeLabel: '10',
    });

    expect(screen.getByText('PSA 10')).toBeTruthy();
  });

  it('renders an outlined star when isFavorite is false', () => {
    renderTile({ isFavorite: false });

    expect(screen.getByTestId('tile-star')).toBeTruthy();
    expect(screen.getByTestId('tile-star-outlined')).toBeTruthy();
    expect(screen.queryByTestId('tile-star-filled')).toBeNull();
  });

  it('renders a filled star when isFavorite is true', () => {
    renderTile({ isFavorite: true });

    expect(screen.getByTestId('tile-star')).toBeTruthy();
    expect(screen.getByTestId('tile-star-filled')).toBeTruthy();
    expect(screen.queryByTestId('tile-star-outlined')).toBeNull();
  });

  it('renders no day-change pill when the caller supplies no day data', () => {
    /*
      The OLD `tile-delta` pill from Figma 2489:6459 is gone for good — this
      still guards its ids. What replaced it is opt-in: the tile draws a day
      move only when a caller passes one, so every screen that does not want it
      (catalog search, the picker) gets a clean tile by saying nothing. See the
      day-change describe block below for the pill itself.
    */
    renderTile();

    expect(screen.queryByTestId('tile-delta')).toBeNull();
    expect(screen.queryByTestId('tile-delta-arrow-up')).toBeNull();
    expect(screen.queryByTestId('tile-delta-arrow-down')).toBeNull();
    expect(screen.queryByTestId('tile-day-change')).toBeNull();
  });

  it('shows the selection check-circle badge (not a purple overlay) in selectable mode', () => {
    renderTile({ selectable: true, selected: true });

    // Selection now reads via the check-circle badge in the top-right slot…
    expect(screen.getByTestId('tile-select')).toBeTruthy();
    // …and the old purple square border + veil overlay are gone.
    expect(screen.queryByTestId('tile-selection-overlay')).toBeNull();
  });

  it('renders no selection badge or overlay when not in selectable mode', () => {
    renderTile({ selectable: false, selected: true });

    expect(screen.queryByTestId('tile-select')).toBeNull();
    expect(screen.queryByTestId('tile-selection-overlay')).toBeNull();
  });

  it('invokes onPress and onLongPress when interacted with', () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    renderTile({ onPress, onLongPress });

    const tile = screen.getByTestId('tile');
    fireEvent.press(tile);
    fireEvent(tile, 'longPress');

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('renders an em-dash when priceLabel is null', () => {
    renderTile({ priceLabel: null });

    expect(screen.getByText('—')).toBeTruthy();
  });

  function trendLabelColors(text: string): unknown[] {
    const label = screen.getByText(text);
    const flat = (Array.isArray(label.props.style)
      ? label.props.style.flat(Infinity)
      : [label.props.style]
    ).filter(Boolean);
    return flat
      .map((s: { color?: string } | null | undefined) => s && s.color)
      .filter(Boolean);
  }

  it('renders an up arrow + signed green percent under the price when positive', () => {
    renderTile({ trendChangePercent: 10.46, marketPrice: 450.12 });

    expect(screen.getByTestId('tile-trend')).toBeTruthy();
    expect(screen.getByTestId('tile-trend-arrow-up')).toBeTruthy();
    expect(screen.queryByTestId('tile-trend-arrow-down')).toBeNull();
    // green400 — matches the list rows' up color
    expect(trendLabelColors('+10.46%')).toContain('#4CAF6E');
  });

  it('renders a down arrow + signed red percent when negative', () => {
    renderTile({ trendChangePercent: -12.5, marketPrice: 450.12 });

    expect(screen.getByTestId('tile-trend')).toBeTruthy();
    expect(screen.getByTestId('tile-trend-arrow-down')).toBeTruthy();
    expect(screen.queryByTestId('tile-trend-arrow-up')).toBeNull();
    // red400 — matches the list rows' down color
    expect(trendLabelColors('-12.50%')).toContain('#E0524C');
  });

  it('renders a quiet gray 0.00% with NO arrow when exactly 0 (tracked but flat)', () => {
    renderTile({ trendChangePercent: 0, marketPrice: 450.12 });

    expect(screen.getByTestId('tile-trend')).toBeTruthy();
    expect(screen.queryByTestId('tile-trend-arrow-up')).toBeNull();
    expect(screen.queryByTestId('tile-trend-arrow-down')).toBeNull();
    // gray600 — flat is information, not direction
    expect(trendLabelColors('0.00%')).toContain('#717171');
  });

  it('hides the trend line when trendChangePercent is null', () => {
    renderTile({ trendChangePercent: null, marketPrice: 450.12 });

    expect(screen.queryByTestId('tile-trend')).toBeNull();
  });

  it('suppresses the trend line entirely for penny cards (marketPrice < $1)', () => {
    renderTile({ trendChangePercent: -50, marketPrice: 0.04, priceLabel: '$0.04' });

    // A −50% on $0.04 is technically true but misleads — render nothing.
    expect(screen.queryByTestId('tile-trend')).toBeNull();
    expect(screen.queryByText('-50.00%')).toBeNull();
    // The price itself still renders.
    expect(screen.getByText('$0.04')).toBeTruthy();
  });

  it('still renders the trend when marketPrice is absent (guard needs the number)', () => {
    renderTile({ trendChangePercent: 2.26 });

    expect(screen.getByTestId('tile-trend')).toBeTruthy();
    expect(screen.getByText('+2.26%')).toBeTruthy();
  });

  it('priceChange: 6pt triangle + "$18.40 (12%)" in Medium 12 green500 on its own line under the price (Figma 7257:4530)', () => {
    renderTile({ priceChange: { direction: 'up', amountLabel: '$18.40', percentLabel: '12%' } });

    const line = screen.getByTestId('tile-price-change');
    expect(within(line).getByTestId('tile-price-change-arrow-up')).toBeTruthy();
    expect(within(line).getByTestId('tile-price-change-arrow-up').props.width).toBe(6);
    const label = screen.getByTestId('tile-price-change-label');
    expect(label).toHaveTextContent('$18.40 (12%)');
    expect(label).toHaveStyle({
      color: colors.green500,
      fontFamily: textStyles.overlineMedium.fontFamily,
      fontSize: 12,
    });
    // Its own line: outside the price row, so the owned quantity keeps the price line.
    expect(within(screen.getByTestId('tile-price').parent!.parent!).queryByTestId('tile-price-change')).toBeNull();
    expect(screen.getByTestId('tile-quantity')).toBeTruthy();
  });

  it('priceChange sinceLabel: uppercased SemiBold 10 after the change ("$3.99 (68%) SINCE MAR 26’")', () => {
    renderTile({
      priceChange: { direction: 'up', amountLabel: '$3.99', percentLabel: '68%', sinceLabel: 'since MAR 26’' },
    });

    const label = screen.getByTestId('tile-price-change-label');
    expect(label).toHaveTextContent('$3.99 (68%) SINCE MAR 26’');
    const since = screen.getByText(' SINCE MAR 26’');
    expect(StyleSheet.flatten(since.props.style)).toMatchObject({
      fontFamily: textStyles.microStrong.fontFamily,
      fontSize: 10,
    });
  });

  it('priceChange down is red500 with a down triangle; flat is gray with none; null hides it', () => {
    const { rerender, props } = renderTile({ priceChange: { direction: 'down', amountLabel: '$3.10', percentLabel: '8.4%' } });
    expect(screen.getByTestId('tile-price-change-arrow-down')).toBeTruthy();
    expect(screen.getByTestId('tile-price-change-label')).toHaveTextContent('$3.10 (8.4%)');
    expect(screen.getByTestId('tile-price-change-label')).toHaveStyle({ color: colors.red500 });

    rerender(
      <SpotlightThemeProvider>
        <InventoryCardTile {...props} priceChange={{ direction: 'flat', amountLabel: '$0.00', percentLabel: '0.0%' }} />
      </SpotlightThemeProvider>,
    );
    expect(screen.queryByTestId('tile-price-change-arrow-up')).toBeNull();
    expect(screen.queryByTestId('tile-price-change-arrow-down')).toBeNull();
    expect(screen.getByTestId('tile-price-change-label')).toHaveStyle({ color: colors.gray600 });

    rerender(
      <SpotlightThemeProvider>
        <InventoryCardTile {...props} priceChange={null} />
      </SpotlightThemeProvider>,
    );
    expect(screen.queryByTestId('tile-price-change')).toBeNull();
  });

  it('keeps the square art frame by default (existing consumers unchanged)', () => {
    renderTile();

    const frame = StyleSheet.flatten(
      screen.getByTestId('tile-image-frame').props.style,
    );
    expect(frame.aspectRatio).toBe(1);
  });

  it("renders the art frame at the trading-card aspect for artAspect='card'", () => {
    renderTile({ artAspect: 'card' });

    const frame = StyleSheet.flatten(
      screen.getByTestId('tile-image-frame').props.style,
    );
    expect(frame.aspectRatio).toBe(0.716);
  });

  it('renders a 1px gray/300 hairline border around the tile', () => {
    renderTile();

    const tile = screen.getByTestId('tile');
    const flattened = Object.assign(
      {},
      ...(Array.isArray(tile.props.style)
        ? tile.props.style
        : [tile.props.style]),
    );

    expect(flattened.borderWidth).toBe(1);
    // gray/300 — the same stroke the card grids and the filter chips carry.
    expect(flattened.borderColor).toBe(colors.gray300);
  });

  it('renders a plain tile with no border or rounding when bordered={false}', () => {
    renderTile({ bordered: false });

    const tile = screen.getByTestId('tile');
    const flattened = Object.assign(
      {},
      ...(Array.isArray(tile.props.style)
        ? tile.props.style
        : [tile.props.style]),
    );

    expect(flattened.borderWidth).toBe(0);
    expect(flattened.borderRadius).toBe(0);
    expect(flattened.backgroundColor).toBe('transparent');
  });
});

describe('InventoryCardTile text presets', () => {
  const font = (node: { props: { style?: unknown } }) => {
    const { fontFamily, fontSize } = StyleSheet.flatten(node.props.style as never) ?? {};
    return { fontFamily, fontSize };
  };
  const role = (style: { fontFamily?: string; fontSize?: number }) => ({
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
  });

  it("'collection' (Collection, Search results, Watchlist grid, COLLECTORS): SemiBold 17 / Caption 13 / Caption 13 / Bold 15 price", () => {
    renderTile({ textPreset: 'collection' });

    expect(font(screen.getByText('Charizard ex'))).toEqual(role(textStyles.titleSmall));
    expect(font(screen.getByText('193/162 · Perfect Order'))).toEqual(role(textStyles.caption));
    expect(font(screen.getByTestId('tile-quality'))).toEqual(role(textStyles.caption));
    expect(font(screen.getByTestId('tile-price'))).toEqual(role(textStyles.feedRowTitle));
    expect(textStyles.titleSmall.fontSize).toBe(17);
    expect(textStyles.titleSmall.fontFamily).toBe(fontFamilies.bodySemiBold);
    expect(textStyles.caption.fontSize).toBe(13);
    expect(textStyles.feedRowTitle.fontSize).toBe(15);
    expect(textStyles.feedRowTitle.fontFamily).toBe(fontFamilies.bodyBold);
  });

  it("'home' (Overview TRENDING CARDS, Figma 7257:4530): Bold 15 / Regular 13 / Regular 12 / Bold 14 price", () => {
    renderTile({ textPreset: 'home', quantityIcon: 'leading' });

    expect(font(screen.getByText('Charizard ex'))).toEqual(role(textStyles.feedRowTitle));
    expect(font(screen.getByText('193/162 · Perfect Order'))).toEqual(role(textStyles.caption));
    expect(font(screen.getByTestId('tile-quality'))).toEqual(role(textStyles.overline));
    expect(screen.getByTestId('tile-quality')).toHaveTextContent('NEAR MINT');
    expect(font(screen.getByTestId('tile-price'))).toEqual(role(textStyles.titleXsmallBold));
    expect(textStyles.overline.fontSize).toBe(12);
    expect(textStyles.titleXsmallBold.fontSize).toBe(14);
    expect(textStyles.titleXsmallBold.fontFamily).toBe(fontFamilies.bodyBold);
    expect(screen.getByTestId('tile-quantity')).toHaveTextContent('2');
  });

  it("spaces details 4 apart and 12 above the price in the 'collection' preset", () => {
    {
      const { unmount } = renderTile({ textPreset: 'collection' });
      let details = screen.getByText('Charizard ex').parent;
      while (details && StyleSheet.flatten(details.props.style)?.gap === undefined) {
        details = details.parent;
      }
      expect(StyleSheet.flatten(details?.props.style)).toMatchObject({ gap: 4 });
      // Price row: 4 (stack gap) + 8 margin = 12 under the last detail line.
      let priceRow = screen.getByTestId('tile-price').parent;
      while (priceRow && StyleSheet.flatten(priceRow.props.style)?.flexDirection !== 'row') {
        priceRow = priceRow.parent;
      }
      // The 8 margin sits on the price block (price + change line, gap 2).
      expect(StyleSheet.flatten(priceRow?.props.style)).toMatchObject({ marginTop: 0 });
      let priceBlock = priceRow?.parent;
      while (priceBlock && StyleSheet.flatten(priceBlock.props.style)?.gap !== 2) {
        priceBlock = priceBlock.parent;
      }
      expect(StyleSheet.flatten(priceBlock?.props.style)).toMatchObject({ gap: 2, marginTop: 8 });
      unmount();
    }
  });
});

describe('InventoryCardTile quantityPlacement="qualityLine" (Figma 7257:4537)', () => {
  it('writes the count out on the condition line, with no box group on the price row', () => {
    renderTile({ quantity: 1, quantityPlacement: 'qualityLine', textPreset: 'home' });

    expect(screen.getByTestId('tile-quality')).toHaveTextContent('NEAR MINT · QTY 1');
    expect(screen.queryByTestId('tile-quantity')).toBeNull();
  });

  it('reads "PSA 10 · QTY 1" for a slab', () => {
    renderTile({
      conditionLabel: null,
      gradeLabel: '10',
      graderLabel: 'PSA',
      kind: 'slab',
      quantity: 1,
      quantityPlacement: 'qualityLine',
    });

    expect(screen.getByTestId('tile-quality')).toHaveTextContent('PSA 10 · QTY 1');
  });

  it('drops the QTY when showQuantity is false, and the whole line when the quality is hidden too', () => {
    const { rerender, props } = renderTile({ quantity: 0, quantityPlacement: 'qualityLine', showQuantity: false });
    expect(screen.getByTestId('tile-quality')).toHaveTextContent('NEAR MINT');
    expect(screen.queryByText(/QTY/)).toBeNull();

    rerender(
      <SpotlightThemeProvider>
        <InventoryCardTile {...props} showQualityLine={false} />
      </SpotlightThemeProvider>,
    );
    expect(screen.queryByTestId('tile-quality')).toBeNull();
  });
});

describe('InventoryCardTile day-change pill', () => {
  /*
    The dollar move beside the price — a tinted pill with an arrow, on the
    `deltaUp*` / `deltaDown*` ramp (Figma 1263:3132 / 1263:3381).

    Pinned because it has been removed once already, in the sweep that took the
    since-added pills and sparklines off Collection rows. That sweep was right
    about the percent (it moved to the PDP) and wrong about this: the dollar
    move is the number people open the app for, and its absence is what got
    reported (owner's friend, 2026-09-11). The percent line and this pill are
    independent — a screen can show either, both, or neither.
  */
  it('shows an up arrow and the amount in the up ramp when the card gained today', () => {
    renderTile({ dayChangeAmount: 2.84 });

    const pill = screen.getByTestId('tile-day-change');
    expect(within(pill).getByText('↑ $2.84')).toBeTruthy();
    expect(StyleSheet.flatten(pill.props.style).backgroundColor).toBe(colors.deltaUpSurface);
  });

  it('shows a down arrow and the ABSOLUTE amount when the card lost today', () => {
    // The arrow carries the sign, so the number must not repeat it as a minus.
    renderTile({ dayChangeAmount: -0.93 });

    const pill = screen.getByTestId('tile-day-change');
    expect(within(pill).getByText('↓ $0.93')).toBeTruthy();
    expect(StyleSheet.flatten(pill.props.style).backgroundColor).toBe(colors.deltaDownSurface);
  });

  it('draws nothing when the card did not move, or has no day data', () => {
    // A flat day is not news; a badge reading "$0.00" on every untracked card
    // would be noise on every tile.
    for (const dayChangeAmount of [0, null, undefined, Number.NaN]) {
      renderTile({ dayChangeAmount });
      expect(screen.queryByTestId('tile-day-change')).toBeNull();
      screen.unmount();
    }
  });

  it('suppresses the pill on penny cards, like the percent above it', () => {
    // Three cents on a four-cent card is a real number and a useless one.
    renderTile({ dayChangeAmount: 0.03, marketPrice: 0.04 });

    expect(screen.queryByTestId('tile-day-change')).toBeNull();
  });

  it('formats the amount in the entry currency the caller supplies', () => {
    // A JPY card's move must not render as dollars beside its own yen price.
    renderTile({ dayChangeAmount: 120, formatDayChange: (value) => `¥${value.toFixed(0)}` });

    expect(within(screen.getByTestId('tile-day-change')).getByText('↑ ¥120')).toBeTruthy();
  });
});
