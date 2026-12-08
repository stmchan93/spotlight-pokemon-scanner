import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * The tap for switching tabs (bottom bar tap or settled swipe, re-tapping the
 * active tab, Home's top sub-tabs). A MEDIUM impact (owner, 2026-12-07: the old
 * selection tick was too faint). One call per switch. Fire-and-forget: a binary
 * without the native module (an OTA'd bundle on an old build) or web stays silent.
 */
export function tabSwitchHaptic() {
  if (Platform.OS === 'web') {
    return;
  }
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  } catch {
    // Native module missing: no haptic.
  }
}
