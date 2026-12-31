const {
  buildExpoConfig,
  buildExpoConfigForEnv,
  loadSpotlightEnvFileValues,
  loadSpotlightReleaseOverridesFromEnv,
  parseDotenvEntries,
  resolveSpotlightConfigEnv,
  resolveSpotlightEnvFilePath,
  loadSpotlightExpoExtra,
  loadSpotlightExpoExtraFromEnv,
  loadSpotlightExpoExtraFromXcconfig,
  normalizeXcconfigValue,
  parseXcconfigEntries,
} = require('../../app.config.js');

describe('app config local overrides bridge', () => {
  it('parses dotenv-style env files', () => {
    expect(parseDotenvEntries(`
      # comment
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL=https://api.example.com
      export SPOTLIGHT_IOS_BUNDLE_IDENTIFIER=com.looty.spotlight
    `)).toEqual({
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: 'https://api.example.com',
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER: 'com.looty.spotlight',
    });
  });

  it('normalizes escaped xcconfig URLs', () => {
    expect(normalizeXcconfigValue('https:/$()/lvnjshymwvagwadqeofm.supabase.co')).toBe(
      'https://lvnjshymwvagwadqeofm.supabase.co',
    );
    expect(normalizeXcconfigValue('http:/$()/Stephens-MacBook-Pro.local:8788/')).toBe(
      'http://Stephens-MacBook-Pro.local:8788/',
    );
  });

  it('parses relevant xcconfig entries', () => {
    const entries = parseXcconfigEntries(`
      // comment
      SPOTLIGHT_LOCAL_DEVICE_API_BASE_URL = http:/$()/Stephens-MacBook-Pro.local:8788/
      SPOTLIGHT_SUPABASE_URL = https:/$()/lvnjshymwvagwadqeofm.supabase.co
      SPOTLIGHT_SUPABASE_ANON_KEY = sb_publishable_123
      SPOTLIGHT_AUTH_REDIRECT_HOST = login-callback
    `);

    expect(entries).toEqual({
      SPOTLIGHT_AUTH_REDIRECT_HOST: 'login-callback',
      SPOTLIGHT_LOCAL_DEVICE_API_BASE_URL: 'http://Stephens-MacBook-Pro.local:8788/',
      SPOTLIGHT_SUPABASE_ANON_KEY: 'sb_publishable_123',
      SPOTLIGHT_SUPABASE_URL: 'https://lvnjshymwvagwadqeofm.supabase.co',
    });
  });

  it('maps local overrides into Expo extra values', () => {
    const extra = loadSpotlightExpoExtraFromXcconfig('/virtual/LocalOverrides.xcconfig');
    expect(extra).toEqual({});

    const fs = require('node:fs');
    const existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const readSpy = jest.spyOn(fs, 'readFileSync').mockReturnValue(`
      SPOTLIGHT_LOCAL_DEVICE_API_BASE_URL = http:/$()/Stephens-MacBook-Pro.local:8788/
      SPOTLIGHT_SUPABASE_URL = https:/$()/lvnjshymwvagwadqeofm.supabase.co
      SPOTLIGHT_SUPABASE_ANON_KEY = sb_publishable_123
      SPOTLIGHT_AUTH_REDIRECT_HOST = login-callback
    `);

    expect(loadSpotlightExpoExtraFromXcconfig('/virtual/LocalOverrides.xcconfig')).toEqual({
      spotlightApiBaseUrl: 'http://Stephens-MacBook-Pro.local:8788/',
      spotlightAuthRedirectHost: 'login-callback',
      spotlightSupabaseAnonKey: 'sb_publishable_123',
      spotlightSupabaseUrl: 'https://lvnjshymwvagwadqeofm.supabase.co',
    });

    existsSpy.mockRestore();
    readSpy.mockRestore();
  });

  it('maps Expo public env vars into Expo extra values', () => {
    expect(loadSpotlightExpoExtraFromEnv({})).toEqual({});

    expect(loadSpotlightExpoExtraFromEnv({
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: 'http://10.0.2.2:8788',
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL: 'https://env.supabase.co',
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_ANON_KEY: 'sb_publishable_env',
      EXPO_PUBLIC_SPOTLIGHT_AUTH_REDIRECT_HOST: 'android-callback',
      EXPO_PUBLIC_SPOTLIGHT_AUTH_REDIRECT_URL: 'spotlight://android-callback',
      EXPO_PUBLIC_SPOTLIGHT_AUTH_SCHEME: 'spotlight',
      EXPO_PUBLIC_SPOTLIGHT_STAGING_SMOKE_ENABLED: '1',
      EXPO_PUBLIC_SPOTLIGHT_POSTHOG_API_KEY: 'phc_test_123',
      EXPO_PUBLIC_SPOTLIGHT_POSTHOG_HOST: 'https://us.i.posthog.com',
      EXPO_PUBLIC_SPOTLIGHT_POSTHOG_ENABLED: '1',
      EXPO_PUBLIC_SPOTLIGHT_SCANNER_SMOKE_ENABLED: '1',
    })).toEqual({
      spotlightApiBaseUrl: 'http://10.0.2.2:8788',
      spotlightAuthRedirectHost: 'android-callback',
      spotlightAuthRedirectUrl: 'spotlight://android-callback',
      spotlightAuthScheme: 'spotlight',
      spotlightPosthogApiKey: 'phc_test_123',
      spotlightPosthogEnabled: '1',
      spotlightPosthogHost: 'https://us.i.posthog.com',
      spotlightStagingSmokeEnabled: '1',
      spotlightScannerSmokeEnabled: '1',
      spotlightSupabaseAnonKey: 'sb_publishable_env',
      spotlightSupabaseUrl: 'https://env.supabase.co',
    });
  });

  it('resolves environment-specific env file paths', () => {
    expect(resolveSpotlightEnvFilePath({})).toBe('');
    expect(resolveSpotlightEnvFilePath({
      SPOTLIGHT_APP_ENV: 'production',
    })).toEqual(expect.stringMatching(/\.env\.production$/));
    expect(resolveSpotlightEnvFilePath({
      SPOTLIGHT_ENV_FILE: './custom.env',
    })).toEqual(expect.stringMatching(/custom\.env$/));
  });

  it('loads app env file values when SPOTLIGHT_APP_ENV is set', () => {
    const fs = require('node:fs');
    const existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const readSpy = jest.spyOn(fs, 'readFileSync').mockReturnValue(`
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL=https://api.example.com
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER=com.looty.spotlight
    `);

    expect(loadSpotlightEnvFileValues({
      SPOTLIGHT_APP_ENV: 'staging',
    })).toEqual({
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: 'https://api.example.com',
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER: 'com.looty.spotlight',
    });

    existsSpy.mockRestore();
    readSpy.mockRestore();
  });

  it('prefers shell env over app env file values', () => {
    const fs = require('node:fs');
    const existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const readSpy = jest.spyOn(fs, 'readFileSync').mockReturnValue(`
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL=https://staging.example.com
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER=com.looty.staging
    `);

    expect(resolveSpotlightConfigEnv({
      SPOTLIGHT_APP_ENV: 'staging',
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: 'https://override.example.com',
    })).toEqual(expect.objectContaining({
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: 'https://override.example.com',
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER: 'com.looty.staging',
      SPOTLIGHT_APP_ENV: 'staging',
    }));

    existsSpy.mockRestore();
    readSpy.mockRestore();
  });

  it('maps release-only env vars into native config overrides', () => {
    expect(loadSpotlightReleaseOverridesFromEnv({})).toEqual({
      androidPackage: '',
      easProjectId: '',
      expoOwner: '',
      iosBundleIdentifier: '',
      scheme: '',
      updateChannel: '',
    });

    expect(loadSpotlightReleaseOverridesFromEnv({
      SPOTLIGHT_ANDROID_PACKAGE: 'com.looty.spotlight',
      SPOTLIGHT_APP_SCHEME: 'looty',
      SPOTLIGHT_EAS_UPDATE_CHANNEL: 'staging',
      SPOTLIGHT_EAS_PROJECT_ID: '12345678-1234-1234-1234-1234567890ab',
      SPOTLIGHT_EXPO_OWNER: 'looty',
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER: 'com.looty.spotlight',
    })).toEqual({
      androidPackage: 'com.looty.spotlight',
      easProjectId: '12345678-1234-1234-1234-1234567890ab',
      expoOwner: 'looty',
      iosBundleIdentifier: 'com.looty.spotlight',
      scheme: 'looty',
      updateChannel: 'staging',
    });
  });

  it('ignores placeholder release env vars', () => {
    expect(loadSpotlightReleaseOverridesFromEnv({
      SPOTLIGHT_ANDROID_PACKAGE: 'com.yourcompany.spotlight',
      SPOTLIGHT_EAS_PROJECT_ID: '00000000-0000-0000-0000-000000000000',
      SPOTLIGHT_EXPO_OWNER: 'your-expo-account',
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER: 'com.yourcompany.spotlight',
    })).toEqual({
      androidPackage: '',
      easProjectId: '',
      expoOwner: '',
      iosBundleIdentifier: '',
      scheme: '',
      updateChannel: '',
    });
  });

  it('prefers Expo public env vars over xcconfig fallback values', () => {
    const fs = require('node:fs');
    const existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const readSpy = jest.spyOn(fs, 'readFileSync').mockReturnValue(`
      SPOTLIGHT_LOCAL_DEVICE_API_BASE_URL = http:/$()/Stephens-MacBook-Pro.local:8788/
      SPOTLIGHT_SUPABASE_URL = https:/$()/lvnjshymwvagwadqeofm.supabase.co
      SPOTLIGHT_SUPABASE_ANON_KEY = sb_publishable_local
      SPOTLIGHT_AUTH_REDIRECT_HOST = login-callback
    `);

    expect(loadSpotlightExpoExtra('/virtual/LocalOverrides.xcconfig', {
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: 'http://10.0.2.2:8788',
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL: 'https://env.supabase.co',
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_ANON_KEY: 'sb_publishable_env',
      EXPO_PUBLIC_SPOTLIGHT_AUTH_REDIRECT_HOST: 'android-callback',
    })).toEqual({
      spotlightApiBaseUrl: 'http://10.0.2.2:8788',
      spotlightAuthRedirectHost: 'android-callback',
      spotlightSupabaseAnonKey: 'sb_publishable_env',
      spotlightSupabaseUrl: 'https://env.supabase.co',
    });

    existsSpy.mockRestore();
    readSpy.mockRestore();
  });

  it('ignores placeholder Expo public env vars and falls back to xcconfig values', () => {
    const fs = require('node:fs');
    const existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const readSpy = jest.spyOn(fs, 'readFileSync').mockReturnValue(`
      SPOTLIGHT_LOCAL_DEVICE_API_BASE_URL = http:/$()/Stephens-MacBook-Pro.local:8788/
      SPOTLIGHT_SUPABASE_URL = https:/$()/lvnjshymwvagwadqeofm.supabase.co
      SPOTLIGHT_SUPABASE_ANON_KEY = sb_publishable_local
      SPOTLIGHT_AUTH_REDIRECT_HOST = login-callback
    `);

    expect(loadSpotlightExpoExtra('/virtual/LocalOverrides.xcconfig', {
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: 'https://api.example.com',
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL: 'https://your-project-ref.supabase.co',
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_ANON_KEY: 'your-supabase-anon-or-publishable-key',
      EXPO_PUBLIC_SPOTLIGHT_AUTH_REDIRECT_HOST: 'login-callback',
    })).toEqual({
      spotlightApiBaseUrl: 'http://Stephens-MacBook-Pro.local:8788/',
      spotlightAuthRedirectHost: 'login-callback',
      spotlightSupabaseAnonKey: 'sb_publishable_local',
      spotlightSupabaseUrl: 'https://lvnjshymwvagwadqeofm.supabase.co',
    });

    existsSpy.mockRestore();
    readSpy.mockRestore();
  });

  it('builds Expo config with release overrides layered on top of app.json', () => {
    const previousEnv = {
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL: process.env.EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL,
      SPOTLIGHT_ANDROID_PACKAGE: process.env.SPOTLIGHT_ANDROID_PACKAGE,
      SPOTLIGHT_APP_ENV: process.env.SPOTLIGHT_APP_ENV,
      SPOTLIGHT_APP_SCHEME: process.env.SPOTLIGHT_APP_SCHEME,
      SPOTLIGHT_EAS_UPDATE_CHANNEL: process.env.SPOTLIGHT_EAS_UPDATE_CHANNEL,
      SPOTLIGHT_EAS_PROJECT_ID: process.env.SPOTLIGHT_EAS_PROJECT_ID,
      SPOTLIGHT_EXPO_OWNER: process.env.SPOTLIGHT_EXPO_OWNER,
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER: process.env.SPOTLIGHT_IOS_BUNDLE_IDENTIFIER,
    };

    process.env.EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL = 'https://api.looty.app';
    process.env.SPOTLIGHT_ANDROID_PACKAGE = 'com.looty.spotlight';
    process.env.SPOTLIGHT_APP_SCHEME = 'looty';
    process.env.SPOTLIGHT_EAS_UPDATE_CHANNEL = 'staging';
    process.env.SPOTLIGHT_EAS_PROJECT_ID = '12345678-1234-1234-1234-1234567890ab';
    process.env.SPOTLIGHT_EXPO_OWNER = 'looty';
    process.env.SPOTLIGHT_IOS_BUNDLE_IDENTIFIER = 'com.looty.spotlight';

    const config = buildExpoConfig();

    expect(config.owner).toBe('looty');
    expect(config.scheme).toBe('looty');
    expect(config.ios?.bundleIdentifier).toBe('com.looty.spotlight');
    expect(config.android?.package).toBe('com.looty.spotlight');
    expect(config.extra?.spotlightApiBaseUrl).toBe('https://api.looty.app');
    expect(config.extra?.spotlightAuthScheme).toBe('looty');
    expect(config.extra?.eas?.projectId).toBe('12345678-1234-1234-1234-1234567890ab');
    expect(config.updates?.requestHeaders?.['expo-channel-name']).toBe('staging');
    // ON_ERROR_RECOVERY override was removed in 48e5112 so staging checks
    // for OTA updates on every launch (the Expo default ON_LOAD behavior).
    expect(config.updates?.checkAutomatically).toBeUndefined();
    // No SPOTLIGHT_APP_ENV set here, so runtimeVersion stays the app.json
    // literal — the runtime that every staging-era binary was built with.
    expect(config.runtimeVersion).toBe('0.1.10');

    Object.assign(process.env, previousEnv);
  });

  it('suffixes the display name per environment so testers can tell builds apart', () => {
    const baseEnv = { EXPO_NO_DOTENV: '1' };
    const nameFor = (appEnv: string, bundleId: string) =>
      buildExpoConfigForEnv({
        ...baseEnv,
        SPOTLIGHT_APP_ENV: appEnv,
        SPOTLIGHT_IOS_BUNDLE_IDENTIFIER: bundleId,
        SPOTLIGHT_ANDROID_PACKAGE: bundleId,
      }).name;

    expect(nameFor('production', 'com.ekalight.app')).toBe('Ekalight');
    expect(nameFor('staging', 'com.ekalight.app.staging')).toBe('Ekalight β');
    expect(nameFor('development', 'com.ekalight.app.dev')).toBe('Ekalight Dev');
    // Unknown / unset env falls back to the clean brand name.
    expect(buildExpoConfigForEnv({ ...baseEnv }).name).toBe('Ekalight');
  });

  it('leaves universal links out unless SPOTLIGHT_UNIVERSAL_LINKS=1 (keeps the OTA fingerprint)', () => {
    const config = buildExpoConfigForEnv({ EXPO_NO_DOTENV: '1', SPOTLIGHT_APP_ENV: 'staging' });
    expect(config.ios.associatedDomains ?? []).not.toContain('applinks:staging-api.ekalight.com');
  });

  it('claims only its own environment\'s public-page host for universal / app links', () => {
    const linksFor = (appEnv: string) => {
      const config = buildExpoConfigForEnv({
        EXPO_NO_DOTENV: '1',
        SPOTLIGHT_APP_ENV: appEnv,
        SPOTLIGHT_UNIVERSAL_LINKS: '1',
      });
      return {
        domains: config.ios.associatedDomains,
        filters: config.android.intentFilters,
        runtimeVersion: config.runtimeVersion,
      };
    };

    const production = linksFor('production');
    expect(production.domains).toEqual(['applinks:api.ekalight.com']);
    expect(production.filters).toEqual([
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [{ scheme: 'https', host: 'api.ekalight.com', pathPrefix: '/u/' }],
      },
    ]);
    // Universal links do not move the OTA runtime.
    expect(production.runtimeVersion).toBe('1.6.0');

    for (const appEnv of ['staging', 'development']) {
      const links = linksFor(appEnv);
      expect(links.domains).toEqual(['applinks:staging-api.ekalight.com']);
      expect(links.filters[0].data[0].host).toBe('staging-api.ekalight.com');
    }
  });

  it('builds Expo config from an environment-specific env file', () => {
    const fs = require('node:fs');
    const existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const readSpy = jest.spyOn(fs, 'readFileSync').mockReturnValue(`
      EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL=https://api.looty.app
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL=https://sb.looty.app
      EXPO_PUBLIC_SPOTLIGHT_SUPABASE_ANON_KEY=sb_key
      SPOTLIGHT_IOS_BUNDLE_IDENTIFIER=com.looty.production
      SPOTLIGHT_EXPO_OWNER=looty
      SPOTLIGHT_EAS_PROJECT_ID=12345678-1234-1234-1234-1234567890ab
    `);

    const config = buildExpoConfigForEnv({
      SPOTLIGHT_APP_ENV: 'production',
    }, '/virtual/LocalOverrides.xcconfig');

    expect(config.ios?.bundleIdentifier).toBe('com.looty.production');
    expect(config.owner).toBe('looty');
    expect(config.extra?.spotlightApiBaseUrl).toBe('https://api.looty.app');
    expect(config.extra?.spotlightAppEnv).toBe('production');
    expect(config.extra?.spotlightSupabaseUrl).toBe('https://sb.looty.app');
    expect(config.extra?.eas?.projectId).toBe('12345678-1234-1234-1234-1234567890ab');
    expect(config.updates?.requestHeaders?.['expo-channel-name']).toBe('production');
    // Production resolves its own runtime (see the per-env runtimeVersion test
    // below): prod's first binary starts a clean runtime so prod OTAs can never
    // land on staging-era 0.1.2 binaries.
    expect(config.runtimeVersion).toBe('1.6.0');

    existsSpy.mockRestore();
    readSpy.mockRestore();
  });

  it('pins the OTA runtimeVersion per environment', () => {
    const runtimeFor = (appEnv?: string) =>
      buildExpoConfigForEnv(
        {
          EXPO_NO_DOTENV: '1',
          ...(appEnv ? { SPOTLIGHT_APP_ENV: appEnv } : {}),
        },
        '/virtual/LocalOverrides.xcconfig',
      ).runtimeVersion;

    // Staging TestFlight binaries in the wild were built as runtime 0.1.2 and
    // MUST keep receiving staging OTAs until the production cutover, so every
    // non-production environment keeps the app.json literal. Production's first
    // binary starts a clean runtime that no staging-era binary ever declared,
    // so a production OTA can never land on a staging-era binary.
    //
    // Production's value TRACKS the App Store version (it was an unrelated
    // '0.2.0'); what this test actually guards is that it is never one of the
    // staging-lineage values below.
    expect(runtimeFor('production')).toBe('1.6.0');
    expect(runtimeFor('staging')).toBe('0.1.10');
    expect(runtimeFor('development')).toBe('0.1.10');
    expect(runtimeFor()).toBe('0.1.10');
  });

  it('adds localization plugin with PostHog observability env values', () => {
    const config = buildExpoConfigForEnv({
      EXPO_PUBLIC_SPOTLIGHT_POSTHOG_API_KEY: 'phc_test_123',
      EXPO_PUBLIC_SPOTLIGHT_POSTHOG_ENABLED: '1',
      EXPO_PUBLIC_SPOTLIGHT_POSTHOG_HOST: 'https://us.i.posthog.com',
    }, '/virtual/LocalOverrides.xcconfig');

    expect(config.extra).toEqual(expect.objectContaining({
      spotlightPosthogApiKey: 'phc_test_123',
      spotlightPosthogEnabled: '1',
      spotlightPosthogHost: 'https://us.i.posthog.com',
    }));
    expect(config.plugins).toEqual(expect.arrayContaining([
      'expo-localization',
    ]));
  });

  it('keeps the SCANNER wording on the camera permission the image picker overrides', () => {
    const config = buildExpoConfigForEnv({}, '/virtual/LocalOverrides.xcconfig');

    type PluginEntry = string | [string, ...unknown[]];
    const plugins = (config.plugins ?? []) as PluginEntry[];
    const pickerEntry = plugins.find(
      (entry): entry is [string, Record<string, unknown>] =>
        Array.isArray(entry) && entry[0] === 'expo-image-picker',
    );

    expect(pickerEntry).toBeDefined();

    // expo-image-picker's `cameraPermission` WINS over ios.infoPlist
    // NSCameraUsageDescription — it is not merged, it replaces it. When this was
    // first added it silently rewrote the prompt to "so you can take a photo for
    // a post", but the camera prompt users actually hit first is the SCANNER,
    // the core feature. Apple also expects the string to describe real usage.
    // Both places must therefore agree on the scanner wording.
    const scannerCopy = 'Allow Ekalight to use your camera to scan cards.';
    expect(pickerEntry?.[1].cameraPermission).toBe(scannerCopy);
    expect(config.ios?.infoPlist?.NSCameraUsageDescription).toBe(scannerCopy);

    // The photo-library string is picker-only, so it keeps its own wording — and
    // it must stay set, since its absence is what made Photo/avatar picking fail.
    expect(pickerEntry?.[1].photosPermission).toEqual(expect.stringContaining('photos'));
  });

  it('declares no microphone permission anywhere — the app has no audio feature', () => {
    const config = buildExpoConfigForEnv({}, '/virtual/LocalOverrides.xcconfig');

    // Removed from ios.infoPlist (it shipped as boilerplate inherited from the
    // camera library; nothing in the app records audio — the scanner takes
    // photos, and both image-picker call sites are MediaTypeOptions.Images).
    expect(config.ios?.infoPlist?.NSMicrophoneUsageDescription).toBeUndefined();

    // Removing the infoPlist key is NOT enough: expo-image-picker's config
    // plugin ADDS NSMicrophoneUsageDescription (and Android RECORD_AUDIO) by
    // default whenever `microphonePermission` is merely absent. Only an
    // explicit `false` deletes the key and blocks the Android permission.
    type PluginEntry = string | [string, ...unknown[]];
    const plugins = (config.plugins ?? []) as PluginEntry[];
    const pickerEntry = plugins.find(
      (entry): entry is [string, Record<string, unknown>] =>
        Array.isArray(entry) && entry[0] === 'expo-image-picker',
    );
    expect(pickerEntry?.[1].microphonePermission).toBe(false);
  });

  it('declares the collected data types in the iOS privacy manifest source of truth', () => {
    const config = buildExpoConfigForEnv({}, '/virtual/LocalOverrides.xcconfig');

    // `ios.privacyManifests` is what prebuild merges into the generated
    // ios/Ekalight/PrivacyInfo.xcprivacy (the ios/ dir is gitignored, so this
    // is the ONLY durable source). The Expo template already contributes the
    // required-reason NSPrivacyAccessedAPITypes; the app must contribute the
    // collected data types, which shipped as an empty array before this.
    const manifests = config.ios?.privacyManifests as {
      NSPrivacyTracking?: boolean;
      NSPrivacyCollectedDataTypes?: {
        NSPrivacyCollectedDataType: string;
        NSPrivacyCollectedDataTypeLinked: boolean;
        NSPrivacyCollectedDataTypeTracking: boolean;
        NSPrivacyCollectedDataTypePurposes: string[];
      }[];
    };

    // No IDFA, no ATT, no cross-app tracking — a genuine selling point.
    expect(manifests?.NSPrivacyTracking).toBe(false);

    const declaredTypes = (manifests?.NSPrivacyCollectedDataTypes ?? []).map(
      (entry) => entry.NSPrivacyCollectedDataType,
    );
    // Mirrors docs/legal/README.md §5 (the codebase-audit questionnaire):
    // email, display name (also sent to PostHog), user id, photos (scans /
    // posts / avatars), user content (posts, comments, DMs, bio), financial
    // info (cost basis and sale prices), product interaction, crash and
    // performance data. Deliberately absent: device/advertising id, location,
    // contacts, purchase history.
    expect(declaredTypes.sort()).toEqual(
      [
        'NSPrivacyCollectedDataTypeEmailAddress',
        'NSPrivacyCollectedDataTypeName',
        'NSPrivacyCollectedDataTypeUserID',
        'NSPrivacyCollectedDataTypePhotosorVideos',
        'NSPrivacyCollectedDataTypeOtherUserContent',
        'NSPrivacyCollectedDataTypeOtherFinancialInfo',
        'NSPrivacyCollectedDataTypeProductInteraction',
        'NSPrivacyCollectedDataTypeCrashData',
        'NSPrivacyCollectedDataTypePerformanceData',
      ].sort(),
    );

    for (const entry of manifests?.NSPrivacyCollectedDataTypes ?? []) {
      // Everything is account-linked, nothing is used for tracking.
      expect(entry.NSPrivacyCollectedDataTypeLinked).toBe(true);
      expect(entry.NSPrivacyCollectedDataTypeTracking).toBe(false);
      expect(entry.NSPrivacyCollectedDataTypePurposes.length).toBeGreaterThan(0);
    }
  });

  it('configures expo-build-properties with the iOS deployment target ML Kit requires', () => {
    const config = buildExpoConfigForEnv({}, '/virtual/LocalOverrides.xcconfig');

    type PluginEntry = string | [string, ...unknown[]];
    const plugins = (config.plugins ?? []) as PluginEntry[];
    const buildPropertiesEntry = plugins.find(
      (entry): entry is [string, Record<string, unknown>] =>
        Array.isArray(entry) && entry[0] === 'expo-build-properties',
    );

    expect(buildPropertiesEntry).toBeDefined();
    expect(buildPropertiesEntry?.[1]).toMatchObject({
      ios: {
        deploymentTarget: '15.5',
      },
    });

    // async-storage 3.x needs Gradle pointed at its bundled local maven repo.
    // The path is absolute and computed from the workspace root, so it differs
    // between this machine and an EAS worker — match its SHAPE, not the literal
    // string, or this passes locally and fails in CI.
    const androidProperties = (buildPropertiesEntry?.[1] as { android?: { extraMavenRepos?: string[] } })
      .android;
    expect(androidProperties?.extraMavenRepos).toHaveLength(1);
    expect(androidProperties?.extraMavenRepos?.[0]).toMatch(
      /^file:\/\/.+\/@react-native-async-storage\/async-storage\/android\/local_repo$/,
    );
  });

  it('passes the Google Maps Android key to the react-native-maps plugin only when set', () => {
    type PluginEntry = string | [string, ...unknown[]];
    const findMaps = (plugins: PluginEntry[]) =>
      plugins.find((entry) => (Array.isArray(entry) ? entry[0] : entry) === 'react-native-maps');

    // The package's plugin strips the manifest key when it has no props, so
    // the key has to ride the plugin entry, not only android.config.googleMaps.
    const withKey = buildExpoConfigForEnv(
      { GOOGLE_MAPS_ANDROID_API_KEY: 'test-maps-key' },
      '/virtual/LocalOverrides.xcconfig',
    );
    expect(findMaps(withKey.plugins as PluginEntry[])).toEqual([
      'react-native-maps',
      { androidGoogleMapsApiKey: 'test-maps-key' },
    ]);
    expect(withKey.android?.config?.googleMaps?.apiKey).toBe('test-maps-key');

    const withoutKey = buildExpoConfigForEnv({}, '/virtual/LocalOverrides.xcconfig');
    expect(findMaps(withoutKey.plugins as PluginEntry[])).toBe('react-native-maps');
    expect(withoutKey.android?.config?.googleMaps).toBeUndefined();
  });

  it('adds the Google sign-in plugin + reversed URL scheme only when the iOS client id is set', () => {
    type PluginEntry = string | [string, ...unknown[]];
    const findGoogle = (plugins: PluginEntry[]) =>
      plugins.find((entry) => (Array.isArray(entry) ? entry[0] : entry) === '@react-native-google-signin/google-signin');

    const configured = buildExpoConfigForEnv(
      {
        GOOGLE_IOS_CLIENT_ID: '123-ios.apps.googleusercontent.com',
        GOOGLE_WEB_CLIENT_ID: '123-web.apps.googleusercontent.com',
      },
      '/virtual/LocalOverrides.xcconfig',
    );
    expect(findGoogle(configured.plugins as PluginEntry[])).toEqual([
      '@react-native-google-signin/google-signin',
      { iosUrlScheme: 'com.googleusercontent.apps.123-ios' },
    ]);
    expect(configured.extra).toMatchObject({
      googleIosClientId: '123-ios.apps.googleusercontent.com',
      googleWebClientId: '123-web.apps.googleusercontent.com',
    });
    // Lets the auth service ask canOpenURL whether THIS binary has the scheme.
    expect(configured.ios?.infoPlist?.LSApplicationQueriesSchemes).toContain(
      'com.googleusercontent.apps.123-ios',
    );

    const unconfigured = buildExpoConfigForEnv({}, '/virtual/LocalOverrides.xcconfig');
    expect(findGoogle(unconfigured.plugins as PluginEntry[])).toBeUndefined();
    expect(unconfigured.extra?.googleIosClientId).toBeUndefined();
    expect(unconfigured.extra?.googleWebClientId).toBeUndefined();
  });
});
