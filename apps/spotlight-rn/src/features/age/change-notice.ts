import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import { pretendLawApplies } from '@/features/age/age-signals';

/**
 * Texas counts a new way to pay as a big change: adults have to be told, and a parent has to
 * agree before someone under 18 can use it. Apple says which applies to this person and shows
 * its own screens. On Android the change is announced in Play Console and Google asks the parent,
 * so only the answer arrives here (`parentApproved` in the age result).
 *
 * For the next big change: new id, new date, new text.
 */
const CHANGE = {
  id: 'pro-2026-12',
  liveSince: new Date('2026-12-31T00:47:00Z'),
  description:
    'Ekalight now offers Ekalight Pro, an optional paid subscription, and asks for your age range where the law requires it.',
};
const KEY = `@spotlight/age/change/${CHANGE.id}`;

type SavedAnswer = 'told' | 'asked' | 'approved' | 'declined';

const nativeModule = requireOptionalNativeModule<{
  getChangeNoticeKind?: () => Promise<'none' | 'adult' | 'parent'>;
  showAdultChangeNotice: (description: string) => Promise<void>;
  askParentAboutChange: (description: string) => Promise<void>;
  addListener: (
    event: 'onParentAnswer',
    listener: (answer: { approved: boolean }) => void,
  ) => { remove: () => void };
}>('SpotlightAgeSignals');

const canNotify = Platform.OS === 'ios' && typeof nativeModule?.getChangeNoticeKind === 'function';

async function readAnswer(): Promise<SavedAnswer | null> {
  try {
    return (await AsyncStorage.getItem(KEY)) as SavedAnswer | null;
  } catch {
    return null;
  }
}

async function saveAnswer(answer: SavedAnswer): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, answer);
  } catch {
    // Asked again on the next launch.
  }
}

/** Someone who installed after the change agreed to the app with it (a minor through a parent). */
async function hadAppBeforeChange(): Promise<boolean> {
  if (pretendLawApplies()) {
    return true;
  }
  try {
    return (await Application.getInstallationTimeAsync()) < CHANGE.liveSince;
  } catch {
    return true;
  }
}

/** Shows Apple's notice when one is due. Resolves to whether Pro has to wait for a parent. */
export async function runChangeNotice(): Promise<boolean> {
  if (!canNotify || !nativeModule?.getChangeNoticeKind) {
    return false;
  }
  const saved = await readAnswer();
  if (saved === 'told' || saved === 'approved' || !(await hadAppBeforeChange())) {
    return false;
  }
  try {
    const real = await nativeModule.getChangeNoticeKind();
    const kind = real === 'none' && pretendLawApplies() ? 'adult' : real;
    if (kind === 'none') {
      return false;
    }
    if (kind === 'adult') {
      await nativeModule.showAdultChangeNotice(CHANGE.description);
      await saveAnswer('told');
      return false;
    }
    if (!saved) {
      await askParent();
    }
    return true;
  } catch {
    // Once a parent was asked, an error must not unlock Pro.
    return saved !== null;
  }
}

/** Sends the question to the parent; also the "Ask again" button. */
export async function askParent(): Promise<boolean> {
  if (!canNotify || !nativeModule) {
    return false;
  }
  try {
    await nativeModule.askParentAboutChange(CHANGE.description);
    await saveAnswer('asked');
    return true;
  } catch {
    return false;
  }
}

export function onParentAnswer(listener: (approved: boolean) => void): () => void {
  if (!canNotify || !nativeModule) {
    return () => {};
  }
  const subscription = nativeModule.addListener('onParentAnswer', ({ approved }) => {
    void saveAnswer(approved ? 'approved' : 'declined');
    listener(approved);
  });
  return () => subscription.remove();
}

/** Only iOS lets the app send the question; on Android Google Play sends it. */
export const canAskParent = canNotify;
