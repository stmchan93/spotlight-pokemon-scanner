import { memo, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';

/*
  Particle effects as plain views on the UI thread, so the pack ships as an OTA
  (Skia would need a store build). Each effect runs one shared clock. Shared code
  path on iOS and Android; counts stay low for budget Android phones.
*/

export type BurstSpec = {
  id: number;
  colors: readonly string[];
  count: number;
  /** How far the particles fly, in points. */
  reach: number;
  /** Torn foil pieces as well as sparks. */
  shards?: boolean;
  x: number;
  y: number;
};

type Particle = {
  angle: number;
  color: string;
  distance: number;
  height: number;
  isShard: boolean;
  spin: number;
  width: number;
};

const BURST_MS = 1150;
const RING_BASE = 120;

const BurstParticle = memo(function BurstParticle({ clock, particle }: { clock: SharedValue<number>; particle: Particle }) {
  const style = useAnimatedStyle(() => {
    const t = clock.value;
    const travel = particle.distance * (1 - Math.pow(1 - t, 3));
    const fall = (particle.isShard ? 240 : 70) * t * t;
    return {
      opacity: Math.min(1, (1 - t) * 1.8),
      transform: [
        { translateX: Math.cos(particle.angle) * travel },
        { translateY: Math.sin(particle.angle) * travel + fall },
        { rotate: `${particle.isShard ? particle.spin * t : particle.angle}rad` },
        { scaleX: particle.isShard ? 1 : 1.7 - 1.4 * t },
        { scaleY: particle.isShard ? Math.cos(particle.spin * t * 2) : 1 },
      ],
    };
  });
  return (
    <Reanimated.View
      style={[
        styles.particle,
        {
          backgroundColor: particle.color,
          borderRadius: particle.isShard ? 1 : particle.height,
          height: particle.height,
          marginLeft: -particle.width / 2,
          width: particle.width,
        },
        style,
      ]}
    />
  );
});

/** One explosion. Mount it to fire it; the owner drops it once it has faded. */
export const Burst = memo(function Burst({ burst }: { burst: BurstSpec }) {
  const clock = useSharedValue(0);
  const particles = useMemo<Particle[]>(
    () => Array.from({ length: burst.count }, (_, index) => {
      const isShard = Boolean(burst.shards) && index % 3 === 0;
      return {
        angle: (index / burst.count) * Math.PI * 2 + Math.random() * 0.5,
        color: burst.colors[index % burst.colors.length],
        distance: burst.reach * (0.35 + Math.random() * 0.65),
        height: isShard ? 9 + Math.random() * 12 : 2 + Math.random() * 2.5,
        isShard,
        spin: (Math.random() - 0.5) * 16,
        width: isShard ? 8 + Math.random() * 14 : 12 + Math.random() * 16,
      };
    }),
    [burst],
  );
  useEffect(() => {
    clock.value = withTiming(1, { duration: BURST_MS, easing: Easing.linear });
  }, [clock]);
  return (
    <View pointerEvents="none" style={[styles.origin, { left: burst.x, top: burst.y }]}>
      {particles.map((particle, index) => <BurstParticle clock={clock} key={index} particle={particle} />)}
    </View>
  );
});

export const Shockwave = memo(function Shockwave({ burst, delay = 0 }: { burst: BurstSpec; delay?: number }) {
  const clock = useSharedValue(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      clock.value = withTiming(1, { duration: 850, easing: Easing.out(Easing.cubic) });
    }, delay);
    return () => clearTimeout(timer);
  }, [clock, delay]);
  const style = useAnimatedStyle(() => ({
    opacity: clock.value === 0 ? 0 : (1 - clock.value) * 0.9,
    transform: [{ scale: 0.1 + (clock.value * burst.reach * 2.1) / RING_BASE }],
  }));
  return (
    <Reanimated.View
      pointerEvents="none"
      style={[styles.ring, { borderColor: burst.colors[0], left: burst.x - RING_BASE / 2, top: burst.y - RING_BASE / 2 }, style]}
    />
  );
});

type InwardSpec = { angle: number; color: string; offset: number; radius: number };

function InwardSpark({ clock, power, spark }: { clock: SharedValue<number>; power: SharedValue<number>; spark: InwardSpec }) {
  const style = useAnimatedStyle(() => {
    const t = (clock.value + spark.offset) % 1;
    const radius = spark.radius * Math.pow(1 - t, 1.6);
    const angle = spark.angle + t * 1.5;
    return {
      opacity: power.value * Math.min(1, t * 3),
      transform: [
        { translateX: Math.cos(angle) * radius },
        { translateY: Math.sin(angle) * radius },
        { rotate: `${angle + 0.5}rad` },
        { scaleX: 1.2 - t },
      ],
    };
  });
  return <Reanimated.View style={[styles.inward, { backgroundColor: spark.color }, style]} />;
}

/** Sparks spiralling into a point while something charges up; `power` 0..1 fades them. */
export const EnergyVortex = memo(function EnergyVortex({
  colors,
  count = 26,
  power,
  x,
  y,
}: { colors: readonly string[]; count?: number; power: SharedValue<number>; x: number; y: number }) {
  const clock = useSharedValue(0);
  const sparks = useMemo<InwardSpec[]>(
    () => Array.from({ length: count }, (_, index) => ({
      angle: (index / count) * Math.PI * 2,
      color: colors[index % colors.length],
      offset: Math.random(),
      radius: 170 + Math.random() * 130,
    })),
    [colors, count],
  );
  useEffect(() => {
    clock.value = withRepeat(withTiming(1, { duration: 620, easing: Easing.linear }), -1);
    return () => cancelAnimation(clock);
  }, [clock]);
  return (
    <View pointerEvents="none" style={[styles.origin, { left: x, top: y }]}>
      {sparks.map((spark, index) => <InwardSpark clock={clock} key={index} power={power} spark={spark} />)}
    </View>
  );
});

const BEAM_SIZE = 1000;
const BEAM_COUNT = 14;

function beamPath(index: number): string {
  const center = BEAM_SIZE / 2;
  const middle = (index / BEAM_COUNT) * Math.PI * 2;
  const half = index % 3 === 0 ? 0.13 : 0.075;
  const point = (angle: number) => `${center + Math.cos(angle) * center} ${center + Math.sin(angle) * center}`;
  return `M${center} ${center} L${point(middle - half)} L${point(middle + half)} Z`;
}

const BEAM_PATHS = Array.from({ length: BEAM_COUNT }, (_, index) => beamPath(index));

/** Slowly turning light rays plus a soft core. */
export const LightBeams = memo(function LightBeams({
  color,
  id,
  power,
  x,
  y,
}: { color: string; id: string; power: SharedValue<number>; x: number; y: number }) {
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withRepeat(withTiming(360, { duration: 32000, easing: Easing.linear }), -1);
    return () => cancelAnimation(turn);
  }, [turn]);
  const style = useAnimatedStyle(() => ({ opacity: power.value, transform: [{ rotate: `${turn.value}deg` }] }));
  return (
    <Reanimated.View
      pointerEvents="none"
      style={[styles.beams, { left: x - BEAM_SIZE / 2, top: y - BEAM_SIZE / 2 }, style]}
    >
      <Svg height={BEAM_SIZE} width={BEAM_SIZE}>
        <Defs>
          <RadialGradient cx={BEAM_SIZE / 2} cy={BEAM_SIZE / 2} gradientUnits="userSpaceOnUse" id={`beam-${id}`} r={BEAM_SIZE / 2}>
            <Stop offset="0" stopColor={color} stopOpacity="0.75" />
            <Stop offset="0.45" stopColor={color} stopOpacity="0.28" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
          <RadialGradient cx={BEAM_SIZE / 2} cy={BEAM_SIZE / 2} gradientUnits="userSpaceOnUse" id={`core-${id}`} r={250}>
            <Stop offset="0" stopColor={color} stopOpacity="0.95" />
            <Stop offset="0.55" stopColor={color} stopOpacity="0.4" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        {BEAM_PATHS.map((path) => <Path d={path} fill={`url(#beam-${id})`} key={path} />)}
        <Circle cx={BEAM_SIZE / 2} cy={BEAM_SIZE / 2} fill={`url(#core-${id})`} r={250} />
      </Svg>
    </Reanimated.View>
  );
});

const styles = StyleSheet.create({
  beams: {
    height: BEAM_SIZE,
    position: 'absolute',
    width: BEAM_SIZE,
  },
  inward: {
    borderRadius: 2,
    height: 2.5,
    marginLeft: -9,
    position: 'absolute',
    width: 18,
  },
  origin: {
    height: 0,
    position: 'absolute',
    width: 0,
  },
  particle: {
    position: 'absolute',
  },
  ring: {
    borderCurve: 'continuous',
    borderRadius: RING_BASE / 2,
    borderWidth: 2,
    height: RING_BASE,
    position: 'absolute',
    width: RING_BASE,
  },
});
