import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Button, colors, radii, spacing, Text, textStyles } from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { PackRipCard, PACK_CARD_HEIGHT, PACK_CARD_WIDTH, type PackCardHandle, type PackCardPose } from '@/features/pack-rip/pack-rip-card';
import { type PackCard, type PackTier, packTotalUsd } from '@/features/pack-rip/pack-rip-cards';
import { Burst, type BurstSpec, EnergyVortex, LightBeams, Shockwave } from '@/features/pack-rip/pack-rip-effects';
import { playPackHaptic } from '@/features/pack-rip/pack-rip-haptics';
import { PackWrapper, PACK_HEIGHT, PACK_TEAR_Y, PACK_WIDTH } from '@/features/pack-rip/pack-rip-wrapper';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

type TierLook = {
  beams: number;
  chargeMs: number;
  color: string;
  countMs: number;
  label: string;
  particles: number;
  reach: number;
  shake: number;
};

const TIER: Record<PackTier, TierLook> = {
  common: { beams: 0.15, chargeMs: 200, color: colors.gray0, countMs: 260, label: 'COMMON', particles: 12, reach: 170, shake: 2 },
  rare: { beams: 0.35, chargeMs: 380, color: colors.blue300, countMs: 420, label: 'RARE', particles: 20, reach: 230, shake: 5 },
  art: { beams: 0.6, chargeMs: 700, color: colors.purple300, countMs: 800, label: 'ILLUSTRATION RARE', particles: 30, reach: 300, shake: 9 },
  chase: { beams: 1, chargeMs: 1800, color: colors.yellow400, countMs: 1500, label: 'CHASE CARD', particles: 48, reach: 430, shake: 18 },
};

const BOOM_COLORS = [colors.gray0, colors.purple200, colors.yellow400, colors.purple500, colors.danger] as const;
const VORTEX_COLORS = [colors.gray0, colors.purple200, colors.yellow400] as const;
const PACK_CHARGE_MS = 1300;
const BURST_LIFETIME_MS = 1500;

type Stage = 'pack' | 'opening' | 'pick' | 'busy' | 'shown' | 'end';

function CountUp({ from, ms, style, to }: { from: number; ms: number; style: object; to: number }) {
  const [value, setValue] = useState(from);
  useEffect(() => {
    let frame = 0;
    const startedAt = Date.now();
    const tick = () => {
      const progress = Math.min(1, (Date.now() - startedAt) / ms);
      setValue(from + (to - from) * (1 - Math.pow(1 - progress, 3)));
      if (progress < 1) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [from, ms, to]);
  return <Text numberOfLines={1} style={style}>{formatCurrency(value)}</Text>;
}

type PackRipExperienceProps = {
  cards: readonly PackCard[];
  /** Skipped, at any point. */
  onClose: () => void;
  /** Every card is revealed (once). */
  onFinished?: () => void;
  onOpened?: () => void;
  onScanOwn: () => void;
};

/**
 * Rip a pack, reveal five real cards with live prices, then "Now scan your own".
 * Full screen over the scanner. Presentation only: it scans, saves and logs
 * nothing about the cards.
 */
export function PackRipExperience({ cards, onClose, onFinished, onOpened, onScanOwn }: PackRipExperienceProps) {
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const calm = useReducedMotion();
  const unit = Math.min(width / 393, height / 852);

  const packCenter = useMemo(() => ({ x: width / 2, y: height * 0.47 }), [height, width]);
  const focus = useMemo<PackCardPose>(
    () => ({ rotate: 0, scale: 0.98 * unit, x: width / 2, y: height * 0.41 }),
    [height, unit, width],
  );
  const slots = useMemo<PackCardPose[]>(() => {
    const dx = 90 * unit;
    const dy = 158 * unit;
    const scale = 0.45 * unit;
    const { x, y } = packCenter;
    return [
      { rotate: -5, scale, x: x - dx, y: y - dy },
      { rotate: 5, scale, x: x + dx, y: y - dy },
      { rotate: 0, scale, x, y },
      { rotate: 4, scale, x: x - dx, y: y + dy },
      { rotate: -4, scale, x: x + dx, y: y + dy },
    ];
  }, [packCenter, unit]);

  const [stage, setStageState] = useState<Stage>('pack');
  const stageRef = useRef<Stage>('pack');
  const setStage = useCallback((next: Stage) => {
    stageRef.current = next;
    setStageState(next);
  }, []);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [labelIndex, setLabelIndex] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<readonly number[]>([]);
  const [totals, setTotals] = useState({ from: 0, to: 0 });
  const [bursts, setBursts] = useState<readonly BurstSpec[]>([]);
  const cardRefs = useRef<(PackCardHandle | null)[]>([]);
  const burstId = useRef(0);

  // Every timer this screen starts, so leaving halfway stops the sequence.
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, []);
  // A cleared timer never resolves, so nothing after an `await wait()` runs once unmounted.
  const wait = useCallback((ms: number) => new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      resolve();
    }, ms);
    timers.current.add(timer);
  }), []);

  const tear = useSharedValue(0);
  const tornAway = useSharedValue(0);
  const float = useSharedValue(0);
  const guide = useSharedValue(0);
  const packCharge = useSharedValue(0);
  const packPhase = useSharedValue(0);
  const packOpacity = useSharedValue(1);
  const vortex = useSharedValue(0);
  const roomBeams = useSharedValue(0);
  const cardBeams = useSharedValue(0);
  const flash = useSharedValue(0);
  const shake = useSharedValue(0);
  const shakePhase = useSharedValue(0);
  const dark = useSharedValue(0);

  useEffect(() => {
    guide.value = withRepeat(withTiming(1, { duration: 1700, easing: Easing.inOut(Easing.quad) }), -1);
    if (!calm) {
      float.value = withRepeat(withTiming(1, { duration: 1700, easing: Easing.inOut(Easing.quad) }), -1, true);
    }
  }, [calm, float, guide]);

  const explode = useCallback((spec: Omit<BurstSpec, 'id'>) => {
    burstId.current += 1;
    const burst = { ...spec, count: calm ? Math.round(spec.count / 3) : spec.count, id: burstId.current };
    setBursts((current) => [...current, burst]);
    void wait(BURST_LIFETIME_MS).then(() => setBursts((current) => current.filter((item) => item.id !== burst.id)));
  }, [calm, wait]);

  const shakeScreen = useCallback((amount: number) => {
    if (calm) {
      return;
    }
    shake.value = withSequence(withTiming(amount, { duration: 20 }), withTiming(0, { duration: 520, easing: Easing.out(Easing.quad) }));
    shakePhase.value = 0;
    shakePhase.value = withTiming(Math.PI * 14, { duration: 540, easing: Easing.linear });
  }, [calm, shake, shakePhase]);

  const flashScreen = useCallback((amount: number, ms: number) => {
    flash.value = withSequence(withTiming(calm ? amount * 0.3 : amount, { duration: 30 }), withTiming(0, { duration: ms }));
  }, [calm, flash]);

  const openPack = useCallback(async () => {
    if (stageRef.current !== 'pack') {
      return;
    }
    setStage('opening');
    onOpened?.();
    playPackHaptic('reveal');
    tear.value = withTiming(1, { duration: 80 });
    tornAway.value = withTiming(1, { duration: 620, easing: Easing.out(Easing.quad) });
    explode({ colors: BOOM_COLORS, count: 14, reach: 150, x: packCenter.x, y: packCenter.y - PACK_HEIGHT / 2 + PACK_TEAR_Y });
    await wait(260);

    // Charge: light pours in, the pack shakes harder and goes white.
    const chargeMs = calm ? 500 : PACK_CHARGE_MS;
    packCharge.value = withTiming(1, { duration: chargeMs, easing: Easing.in(Easing.quad) });
    packPhase.value = withRepeat(withTiming(Math.PI * 2, { duration: 85, easing: Easing.linear }), Math.ceil(chargeMs / 85));
    vortex.value = withTiming(1, { duration: 300 });
    roomBeams.value = withTiming(0.6, { duration: chargeMs });
    for (let beat = 1; beat <= 4; beat += 1) {
      await wait(chargeMs / 4);
      playPackHaptic('beat');
    }

    // Boom.
    vortex.value = 0;
    packOpacity.value = 0;
    flashScreen(1, 700);
    shakeScreen(20);
    playPackHaptic('boom');
    explode({ colors: BOOM_COLORS, count: 54, reach: 430, shards: true, x: packCenter.x, y: packCenter.y });
    roomBeams.value = withSequence(withTiming(1, { duration: 60 }), withTiming(0.3, { duration: 1200 }));
    slots.forEach((slot, index) => cardRefs.current[index]?.launch(packCenter, slot, 40 + index * 70));
    await wait(1250);
    setStage('pick');
  }, [calm, explode, flashScreen, onOpened, packCenter, packCharge, packOpacity, packPhase, roomBeams, setStage, shakeScreen, slots, tear, tornAway, vortex, wait]);

  const reveal = useCallback(async (index: number) => {
    const handle = cardRefs.current[index];
    if (stageRef.current !== 'pick' || !handle) {
      return;
    }
    const { tier } = cards[index];
    const look = TIER[tier];
    const isChase = tier === 'chase';
    setStage('busy');
    setActiveIndex(index);
    playPackHaptic('land');
    dark.value = withTiming(isChase ? 0.94 : 0.7, { duration: 320 });
    cardRefs.current.forEach((other, position) => {
      if (position !== index) {
        other?.dim(isChase ? 0.06 : 0.22);
      }
    });
    handle.moveTo({ ...focus, scale: focus.scale * 0.88 }, 380);
    await wait(390);

    const chargeMs = calm ? 200 : look.chargeMs;
    cardBeams.value = withTiming(look.beams * 0.7, { duration: chargeMs });
    if (!calm) {
      handle.charge(chargeMs, isChase ? 7 : 2.5);
    }
    if (tier === 'art' || isChase) {
      vortex.value = withTiming(1, { duration: 200 });
    }
    if (isChase && !calm) {
      // A heartbeat that speeds up, then one beat of nothing.
      for (const gap of [560, 470, 360, 250, 160]) {
        playPackHaptic('beat');
        shakeScreen(5);
        await wait(gap);
      }
      vortex.value = withTiming(0, { duration: 80 });
      cardBeams.value = withTiming(0, { duration: 80 });
      await wait(220);
    } else {
      await wait(chargeMs);
      vortex.value = withTiming(0, { duration: 80 });
    }

    handle.flip(isChase ? 1 : 0, isChase ? 520 : 380);
    handle.slam(focus, focus.scale * (isChase ? 1.6 : 1.18));
    flashScreen(isChase ? 0.95 : tier === 'art' ? 0.5 : 0.18, isChase ? 800 : 380);
    shakeScreen(look.shake);
    playPackHaptic(isChase ? 'boom' : 'reveal');
    explode({ colors: [look.color, colors.gray0, look.color], count: look.particles, reach: look.reach, x: focus.x, y: focus.y });
    if (isChase) {
      void wait(260).then(() => explode({ colors: [colors.yellow400, colors.gray0], count: 26, reach: 360, x: focus.x, y: focus.y }));
    }
    cardBeams.value = withTiming(look.beams, { duration: 160 });
    await wait(isChase ? 460 : 240);
    setLabelIndex(index);
    await wait(look.countMs);
    setStage('shown');
  }, [calm, cardBeams, cards, dark, explode, flashScreen, focus, setStage, shakeScreen, vortex, wait]);

  const putBack = useCallback(async () => {
    if (stageRef.current !== 'shown' || activeIndex == null) {
      return;
    }
    setStage('busy');
    const nextRevealed = [...revealed, activeIndex];
    const isLast = nextRevealed.length === cards.length;
    setLabelIndex(null);
    dark.value = withTiming(0, { duration: 300 });
    cardBeams.value = withTiming(0, { duration: 260 });
    cardRefs.current.forEach((other) => other?.dim(1));
    cardRefs.current[activeIndex]?.moveTo(slots[activeIndex], 420);
    setTotals((current) => ({ from: current.to, to: current.to + cards[activeIndex].priceUsd }));
    await wait(430);
    playPackHaptic('land');
    setRevealed(nextRevealed);
    setActiveIndex(null);
    if (!isLast) {
      setStage('pick');
      return;
    }
    await wait(200);
    setTotals({ from: packTotalUsd(cards), to: packTotalUsd(cards) });
    explode({ colors: BOOM_COLORS, count: 36, reach: 330, x: packCenter.x, y: packCenter.y });
    roomBeams.value = withTiming(0.5, { duration: 300 });
    playPackHaptic('boom');
    setStage('end');
    onFinished?.();
  }, [activeIndex, cardBeams, cards, dark, explode, onFinished, packCenter, revealed, roomBeams, setStage, slots, wait]);

  const tearHaptic = useCallback(() => playPackHaptic('tear'), []);
  const lastTick = useSharedValue(0);
  const tearGesture = useMemo(() => Gesture.Pan()
    .minDistance(2)
    .onUpdate((event) => {
      const next = Math.min(1, Math.max(tear.value, event.translationX / (PACK_WIDTH * 0.8)));
      tear.value = next;
      if (next - lastTick.value > 0.08) {
        lastTick.value = next;
        runOnJS(tearHaptic)();
      }
      if (next >= 0.92) {
        runOnJS(openPack)();
      }
    })
    .onEnd(() => {
      if (tear.value < 0.92) {
        tear.value = withTiming(0, { duration: 220 });
        lastTick.value = 0;
      }
    }), [lastTick, openPack, tear, tearHaptic]);

  const roomStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: Math.sin(shakePhase.value * 1.9) * shake.value },
      { translateY: Math.cos(shakePhase.value * 2.6) * shake.value },
      { rotate: `${Math.sin(shakePhase.value) * shake.value * 0.05}deg` },
    ],
  }));
  const packStyle = useAnimatedStyle(() => {
    const jitter = packCharge.value * 7;
    return {
      opacity: packOpacity.value,
      transform: [
        { translateX: Math.sin(packPhase.value) * jitter },
        { translateY: Math.cos(packPhase.value * 1.7) * jitter - float.value * 9 },
        { rotate: `${Math.sin(packPhase.value * 1.3) * jitter * 0.4 - float.value}deg` },
        { scale: (1 - packCharge.value * 0.14) * unit },
      ],
    };
  });
  const whiteStyle = useAnimatedStyle(() => ({ opacity: Math.pow(packCharge.value, 2) }));
  const tornStyle = useAnimatedStyle(() => ({
    opacity: 1 - tornAway.value,
    transform: [
      { translateX: tornAway.value * 170 },
      { translateY: -tear.value * 7 - tornAway.value * 330 },
      { rotate: `${-tear.value * 11 + tornAway.value * 100}deg` },
    ],
    width: tear.value * PACK_WIDTH,
  }));
  const restStyle = useAnimatedStyle(() => ({ left: tear.value * PACK_WIDTH, width: (1 - tear.value) * PACK_WIDTH }));
  const restArtStyle = useAnimatedStyle(() => ({ left: -tear.value * PACK_WIDTH }));
  const seamStyle = useAnimatedStyle(() => ({ opacity: tear.value > 0.02 ? 1 : 0, width: tear.value * PACK_WIDTH }));
  const guideStyle = useAnimatedStyle(() => ({ opacity: tear.value > 0.02 ? 0 : 1 }));
  const dotStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.min(guide.value, 1 - guide.value) * 7),
    transform: [{ translateX: guide.value * (PACK_WIDTH - 4) }],
  }));
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.value }));
  const darkStyle = useAnimatedStyle(() => ({ opacity: dark.value }));

  const active = activeIndex == null ? null : cards[activeIndex];
  const label = labelIndex == null ? null : cards[labelIndex];
  const activeColor = active ? TIER[active.tier].color : colors.purple500;
  const showsBoard = stage === 'pick' || stage === 'end' || (stage === 'busy' && activeIndex != null && labelIndex == null && revealed.length > 0);

  let hint: ReactNode = null;
  if (stage === 'pack') {
    hint = 'SWIPE ACROSS THE TOP TO TEAR';
  } else if (stage === 'pick') {
    hint = revealed.length === cards.length - 1 ? 'LAST ONE' : 'TAP ANY CARD';
  } else if (stage === 'shown') {
    hint = 'TAP TO CONTINUE';
  }

  return (
    <View style={styles.screen} testID="pack-rip">
      <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} width={width}>
        <Defs>
          <RadialGradient cx="0.5" cy="0.47" id="pack-rip-room" r="0.62">
            <Stop offset="0" stopColor={colors.brandStrong} stopOpacity="0.5" />
            <Stop offset="0.55" stopColor={colors.brandStrong} stopOpacity="0.16" />
            <Stop offset="1" stopColor={colors.brandStrong} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect fill="url(#pack-rip-room)" height={height} width={width} />
      </Svg>
      <Reanimated.View style={[StyleSheet.absoluteFill, roomStyle]}>
        <LightBeams color={colors.purple500} id="room" power={roomBeams} x={packCenter.x} y={packCenter.y} />

        {stage === 'pack' || stage === 'opening' ? (
          <GestureDetector gesture={tearGesture}>
            <Reanimated.View
              accessibilityActions={[{ name: 'activate', label: 'Rip the pack open' }]}
              accessibilityLabel="Ekalight pack, 5 cards. Swipe across the top to rip it open"
              accessibilityRole="button"
              accessible
              onAccessibilityAction={() => void openPack()}
              style={[styles.pack, { left: packCenter.x - PACK_WIDTH / 2, top: packCenter.y - PACK_HEIGHT / 2 }, packStyle]}
              testID="pack-rip-pack"
            >
              <View style={styles.packBody}>
                <PackWrapper id="body" topOffset={PACK_TEAR_Y} />
              </View>
              <Reanimated.View style={[styles.packTop, restStyle]}>
                <Reanimated.View style={[styles.packTopArt, restArtStyle]}>
                  <PackWrapper id="rest" />
                </Reanimated.View>
              </Reanimated.View>
              <Reanimated.View style={[styles.packTop, styles.packTorn, tornStyle]}>
                <PackWrapper id="torn" />
              </Reanimated.View>
              <Reanimated.View pointerEvents="none" style={[styles.packWhite, whiteStyle]} />
              <Reanimated.View pointerEvents="none" style={[styles.seam, seamStyle]} />
              <Reanimated.View pointerEvents="none" style={[styles.guide, guideStyle]}>
                <Reanimated.View style={[styles.guideDot, dotStyle]} />
              </Reanimated.View>
            </Reanimated.View>
          </GestureDetector>
        ) : null}

        <Reanimated.View pointerEvents="none" style={[styles.dark, darkStyle]} />
        <LightBeams color={activeColor} id={`card-${active?.tier ?? 'none'}`} power={cardBeams} x={focus.x} y={focus.y} />
        {cards.map((card, index) => (
          <View key={card.cardId} pointerEvents="none" style={[styles.cardLayer, index === activeIndex ? styles.cardLayerActive : null]}>
            <PackRipCard
              card={card}
              ref={(handle) => {
                cardRefs.current[index] = handle;
              }}
            />
          </View>
        ))}

        <View pointerEvents="none" style={styles.effects}>
          <EnergyVortex
            colors={VORTEX_COLORS}
            power={vortex}
            x={active ? focus.x : packCenter.x}
            y={active ? focus.y : packCenter.y}
          />
          {bursts.map((burst) => (
            <View key={burst.id} pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Shockwave burst={burst} />
              {burst.count >= 26 ? <Shockwave burst={burst} delay={130} /> : null}
              <Burst burst={burst} />
            </View>
          ))}
        </View>

        {stage === 'pick' || stage === 'end' ? revealed.map((index) => (
          <Reanimated.View
            entering={FadeIn}
            key={cards[index].cardId}
            pointerEvents="none"
            style={[styles.priceTag, { left: slots[index].x - 60, top: slots[index].y + (PACK_CARD_HEIGHT * slots[index].scale) / 2 - 12 }]}
          >
            <View style={styles.priceTagPill}>
              <Text style={styles.priceTagText}>{formatCurrency(cards[index].priceUsd)}</Text>
            </View>
          </Reanimated.View>
        )) : null}

        {stage === 'pick' ? slots.map((slot, index) => (revealed.includes(index) ? null : (
          <Pressable
            accessibilityLabel={`Reveal card ${index + 1} of ${cards.length}`}
            accessibilityRole="button"
            key={cards[index].cardId}
            onPress={() => void reveal(index)}
            style={[
              styles.slotTarget,
              {
                height: PACK_CARD_HEIGHT * slot.scale,
                left: slot.x - (PACK_CARD_WIDTH * slot.scale) / 2,
                top: slot.y - (PACK_CARD_HEIGHT * slot.scale) / 2,
                width: PACK_CARD_WIDTH * slot.scale,
              },
            ]}
            testID={`pack-rip-slot-${index}`}
          />
        ))) : null}
      </Reanimated.View>

      {stage === 'pack' ? (
        <Reanimated.View exiting={FadeOut} pointerEvents="none" style={[styles.header, { top: insets.top + spacing.xxxl + spacing.md }]}>
          <Text style={styles.title}>No card? Rip one.</Text>
          <Text style={styles.subtitle}>See what your cards could be worth</Text>
        </Reanimated.View>
      ) : null}
      {showsBoard ? (
        <Reanimated.View entering={FadeIn} exiting={FadeOut} pointerEvents="none" style={[styles.header, { top: insets.top + spacing.sm }]}>
          <Text style={styles.overline}>PACK VALUE</Text>
          <CountUp from={totals.from} ms={380} style={styles.total} to={totals.to} />
        </Reanimated.View>
      ) : null}
      {label ? (
        <Reanimated.View
          entering={FadeIn.duration(120)}
          exiting={FadeOut.duration(120)}
          pointerEvents="none"
          style={[styles.header, { top: focus.y + (PACK_CARD_HEIGHT * focus.scale) / 2 + spacing.md }]}
        >
          <Text style={[styles.overline, { color: TIER[label.tier].color }]}>{TIER[label.tier].label}</Text>
          <Text numberOfLines={1} style={styles.cardName}>{label.name}</Text>
          <Text numberOfLines={1} style={styles.subtitle}>{`${label.setName} · ${label.number}`}</Text>
          <CountUp
            from={0}
            ms={TIER[label.tier].countMs}
            style={{ ...styles.price, color: label.tier === 'common' ? colors.gray0 : TIER[label.tier].color }}
            to={label.priceUsd}
          />
        </Reanimated.View>
      ) : null}
      {hint ? (
        <Text pointerEvents="none" style={[styles.hint, { bottom: insets.bottom + spacing.lg }]}>{hint}</Text>
      ) : null}
      {stage === 'shown' ? (
        <Pressable
          accessibilityLabel="Continue"
          accessibilityRole="button"
          onPress={() => void putBack()}
          style={StyleSheet.absoluteFill}
          testID="pack-rip-continue"
        />
      ) : null}
      {stage === 'end' ? (
        <Reanimated.View entering={FadeInDown} style={[styles.footer, { bottom: insets.bottom + spacing.xs }]}>
          <Button label="Now scan your own" onPress={onScanOwn} size="lg" testID="pack-rip-scan-own" />
        </Reanimated.View>
      ) : null}
      <ChromeBackButton
        accessibilityLabel="Skip"
        glyph="close"
        onPress={onClose}
        style={[styles.close, { top: insets.top + spacing.xxs }]}
        surface="onDark"
        testID="pack-rip-close"
      />
      <Reanimated.View pointerEvents="none" style={[styles.flash, flashStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  cardLayer: {
    height: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 0,
  },
  cardLayerActive: {
    zIndex: 3,
  },
  cardName: {
    ...textStyles.titleLarge,
    color: colors.gray0,
  },
  close: {
    left: spacing.sm,
    position: 'absolute',
  },
  dark: {
    backgroundColor: colors.scannerTray,
    bottom: -60,
    left: -60,
    position: 'absolute',
    right: -60,
    top: -60,
  },
  effects: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 4,
  },
  flash: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.gray0,
  },
  footer: {
    left: spacing.lg,
    position: 'absolute',
    right: spacing.lg,
  },
  guide: {
    borderColor: colors.gray0,
    borderStyle: 'dashed',
    borderTopWidth: 2,
    left: -14,
    position: 'absolute',
    top: PACK_TEAR_Y,
    width: PACK_WIDTH + 28,
  },
  guideDot: {
    backgroundColor: colors.gray0,
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: 28,
    position: 'absolute',
    top: -15,
    width: 28,
  },
  header: {
    alignItems: 'center',
    gap: spacing.xxxs,
    left: spacing.sm,
    position: 'absolute',
    right: spacing.sm,
  },
  hint: {
    ...textStyles.captionMedium,
    color: colors.gray300,
    left: 0,
    position: 'absolute',
    right: 0,
    textAlign: 'center',
  },
  overline: {
    ...textStyles.captionMedium,
    color: colors.gray400,
  },
  pack: {
    height: PACK_HEIGHT,
    position: 'absolute',
    width: PACK_WIDTH,
  },
  packBody: {
    height: PACK_HEIGHT - PACK_TEAR_Y,
    overflow: 'hidden',
    position: 'absolute',
    top: PACK_TEAR_Y,
    width: PACK_WIDTH,
  },
  packTop: {
    height: PACK_TEAR_Y,
    overflow: 'hidden',
    position: 'absolute',
    top: 0,
  },
  packTopArt: {
    height: PACK_HEIGHT,
    position: 'absolute',
    top: 0,
    width: PACK_WIDTH,
  },
  packTorn: {
    left: 0,
    transformOrigin: 'right bottom',
  },
  packWhite: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.gray0,
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    top: PACK_TEAR_Y,
  },
  price: {
    ...textStyles.heroNumber,
  },
  priceTag: {
    alignItems: 'center',
    position: 'absolute',
    width: 120,
  },
  priceTagPill: {
    backgroundColor: colors.gray900,
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xxs,
    paddingVertical: spacing.xxxs,
  },
  priceTagText: {
    ...textStyles.captionMedium,
    color: colors.gray0,
  },
  screen: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.scannerCanvas,
    overflow: 'hidden',
  },
  seam: {
    backgroundColor: colors.gray0,
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: 6,
    left: 0,
    position: 'absolute',
    shadowColor: colors.yellow400,
    shadowOffset: { height: 0, width: 0 },
    shadowOpacity: 1,
    shadowRadius: 16,
    top: PACK_TEAR_Y - 3,
  },
  slotTarget: {
    position: 'absolute',
  },
  subtitle: {
    ...textStyles.body,
    color: colors.gray300,
  },
  title: {
    ...textStyles.titleXlarge,
    color: colors.gray0,
  },
  total: {
    ...textStyles.display,
    color: colors.gray0,
  },
});
