import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { PriceSparkline, colors } from '@spotlight/design-system';

import { renderWithProviders } from '../test-utils';

const hidden = { includeHiddenElements: true };

describe('PriceSparkline referenceLine label', () => {
  it('draws a price tag at the right end instead of the marker dot', () => {
    renderWithProviders(
      <PriceSparkline
        height={44}
        points={[30, 50, 40]}
        referenceLine={{ value: 40, dashed: true, marker: true, label: '$40' }}
        testID="spark"
        width={200}
      />,
    );
    const tag = screen.getByTestId('spark-reference-label', hidden);
    const style = StyleSheet.flatten(tag.props.style);
    expect(style.backgroundColor).toBe(colors.targetLine);
    expect(style.right).toBe(0);
    expect(style.height).toBe(16);
    expect(screen.getByTestId('spark-reference-label-text', hidden)).toHaveTextContent('$40');
    expect(screen.queryByTestId('spark-reference-marker')).toBeNull();
  });

  it('clamps the tag inside the top of the chart', () => {
    renderWithProviders(
      <PriceSparkline
        height={44}
        points={[30, 32, 31]}
        referenceLine={{ value: 60, label: '$60' }}
        testID="spark"
        width={200}
      />,
    );
    expect(StyleSheet.flatten(screen.getByTestId('spark-reference-label', hidden).props.style).top).toBe(0);
  });

  it('keeps the marker dot when there is no label', () => {
    renderWithProviders(
      <PriceSparkline
        height={44}
        points={[30, 50, 40]}
        referenceLine={{ value: 40, marker: true }}
        testID="spark"
        width={200}
      />,
    );
    expect(screen.queryByTestId('spark-reference-label', hidden)).toBeNull();
    expect(screen.UNSAFE_getAllByProps({ testID: 'spark-reference-marker' }).length).toBeGreaterThan(0);
  });
});
