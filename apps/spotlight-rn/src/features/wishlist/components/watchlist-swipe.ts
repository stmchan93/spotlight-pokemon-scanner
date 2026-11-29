// Pure threshold logic + one-open-row coordinator for `WatchlistSwipeRow`.
// The decision helpers are worklets (they run on the UI thread inside the pan
// callbacks) but are plain functions under jest, so tests call them directly.
import { layout } from '@spotlight/design-system';

/** Which edge's action is in play. `remove` = swipe LEFT, `target` = swipe RIGHT. */
export type WatchlistSwipeSide = 'remove' | 'target';

export type WatchlistSwipeRelease =
  | { kind: 'close' }
  | { kind: 'open'; side: WatchlistSwipeSide }
  | { kind: 'commit'; side: WatchlistSwipeSide };

/** Width of the tappable action revealed by a partial swipe. */
export const watchlistSwipeActionWidth = layout.swipeActionWidth;
/** Past this share of the row width a release commits the action (full swipe). */
export const watchlistSwipeCommitFraction = 0.5;
/** Release distance that leaves the action revealed instead of closing. */
export const watchlistSwipeOpenThreshold = watchlistSwipeActionWidth / 2;
/** A fast fling opens the action from a shorter drag (never commits: Remove is destructive). */
export const watchlistSwipeFlingVelocity = 800;
// Used before the row has been measured (first frame / tests without layout).
const fallbackRowWidth = 375;

export function watchlistSwipeSideFor(translationX: number): WatchlistSwipeSide | null {
  'worklet';
  if (translationX < 0) {
    return 'remove';
  }
  if (translationX > 0) {
    return 'target';
  }
  return null;
}

/** Distance from rest at which a release commits. Always beyond the revealed action. */
export function watchlistSwipeCommitDistance(rowWidth: number): number {
  'worklet';
  const width = rowWidth > 0 ? rowWidth : fallbackRowWidth;
  return Math.max(watchlistSwipeActionWidth * 1.75, width * watchlistSwipeCommitFraction);
}

/** The side whose commit is armed at this offset (drives the haptic tick), or null. */
export function watchlistSwipeArmedSide(translationX: number, rowWidth: number): WatchlistSwipeSide | null {
  'worklet';
  if (Math.abs(translationX) < watchlistSwipeCommitDistance(rowWidth)) {
    return null;
  }
  return watchlistSwipeSideFor(translationX);
}

/** Keep the row on screen: it can travel at most one row width either way. */
export function clampWatchlistSwipe(translationX: number, rowWidth: number): number {
  'worklet';
  const width = rowWidth > 0 ? rowWidth : fallbackRowWidth;
  return Math.min(width, Math.max(-width, translationX));
}

/** What a finger lift at `translationX` (moving at `velocityX`) does. */
export function resolveWatchlistSwipeRelease(
  translationX: number,
  velocityX: number,
  rowWidth: number,
): WatchlistSwipeRelease {
  'worklet';
  const side = watchlistSwipeSideFor(translationX);
  if (side == null) {
    return { kind: 'close' };
  }
  if (watchlistSwipeArmedSide(translationX, rowWidth) != null) {
    return { kind: 'commit', side };
  }
  const distance = Math.abs(translationX);
  // Velocity pointing back toward rest closes, however far the row was pulled.
  const towardRest = translationX < 0 ? velocityX > 0 : velocityX < 0;
  if (towardRest && Math.abs(velocityX) >= watchlistSwipeFlingVelocity) {
    return { kind: 'close' };
  }
  const flungOpen = !towardRest && Math.abs(velocityX) >= watchlistSwipeFlingVelocity && distance >= watchlistSwipeOpenThreshold / 2;
  if (distance >= watchlistSwipeOpenThreshold || flungOpen) {
    return { kind: 'open', side };
  }
  return { kind: 'close' };
}

/** How far a committed Remove slides the row out (its full width). */
export function watchlistSwipeRemoveDistance(rowWidth: number): number {
  'worklet';
  return rowWidth > 0 ? rowWidth : fallbackRowWidth;
}

/** Resting offset for an open action. */
export function watchlistSwipeOpenOffset(side: WatchlistSwipeSide): number {
  'worklet';
  return side === 'remove' ? -watchlistSwipeActionWidth : watchlistSwipeActionWidth;
}

// One open row at a time, plus "a touch started on a row" for the screen's
// pager stand-down. Module-level: only one Watchlist list is ever on screen.
type OpenRow = { id: string; close: () => void };
let openRow: OpenRow | null = null;
let touchedRowId: string | null = null;

export const watchlistSwipeCoordinator = {
  /** A row revealed its action: close whichever other row was open. */
  didOpen(id: string, close: () => void) {
    if (openRow && openRow.id !== id) {
      openRow.close();
    }
    openRow = { id, close };
  },
  didClose(id: string) {
    if (openRow?.id === id) {
      openRow = null;
    }
  },
  /** A touch landed on row `id`: any OTHER open row closes (Robinhood-style). */
  touchBegan(id: string) {
    touchedRowId = id;
    if (openRow && openRow.id !== id) {
      const previous = openRow;
      openRow = null;
      previous.close();
    }
  },
  touchEnded(id: string) {
    if (touchedRowId === id) {
      touchedRowId = null;
    }
  },
  closeAll() {
    const previous = openRow;
    openRow = null;
    previous?.close();
  },
  /**
   * True while a finger is down on a swipe row. Pass to the CollapsibleTabPager
   * as `shouldStandDown` so a horizontal drag that starts on a row is the row's.
   */
  isRowTouchActive() {
    return touchedRowId != null;
  },
  openRowId() {
    return openRow?.id ?? null;
  },
  /** Test-only reset. */
  reset() {
    openRow = null;
    touchedRowId = null;
  },
};
