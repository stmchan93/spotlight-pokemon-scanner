import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { colors, gradients, spacing, Text, textStyles } from '@spotlight/design-system';

import { EkalightMark } from '@/components/ekalight-mark';

export const PACK_WIDTH = 240;
export const PACK_HEIGHT = 352;
/** Everything above this line tears off. */
export const PACK_TEAR_Y = 50;

const CRIMP_STEP = 6;
const CRIMP = Array.from({ length: Math.floor(PACK_WIDTH / CRIMP_STEP) }, (_, index) => {
  const x = index * CRIMP_STEP + 2;
  return `M${x} 0V24M${x} ${PACK_HEIGHT - 18}V${PACK_HEIGHT}`;
}).join('');

/** The foil pack. Ekalight's own art on purpose: never a real brand's pack. */
export function PackWrapper({ id, topOffset = 0 }: { id: string; topOffset?: number }) {
  return (
    <View style={[styles.pack, { top: -topOffset }]}>
      <Svg height={PACK_HEIGHT} style={StyleSheet.absoluteFill} width={PACK_WIDTH}>
        <Defs>
          <LinearGradient id={`foil-${id}`} x1="0" x2="1" y1="0" y2="1">
            <Stop offset="0" stopColor={colors.brandStrong} />
            <Stop offset="0.38" stopColor={colors.purple500} />
            <Stop offset="0.7" stopColor={gradients.ekalightAi[3].color} />
            <Stop offset="1" stopColor={gradients.ekalightAi[1].color} />
          </LinearGradient>
          <RadialGradient cx="0.5" cy="0.46" id={`shine-${id}`} r="0.6">
            <Stop offset="0" stopColor={colors.purple200} stopOpacity="0.7" />
            <Stop offset="1" stopColor={colors.purple200} stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id={`edge-${id}`} x1="0" x2="1" y1="0" y2="0">
            <Stop offset="0" stopColor={colors.gray0} stopOpacity="0.45" />
            <Stop offset="0.08" stopColor={colors.gray0} stopOpacity="0" />
            <Stop offset="0.9" stopColor={colors.gray900} stopOpacity="0" />
            <Stop offset="1" stopColor={colors.gray900} stopOpacity="0.35" />
          </LinearGradient>
        </Defs>
        <Rect fill={`url(#foil-${id})`} height={PACK_HEIGHT} rx={6} width={PACK_WIDTH} />
        <Rect fill={`url(#shine-${id})`} height={PACK_HEIGHT} rx={6} width={PACK_WIDTH} />
        <Rect fill={`url(#edge-${id})`} height={PACK_HEIGHT} rx={6} width={PACK_WIDTH} />
        <Path d={CRIMP} stroke={colors.gray0} strokeOpacity={0.25} strokeWidth={2} />
      </Svg>
      <View style={styles.mark}>
        <EkalightMark color={colors.gray0} height={108} width={116} />
        <Text style={styles.name}>ekalight</Text>
        <Text style={styles.count}>5 CARDS</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  count: {
    ...textStyles.overline,
    color: colors.gray0,
  },
  mark: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    gap: spacing.xxs,
    justifyContent: 'center',
    paddingTop: spacing.xl,
  },
  name: {
    ...textStyles.titleLarge,
    color: colors.gray0,
  },
  pack: {
    height: PACK_HEIGHT,
    left: 0,
    position: 'absolute',
    width: PACK_WIDTH,
  },
});
