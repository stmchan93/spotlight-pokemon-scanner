/* global __dirname */

const fs = require("node:fs");
const path = require("node:path");

const { expo: baseExpoConfig } = require("./app.json");

const LOCAL_OVERRIDES_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "Spotlight",
  "Config",
  "LocalOverrides.xcconfig",
);

const EXPO_EXTRA_ENV_MAPPINGS = [
  ["EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL", "spotlightApiBaseUrl"],
  ["EXPO_PUBLIC_SPOTLIGHT_SUPABASE_URL", "spotlightSupabaseUrl"],
  ["EXPO_PUBLIC_SPOTLIGHT_SUPABASE_ANON_KEY", "spotlightSupabaseAnonKey"],
  ["EXPO_PUBLIC_SPOTLIGHT_AUTH_REDIRECT_HOST", "spotlightAuthRedirectHost"],
  ["EXPO_PUBLIC_SPOTLIGHT_AUTH_REDIRECT_URL", "spotlightAuthRedirectUrl"],
  [
    "EXPO_PUBLIC_SPOTLIGHT_AUTH_ISOLATED_REDIRECT_URL",
    "spotlightAuthIsolatedRedirectUrl",
  ],
  ["EXPO_PUBLIC_SPOTLIGHT_AUTH_SCHEME", "spotlightAuthScheme"],
  [
    "EXPO_PUBLIC_SPOTLIGHT_STAGING_SMOKE_ENABLED",
    "spotlightStagingSmokeEnabled",
  ],
  [
    "EXPO_PUBLIC_SPOTLIGHT_SCANNER_SMOKE_ENABLED",
    "spotlightScannerSmokeEnabled",
  ],
  // Collector-number footer OCR (tiebreak experiment). Dynamic process.env[key]
  // reads are NOT inlined by Metro, so every runtime flag must ride expoConfig
  // extra via this table — omitting this line made the flag silently false in
  // every staging OTA (all scans logged outcome=not_started, 2026-08-31).
  [
    "EXPO_PUBLIC_SPOTLIGHT_RAW_COLLECTOR_NUMBER_OCR_ENABLED",
    "spotlightRawCollectorNumberOcrEnabled",
  ],
  // Scanner shows the matched art version's TCGplayer image. Default on; "0"
  // switches it off.
  [
    "EXPO_PUBLIC_SPOTLIGHT_SHOW_MATCHED_VARIANT_IMAGE",
    "spotlightShowMatchedVariantImage",
  ],
  // Social feed market/news sections (Meta pulse, Hot, Coming up, Set
  // spotlight, Card news). Default on; production sets "0" to hide them.
  ["EXPO_PUBLIC_SPOTLIGHT_FEED_MARKET_BLOCKS", "spotlightFeedMarketBlocks"],
  ["EXPO_PUBLIC_SPOTLIGHT_POSTHOG_API_KEY", "spotlightPosthogApiKey"],
  ["EXPO_PUBLIC_SPOTLIGHT_POSTHOG_HOST", "spotlightPosthogHost"],
  ["EXPO_PUBLIC_SPOTLIGHT_POSTHOG_ENABLED", "spotlightPosthogEnabled"],
  // Guest mode mints its Supabase anonymous user on the first scan, not on app
  // open (each one is a billable MAU). Defaults ON in code — set this to 0 only
  // as an emergency rollback to the eager mint.
  ["EXPO_PUBLIC_SPOTLIGHT_DEFER_GUEST_SESSION", "spotlightDeferGuestSession"],
  // Cloudflare Turnstile site key for Supabase Auth captcha. Only production
  // Supabase enforces captcha; when absent (or the TBD placeholder) the app
  // sends auth requests tokenless, which is correct for staging/dev.
  ["EXPO_PUBLIC_TURNSTILE_SITE_KEY", "turnstileSiteKey"],
  // eBay Partner Network. Absent campaign id = eBay links ship untagged,
  // byte-identical to before — so omitting these is silent, not loud.
  ["EXPO_PUBLIC_EBAY_EPN_CAMPAIGN_ID", "ebayEpnCampaignId"],
  ["EXPO_PUBLIC_EBAY_EPN_ROTATION_ID", "ebayEpnRotationId"],
  // TCGplayer affiliate (Impact) tracking-link base. Absent = untagged links.
  ["EXPO_PUBLIC_TCGPLAYER_AFFILIATE_BASE_URL", "tcgPlayerAffiliateBaseUrl"],
];

const PLACEHOLDER_ENV_VALUES = new Set([
  "https://api.example.com",
  "https://your-project-ref.supabase.co",
  "your-supabase-anon-or-publishable-key",
  "com.yourcompany.spotlight",
  "your-expo-account",
  "00000000-0000-0000-0000-000000000000",
  "TURNSTILE_SITE_KEY_TBD",
]);

function parseDotenvEntries(source) {
  const entries = {};

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const normalizedLine = line.startsWith("export ")
      ? line.slice("export ".length).trim()
      : line;
    const separatorIndex = normalizedLine.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = normalizedLine.slice(0, separatorIndex).trim();
    let value = normalizedLine.slice(separatorIndex + 1).trim();
    if (!key || !value) {
      continue;
    }

    if (value && lenLikeQuoted(value)) {
      value = value.slice(1, -1);
    }

    entries[key] = value;
  }

  return entries;
}

function lenLikeQuoted(value) {
  return (
    value.length >= 2 &&
    value[0] === value[value.length - 1] &&
    ['"', "'"].includes(value[0])
  );
}

function resolveSpotlightEnvFilePath(env = process.env) {
  const explicitEnvFile = trimEnvValue(env.SPOTLIGHT_ENV_FILE);
  if (explicitEnvFile) {
    return path.resolve(__dirname, explicitEnvFile);
  }

  const appEnv = trimEnvValue(env.SPOTLIGHT_APP_ENV);
  if (!appEnv) {
    return "";
  }

  return path.resolve(__dirname, `.env.${appEnv}`);
}

function loadSpotlightEnvFileValues(env = process.env) {
  const envFilePath = resolveSpotlightEnvFilePath(env);
  if (!envFilePath || !fs.existsSync(envFilePath)) {
    return {};
  }

  return parseDotenvEntries(fs.readFileSync(envFilePath, "utf8"));
}

function resolveSpotlightConfigEnv(env = process.env) {
  return {
    ...loadSpotlightEnvFileValues(env),
    ...env,
  };
}

function loadSpotlightReleaseOverridesFromEnv(env = process.env) {
  return {
    androidPackage: trimEnvValue(env.SPOTLIGHT_ANDROID_PACKAGE),
    easProjectId: trimEnvValue(env.SPOTLIGHT_EAS_PROJECT_ID),
    expoOwner: trimEnvValue(env.SPOTLIGHT_EXPO_OWNER),
    iosBundleIdentifier: trimEnvValue(env.SPOTLIGHT_IOS_BUNDLE_IDENTIFIER),
    scheme: trimEnvValue(env.SPOTLIGHT_APP_SCHEME),
    updateChannel:
      trimEnvValue(env.SPOTLIGHT_EAS_UPDATE_CHANNEL) ||
      trimEnvValue(env.SPOTLIGHT_APP_ENV),
  };
}

function normalizeXcconfigValue(value) {
  return value
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .replace(":/$()/", "://");
}

function parseXcconfigEntries(source) {
  const entries = {};

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (!key || !value) {
      continue;
    }

    entries[key] = normalizeXcconfigValue(value);
  }

  return entries;
}

function trimEnvValue(value) {
  if (typeof value !== "string") {
    return "";
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }

  return PLACEHOLDER_ENV_VALUES.has(trimmed) ? "" : trimmed;
}

function loadSpotlightExpoExtraFromEnv(env = process.env) {
  const extra = {};

  for (const [envKey, extraKey] of EXPO_EXTRA_ENV_MAPPINGS) {
    const value = trimEnvValue(env[envKey]);
    if (value) {
      extra[extraKey] = value;
    }
  }

  return extra;
}

function loadSpotlightExpoExtraFromXcconfig(
  overridesPath = LOCAL_OVERRIDES_PATH,
) {
  if (!fs.existsSync(overridesPath)) {
    return {};
  }

  const localOverrides = parseXcconfigEntries(
    fs.readFileSync(overridesPath, "utf8"),
  );
  const extra = {};

  if (localOverrides.SPOTLIGHT_LOCAL_DEVICE_API_BASE_URL) {
    extra.spotlightApiBaseUrl =
      localOverrides.SPOTLIGHT_LOCAL_DEVICE_API_BASE_URL;
  }

  if (localOverrides.SPOTLIGHT_SUPABASE_URL) {
    extra.spotlightSupabaseUrl = localOverrides.SPOTLIGHT_SUPABASE_URL;
  }

  if (localOverrides.SPOTLIGHT_SUPABASE_ANON_KEY) {
    extra.spotlightSupabaseAnonKey = localOverrides.SPOTLIGHT_SUPABASE_ANON_KEY;
  }

  if (localOverrides.SPOTLIGHT_AUTH_REDIRECT_HOST) {
    extra.spotlightAuthRedirectHost =
      localOverrides.SPOTLIGHT_AUTH_REDIRECT_HOST;
  }

  return extra;
}

function loadSpotlightExpoExtra(
  overridesPath = LOCAL_OVERRIDES_PATH,
  env = process.env,
) {
  return {
    ...loadSpotlightExpoExtraFromXcconfig(overridesPath),
    ...loadSpotlightExpoExtraFromEnv(env),
  };
}

// `123-abc.apps.googleusercontent.com` -> `com.googleusercontent.apps.123-abc`
function reverseGoogleClientId(clientId) {
  return clientId.split(".").reverse().join(".");
}

function getPluginIdentifier(pluginEntry) {
  return Array.isArray(pluginEntry) ? pluginEntry[0] : pluginEntry;
}

function withPlugin(existingPlugins, pluginEntry) {
  const nextPlugins = [...existingPlugins];
  const pluginIdentifier = getPluginIdentifier(pluginEntry);
  const existingIndex = nextPlugins.findIndex(
    (entry) => getPluginIdentifier(entry) === pluginIdentifier,
  );

  if (existingIndex >= 0) {
    nextPlugins[existingIndex] = pluginEntry;
    return nextPlugins;
  }

  nextPlugins.push(pluginEntry);
  return nextPlugins;
}

// Per-environment OTA runtimeVersion.
//
// The staging TestFlight binaries already in testers' hands were built with the
// literal app.json runtimeVersion ("0.1.2"), and they MUST keep receiving
// staging OTA updates until the production cutover — so staging, development,
// and any unset environment keep resolving to the app.json value untouched.
// Production's FIRST binary instead starts on a clean runtime that no staging-era
// binary has ever declared, so a production OTA can never land on a staging-era
// binary (and a staging OTA can never land on a production one), even if a
// channel is ever misconfigured.
//
// It TRACKS the App Store version deliberately. This was '0.2.0' — picked only
// to be obviously distinct from the 0.1.x staging lineage — which left two
// unrelated version numbers to hold in your head for the same binary. Apple
// rejected build 9 because `version` 0.1.3 was already a closed train there, and
// the bump to 1.2.0 made the mismatch pointless as well as confusing. Changing
// it costs nothing while no production binary exists; once one ships, moving
// this again strands its OTAs.
// 2026-09-24: expo-sqlite (scan tray DB) + the iOS notification extension are
// native changes, so both runtimes moved on: 0.1.2 -> 0.1.3 (app.json, staging)
// and 1.2.0 -> 1.3.0 (production). OTAs from here on reach only binaries built
// with them; older binaries keep their last compatible update.
// 2026-10-06: expo-store-review (review prompt) moved staging 0.1.3 -> 0.1.4.
// Production 1.3.0 -> 1.3.1 with the same change (store version 1.3.1).
// 2026-10-08: react-native-maps (Events map) moved staging 0.1.4 -> 0.1.5.
// 2026-10-19: production 1.3.1 -> 1.3.2 picks up react-native-maps (store version 1.3.2).
// 2026-11-21: @react-native-google-signin (native Google sign-in) moved staging 0.1.5 -> 0.1.6.
// 2026-11-29: react-native-purchases (RevenueCat, Ekalight Pro) moved staging 0.1.6 -> 0.1.7.
// 2026-11-30: production 1.3.3 -> 1.3.5 (store version 1.3.5) picks up react-native-purchases + native Google sign-in.
// 2026-12-08: production 1.3.5 -> 1.5.0 (store version 1.5.0; iOS already shipped 1.4.0): Dec 1-8 work.
// 2026-12-22: production 1.5.0 -> 1.5.1 (store version 1.5.1): Dec 9-22 work, no native change.
// 2026-12-26: react-native-purchases-ui (RevenueCat dashboard paywall) moved staging 0.1.7 -> 0.1.8.
// 2026-12-26: production 1.5.1 -> 1.6.0 (store version 1.6.0): react-native-purchases-ui + Ekalight Pro launch.
// 2026-12-30: spotlight-age-signals (App Store / Play age range) moved staging 0.1.8 -> 0.1.9,
// then 0.1.10 (the beta can ask everyone).
// 2026-12-31: change notice for paid Pro + androidx.sqlite 2.6.2 moved staging 0.1.10 -> 0.1.11.
// 2026-12-30: production 1.6.0 -> 1.6.1 (store version 1.6.1) ships spotlight-age-signals.
const SPOTLIGHT_RUNTIME_VERSION_BY_ENV = {
  production: "1.6.1",
};

function resolveSpotlightRuntimeVersionForEnv(
  resolvedAppEnv,
  baseConfig = baseExpoConfig,
) {
  const baseRuntimeVersion =
    typeof baseConfig.runtimeVersion === "string" &&
    baseConfig.runtimeVersion.trim().length > 0
      ? baseConfig.runtimeVersion.trim()
      : baseConfig.version;
  const key = trimEnvValue(resolvedAppEnv);
  return SPOTLIGHT_RUNTIME_VERSION_BY_ENV[key] ?? baseRuntimeVersion;
}

const SPOTLIGHT_DISPLAY_NAME_SUFFIX_BY_ENV = {
  production: "",
  staging: " β", // "Ekalight β"
  development: " Dev", // "Ekalight Dev"
};

function resolveSpotlightDisplayNameForEnv(resolvedAppEnv, baseName) {
  const name =
    typeof baseName === "string" && baseName.length > 0 ? baseName : "Ekalight";
  const key = trimEnvValue(resolvedAppEnv);
  const suffix = SPOTLIGHT_DISPLAY_NAME_SUFFIX_BY_ENV[key] ?? "";
  return `${name}${suffix}`;
}

// Host of the public collection page per environment (see the universal-link
// block in buildExpoConfigForEnv). Dev builds talk to staging, so they claim it too.
const SPOTLIGHT_PUBLIC_LINK_HOST_BY_ENV = {
  production: "api.ekalight.com",
  staging: "staging-api.ekalight.com",
  development: "staging-api.ekalight.com",
};

function resolveSpotlightPublicLinkHostForEnv(resolvedAppEnv) {
  const key = trimEnvValue(resolvedAppEnv);
  return (
    SPOTLIGHT_PUBLIC_LINK_HOST_BY_ENV[key] ??
    SPOTLIGHT_PUBLIC_LINK_HOST_BY_ENV.staging
  );
}

function buildExpoConfigForEnv(
  env = process.env,
  overridesPath = LOCAL_OVERRIDES_PATH,
) {
  const resolvedEnv = resolveSpotlightConfigEnv(env);
  const releaseOverrides = loadSpotlightReleaseOverridesFromEnv(resolvedEnv);
  const resolvedAppEnv = trimEnvValue(resolvedEnv.SPOTLIGHT_APP_ENV);
  const resolvedScheme = releaseOverrides.scheme || baseExpoConfig.scheme;
  // SPOTLIGHT_APP_SCHEME may list several (comma-separated); the first stays primary.
  const resolvedSchemes = (
    Array.isArray(resolvedScheme)
      ? resolvedScheme
      : String(resolvedScheme ?? "").split(",")
  )
    .map((value) => String(value).trim())
    .filter(Boolean);
  const resolvedRuntimeVersion =
    resolveSpotlightRuntimeVersionForEnv(resolvedAppEnv);
  const extra = {
    ...(baseExpoConfig.extra ?? {}),
    ...loadSpotlightExpoExtra(overridesPath, resolvedEnv),
  };
  if (resolvedAppEnv) {
    extra.spotlightAppEnv = resolvedAppEnv;
  }
  if (!extra.spotlightAuthScheme && resolvedScheme) {
    extra.spotlightAuthScheme = resolvedScheme;
  }

  if (releaseOverrides.easProjectId) {
    extra.eas = {
      ...(extra.eas ?? {}),
      projectId: releaseOverrides.easProjectId,
    };
  }

  const ios = {
    ...(baseExpoConfig.ios ?? {}),
  };
  if (releaseOverrides.iosBundleIdentifier) {
    ios.bundleIdentifier = releaseOverrides.iosBundleIdentifier;
  }
  /*
    PRODUCTION SHIPS WITHOUT THE APP TRANSPORT SECURITY EXEMPTION.

    `app.json` carries `NSAllowsArbitraryLoads: true` + `NSAllowsLocalNetworking`
    so a dev build can reach Metro and a LAN backend over plain HTTP. Shipping
    that to the App Store says "this app may talk to any server without TLS",
    which is a review question at best and untrue for us at worst: the
    production backend serves TLS 1.3 with a valid chain, so it satisfies ATS
    with no exemption at all (checked 2026-09-11).

    Removing the whole key rather than narrowing it to a domain exception — an
    exception would be dead config the moment the host moves off sslip.io, and
    there is nothing left to except.
  */
  if (trimEnvValue(resolvedAppEnv) === "production") {
    const { NSAppTransportSecurity: _ats, ...productionInfoPlist } =
      ios.infoPlist ?? {};
    ios.infoPlist = productionInfoPlist;
    // Ekalight Pro: RevenueCat stores purchases under the account id. Production only, so
    // staging's native fingerprint (and its OTAs) stay as they are until its next build.
    ios.privacyManifests = {
      ...(ios.privacyManifests ?? {}),
      NSPrivacyCollectedDataTypes: [
        ...(ios.privacyManifests?.NSPrivacyCollectedDataTypes ?? []),
        {
          NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypePurchaseHistory",
          NSPrivacyCollectedDataTypeLinked: true,
          NSPrivacyCollectedDataTypeTracking: false,
          NSPrivacyCollectedDataTypePurposes: [
            "NSPrivacyCollectedDataTypePurposeAppFunctionality",
            "NSPrivacyCollectedDataTypePurposeAnalytics",
          ],
        },
      ],
    };
  }
  // Extra schemes (after the primary) exist so sign-in can return on a link no
  // other installed Ekalight build answers: staging and production both register
  // `spotlight`, and Android handed staging's Google redirect to the prod app.
  // iOS canOpenURL only answers for schemes listed here; the auth service uses
  // it to tell a build that registers the extra scheme from one that doesn't.
  const extraSchemes = resolvedSchemes.slice(1);
  if (extraSchemes.length > 0) {
    ios.infoPlist = {
      ...(ios.infoPlist ?? {}),
      LSApplicationQueriesSchemes: [
        ...new Set([
          ...(ios.infoPlist?.LSApplicationQueriesSchemes ?? []),
          ...extraSchemes,
        ]),
      ],
    };
  }
  // Native Google sign-in. Client ids are per environment (one iOS client per
  // bundle id; the web client is the id-token audience Supabase verifies).
  // The iOS URL scheme (reversed iOS client id) is only registered when the id
  // is set, so builds without it skip the plugin and JS keeps the browser flow.
  // It is also listed in LSApplicationQueriesSchemes: the auth service checks
  // canOpenURL on it so an OTA never drives the native SDK on a binary that
  // lacks the scheme (GoogleSignIn crashes without it).
  const googleIosClientId = trimEnvValue(resolvedEnv.GOOGLE_IOS_CLIENT_ID);
  const googleWebClientId = trimEnvValue(resolvedEnv.GOOGLE_WEB_CLIENT_ID);
  const googleIosUrlScheme = googleIosClientId
    ? reverseGoogleClientId(googleIosClientId)
    : "";
  if (googleWebClientId) {
    extra.googleWebClientId = googleWebClientId;
  }
  if (googleIosClientId) {
    extra.googleIosClientId = googleIosClientId;
    ios.infoPlist = {
      ...(ios.infoPlist ?? {}),
      LSApplicationQueriesSchemes: [
        ...new Set([
          ...(ios.infoPlist?.LSApplicationQueriesSchemes ?? []),
          googleIosUrlScheme,
        ]),
      ],
    };
  }
  // No per-env iOS icon override: every environment uses the Icon Composer bundle
  // declared in app.json (`ios.icon: './assets/ekalight.icon'`). Staging and
  // production used to point at the flat `ekalight-e-icon.png` instead, which
  // meant iOS 26 applied its OWN Liquid Glass treatment to the artwork — the mark
  // came out washed-out gray with a specular glare across it. The .icon bundle is
  // the only way to say "no glass, no specular, no shadow" (see assets/ekalight.icon/
  // icon.json); the artwork is identical either way. The flat PNGs are still
  // generated by tools/generate_app_icons.py for Android and the Expo web/base icon.

  const android = {
    ...(baseExpoConfig.android ?? {}),
  };
  if (releaseOverrides.androidPackage) {
    android.package = releaseOverrides.androidPackage;
  }

  // Universal links / Android app links for the public collection page
  // (`https://<api host>/u/<handle>`, served by backend public_collection_page.py
  // together with its apple-app-site-association / assetlinks.json). A NATIVE
  // config change: only builds made after this line open those links in-app;
  // older builds (and people without the app) get the web page. Each build
  // claims ONLY its own environment's host, so a staging link never opens the
  // production app or vice versa. Expo Router maps the incoming /u/<handle>
  // path straight onto app/(stack)/u/[handle].tsx.
  // OFF until the next native build: turning it on changes the native
  // fingerprint, which blocks OTAs to the current runtime. Set
  // SPOTLIGHT_UNIVERSAL_LINKS=1 for the build that should ship it (then keep it on).
  if (trimEnvValue(env.SPOTLIGHT_UNIVERSAL_LINKS) === "1") {
    const publicLinkHost = resolveSpotlightPublicLinkHostForEnv(resolvedAppEnv);
    ios.associatedDomains = [
      ...new Set([
        ...(ios.associatedDomains ?? []),
        `applinks:${publicLinkHost}`,
      ]),
    ];
    android.intentFilters = [
      ...(android.intentFilters ?? []).filter(
        (filter) =>
          !(filter?.data ?? []).some((entry) => entry?.pathPrefix === "/u/"),
      ),
      {
        action: "VIEW",
        autoVerify: true,
        category: ["BROWSABLE", "DEFAULT"],
        data: [{ scheme: "https", host: publicLinkHost, pathPrefix: "/u/" }],
      },
    ];
  }

  const updates = {
    ...(baseExpoConfig.updates ?? {}),
  };
  if (releaseOverrides.updateChannel) {
    updates.requestHeaders = {
      ...(updates.requestHeaders ?? {}),
      "expo-channel-name": releaseOverrides.updateChannel,
    };
  }

  let resolvedPlugins = withPlugin(
    [...(baseExpoConfig.plugins ?? [])],
    "expo-localization",
  );
  resolvedPlugins = withPlugin(resolvedPlugins, [
    "expo-build-properties",
    {
      ios: {
        deploymentTarget: "15.5",
      },
      android: {
        // R8 shrink + obfuscate release builds (Play flagged 1.3.4 for low
        // obfuscation). Libraries ship their own consumer ProGuard rules.
        enableMinifyInReleaseBuilds: true,
        enableShrinkResourcesInReleaseBuilds: true,
        // async-storage 3.x ships its `storage-android` artifact in a bundled
        // local maven repo that Expo prebuild does not auto-register on Android
        // (iOS uses CocoaPods, so it's unaffected). Point Gradle at it via an
        // absolute path computed from the workspace root so it resolves both
        // locally and on EAS.
        extraMavenRepos: [
          `file://${path.resolve(
            __dirname,
            "..",
            "..",
            "node_modules",
            "@react-native-async-storage",
            "async-storage",
            "android",
            "local_repo",
          )}`,
        ],
      },
    },
  ]);

  resolvedPlugins = withPlugin(
    resolvedPlugins,
    "./plugins/with-android-sqlite-16kb",
  );

  // iOS Notification Service Extension (targets/notification-service/): lets a
  // push carry card art (Expo `richContent.image`). Android needs nothing.
  resolvedPlugins = withPlugin(resolvedPlugins, "@bacons/apple-targets");

  // react-native-maps: iOS uses Apple Maps (no key); Android's Google Maps needs
  // GOOGLE_MAPS_ANDROID_API_KEY at build time. The package's own config plugin
  // is auto-applied by prebuild and REMOVES the manifest key when it has no
  // props, so the key must be passed to the plugin, not only via googleMaps.
  const googleMapsAndroidApiKey = trimEnvValue(
    resolvedEnv.GOOGLE_MAPS_ANDROID_API_KEY,
  );
  if (googleMapsAndroidApiKey) {
    android.config = {
      ...(android.config ?? {}),
      googleMaps: { apiKey: googleMapsAndroidApiKey },
    };
  }
  resolvedPlugins = withPlugin(
    resolvedPlugins,
    googleMapsAndroidApiKey
      ? [
          "react-native-maps",
          { androidGoogleMapsApiKey: googleMapsAndroidApiKey },
        ]
      : "react-native-maps",
  );

  if (googleIosUrlScheme) {
    resolvedPlugins = withPlugin(resolvedPlugins, [
      "@react-native-google-signin/google-signin",
      { iosUrlScheme: googleIosUrlScheme },
    ]);
  }

  // Per-environment display name (home-screen / App Store label). Prod keeps the
  // clean brand name; non-prod builds are suffixed so testers can tell which app
  // they have installed when several coexist on one device.
  const resolvedName = resolveSpotlightDisplayNameForEnv(
    resolvedAppEnv,
    baseExpoConfig.name,
  );

  const expoConfig = {
    ...baseExpoConfig,
    name: resolvedName,
    android,
    ios,
    plugins: resolvedPlugins,
    runtimeVersion: resolvedRuntimeVersion,
    scheme:
      resolvedSchemes.length > 1
        ? resolvedSchemes
        : resolvedSchemes[0] || undefined,
    updates,
    extra,
  };

  if (releaseOverrides.expoOwner) {
    expoConfig.owner = releaseOverrides.expoOwner;
  }

  return {
    ...expoConfig,
  };
}

function buildExpoConfig() {
  return buildExpoConfigForEnv(process.env, LOCAL_OVERRIDES_PATH);
}

module.exports = buildExpoConfig;
module.exports.buildExpoConfig = buildExpoConfig;
module.exports.buildExpoConfigForEnv = buildExpoConfigForEnv;
module.exports.parseDotenvEntries = parseDotenvEntries;
module.exports.resolveSpotlightEnvFilePath = resolveSpotlightEnvFilePath;
module.exports.loadSpotlightEnvFileValues = loadSpotlightEnvFileValues;
module.exports.resolveSpotlightConfigEnv = resolveSpotlightConfigEnv;
module.exports.normalizeXcconfigValue = normalizeXcconfigValue;
module.exports.parseXcconfigEntries = parseXcconfigEntries;
module.exports.loadSpotlightExpoExtraFromEnv = loadSpotlightExpoExtraFromEnv;
module.exports.loadSpotlightExpoExtraFromXcconfig =
  loadSpotlightExpoExtraFromXcconfig;
module.exports.loadSpotlightExpoExtra = loadSpotlightExpoExtra;
module.exports.loadSpotlightReleaseOverridesFromEnv =
  loadSpotlightReleaseOverridesFromEnv;
module.exports.getPluginIdentifier = getPluginIdentifier;
module.exports.resolveSpotlightDisplayNameForEnv =
  resolveSpotlightDisplayNameForEnv;
module.exports.resolveSpotlightRuntimeVersionForEnv =
  resolveSpotlightRuntimeVersionForEnv;
module.exports.resolveSpotlightPublicLinkHostForEnv =
  resolveSpotlightPublicLinkHostForEnv;
module.exports.withPlugin = withPlugin;
module.exports.reverseGoogleClientId = reverseGoogleClientId;
