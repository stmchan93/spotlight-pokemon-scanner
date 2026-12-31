import type { ReactNode } from 'react';

import { NativeModules } from 'react-native';
import { PostHog, PostHogProvider } from 'posthog-react-native';
import type { CaptureEvent, PostHogEventProperties } from '@posthog/core';

import { PENDING_GUEST_USER_ID, type AppUser } from '@/features/auth/auth-models';
import { resolveRuntimeBoolean, resolveRuntimeValue } from '@/lib/runtime-config';

import {
  getObservabilityAppContext,
  getObservabilityOSName,
  getObservabilityUpdateContext,
  getObservabilityUserTraits,
  getPostHogCustomAppProperties,
} from './context';
import { CATALOG_CARD_ID_EVENTS } from './analytics-events';
import { scrubObservabilityValue } from './privacy';

/**
 * Whether the session-replay NATIVE module is actually in this binary.
 *
 * Replay records frames natively, so `posthog-react-native-session-replay` is
 * a separate package that only exists after a native build — an OTA can never
 * deliver it. Asking for replay without it is not harmless: the package's JS
 * entry does not throw on import, it exports a Proxy that throws a linking
 * error on EVERY property access, so the SDK's optional-require sees a truthy
 * value and drives it. Each call is caught and logged by the SDK, so nothing
 * crashes, but it is pure error noise on every session.
 *
 * Gating on the native module makes the JS-only state a clean no-op and lights
 * replay up by itself on the first native build that includes the pod.
 */
const isSessionReplayLinked = (() => {
  try {
    return Boolean(NativeModules.PosthogReactNativeSessionReplay);
  } catch {
    return false;
  }
})();

const posthogApiKey = resolveRuntimeValue(
  ['EXPO_PUBLIC_SPOTLIGHT_POSTHOG_API_KEY'],
  ['spotlightPosthogApiKey'],
);

const posthogHost = resolveRuntimeValue(
  ['EXPO_PUBLIC_SPOTLIGHT_POSTHOG_HOST'],
  ['spotlightPosthogHost'],
) || 'https://us.i.posthog.com';

const posthogEnabled = resolveRuntimeBoolean(
  ['EXPO_PUBLIC_SPOTLIGHT_POSTHOG_ENABLED'],
  ['spotlightPosthogEnabled'],
  false,
);

const posthogAppContext = getObservabilityAppContext();
const shouldEnablePostHog = process.env.NODE_ENV !== 'test' && posthogEnabled && Boolean(posthogApiKey);

let posthogClient: PostHog | null | undefined;
// Facts about THIS process learned after launch (e.g. how the previous run
// ended). Kept here so a sign-out reset re-registers them with the rest.
let runProperties: PostHogEventProperties = {};

// Registered as super properties, so they ride on EVERY event — autocaptured
// `$exception`s included, which never pass through capturePostHogEvent.
function buildBaseProperties() {
  return {
    // Read lazily (expo-updates / OS name) so importing this module stays free of native loads.
    $os: getObservabilityOSName(),
    app_env: posthogAppContext.appEnv,
    app_version: posthogAppContext.appVersion,
    build_number: posthogAppContext.buildNumber,
    platform: posthogAppContext.platform,
    ...getObservabilityUpdateContext(),
    ...runProperties,
  } satisfies PostHogEventProperties;
}

function scrubPostHogProperties(properties?: PostHogEventProperties) {
  if (!properties) {
    return undefined;
  }

  return scrubObservabilityValue(properties) as PostHogEventProperties;
}

/** Scrub, then restore a catalog `card_id` on the events allowed to carry one. */
function scrubPostHogEventProperties(event: string, properties?: PostHogEventProperties) {
  const scrubbed = scrubPostHogProperties(properties);
  const cardId = properties?.card_id;
  if (scrubbed && CATALOG_CARD_ID_EVENTS.has(event) && typeof cardId === 'string') {
    return { ...scrubbed, card_id: cardId };
  }
  return scrubbed;
}

// The SDK's lifecycle capture is one flag: opting in for "Application Opened"
// also emits these two, which nothing reads and which were 5.6% of ingestion.
// Returning null from before_send drops an event before it is queued.
const DROPPED_EVENTS = new Set(['Application Backgrounded', 'Application Became Active']);

function scrubPostHogEvent(event: CaptureEvent | null) {
  if (!event) {
    return null;
  }

  if (DROPPED_EVENTS.has(event.event)) {
    return null;
  }

  // Event properties are scrubbed (they can carry scan payloads, URLs, card
  // ids…). `$set`/`$set_once` are NOT: they only ever carry the curated person
  // traits from getObservabilityUserTraits (email/name/flags), which exist
  // precisely to make the PostHog Persons UI human-readable — scrubbing them
  // stored literal "[redacted]" as every user's email.
  return {
    ...event,
    properties: scrubPostHogEventProperties(event.event, event.properties),
  };
}

function buildTrackedPostHogProperties(properties?: PostHogEventProperties) {
  return {
    ...buildBaseProperties(),
    ...scrubPostHogProperties(properties),
  };
}

function registerBaseProperties(client: PostHog) {
  void client.register(buildBaseProperties());
}

function createPostHogClient() {
  if (!shouldEnablePostHog || !posthogApiKey) {
    return null;
  }

  const client = new PostHog(posthogApiKey, {
    host: posthogHost,
    persistence: 'file',
    disabled: !shouldEnablePostHog,
    flushAt: 20,
    flushInterval: 30000,
    maxBatchSize: 50,
    maxQueueSize: 500,
    requestTimeout: 10000,
    fetchRetryCount: 2,
    defaultOptIn: true,
    sendFeatureFlagEvent: false,
    preloadFeatureFlags: false,
    disableRemoteConfig: true,
    disableSurveys: true,
    // Application Opened/Installed/Updated/Backgrounded/Became Active — pure
    // JS (AppState-based), OTA-safe. Required for real session/open counts and
    // retention metrics; without it only $screen approximates activity.
    captureAppLifecycleEvents: true,
    // Crash visibility without a separate crash reporter (no Sentry): PostHog's
    // built-in error tracking chains the global JS error handler and the
    // unhandled-rejection tracker, sending `$exception` events to Error Tracking.
    // `console: false` keeps dev console.error noise out of the crash feed; React
    // render errors are reported separately by AppErrorBoundary (which also shows
    // a recovery screen). Native (non-JS) crashes are out of scope.
    errorTracking: {
      autocapture: {
        uncaughtExceptions: true,
        unhandledRejections: true,
        console: false,
      },
    },
    // Session replay: record the FLOW (screens, taps, navigation) to see where
    // users drop off — NOT their content. Privacy-first masking: card scan images
    // and thumbnails are blocked out, and text inputs (email/password) are masked.
    // Only active where PostHog itself is (production). Free under 5k recordings/mo.
    // Gated on the native module — see isSessionReplayLinked.
    enableSessionReplay: isSessionReplayLinked,
    sessionReplayConfig: {
      maskAllImages: true,
      maskAllTextInputs: true,
      captureNetworkTelemetry: false,
    },
    personProfiles: 'identified_only',
    setDefaultPersonProperties: false,
    customAppProperties: getPostHogCustomAppProperties(),
    before_send: scrubPostHogEvent,
  });

  registerBaseProperties(client);
  return client;
}

export function getPostHogClient() {
  if (posthogClient === undefined) {
    posthogClient = createPostHogClient();
  }

  return posthogClient;
}

export function capturePostHogEvent(event: string, properties?: PostHogEventProperties) {
  const client = getPostHogClient();
  if (!client) {
    return;
  }

  client.capture(event, {
    ...buildBaseProperties(),
    ...scrubPostHogEventProperties(event, properties),
  });
}

/** Add process-wide properties to every later event of this run. */
export function registerPostHogRunProperties(properties: PostHogEventProperties) {
  runProperties = { ...runProperties, ...properties };
  const client = getPostHogClient();
  if (!client) {
    return;
  }

  void client.register(properties);
}

/** Set properties on the identified PostHog person (e.g. `is_pro`), for segmenting any dashboard. */
export function setPostHogPersonProperties(properties: Record<string, string | number | boolean | null>) {
  const client = getPostHogClient();
  if (!client) {
    return;
  }

  client.setPersonProperties(properties);
}

/**
 * Report a caught/boundary error to PostHog Error Tracking as a `$exception`
 * (shaped by the SDK's captureException). Used by AppErrorBoundary; global
 * uncaught errors and unhandled rejections are auto-captured via the client's
 * `errorTracking.autocapture` config.
 */
export function capturePostHogException(error: unknown, properties?: PostHogEventProperties) {
  const client = getPostHogClient();
  if (!client) {
    return;
  }

  client.captureException(error, buildTrackedPostHogProperties(properties));
}

export function capturePostHogScreen(name: string, properties?: PostHogEventProperties) {
  const client = getPostHogClient();
  if (!client) {
    return;
  }

  void client.screen(name, buildTrackedPostHogProperties(properties));
}

// Tracks whether this process ever identified a user, so the auth-sync effect
// firing with `null` during cold start (before the Supabase session restores)
// doesn't call reset(). Resetting on every launch minted a fresh anonymous
// distinct_id per app open — real users accumulated dozens of merged anon ids.
let hasIdentifiedUser = false;

export function identifyPostHogUser(user: AppUser | null) {
  const client = getPostHogClient();
  if (!client) {
    return;
  }

  // A pending guest's id is a placeholder shared by every device, so
  // identifying it would collapse all of them into ONE PostHog person and make
  // user counts meaningless. Leave them on their per-device anonymous
  // distinct_id; the real uuid arrives when the guest's first scan mints one.
  // Not a reset either — that would throw the anonymous id away.
  if (user?.id === PENDING_GUEST_USER_ID) {
    return;
  }

  if (!user) {
    if (!hasIdentifiedUser) {
      return;
    }
    hasIdentifiedUser = false;
    client.reset();
    registerBaseProperties(client);
    return;
  }

  hasIdentifiedUser = true;
  client.identify(user.id, {
    ...getObservabilityUserTraits(user),
  });
}

/** Under-13 devices send nothing. The opt-out persists, so it is lifted when the answer changes. */
export function setPostHogCollectionAllowed(allowed: boolean) {
  const client = getPostHogClient();
  if (!client || client.optedOut === !allowed) {
    return;
  }

  void (allowed ? client.optIn() : client.optOut());
}

export function PostHogAppProvider({ children }: { children: ReactNode }) {
  const client = getPostHogClient();

  if (!client) {
    return <>{children}</>;
  }

  return (
    <PostHogProvider autocapture={false} client={client}>
      {children}
    </PostHogProvider>
  );
}
