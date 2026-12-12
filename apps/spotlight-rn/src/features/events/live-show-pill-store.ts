import AsyncStorage from '@react-native-async-storage/async-storage';

/*
  The LIVE show pill's per-day memory: which show-days were collapsed to the
  red chip with ✕ and which were already counted as shown. Device-wide (not per
  account): a show is public. Module-level so every tab collapses at once.
*/
const STORAGE_KEY = '@spotlight/events/live-show-pill';
// A few shows a year; keep the newest entries only.
const MAX_ENTRIES = 30;

export type LiveShowPillState = {
  loaded: boolean;
  dismissed: ReadonlySet<string>;
  shown: ReadonlySet<string>;
};

const EMPTY: LiveShowPillState = { loaded: false, dismissed: new Set(), shown: new Set() };

let state: LiveShowPillState = EMPTY;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: LiveShowPillState) {
  state = next;
  listeners.forEach((listener) => listener());
}

export function subscribeLiveShowPill(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLiveShowPillState(): LiveShowPillState {
  return state;
}

/** One show-day: `<eventId>@<YYYY-MM-DD in the show's timezone>`. */
export function liveShowDayKey(eventId: string, localDate: string): string {
  return `${eventId}@${localDate}`;
}

export function isLiveShowDismissed(current: LiveShowPillState, dayKey: string): boolean {
  return current.dismissed.has(dayKey);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function persist() {
  const payload = {
    dismissed: [...state.dismissed].slice(-MAX_ENTRIES),
    shown: [...state.shown].slice(-MAX_ENTRIES),
  };
  void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload)).catch(() => undefined);
}

/** Reads storage once per app run; a failed read counts as loaded (nothing hidden). */
export function loadLiveShowPillState(): Promise<void> {
  if (state.loaded) {
    return Promise.resolve();
  }
  loading ??= (async () => {
    let dismissed: string[] = [];
    let shown: string[] = [];
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') {
        dismissed = strings((parsed as Record<string, unknown>).dismissed);
        shown = strings((parsed as Record<string, unknown>).shown);
      }
    } catch {
      // Unreadable: start empty.
    }
    // Anything recorded while storage was read survives the merge.
    emit({
      loaded: true,
      dismissed: new Set([...dismissed, ...state.dismissed]),
      shown: new Set([...shown, ...state.shown]),
    });
  })();
  return loading;
}

/** Collapses the pill to the chip for this show-day; the full pill returns on the show's next day. */
export function dismissLiveShowDay(dayKey: string): void {
  if (state.dismissed.has(dayKey)) {
    return;
  }
  emit({ ...state, dismissed: new Set(state.dismissed).add(dayKey) });
  persist();
}

/** Brings the full pill back for this show-day (the red chip was tapped). */
export function undismissLiveShowDay(dayKey: string): void {
  if (!state.dismissed.has(dayKey)) {
    return;
  }
  const dismissed = new Set(state.dismissed);
  dismissed.delete(dayKey);
  emit({ ...state, dismissed });
  persist();
}

/** True the first time a show-day is marked; false after. */
export function markLiveShowDayShown(dayKey: string): boolean {
  if (state.shown.has(dayKey)) {
    return false;
  }
  emit({ ...state, shown: new Set(state.shown).add(dayKey) });
  persist();
  return true;
}

export function resetLiveShowPillForTests(): void {
  state = EMPTY;
  loading = null;
}
