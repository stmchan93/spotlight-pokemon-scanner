import {
  FEED_MARKET_FALLBACK_URL,
  isFeedMarketRoutePath,
} from '@/features/meta-feed/feed-market-routes';
import { WATCHLIST_HREF } from '@/lib/watchlist-tab';
import { resolveFeedMarketBlocksEnabled } from '@/lib/runtime-config';

/**
 * Parsing for the `data` payload the backend attaches to a push.
 *
 * Pure and defensive on purpose: this is the one place where a REMOTE string
 * turns into navigation. Everything is validated here so the tap handler never
 * has to think about it.
 */

/**
 * Where an untargeted/unroutable deal push lands: the WATCHLIST tab (`/wishlist`).
 */
export const DEAL_NOTIFICATION_FALLBACK_URL: string = WATCHLIST_HREF;

export type NotificationRoute = {
  /** An in-app absolute path, always safe to hand to the router. */
  url: string;
  /** The deal-alert id to stamp as tapped, when the push carried one. */
  alertId: string | null;
  cardId: string | null;
};

function readString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * An in-app path, or null.
 *
 * The push payload is attacker-shaped input in the general case, so the only
 * accepted form is a single-slash absolute path: no scheme (`https:`,
 * `javascript:`), no protocol-relative `//host` — both of which `router.push`
 * would happily treat as somewhere else entirely.
 */
export function normalizeNotificationUrl(value: unknown): string | null {
  const raw = readString(value);
  if (!raw) {
    return null;
  }
  if (!raw.startsWith('/') || raw.startsWith('//')) {
    return null;
  }
  return raw;
}

/**
 * Turn a notification's `data` bag into something routable.
 *
 * Returns a route even when the payload is junk — a tap must always go
 * SOMEWHERE, and the Watchlist is where a deal lives. Returns null only when
 * there is no data object at all (i.e. nothing was tapped).
 */
export function parseNotificationRoute(data: unknown): NotificationRoute | null {
  if (typeof data !== 'object' || data === null) {
    return null;
  }
  const record = data as Record<string, unknown>;
  const cardId = readString(record.cardId);
  // A MARKET target crossing lives in its own table, not deal_alerts: never
  // stamp anything it carries as a deal tap.
  const isMarketTarget = readString(record.type) === 'target_hit' && readString(record.source) === 'market';
  return {
    alertId: isMarketTarget ? null : readString(record.alertId),
    cardId,
    url: withoutHiddenMarketPage(
      normalizeNotificationUrl(record.url) ?? DEAL_NOTIFICATION_FALLBACK_URL,
      cardId,
    ),
  };
}

/**
 * With the feed's market pages switched off, a push aimed at one (none are sent
 * today; alerts link to cards, Collection or Wishlist) opens its card instead,
 * or the feed when it names no card.
 */
function withoutHiddenMarketPage(url: string, cardId: string | null): string {
  if (resolveFeedMarketBlocksEnabled() || !isFeedMarketRoutePath(url)) {
    return url;
  }
  return cardId ? `/cards/${encodeURIComponent(cardId)}` : FEED_MARKET_FALLBACK_URL;
}

export type PushOpenedKind =
  | 'price_move'
  | 'weekly_summary'
  | 'deal'
  | 'target_hit'
  | 'show_doors_open'
  | 'trial_ending'
  | 'other';

const PUSH_KIND_BY_DATA_TYPE: Record<string, PushOpenedKind> = {
  deal_alert: 'deal',
  target_hit: 'target_hit',
  price_move: 'price_move',
  weekly_summary: 'weekly_summary',
  // backend/show_doors_push.py; its url is the show page, /events/<id>.
  show_doors_open: 'show_doors_open',
  trial_ending: 'trial_ending',
};

/**
 * Non-identifying analytics props for a tapped push, from the `data` bag the
 * backend sends (`type` in backend/market_alerts.py + expo_push.py). `bundled`
 * is only knowable for price moves, which list every card in `cardIds`.
 */
export function pushOpenedAnalyticsProps(data: unknown): { kind: PushOpenedKind; bundled?: boolean } {
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const type = readString(record.type);
  const kind = (type && PUSH_KIND_BY_DATA_TYPE[type]) || 'other';
  if (Array.isArray(record.cardIds)) {
    return { kind, bundled: record.cardIds.length > 1 };
  }
  return { kind };
}
