import AsyncStorage from '@react-native-async-storage/async-storage';

// Only whether this device was closed for being under 13. Never the age, and never sent anywhere.
const KEY = '@spotlight/age/blocked';

export async function wasBlocked(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === 'true';
  } catch {
    return false;
  }
}

export async function saveBlocked(blocked: boolean): Promise<void> {
  try {
    await (blocked ? AsyncStorage.setItem(KEY, 'true') : AsyncStorage.removeItem(KEY));
  } catch {
    // The store is asked again on the next launch.
  }
}
