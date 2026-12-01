import { BlurView } from 'expo-blur';
import { Platform, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { colors } from '@spotlight/design-system';

import { TAB_BAR_BACKDROP_BLUR_INTENSITY, tabBarBottomFadeHeight } from '@/lib/tab-bar-insets';

/**
 * What every non-Scan tab page draws under the floating tab bar: Figma
 * 5938:16991 "Bottom gradient" — a 95pt layer with a 4px backdrop blur and a
 * white wash from 70% at the bottom edge to clear at 93.684% of its height.
 * Rendered by the pager for each page, so Home, Watchlist, Events and
 * Collection cannot drift apart.
 *
 * PROGRESSIVE blur: strength ramps from ~0 at the top edge to the full 4px
 * blur partway down, so the blurred strip melts into the page instead of
 * starting at a hard line (owner, 2026-12-01). expo-blur has no mask, so the
 * ramp is a column of thin, NON-overlapping bands, each a little stronger
 * than the one above. Never overlap them: stacked effect views compound their
 * material tint and drew grey seams at every band edge (owner, 2026-11-16).
 * Each band blurs the page directly, so neighbours differ by a fraction of a
 * point of blur radius and no edge reads. Band edges sit on whole points so
 * no hairline gap opens between them.
 * The blur is a sibling of the page, never a parent of the tab bar's GlassView,
 * and nothing here animates opacity (an effect view at alpha < 1 stops
 * rendering — see `AppTabBar`).
 *
 * ANDROID: the wash only. expo-blur on Android needs a `BlurTargetView`
 * wrapping the content to blur at all; without it, it is only a tint.
 *
 * `epoch` re-keys the blur so it is rebuilt after the pager was frozen or
 * covered (see `TabPagerView`), the same recovery the bar's glass gets.
 */
/** Bands in the ramp; more = finer steps, but each is a UIKit effect view. */
export const TAB_BAR_BACKDROP_RAMP_BANDS = 8;
/** Share of the strip (from its top) over which the blur ramps up to full. */
export const TAB_BAR_BACKDROP_RAMP_FRACTION = 0.6;

export type TabBarBackdropBlurBand = { height: number; intensity: number; top: number };

/**
 * The blur column for a strip `height` tall: RAMP_BANDS bands whose intensity
 * climbs linearly (sampled at each band's middle) to the full
 * TAB_BAR_BACKDROP_BLUR_INTENSITY, then one full-strength band to the bottom.
 * Bands tile the strip exactly, with no gaps or overlaps.
 */
export function tabBarBackdropBlurBands(height: number): TabBarBackdropBlurBand[] {
  const rampHeight = height * TAB_BAR_BACKDROP_RAMP_FRACTION;
  const bands: TabBarBackdropBlurBand[] = [];
  let top = 0;
  for (let i = 0; i < TAB_BAR_BACKDROP_RAMP_BANDS; i += 1) {
    const bottom = Math.round((rampHeight * (i + 1)) / TAB_BAR_BACKDROP_RAMP_BANDS);
    bands.push({
      height: bottom - top,
      intensity: (TAB_BAR_BACKDROP_BLUR_INTENSITY * (i + 0.5)) / TAB_BAR_BACKDROP_RAMP_BANDS,
      top,
    });
    top = bottom;
  }
  bands.push({ height: height - top, intensity: TAB_BAR_BACKDROP_BLUR_INTENSITY, top });
  return bands;
}

export function TabBarBackdrop({ barHeight, epoch = 0 }: { barHeight: number; epoch?: number }) {
  if (barHeight <= 0) {
    return null;
  }
  return (
    <View pointerEvents="none" style={[styles.anchor, { height: tabBarBottomFadeHeight }]} testID="tab-bar-backdrop-fade">
      {Platform.OS === 'ios'
        ? tabBarBackdropBlurBands(tabBarBottomFadeHeight).map((band, index) => (
            <BlurView
              intensity={band.intensity}
              // `epoch` rebuilds every band after the pager was frozen or covered.
              key={`${epoch}-${index}`}
              style={[styles.band, { height: band.height, top: band.top }]}
              testID="tab-bar-backdrop-blur"
              tint="default"
            />
          ))
        : null}
      <Svg height="100%" style={StyleSheet.absoluteFill} width="100%">
        <Defs>
          <LinearGradient id="tabBarBottomFade" x1="0" x2="0" y1="1" y2="0">
            <Stop offset="0" stopColor={colors.gray0} stopOpacity="0.7" />
            <Stop offset="0.93684" stopColor={colors.gray0} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect fill="url(#tabBarBottomFade)" height="100%" width="100%" x="0" y="0" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  band: {
    left: 0,
    position: 'absolute',
    right: 0,
  },
  anchor: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
});
