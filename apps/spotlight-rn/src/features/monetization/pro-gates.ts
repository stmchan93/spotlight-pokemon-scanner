/**
 * Pure checks behind the Ekalight Pro paywall moments. The server enforces
 * every limit; these only decide when the app shows the paywall.
 */

/** The plan's free price-alert cards, when the server doesn't say. */
export const DEFAULT_FREE_PRICE_ALERT_CARDS = 3;

/** Outlasts a Modal sheet's slide-out, so the paywall opens over the page, not under the sheet. */
export const PAYWALL_AFTER_SHEET_MS = 400;

/** Chat photos: the free photo of the day is used. False when the server didn't say. */
export function isPastFreePhotos(photosToday: number | null | undefined, photosPerDay: number | null | undefined): boolean {
  return photosToday != null && photosPerDay != null && photosToday >= photosPerDay;
}

/** Binder pages: the month's free scans are used. False when the server didn't say. */
export function isPastFreeBinderScans(scansThisMonth: number | null | undefined, scansPerMonth: number | null | undefined): boolean {
  return scansThisMonth != null && scansPerMonth != null && scansThisMonth >= scansPerMonth;
}

/**
 * True when a NEW target (none before, one now) lands past the free alert
 * cards. The server's `alertsLocked` on the row decides when it was sent (it
 * marks every row once the free targeted slots are used); otherwise
 * `otherTargetedCards` (other watches already holding a target) is counted
 * against the limit. Editing or clearing a target never counts.
 */
export function isNewTargetPastFreeAlerts({
  hadTarget,
  hasTarget,
  rowLocked,
  otherTargetedCards,
  freeCards,
}: {
  hadTarget: boolean;
  hasTarget: boolean;
  /** The row's `alertsLocked`; undefined = the server didn't say. */
  rowLocked?: boolean;
  otherTargetedCards: number;
  freeCards: number | null | undefined;
}): boolean {
  if (hadTarget || !hasTarget) {
    return false;
  }
  if (rowLocked != null) {
    return rowLocked;
  }
  return otherTargetedCards >= (freeCards ?? DEFAULT_FREE_PRICE_ALERT_CARDS);
}
