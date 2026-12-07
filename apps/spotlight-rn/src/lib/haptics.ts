import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * The light selection "click" for switching tabs (bottom bar tap or settled
 * swipe, re-tapping the active tab, Home's top sub-tabs), like Facebook's.
 * One call per switch. Fire-and-forget: a binary without the native module (an
 * OTA'd bundle on an old build) or web just stays silent. iOS plays the
 * UISelectionFeedbackGenerator tick; Android maps it to a short system click.
 */
export function tabSwitchHaptic() {
  if (Platform.OS === 'web') {
    return;
  }
  try {
    void Haptics.selectionAsync().catch(() => {});
  } catch {
    // Native module missing: no haptic.
  }
}
