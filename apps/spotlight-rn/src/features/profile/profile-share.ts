import { resolveRuntimeValue } from '@/lib/runtime-config';

/**
 * Your profile as something to share — what a "Share profile" control hands to
 * the OS share sheet: a line of text plus the PUBLIC WEB LINK to your
 * collection, `https://<api host>/u/<handle>`.
 *
 * That link is a real page (backend `public_collection_page.py`): anyone can
 * open it in a browser, no app needed, and it previews in iMessage / WhatsApp
 * from its Open Graph tags. For someone who HAS the app it is also a universal
 * link (iOS `associatedDomains`, Android `intentFilters` in app.config.js) that
 * opens the in-app `/u/[handle]` profile instead — on builds made after that
 * config landed. Older builds simply open the web page, which is still right.
 *
 * Only a claimed @handle gets a link: the page is keyed by handle (never by user
 * id, which is not something to put in a public URL). No handle = text only,
 * the same honest fallback this file has always had.
 */

/** Production and staging serve the page on their own API host. */
const PUBLIC_PROFILE_ORIGIN_BY_ENV: Record<string, string> = {
  production: 'https://api.ekalight.com',
  staging: 'https://staging-api.ekalight.com',
};

/** Same rule the database enforces on `user_profiles.handle` (social_25). */
const PUBLIC_HANDLE_PATTERN = /^[a-z0-9][a-z0-9_]{2,19}$/;

/**
 * The https origin public profile pages live on for THIS build.
 *
 * The API base URL already names the right host for staging and production
 * (`https://staging-api.ekalight.com` / `https://api.ekalight.com`), so an https
 * `*.ekalight.com` base is used as-is. Anything else — the legacy sslip.io host,
 * a LAN dev server — falls back by app environment, so a dev build shares a
 * link that works for its recipient rather than a 127.0.0.1 one.
 */
export function resolvePublicProfileOrigin({
  apiBaseUrl = resolveRuntimeValue([], ['spotlightApiBaseUrl']) ||
    (process.env.EXPO_PUBLIC_SPOTLIGHT_API_BASE_URL ?? ''),
  appEnv = resolveRuntimeValue([], ['spotlightAppEnv']),
}: { apiBaseUrl?: string; appEnv?: string } = {}): string {
  const match = /^https:\/\/([a-z0-9.-]+\.)?ekalight\.com(?=\/|$)/i.exec((apiBaseUrl ?? '').trim());
  if (match) {
    return match[0].toLowerCase();
  }
  return PUBLIC_PROFILE_ORIGIN_BY_ENV[(appEnv ?? '').trim()] ?? PUBLIC_PROFILE_ORIGIN_BY_ENV.staging;
}

/**
 * `https://<origin>/u/<handle>`, or null when there is no valid handle.
 */
export function buildPublicProfileUrl(
  handle: string | null | undefined,
  origin: string = resolvePublicProfileOrigin(),
): string | null {
  const normalized = (handle ?? '').trim().replace(/^@+/, '').toLowerCase();
  if (!PUBLIC_HANDLE_PATTERN.test(normalized)) {
    return null;
  }
  return `${origin.replace(/\/+$/, '')}/u/${normalized}`;
}

export type ProfileShareIdentity = {
  displayName?: string | null;
  /** Stored WITHOUT the `@`; a stored value that carries one is tolerated. */
  handle?: string | null;
};

/**
 * `destination` is an internal route key, so it cannot be interpolated into copy
 * directly — `'wishlist'` is the route, "watchlist" is what users call it.
 */
const DESTINATION_LABEL: Record<'collection' | 'wishlist', string> = {
  collection: 'collection',
  wishlist: 'watchlist',
};

/**
 * "Check out <name>'s collection".
 *
 * Was "Check out <name> (@<handle>) on Ekalight" — the app name and the
 * parenthesised handle were noise next to the link that follows, and neither
 * said what the recipient would be opening. The message now names the
 * DESTINATION, because it is always sent alongside a deep link to exactly that.
 *
 * Every part is optional, because a signed-in user is not guaranteed either:
 * handles are claimed separately from sign-up, and the display name falls back
 * to a placeholder before the profile has loaded. Returns null when there is no
 * identity at all — the caller stays silent rather than sharing "Check out 's
 * collection", the same contract `buildWishlistShareMessage` uses for an empty
 * list.
 */
export function buildProfileShareMessage({
  displayName,
  handle,
  destination = 'collection',
}: ProfileShareIdentity & {
  /** Which page the accompanying deep link opens. */
  destination?: 'collection' | 'wishlist';
}): string | null {
  const name = (displayName ?? '').trim();
  // Tolerate a stored leading `@` so the message never reads "@@handle".
  const rawHandle = (handle ?? '').trim().replace(/^@+/, '');
  // Prefer the human name; the handle is the fallback identity, not an addendum.
  const who = name || (rawHandle ? `@${rawHandle}` : '');

  if (!who) {
    return null;
  }
  return `Check out ${who}'s ${DESTINATION_LABEL[destination]}`;
}

export type ProfileShareContent = { message: string; url?: string };

/**
 * What to hand `Share.share`: `{ message, url }` — the shape card detail uses.
 *
 * iOS shows `url` as a rich link preview beside the message. Android has no
 * `url` field (it is silently dropped), so there the link rides at the end of
 * the message instead. Null when there is no identity to name, so the caller
 * stays silent rather than sharing "Check out 's collection".
 */
export function buildProfileShareContent(
  identity: ProfileShareIdentity,
  {
    origin,
    platform = 'ios',
  }: { origin?: string; platform?: 'ios' | 'android' | string } = {},
): ProfileShareContent | null {
  const message = buildProfileShareMessage(identity);
  if (!message) {
    return null;
  }
  const url = buildPublicProfileUrl(identity.handle, origin);
  if (!url) {
    return { message };
  }
  return platform === 'ios' ? { message, url } : { message: `${message}\n${url}` };
}
