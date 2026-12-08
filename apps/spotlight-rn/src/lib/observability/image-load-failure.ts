import { capturePostHogEvent } from './posthog';

// Once per image per run, so a scrolling list can't flood analytics.
const reported = new Set<string>();

function sourceKind(uri: string): string {
  if (!/^https?:/i.test(uri)) {
    return 'local';
  }
  const host = /^https?:\/\/([^/:?#]+)/i.exec(uri)?.[1]?.toLowerCase() ?? '';
  return ['scrydex', 'tcgplayer', 'ekalight', 'supabase'].find((name) => host.includes(name)) ?? 'other';
}

function failureReason(message: string | undefined): string {
  if (/status ?code|\b[45]\d\d\b/i.test(message ?? '')) {
    return 'http_status';
  }
  if (/timeout|timed out|network|connect|resolve host/i.test(message ?? '')) {
    return 'network';
  }
  if (/ENOENT|no such file/i.test(message ?? '')) {
    return 'missing_file';
  }
  // Glide's own headline when bytes arrived but no decoder accepted them.
  return /failed to load resource|decode/i.test(message ?? '') ? 'unreadable' : 'unknown';
}

/** An image that stayed broken after CachedImage's retry. Never sends the URL. */
export function reportImageLoadFailure(uri: string, message?: string) {
  if (reported.has(uri)) {
    return;
  }
  reported.add(uri);
  capturePostHogEvent('image_load_failed', {
    origin: sourceKind(uri),
    reason: failureReason(message),
  });
}
