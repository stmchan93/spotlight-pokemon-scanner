import Constants from 'expo-constants';
import { Platform } from 'react-native';

import type { AppUser } from '@/features/auth/auth-models';
import { normalizeDisplayName } from '@/features/auth/auth-models';
import { resolveRuntimeAppEnv } from '@/lib/runtime-config';

type ObservabilityAppContext = {
  appEnv: string;
  appVersion: string;
  buildNumber: string;
  platform: string;
};

type ObservabilityUserTraits = {
  admin_enabled: boolean;
  has_display_name: boolean;
  labeler_enabled: boolean;
  // `name` is a canonical PostHog person property — it makes the Persons UI
  // human-readable instead of bare UUIDs. Deliberately NO `email`: user emails
  // stay out of third-party analytics (decided 2026-07-14); to pin down a
  // specific person, match their distinct_id to the Supabase user id.
  name: string | null;
  providers_count: number;
};

type ExpoApplicationModule = typeof import('expo-application');
type ExpoDeviceModule = typeof import('expo-device');
type ExpoLocalizationModule = typeof import('expo-localization');
type ExpoUpdatesModule = typeof import('expo-updates');

let cachedExpoApplicationModule: ExpoApplicationModule | null | undefined;
let cachedExpoLocalizationModule: ExpoLocalizationModule | null | undefined;

let cachedExpoDeviceModule: ExpoDeviceModule | null | undefined;
let cachedExpoUpdatesModule: ExpoUpdatesModule | null | undefined;

// Absent in Expo Go / a dev client without updates: every OTA field is then null.
function getExpoUpdatesModule(): ExpoUpdatesModule | null {
  if (cachedExpoUpdatesModule !== undefined) {
    return cachedExpoUpdatesModule;
  }

  try {
    cachedExpoUpdatesModule = require('expo-updates') as ExpoUpdatesModule;
  } catch {
    cachedExpoUpdatesModule = null;
  }

  return cachedExpoUpdatesModule;
}

function getExpoApplicationModule(): ExpoApplicationModule | null {
  if (cachedExpoApplicationModule !== undefined) {
    return cachedExpoApplicationModule;
  }

  try {
    cachedExpoApplicationModule = require('expo-application') as ExpoApplicationModule;
  } catch {
    cachedExpoApplicationModule = null;
  }

  return cachedExpoApplicationModule;
}

function getExpoDeviceModule(): ExpoDeviceModule | null {
  if (cachedExpoDeviceModule !== undefined) {
    return cachedExpoDeviceModule;
  }

  try {
    cachedExpoDeviceModule = require('expo-device') as ExpoDeviceModule;
  } catch {
    cachedExpoDeviceModule = null;
  }

  return cachedExpoDeviceModule;
}

function getExpoLocalizationModule(): ExpoLocalizationModule | null {
  if (cachedExpoLocalizationModule !== undefined) {
    return cachedExpoLocalizationModule;
  }

  try {
    cachedExpoLocalizationModule = require('expo-localization') as ExpoLocalizationModule;
  } catch {
    cachedExpoLocalizationModule = null;
  }

  return cachedExpoLocalizationModule;
}

function resolveConfiguredBuildNumber() {
  if (typeof Constants.expoConfig?.ios?.buildNumber === 'string') {
    return Constants.expoConfig.ios.buildNumber;
  }

  if (typeof Constants.expoConfig?.android?.versionCode === 'number') {
    return String(Constants.expoConfig.android.versionCode);
  }

  return '0';
}

function resolveDeviceTypeLabel() {
  const deviceModule = getExpoDeviceModule();
  if (!deviceModule) {
    return 'Mobile';
  }

  switch (deviceModule.deviceType) {
    case deviceModule.DeviceType.PHONE:
      return 'Mobile';
    case deviceModule.DeviceType.TABLET:
      return 'Tablet';
    case deviceModule.DeviceType.DESKTOP:
      return 'Desktop';
    case deviceModule.DeviceType.TV:
      return 'TV';
    default:
      return 'Mobile';
  }
}

/**
 * Some Samsung builds report the whole Android build fingerprint as `osName`
 * ("samsung/a17xue/…:user/release-keys"), which splits that device into its own
 * platform in every OS breakdown. Anything with a slash is a fingerprint, not
 * an OS name — fall back to the platform.
 */
function resolveOSName() {
  const osName = getExpoDeviceModule()?.osName;
  if (typeof osName !== 'string' || osName.length === 0 || osName.includes('/')) {
    return Platform.OS === 'android' ? 'Android' : Platform.OS;
  }
  return osName;
}

/**
 * Which JS bundle this process runs. `ota_update_id` is null on the bundle
 * embedded in the binary (no OTA applied yet) — meaningful, not missing.
 * Fixed for the life of the JS context: applying an update restarts it.
 */
export type ObservabilityUpdateContext = {
  ota_channel: string | null;
  ota_is_embedded_launch: boolean | null;
  ota_is_emergency_launch: boolean | null;
  ota_runtime_version: string | null;
  ota_update_id: string | null;
};

function readString(read: () => unknown): string | null {
  try {
    const value = read();
    return typeof value === 'string' && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function readBoolean(read: () => unknown): boolean | null {
  try {
    const value = read();
    return typeof value === 'boolean' ? value : null;
  } catch {
    return null;
  }
}

export function getObservabilityUpdateContext(): ObservabilityUpdateContext {
  const updates = getExpoUpdatesModule();
  return {
    ota_channel: readString(() => updates?.channel),
    ota_is_embedded_launch: readBoolean(() => updates?.isEmbeddedLaunch),
    ota_is_emergency_launch: readBoolean(() => updates?.isEmergencyLaunch),
    ota_runtime_version: readString(() => updates?.runtimeVersion),
    ota_update_id: readString(() => updates?.updateId),
  };
}

/**
 * PostHog's `$os` ("iOS" / "Android"). The RN SDK only sends `$os_name`, and
 * Error Tracking filters on `$os` — every `$exception` arrived with it null.
 */
export function getObservabilityOSName(): string {
  const name = resolveOSName();
  return name === 'ios' ? 'iOS' : name;
}

export function getObservabilityAppContext(): ObservabilityAppContext {
  const applicationModule = getExpoApplicationModule();
  return {
    appEnv: resolveRuntimeAppEnv(),
    appVersion: applicationModule?.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '0',
    buildNumber: applicationModule?.nativeBuildVersion ?? resolveConfiguredBuildNumber(),
    platform: Platform.OS,
  };
}

export function getObservabilityUserTraits(user: AppUser | null): ObservabilityUserTraits | null {
  if (!user) {
    return null;
  }

  return {
    admin_enabled: user.adminEnabled,
    has_display_name: normalizeDisplayName(user.displayName) != null,
    labeler_enabled: user.labelerEnabled,
    name: normalizeDisplayName(user.displayName),
    providers_count: user.providers.length,
  };
}

export function getPostHogCustomAppProperties() {
  const applicationModule = getExpoApplicationModule();
  const deviceModule = getExpoDeviceModule();
  const localizationModule = getExpoLocalizationModule();
  const locales = localizationModule?.getLocales?.() ?? [];
  const calendars = localizationModule?.getCalendars?.() ?? [];
  const locale = locales[0]?.languageTag ?? null;
  const timezone = calendars[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  const appContext = getObservabilityAppContext();

  return {
    $app_build: appContext.buildNumber,
    $app_name: Constants.expoConfig?.name ?? null,
    $app_namespace: applicationModule?.applicationId ?? null,
    $app_version: appContext.appVersion,
    // Lifecycle events fire from the SDK constructor, before register() runs.
    app_env: appContext.appEnv,
    $device_manufacturer: deviceModule?.manufacturer ?? deviceModule?.brand ?? null,
    $device_model: deviceModule?.modelName ?? null,
    $device_type: resolveDeviceTypeLabel(),
    $is_emulator: deviceModule ? !deviceModule.isDevice : null,
    $locale: locale,
    $os: getObservabilityOSName(),
    $os_name: resolveOSName(),
    $os_version: deviceModule?.osVersion ?? null,
    $timezone: timezone,
    // On lifecycle events too (they fire before register()).
    ...getObservabilityUpdateContext(),
  };
}
