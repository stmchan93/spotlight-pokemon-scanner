import {
  buildProfileShareContent,
  buildProfileShareMessage,
  buildPublicProfileUrl,
  resolvePublicProfileOrigin,
} from '@/features/profile/profile-share';

/**
 * The text that accompanies a shared profile.
 *
 * This is now the FALLBACK path. When the sender's id is known the share travels
 * as a reference and the recipient gets a preview card (social_24); this text is
 * what goes out when there is no id to attach — and what still works against a
 * project that has not applied that migration.
 *
 * The copy names the DESTINATION rather than the app: it is always sent beside a
 * link to exactly that page, and "on Ekalight" told the recipient nothing about
 * what they were being invited to open.
 *
 * THE POINT OF THE UNIT IS THE MISSING PARTS. A signed-in user is not guaranteed
 * a handle — handles are claimed separately from sign-up — and the display name
 * falls back to a placeholder before the profile has loaded. Interpolating
 * either straight into a template is how a share reads "@undefined", so every
 * branch is pinned here rather than only the happy one.
 */
describe('buildProfileShareMessage', () => {
  it('names the collection by default, because that is the profile page a bare link opens', () => {
    expect(buildProfileShareMessage({ displayName: 'Ash Ketchum', handle: 'ash' })).toBe(
      "Check out Ash Ketchum's collection",
    );
  });

  it('names the wishlist when that is what was shared', () => {
    expect(
      buildProfileShareMessage({ destination: 'wishlist', displayName: 'Ash Ketchum', handle: 'ash' }),
    ).toBe("Check out Ash Ketchum's watchlist");
  });

  it('prefers the human name over the handle rather than printing both', () => {
    // Was "Ash Ketchum (@ash) on Ekalight". The parenthesised handle was noise
    // next to a link that resolves to the same person.
    expect(buildProfileShareMessage({ displayName: 'Ash Ketchum', handle: 'ash' })).not.toContain(
      '@ash',
    );
  });

  it('drops an empty handle rather than sharing a dangling one', () => {
    // The bug this exists to stop: "Ash Ketchum (@undefined)" / "Ash Ketchum ()".
    for (const handle of [undefined, null, '', '   ']) {
      expect(buildProfileShareMessage({ displayName: 'Ash Ketchum', handle })).toBe(
        "Check out Ash Ketchum's collection",
      );
    }
  });

  it('falls back to the handle when there is no display name', () => {
    expect(buildProfileShareMessage({ displayName: '  ', handle: 'ash' })).toBe(
      "Check out @ash's collection",
    );
  });

  // Handles are stored without the `@`, but a value that arrives carrying one
  // must not produce "@@ash".
  it('tolerates a handle that already carries its @', () => {
    expect(buildProfileShareMessage({ displayName: '', handle: '@ash' })).toBe(
      "Check out @ash's collection",
    );
  });

  // Same contract `buildWishlistShareMessage` uses for an empty list: the caller
  // stays silent rather than sharing "Check out 's collection".
  it('returns null when there is no identity at all', () => {
    expect(buildProfileShareMessage({})).toBeNull();
    expect(buildProfileShareMessage({ displayName: null, handle: null })).toBeNull();
  });
});

describe('public profile link', () => {
  it('uses the API host for staging and production', () => {
    expect(resolvePublicProfileOrigin({ apiBaseUrl: 'https://api.ekalight.com', appEnv: 'production' })).toBe(
      'https://api.ekalight.com',
    );
    expect(
      resolvePublicProfileOrigin({ apiBaseUrl: 'https://staging-api.ekalight.com/', appEnv: 'staging' }),
    ).toBe('https://staging-api.ekalight.com');
  });

  it('falls back by environment when the API base is not an ekalight.com https host', () => {
    expect(
      resolvePublicProfileOrigin({ apiBaseUrl: 'https://looty.34.59.188.129.sslip.io', appEnv: 'production' }),
    ).toBe('https://api.ekalight.com');
    expect(resolvePublicProfileOrigin({ apiBaseUrl: 'http://127.0.0.1:8788', appEnv: 'development' })).toBe(
      'https://staging-api.ekalight.com',
    );
    // Not fooled by a lookalike host.
    expect(
      resolvePublicProfileOrigin({ apiBaseUrl: 'https://ekalight.com.evil.example', appEnv: 'staging' }),
    ).toBe('https://staging-api.ekalight.com');
  });

  it('builds /u/<handle> only for a valid handle', () => {
    const origin = 'https://api.ekalight.com';
    expect(buildPublicProfileUrl('ash', origin)).toBe('https://api.ekalight.com/u/ash');
    expect(buildPublicProfileUrl('@Ash_K', origin)).toBe('https://api.ekalight.com/u/ash_k');
    for (const handle of [undefined, null, '', 'a', 'has space', '../etc']) {
      expect(buildPublicProfileUrl(handle, origin)).toBeNull();
    }
  });

  it('shares { message, url } on iOS and folds the link into the message on Android', () => {
    const origin = 'https://staging-api.ekalight.com';
    const identity = { displayName: 'Ash Ketchum', handle: 'ash' };
    expect(buildProfileShareContent(identity, { origin, platform: 'ios' })).toEqual({
      message: "Check out Ash Ketchum's collection",
      url: 'https://staging-api.ekalight.com/u/ash',
    });
    expect(buildProfileShareContent(identity, { origin, platform: 'android' })).toEqual({
      message: "Check out Ash Ketchum's collection\nhttps://staging-api.ekalight.com/u/ash",
    });
  });

  it('stays text-only without a handle, and silent without an identity', () => {
    expect(buildProfileShareContent({ displayName: 'Ash Ketchum' }, { origin: 'https://api.ekalight.com' })).toEqual({
      message: "Check out Ash Ketchum's collection",
    });
    expect(buildProfileShareContent({})).toBeNull();
  });
});
