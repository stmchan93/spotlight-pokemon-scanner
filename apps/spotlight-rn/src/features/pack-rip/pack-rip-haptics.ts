import * as Haptics from 'expo-haptics';
import { Platform, Vibration } from 'react-native';

export type PackHaptic = 'tear' | 'beat' | 'land' | 'reveal' | 'boom';

// Android: expo-haptics is too faint on many phones, so it uses the raw motor (see evolution-haptics.ts).
const ANDROID_PATTERN: Record<PackHaptic, number | number[]> = {
  beat: 35,
  boom: [0, 90, 40, 160],
  land: 18,
  reveal: 45,
  tear: 12,
};

/** Fire and forget; a missing haptic engine is silent. */
export function playPackHaptic(kind: PackHaptic) {
  if (Platform.OS === 'web') {
    return;
  }
  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate(ANDROID_PATTERN[kind]);
      return;
    }
    const style = kind === 'tear' || kind === 'land'
      ? Haptics.ImpactFeedbackStyle.Light
      : kind === 'reveal'
        ? Haptics.ImpactFeedbackStyle.Medium
        : Haptics.ImpactFeedbackStyle.Heavy;
    void Haptics.impactAsync(style).catch(() => undefined);
    if (kind === 'boom') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    }
  } catch {
    // Native module missing: no haptic.
  }
}
