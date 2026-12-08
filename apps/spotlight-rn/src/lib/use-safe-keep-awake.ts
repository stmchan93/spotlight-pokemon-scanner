import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';

/**
 * `useKeepAwake` without the unhandled rejections. expo-keep-awake's hook
 * leaves activate un-caught and deactivate un-caught by default, and on Android
 * both reject with "current activity is no longer available" when the screen
 * unmounts while the activity is going away (backgrounding, a teardown) —
 * which PostHog then records as an unhandled-rejection `$exception`. Losing a
 * keep-awake call at that moment is harmless: the activity is gone anyway.
 * iOS shares the path; its calls don't reject in practice.
 */
export function useSafeKeepAwake(tag: string): void {
  useEffect(() => {
    activateKeepAwake(tag);
    return () => {
      deactivateKeepAwakeSafely(tag);
    };
  }, [tag]);
}

function activateKeepAwake(tag: string) {
  try {
    void Promise.resolve(activateKeepAwakeAsync(tag)).catch(() => {});
  } catch {
    // A synchronous throw from the native bridge is just as harmless.
  }
}

export function deactivateKeepAwakeSafely(tag: string) {
  try {
    void Promise.resolve(deactivateKeepAwake(tag)).catch(() => {});
  } catch {
    // See activateKeepAwake.
  }
}
