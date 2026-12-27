import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';

/*
  One-time permission before a user's questions or photos go to our AI provider
  (Apple guideline 5.1.2(i)). Keyed by `sessionOwnerKey`: one account's yes never
  covers another. "Not now" isn't stored, so the next try asks again.
*/
const AGREED = '1';

export function aiConsentStorageKey(ownerKey: string): string {
  return `@spotlight/assistant/ai-consent/${ownerKey}`;
}

// Also the fallback when storage fails: a yes holds until the app restarts.
const agreedOwners = new Set<string>();
let isAsking = false;

/** Known in memory; false can also mean storage hasn't been read yet. */
export function hasAiConsent(ownerKey: string): boolean {
  return agreedOwners.has(ownerKey);
}

export async function loadAiConsent(ownerKey: string): Promise<boolean> {
  if (!agreedOwners.has(ownerKey)) {
    try {
      if ((await AsyncStorage.getItem(aiConsentStorageKey(ownerKey))) === AGREED) {
        agreedOwners.add(ownerKey);
      }
    } catch {
      // Unreadable: ask.
    }
  }
  return agreedOwners.has(ownerKey);
}

function ask(ownerKey: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Before you ask',
      'Ekalight sends your questions, photos and the collection details needed to answer to Anthropic, our AI provider. See our Privacy Policy for details.',
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        {
          text: 'Agree',
          onPress: () => {
            agreedOwners.add(ownerKey);
            void AsyncStorage.setItem(aiConsentStorageKey(ownerKey), AGREED).catch(() => undefined);
            resolve(true);
          },
        },
      ],
      // Android's back button counts as "Not now".
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/** True when the owner has agreed, asking if they haven't. A second call while the prompt is up is false. */
export async function requestAiConsent(ownerKey: string): Promise<boolean> {
  if (agreedOwners.has(ownerKey)) {
    return true;
  }
  if (isAsking) {
    return false;
  }
  isAsking = true;
  try {
    return (await loadAiConsent(ownerKey)) || (await ask(ownerKey));
  } finally {
    isAsking = false;
  }
}

/** Test hook: forget every answer, then mark these owners as agreed. */
export function resetAiConsentForTests(agreed: string[] = []) {
  isAsking = false;
  agreedOwners.clear();
  agreed.forEach((ownerKey) => agreedOwners.add(ownerKey));
}
