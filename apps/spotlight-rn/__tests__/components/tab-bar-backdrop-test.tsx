import { render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import {
  TAB_BAR_BACKDROP_RAMP_BANDS,
  TabBarBackdrop,
  tabBarBackdropBlurBands,
} from '@/components/tab-pager/tab-bar-backdrop';
import { TAB_BAR_BACKDROP_BLUR_INTENSITY } from '@/lib/tab-bar-insets';

/**
 * Figma 5938:16991 "Bottom gradient", drawn by the pager on every non-Scan page:
 * 95pt, a 4px backdrop blur that ramps in from the top, white wash 70% -> clear
 * at 93.684%.
 */
describe('TabBarBackdrop', () => {
  const originalOS = Platform.OS;
  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('iOS: a progressive blur under the white wash, 95pt from the bottom edge', () => {
    Platform.OS = 'ios';
    render(<TabBarBackdrop barHeight={96} />);
    const anchor = StyleSheet.flatten(screen.getByTestId('tab-bar-backdrop-fade').props.style);
    expect(anchor).toMatchObject({ bottom: 0, height: 95, position: 'absolute' });
    expect(anchor.opacity).toBeUndefined();
    const blurs = screen.getAllByTestId('tab-bar-backdrop-blur');
    expect(blurs).toHaveLength(TAB_BAR_BACKDROP_RAMP_BANDS + 1);
    const intensities = blurs.map((blur) => blur.props.intensity as number);
    // Weakest at the top edge, full strength at the bottom: no hard line.
    expect(intensities[0]).toBeLessThan(TAB_BAR_BACKDROP_BLUR_INTENSITY / 4);
    expect(intensities[intensities.length - 1]).toBe(TAB_BAR_BACKDROP_BLUR_INTENSITY);
    intensities.slice(1).forEach((value, i) => expect(value).toBeGreaterThan(intensities[i]!));
  });

  it('blur bands tile the strip on whole points, without gaps or overlaps', () => {
    const bands = tabBarBackdropBlurBands(95);
    expect(bands[0]!.top).toBe(0);
    bands.forEach((band, i) => {
      expect(Number.isInteger(band.top)).toBe(true);
      expect(band.height).toBeGreaterThan(0);
      if (i > 0) {
        // Overlapping effect views compound their tint into grey seams.
        expect(band.top).toBe(bands[i - 1]!.top + bands[i - 1]!.height);
      }
    });
    const last = bands[bands.length - 1]!;
    expect(last.top + last.height).toBe(95);
  });

  it('Android: the wash only', () => {
    Platform.OS = 'android';
    render(<TabBarBackdrop barHeight={87} />);
    expect(screen.getByTestId('tab-bar-backdrop-fade')).toBeTruthy();
    expect(screen.queryByTestId('tab-bar-backdrop-blur')).toBeNull();
  });

  it('draws nothing while the bar is hidden', () => {
    Platform.OS = 'ios';
    render(<TabBarBackdrop barHeight={0} />);
    expect(screen.queryByTestId('tab-bar-backdrop-blur')).toBeNull();
    expect(screen.queryByTestId('tab-bar-backdrop-fade')).toBeNull();
  });
});
