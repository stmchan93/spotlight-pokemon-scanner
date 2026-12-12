import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** How long each example hint stays up before the next one. */
export const ROTATING_PLACEHOLDER_INTERVAL_MS = 3500;

/** Tracks the OS "Reduce Motion" setting; false until it resolves. */
export function useSystemReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive) {
          setReduceMotion(value);
        }
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      if (alive) {
        setReduceMotion(value);
      }
    });
    return () => {
      alive = false;
      subscription?.remove();
    };
  }, []);
  return reduceMotion;
}

/**
 * Cycles `placeholder` → each hint → `placeholder` … while `active`. With
 * Reduce Motion on, no hints, or inactive, it is the static placeholder.
 */
export function useRotatingPlaceholder(
  placeholder: string | undefined,
  hints: readonly string[] | undefined,
  active: boolean,
  intervalMs: number = ROTATING_PLACEHOLDER_INTERVAL_MS,
): string | undefined {
  const reduceMotion = useSystemReduceMotion();
  const count = hints?.length ?? 0;
  const rotating = active && !reduceMotion && count > 0;
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!rotating) {
      setIndex(0);
      return undefined;
    }
    const timer = setInterval(() => setIndex((current) => (current + 1) % (count + 1)), intervalMs);
    return () => clearInterval(timer);
  }, [count, intervalMs, rotating]);

  return rotating && index > 0 && hints ? hints[index - 1] : placeholder;
}
