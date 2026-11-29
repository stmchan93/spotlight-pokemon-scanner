import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import {
  SpotlightThemeProvider,
  TargetDistanceBar,
  TargetStatePill,
  clampTargetFraction,
  colors,
} from '@spotlight/design-system';

function renderNode(node: React.ReactElement) {
  return render(<SpotlightThemeProvider>{node}</SpotlightThemeProvider>);
}

describe('TargetDistanceBar', () => {
  it('fills to the dot in the state color', () => {
    renderNode(<TargetDistanceBar fraction={0.4} state="close" testID="bar" />);
    expect(StyleSheet.flatten(screen.getByTestId('bar-fill').props.style)).toMatchObject({
      backgroundColor: colors.targetClose,
      width: '40%',
    });
    expect(StyleSheet.flatten(screen.getByTestId('bar-dot').props.style)).toMatchObject({
      backgroundColor: colors.targetClose,
      borderCurve: 'continuous',
      left: '40%',
    });
    expect(screen.getByTestId('bar-target')).toBeTruthy();
  });

  it('colors far gray and hit green, and clamps the fraction', () => {
    const far = renderNode(<TargetDistanceBar fraction={-1} state="far" testID="bar" />);
    expect(StyleSheet.flatten(screen.getByTestId('bar-fill').props.style).backgroundColor).toBe(colors.targetFar);
    far.unmount();
    renderNode(<TargetDistanceBar fraction={3} state="hit" testID="bar" />);
    expect(StyleSheet.flatten(screen.getByTestId('bar-fill').props.style)).toMatchObject({
      backgroundColor: colors.targetHit,
      width: '100%',
    });
    expect(clampTargetFraction(Number.NaN)).toBe(0);
  });
});

describe('TargetStatePill', () => {
  it('renders the label on the state surface', () => {
    renderNode(<TargetStatePill label="At target" state="hit" testID="pill" />);
    expect(screen.getByTestId('pill')).toHaveTextContent('At target');
    expect(StyleSheet.flatten(screen.getByTestId('pill').props.style)).toMatchObject({
      backgroundColor: colors.targetHitSurface,
      borderCurve: 'continuous',
    });
  });
});
