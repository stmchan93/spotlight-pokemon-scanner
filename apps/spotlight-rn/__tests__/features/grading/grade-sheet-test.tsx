import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { GradingSheet } from '@spotlight/api-client';
import { SpotlightThemeProvider } from '@spotlight/design-system';

import { GradeSheetView } from '@/features/grading/components/grade-sheet-view';
import { movedServiceNote, packageLabel, sheetResult, sheetServices } from '@/features/grading/grade-sheet-format';

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const fees: Pick<GradingSheet, 'services' | 'shipping'> = {
  services: [
    { id: 'value', name: 'Value', feeUsd: 39.99, valueCapUsd: 500, waitText: '~90–100 business days' },
    { id: 'standard', name: 'Standard', feeUsd: 59.99, valueCapUsd: 1000, waitText: '~70–80 business days' },
    { id: 'priority', name: 'Priority', feeUsd: 79.99, valueCapUsd: 1500, waitText: '' },
    { id: 'express', name: 'Express', feeUsd: 199, valueCapUsd: 2500, waitText: '' },
    { id: 'super_express', name: 'Super Express', feeUsd: 349, valueCapUsd: 5000, waitText: '' },
  ],
  shipping: {
    inboundUsd: 8,
    returnFees: [
      { valueCapUsd: 2000, upTo4Usd: 19.99, upTo9Usd: 24.99, upTo19Usd: 29.99, extraCardUsd: 0.39 },
      { valueCapUsd: 12500, upTo4Usd: 34.99, upTo9Usd: 39.99, upTo19Usd: 44.99, extraCardUsd: 0.39 },
    ],
  },
};

function sheet(prices: Record<string, number>, few: string[] = [], unsure = false): GradingSheet {
  return {
    grader: 'PSA',
    unsure,
    ...fees,
    grades: ['10', '9', '8.5', '8', '7', '1']
      .map((grade) => ({ grade, priceUsd: prices[grade] ?? null, fewSales: few.includes(grade) })),
  };
}

// The owner's mockup card.
const vaporeon = sheet({ 10: 447, 9: 134, '8.5': 61, 8: 54, 7: 42, 1: 98 }, ['8.5', '1']);
const value = fees.services[0];

describe('sheetResult', () => {
  it('sells for - fees = you keep, on every row as shown', () => {
    const { rows, headline, sub } = sheetResult(vaporeon, 21, value, 1);
    expect(rows.map((row) => [row.grade, row.price, row.fees, row.keep])).toEqual([
      ['10', 447, 68, 379], ['9', 134, 68, 66], ['8.5', 61, 68, -7], ['8', 54, 68, -14], ['7', 42, 68, -26], ['1', 98, 68, 30],
    ]);
    expect(rows.every((row) => row.price == null || row.price - row.fees === row.keep)).toBe(true);
    expect(rows.filter((row) => row.todayAbove).map((row) => row.grade)).toEqual(['8.5']);
    expect(headline).toBe('Pays off at PSA 9 or better');
    expect(sub).toBe('A PSA 9 leaves you with $66. Selling it today gets you $21.');
  });

  it('the service and the package size change the answer', () => {
    expect(sheetResult(vaporeon, 21, value, 10).rows[1]).toMatchObject({ fees: 44, keep: 90 });
    expect(sheetResult(vaporeon, 21, value, 0).rows[1]).toMatchObject({ fees: 40, keep: 94 });
    const express = sheetResult(vaporeon, 21, fees.services[3], 1);
    expect(express.headline).toBe('Only pays off at PSA 10');
    expect(express.sub).toBe('A PSA 9 sells for less than the fees. Selling it today gets you $21.');
  });

  it('only a 10, and never worth it', () => {
    const charmander = sheet({ 10: 660, 9: 100, 8: 74 });
    const only = sheetResult(charmander, 84, value, 1);
    expect(only.headline).toBe('Only pays off at PSA 10');
    // Worth over $500 at a 10: PSA moves it to Standard.
    expect(only.rows[0]).toMatchObject({ fees: 88, keep: 572 });
    expect(movedServiceNote(charmander, only.rows, value)).toMatch(/worth up to \$500\. Grades worth more use Standard/);
    const squirtle = sheetResult(sheet({ 10: 40, 9: 15 }), 2, value, 1);
    expect([squirtle.headline, squirtle.paysAt, squirtle.rows[0].todayAbove]).toEqual(['Not worth grading', null, true]);
  });

  it('a grade pays off from $10 more than selling today', () => {
    // $68 in fees at Value: a 9 at $98 keeps $30, $9 more than $21; at $99 it is $10 more.
    const short = sheetResult(sheet({ 10: 98, 9: 50 }), 21, value, 1);
    expect([short.headline, short.rows[0].better, short.rows[0].pays]).toEqual(['Not worth grading', true, false]);
    expect(short.sub).toBe("A PSA 10 leaves you with $30. Selling it today gets you $21. That's less than $10 more for a long wait.");
    expect(sheetResult(sheet({ 10: 99, 9: 50 }), 21, value, 1).headline).toBe('Only pays off at PSA 10');
  });

  it('few sales never decide it', () => {
    // A stray high 8.5 and 1 don't lower the bar; a thin 10 alone gives no answer.
    expect(sheetResult(sheet({ 10: 447, 9: 60, '8.5': 900, 1: 900 }, ['8.5', '1']), 21, value, 1).paysAt).toBe('10');
    expect(sheetResult(sheet({ 10: 447 }, ['10']), 21, value, 1).headline).toBe('Not enough sales to be sure');
    expect(sheetResult({ ...vaporeon, unsure: true }, 21, value, 1).headline).toBe('Not enough sales to be sure');
  });

  it('offers real services for the card and real postage', () => {
    expect(sheetServices(vaporeon, 21).map((item) => item.name)).toEqual(['Value', 'Standard', 'Priority', 'Express']);
    expect(sheetServices(vaporeon, 1200).map((item) => item.name)).toEqual(['Priority', 'Express', 'Super Express']);
    expect([1, 5, 10, 20, 0].map((count) => packageLabel(vaporeon, count, 21))).toEqual([
      '1 card, $28 shipping', '5 cards, $7 each', '10 cards, $4 each', '20 cards, $2 each', 'Leave shipping out',
    ]);
  });
});

describe('GradeSheetView', () => {
  const view = (props: Partial<Parameters<typeof GradeSheetView>[0]> = {}) => render(
    <SafeAreaProvider initialMetrics={METRICS}><SpotlightThemeProvider><GradeSheetView rawPriceUsd={21} sheet={vaporeon} testID="t" {...props} /></SpotlightThemeProvider></SafeAreaProvider>,
  );

  it('picking a service updates the sentence and the rows', () => {
    view();
    expect(screen.getByTestId('t-headline')).toHaveTextContent('Pays off at PSA 9 or better');
    expect(screen.getByTestId('t-today')).toHaveTextContent('Sell it today, ungraded$21');
    fireEvent.press(screen.getByTestId('t-service'));
    expect(screen.getByTestId('t-service-sheet-note')).toHaveTextContent(/paying for speed/);
    expect(screen.getByText('For cards worth up to $500. About 90–100 business days.')).toBeTruthy();
    fireEvent.press(screen.getByText('Express, $199'));
    expect(screen.getByTestId('t-headline')).toHaveTextContent('Only pays off at PSA 10');
    expect(screen.getByTestId('t-row-9-keep')).toHaveTextContent('−$93');
  });

  it('a flawed copy of a 10-only card stays raw', () => {
    view({ sheet: sheet({ 10: 660, 9: 100 }), rawPriceUsd: 84, answer: 'keep_raw' });
    expect(screen.getByTestId('t-headline')).toHaveTextContent('Keep it raw');
    expect(screen.getByTestId('t-reason')).toHaveTextContent('You said it has flaws, and only a PSA 10 pays off.');
  });
});
