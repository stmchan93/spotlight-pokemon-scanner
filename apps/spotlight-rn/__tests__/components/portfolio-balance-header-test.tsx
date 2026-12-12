import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { SpotlightThemeProvider } from '@spotlight/design-system';

import { PortfolioBalanceHeader } from '@/features/portfolio/components/portfolio-balance-header';
import type { PortfolioChartActivePoint } from '@/features/portfolio/components/portfolio-chart-card';

// RollingNumberText is a slot-machine display (each digit is a column rendering
// 0-9), so its text content isn't the literal value. Swap it for a plain Text so
// tests can assert the displayed portfolio value directly.
jest.mock('@spotlight/design-system', () => {
  const actual = jest.requireActual('@spotlight/design-system');
   
  const React = require('react');
   
  const { Text: RNText } = require('react-native');
  return {
    ...actual,
    RollingNumberText: ({ value, testID, style }: { value: string; testID?: string; style?: unknown }) =>
      React.createElement(RNText, { testID, style }, value),
  };
});

const summary = {
  currentValue: 194.61,
  changeAmount: 12.4,
  changePercent: 6.8,
  asOfLabel: 'Apr 21',
};

function buildActivePoint(overrides: Partial<PortfolioChartActivePoint> = {}): PortfolioChartActivePoint {
  return {
    valueLabel: '$128.00',
    dateLabel: 'April 11, 2026',
    changeAmount: 124,
    changePercent: 31,
    changeAmountLabel: '+$124.00',
    changePercentLabel: '+31.00%',
    isHovering: true,
    ...overrides,
  };
}

function renderHeader(props: Partial<React.ComponentProps<typeof PortfolioBalanceHeader>> = {}) {
  return render(
    <SpotlightThemeProvider>
      <PortfolioBalanceHeader
        activeChartPoint={null}
        isSummaryHidden={false}
        onToggleHidden={jest.fn()}
        summary={summary}
        {...props}
      />
    </SpotlightThemeProvider>,
  );
}

describe('PortfolioBalanceHeader', () => {
  it('never shows a not-counted note under the total', () => {
    renderHeader();
    expect(screen.queryByTestId('portfolio-summary-excluded-note')).toBeNull();
  });

  it('renders the resting summary without the scrub-only added line', () => {
    renderHeader();

    expect(screen.getByTestId('portfolio-balance-header')).toBeTruthy();
    expect(screen.getByTestId('portfolio-summary-value')).toBeTruthy();
    expect(screen.getByTestId('portfolio-summary-delta')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-summary-added')).toBeNull();
  });

  // The buy-marker "Added N cards" feature was removed entirely (2026-07-18):
  // the added line must never render, even while scrubbing.
  it('never renders an added line while scrubbing', () => {
    renderHeader({ activeChartPoint: buildActivePoint() });

    expect(screen.queryByTestId('portfolio-summary-added')).toBeNull();
    expect(screen.getByTestId('portfolio-summary-delta-date')).toBeTruthy();
  });

  // `summary` only ever carries the open range, so the header has to read the
  // selected range's own summary or every pill shows the same change.
  it('shows the selected range summary in place of the open-range one', () => {
    renderHeader({
      rangeSummary: {
        currentValue: 194.61,
        startValue: 73.86,
        changeAmount: 120.75,
        changePercent: 163.49,
      },
    });

    const delta = within(screen.getByTestId('portfolio-summary-delta'));
    expect(delta.getByText('$120.75')).toBeTruthy();
    expect(delta.queryByText('$12.40')).toBeNull();
    expect(within(screen.getByTestId('portfolio-summary-delta-percent')).getByText('(163.49%)')).toBeTruthy();
  });

  // A ratio against a near-zero baseline is noise, so the backend sends null.
  it('drops the percentage entirely when there is no meaningful one', () => {
    renderHeader({
      rangeSummary: {
        currentValue: 194.61,
        startValue: 0.4,
        changeAmount: 194.21,
        changePercent: null,
      },
    });

    // The dollar change is still honest, so it stays.
    expect(within(screen.getByTestId('portfolio-summary-delta')).getByText('$194.21')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-summary-delta-percent')).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });
});

/*
  THE HEADLINE MUST NOT PRINT A NUMBER IT IS ABOUT TO REPLACE.

  A cold open used to show three figures in a couple of seconds: the mask, then
  the inventory-only fallback's estimate, then the authoritative total, with the
  rolling digits scrambling between the last two (user, 2026-09-11: "it shows
  like - or 0 or some other value outside of my 424k and then flickers").

  The fallback still earns the headline when the dashboard is NOT coming — an
  unreachable backend, where an inventory-derived total beats a permanent dash.
*/
describe('PortfolioBalanceHeader — what counts as a known total', () => {
  const summaryOf = (currentValue: number) => ({
    currentValue,
    changeAmount: 0,
    changePercent: 0,
    asOfLabel: 'Today',
  });

  it('masks the total while the real one is still loading', () => {
    render(
      <PortfolioBalanceHeader
        activeChartPoint={null}
        isSummaryHidden={false}
        isValueKnown={false}
        onToggleHidden={jest.fn()}
        summary={summaryOf(14601.58)}
        testIDPrefix="balance"
      />,
    );

    expect(screen.queryByText(/14,601/)).toBeNull();
  });

  it('shows the total once it is the real one', () => {
    render(
      <PortfolioBalanceHeader
        activeChartPoint={null}
        isSummaryHidden={false}
        isValueKnown
        onToggleHidden={jest.fn()}
        summary={summaryOf(424141.44)}
        testIDPrefix="balance"
      />,
    );

    // The file mocks RollingNumberText to a plain Text, so the formatted value
    // is assertable directly.
    expect(screen.getByText('$424,141.44')).toBeTruthy();
  });
});

describe('PortfolioBalanceHeader compact (Home → OVERVIEW, Figma 7251:4448)', () => {
  it('puts the range caption on the value line, in parentheses, with no eye button', () => {
    renderHeader({ rangeCaption: '7 days', variant: 'compact' });

    expect(screen.getByText('(7 days)')).toBeTruthy();
    expect(screen.getByTestId('portfolio-summary-delta')).toBeTruthy();
    expect(screen.getByTestId('portfolio-summary-delta-percent')).toBeTruthy();
    // The hide toggle is the value itself, so the eye glyph is gone.
    expect(screen.getByTestId('portfolio-summary-visibility-toggle')).toContainElement(
      screen.getByTestId('portfolio-summary-value'),
    );
  });

  it('tapping the value toggles hidden', () => {
    const onToggleHidden = jest.fn();
    renderHeader({ onToggleHidden, rangeCaption: '7 days', variant: 'compact' });

    fireEvent.press(screen.getByTestId('portfolio-summary-visibility-toggle'));
    expect(onToggleHidden).toHaveBeenCalledTimes(1);
  });

  it('tapping the caption opens the range picker (even when the caption never measures)', () => {
    jest.useFakeTimers();
    try {
      const onPressRangeCaption = jest.fn();
      renderHeader({ onPressRangeCaption, rangeCaption: '7 days', variant: 'compact' });

      fireEvent.press(screen.getByTestId('portfolio-range-caption'), { nativeEvent: { pageX: 120, pageY: 80 } });
      act(() => {
        jest.runOnlyPendingTimers();
      });
      expect(onPressRangeCaption).toHaveBeenCalledTimes(1);
      expect(onPressRangeCaption).toHaveBeenCalledWith(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('while scrubbing, the caption shows the scrubbed date and is not a picker', () => {
    renderHeader({
      activeChartPoint: buildActivePoint(),
      onPressRangeCaption: jest.fn(),
      rangeCaption: '7 days',
      variant: 'compact',
    });

    expect(screen.getByText('(April 11, 2026)')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-range-caption')).toBeNull();
  });

  it('the default variant is unchanged: eye button, no inline caption picker', () => {
    renderHeader({ onPressRangeCaption: jest.fn(), rangeCaption: 'Since Apr 2026' });

    expect(screen.queryByTestId('portfolio-range-caption')).toBeNull();
    expect(screen.getByTestId('portfolio-summary-delta-date')).toHaveTextContent('Since Apr 2026');
    expect(screen.getByTestId('portfolio-summary-visibility-toggle')).not.toContainElement(
      screen.getByTestId('portfolio-summary-value'),
    );
  });
});
