import { supabase } from '@/lib/supabase';
import { fetchEventPosts, type FeedPost } from '@/features/social/social-service';

/**
 * Booth posts (social_27, docs/booth-posts-vendor-spec-2026-10-29.md).
 *
 * Client-direct Supabase, same contract as social-service: never throws, every
 * failure resolves to an empty/neutral value. Every write is an RPC so dedupe
 * lives in Postgres. Claiming a booth, posting to one, and the claimer's stats
 * were removed from the app (owner, 2026-12-01); existing claims are still read
 * so attendees can message or follow a booth's holder.
 */

export type BoothClaim = {
  vendorId: string;
  userId: string;
  handle: string | null;
  claimedAt: string;
};

export type BoothEventKind = 'card_open' | 'instagram_tap' | 'message_start' | 'post_view';

export type BoothPost = FeedPost & { boothVendorId: string };

/**
 * Active claims for these vendors, keyed by vendor id, with the holder's handle.
 * Null when booths aren't available (no client, or social_27 not applied), so
 * the map falls back to the plain vendor card.
 */
export async function fetchBoothClaims(vendorIds: string[]): Promise<Map<string, BoothClaim> | null> {
  const claims = new Map<string, BoothClaim>();
  if (!supabase) {
    return null;
  }
  if (vendorIds.length === 0) {
    return claims;
  }
  try {
    const { data, error } = await supabase
      .from('booth_claims')
      .select('vendor_id, user_id, claimed_at')
      .is('revoked_at', null)
      .in('vendor_id', vendorIds);
    if (error || !data) {
      return null;
    }
    const rows = data as { vendor_id: string; user_id: string; claimed_at: string }[];
    const handles = new Map<string, string | null>();
    const userIds = [...new Set(rows.map((row) => row.user_id))];
    if (userIds.length > 0) {
      const { data: profiles } = await supabase
        .from('public_profiles')
        .select('user_id, handle')
        .in('user_id', userIds);
      for (const profile of (profiles ?? []) as { user_id: string; handle: string | null }[]) {
        handles.set(profile.user_id, profile.handle);
      }
    }
    for (const row of rows) {
      claims.set(row.vendor_id, {
        vendorId: row.vendor_id,
        userId: row.user_id,
        handle: handles.get(row.user_id) ?? null,
        claimedAt: row.claimed_at,
      });
    }
    return claims;
  } catch {
    return null;
  }
}

/** Fire-and-forget; the server dedupes per viewer/booth/kind every 10 minutes. */
export function recordBoothEvent(eventId: string, vendorId: string, kind: BoothEventKind): void {
  if (!supabase) {
    return;
  }
  void Promise.resolve(
    supabase.rpc('record_booth_event', { p_event_id: eventId, p_vendor_id: vendorId, p_kind: kind }),
  ).catch(() => undefined);
}

export function touchEventPresence(eventId: string): void {
  if (!supabase || !eventId) {
    return;
  }
  void Promise.resolve(supabase.rpc('touch_event_presence', { p_event_id: eventId })).catch(() => undefined);
}

/** People on this show's page or map in the last 15 minutes; null when unknown. */
export async function fetchBrowsingNow(eventId: string): Promise<number | null> {
  if (!supabase || !eventId) {
    return null;
  }
  try {
    const { data, error } = await supabase.rpc('event_browsing_now', { p_event_id: eventId });
    return error || typeof data !== 'number' ? null : data;
  } catch {
    return null;
  }
}

/**
 * Booth posts at one show, newest first, each with its vendor id. Attendee
 * posts tagged to the same show (social_28) are filtered out server side so
 * they can't crowd booth posts out of the page.
 */
export async function fetchBoothPosts(eventId: string): Promise<BoothPost[]> {
  if (!supabase || !eventId) {
    return [];
  }
  try {
    const posts = await fetchEventPosts(eventId, 60, { boothOnly: true });
    return posts.flatMap((post) => (post.boothVendorId ? [{ ...post, boothVendorId: post.boothVendorId }] : []));
  } catch {
    return [];
  }
}

/** A `setof text` RPC's rows: bare strings, or `{fn: value}` objects on older PostgREST. */
function vendorIdRows(data: unknown[], fn: string): string[] {
  return data.flatMap((row) => {
    const value = typeof row === 'object' && row != null ? (row as Record<string, unknown>)[fn] : row;
    return typeof value === 'string' && value ? [value] : [];
  });
}

/** Booths with card opens from several people in the last 30 minutes, hottest first; never counts. */
export async function fetchHotBooths(eventId: string): Promise<string[]> {
  if (!supabase || !eventId) {
    return [];
  }
  try {
    const { data, error } = await supabase.rpc('event_hot_booths', { p_event_id: eventId });
    if (error || !Array.isArray(data)) {
      return [];
    }
    return vendorIdRows(data, 'event_hot_booths');
  } catch {
    return [];
  }
}
