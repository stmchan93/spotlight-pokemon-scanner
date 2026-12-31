import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * What the app does with the store's age range:
 *   blocked  under 13, the whole app is closed (Terms: 13+)
 *   limited  13-17, or the law requires an answer and the person declined
 *   adult    18+
 *   exempt   no age law applies here, so nobody is asked
 *   unknown  no answer (old OS, offline, a build without the module)
 *
 * The range itself never leaves this file: the store terms and Texas law allow it only for
 * age protections, so it must not reach analytics, logs or our servers.
 */
export type AgeAccess = 'blocked' | 'limited' | 'adult' | 'exempt' | 'unknown';

export type NativeAgeResult = {
  status: 'notRequired' | 'shared' | 'declined' | 'unavailable';
  lower?: number | null;
  upper?: number | null;
};

// Optional: an OTA can land on a build made before this module existed.
const nativeModule = requireOptionalNativeModule<{
  requestAgeRange(): Promise<NativeAgeResult>;
}>('SpotlightAgeSignals');

const ATTEMPTS = 3;
const RETRY_MS = 1500;

let lastStoreAnswer = 'not asked yet';

/** What the store last answered (never the age), shown under the build stamp on beta builds. */
export function getLastStoreAnswer(): string {
  return lastStoreAnswer;
}

export function resolveAgeAccess(result: NativeAgeResult): AgeAccess {
  switch (result.status) {
    case 'notRequired':
      return 'exempt';
    case 'declined':
      return 'limited';
    case 'shared': {
      const { lower, upper } = result;
      if (typeof lower === 'number' && lower >= 18) {
        return 'adult';
      }
      // iOS leaves `lower` empty below the first age; both stores cap `upper` under 13 there.
      if (typeof upper === 'number' && upper <= 13 && (lower ?? 0) < 13) {
        return 'blocked';
      }
      return 'limited';
    }
    default:
      return 'unknown';
  }
}

export async function requestAgeAccess(): Promise<AgeAccess> {
  if (__DEV__) {
    const fake = process.env.EXPO_PUBLIC_DEV_AGE_ACCESS;
    if (fake === 'blocked' || fake === 'limited' || fake === 'adult') {
      return fake;
    }
  }
  if (!nativeModule) {
    lastStoreAnswer = 'no module';
    return 'unknown';
  }
  // Right after launch there may be no screen to show the prompt on yet, so ask again.
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await nativeModule.requestAgeRange();
      lastStoreAnswer = result.status;
      if (result.status !== 'unavailable' || attempt === ATTEMPTS) {
        return resolveAgeAccess(result);
      }
    } catch (error) {
      lastStoreAnswer = `error ${(error as { code?: string }).code ?? ''} ${(error as Error).message}`;
      if (attempt === ATTEMPTS) {
        return 'unknown';
      }
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}
