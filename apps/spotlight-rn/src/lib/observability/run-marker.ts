/*
  Unclean-exit detection: "did the last run die while the user was looking at it?"

  Native crashes and OS low-memory kills never reach PostHog — the process is
  gone before any JS runs. So each run keeps a small marker in storage saying
  where it is (screen, last action, tray size, JS heap) and whether it is in
  the foreground. The next launch reads the previous marker before replacing it:

    - state `background` → the run ended after leaving the foreground (user
      closed it, or the OS reclaimed it). Normal, especially on Android.
    - state `active`     → it died ON SCREEN: a native crash, an OS kill while
      foregrounded, or a fatal JS error. This is what we want to see.
    - state `inactive`   → iOS only (control centre / app switcher). Usually a
      user force-quit from the app switcher, sometimes a crash.

  This file is pure (storage, clock, timers and heap reader are injected) so
  the logic is unit-testable; `run-marker-runtime.ts` wires it to the app.
*/

export const RUN_MARKER_STORAGE_KEY = '@spotlight/observability/run-marker.v1';
/** Trailing coalesce for screen/action writes: cheap, yet lands well inside the
 * ~4–6s a crash took after "add" in the Android replays. */
export const RUN_MARKER_FLUSH_DELAY_MS = 400;

export type RunMarkerAppState = 'active' | 'inactive' | 'background';

export type RunMarker = {
  v: 1;
  runId: string;
  startedAt: number;
  /** When this marker was last written — the latest moment the run was known alive. */
  updatedAt: number;
  state: RunMarkerAppState;
  lastScreen: string | null;
  lastAction: string | null;
  lastActionAt: number | null;
  trayRowCount: number | null;
  jsHeapBytes: number | null;
  platform: string | null;
  appVersion: string | null;
  buildNumber: string | null;
  otaUpdateId: string | null;
};

/** How the previous run ended, as far as the marker can tell. */
export type PreviousRunExit =
  | 'none' // no marker: first launch, cleared storage, or an unreadable marker
  | 'background_exit'
  | 'foreground_died'
  | 'inactive_died';

export type RunMarkerStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export type RunMarkerIdentity = {
  platform: string | null;
  appVersion: string | null;
  buildNumber: string | null;
  otaUpdateId: string | null;
};

const APP_STATES: readonly RunMarkerAppState[] = ['active', 'inactive', 'background'];

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Defensive: the stored JSON may come from an older/newer build, or be garbage. */
export function parseRunMarker(raw: string | null | undefined): RunMarker | null {
  if (!raw) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const runId = stringOrNull(record.runId);
  const startedAt = finiteOrNull(record.startedAt);
  const state = APP_STATES.find((candidate) => candidate === record.state);
  if (record.v !== 1 || !runId || startedAt == null || !state) {
    return null;
  }
  return {
    v: 1,
    runId,
    startedAt,
    updatedAt: finiteOrNull(record.updatedAt) ?? startedAt,
    state,
    lastScreen: stringOrNull(record.lastScreen),
    lastAction: stringOrNull(record.lastAction),
    lastActionAt: finiteOrNull(record.lastActionAt),
    trayRowCount: finiteOrNull(record.trayRowCount),
    jsHeapBytes: finiteOrNull(record.jsHeapBytes),
    platform: stringOrNull(record.platform),
    appVersion: stringOrNull(record.appVersion),
    buildNumber: stringOrNull(record.buildNumber),
    otaUpdateId: stringOrNull(record.otaUpdateId),
  };
}

export function classifyPreviousRun(previous: RunMarker | null): PreviousRunExit {
  if (!previous) {
    return 'none';
  }
  switch (previous.state) {
    case 'background':
      return 'background_exit';
    case 'inactive':
      return 'inactive_died';
    default:
      return 'foreground_died';
  }
}

export function isUncleanExit(exit: PreviousRunExit): exit is 'foreground_died' | 'inactive_died' {
  return exit === 'foreground_died' || exit === 'inactive_died';
}

function secondsBetween(from: number | null, to: number): number | null {
  if (from == null) {
    return null;
  }
  return Math.max(0, Math.round((to - from) / 100) / 10);
}

/** Properties for `app_previous_run_unclean`. */
export function buildPreviousRunUncleanProperties(
  previous: RunMarker,
  exit: PreviousRunExit,
  nowMs: number,
  current: Pick<RunMarkerIdentity, 'otaUpdateId'>,
) {
  return {
    exit_kind: exit,
    last_screen: previous.lastScreen,
    last_action: previous.lastAction,
    // At least this long after the last action the run was still alive (last write).
    last_action_to_last_write_s: previous.lastActionAt == null
      ? null
      : secondsBetween(previous.lastActionAt, previous.updatedAt),
    // Wall time from the last action to THIS launch — small means the user
    // relaunched right away (a crash they saw), large means they came back later.
    seconds_since_last_action: secondsBetween(previous.lastActionAt, nowMs),
    seconds_since_last_write: secondsBetween(previous.updatedAt, nowMs),
    run_duration_s: secondsBetween(previous.startedAt, previous.updatedAt),
    tray_row_count: previous.trayRowCount,
    js_heap_mb: previous.jsHeapBytes == null ? null : Math.round(previous.jsHeapBytes / 1024 / 102.4) / 10,
    previous_app_version: previous.appVersion,
    previous_build_number: previous.buildNumber,
    previous_ota_update_id: previous.otaUpdateId,
    // The previous run died on a different bundle than the one now running
    // (an OTA landed in between, or an emergency fallback to embedded).
    bundle_changed: previous.otaUpdateId !== current.otaUpdateId,
  };
}

export type PreviousRunReport = {
  exit: PreviousRunExit;
  previous: RunMarker | null;
};

export type RunMarkerRecorderOptions = {
  storage: RunMarkerStorage;
  identity: RunMarkerIdentity;
  now?: () => number;
  createRunId?: () => string;
  readJsHeapBytes?: () => number | null;
  flushDelayMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

export type RunMarkerRecorder = {
  /** Read (and return) the previous run's marker, then claim the slot for this run. */
  start: (initialState: RunMarkerAppState) => Promise<PreviousRunReport>;
  noteScreen: (screen: string) => void;
  noteAction: (action: string, details?: { trayRowCount?: number | null }) => void;
  noteTrayRowCount: (count: number) => void;
  /** Foreground/background transitions write immediately — a kill can follow at once. */
  noteAppState: (state: RunMarkerAppState) => Promise<void>;
  flush: () => Promise<void>;
  getMarker: () => RunMarker | null;
};

function defaultRunId(nowMs: number) {
  return `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createRunMarkerRecorder(options: RunMarkerRecorderOptions): RunMarkerRecorder {
  const now = options.now ?? Date.now;
  const flushDelayMs = options.flushDelayMs ?? RUN_MARKER_FLUSH_DELAY_MS;
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const readJsHeapBytes = options.readJsHeapBytes ?? (() => null);

  let marker: RunMarker | null = null;
  // Notes that arrive before `start` finishes its storage read (the first
  // screen usually does) are held here and folded into the new marker.
  let early: (Pick<RunMarker, 'lastScreen' | 'lastAction' | 'lastActionAt' | 'trayRowCount'> & {
    state: RunMarkerAppState | null;
  }) | null = null;
  let timer: unknown = null;
  // Writes are chained so an older snapshot can never land after a newer one.
  let writeChain: Promise<void> = Promise.resolve();

  const write = (): Promise<void> => {
    if (timer != null) {
      clearTimer(timer);
      timer = null;
    }
    if (!marker) {
      return writeChain;
    }
    marker = { ...marker, updatedAt: now(), jsHeapBytes: safeHeap(readJsHeapBytes) ?? marker.jsHeapBytes };
    const payload = JSON.stringify(marker);
    writeChain = writeChain
      .then(() => options.storage.setItem(RUN_MARKER_STORAGE_KEY, payload))
      .catch(() => {
        // Best-effort: diagnostics never break the app.
      });
    return writeChain;
  };

  const earlyState = (): NonNullable<typeof early> => {
    early ??= { state: null, lastScreen: null, lastAction: null, lastActionAt: null, trayRowCount: null };
    return early;
  };

  // Applies `patch` to the live marker, or to the pre-start buffer.
  const update = (patch: Partial<RunMarker>) => {
    if (marker) {
      marker = { ...marker, ...patch };
      schedule();
    } else {
      const { lastScreen, lastAction, lastActionAt, trayRowCount } = { ...earlyState(), ...patch };
      early = { state: earlyState().state, lastScreen, lastAction, lastActionAt, trayRowCount };
    }
  };

  const schedule = () => {
    if (!marker || timer != null) {
      return;
    }
    timer = setTimer(() => {
      timer = null;
      void write();
    }, flushDelayMs);
  };

  return {
    start: async (initialState) => {
      let previous: RunMarker | null = null;
      try {
        previous = parseRunMarker(await options.storage.getItem(RUN_MARKER_STORAGE_KEY));
      } catch {
        previous = null;
      }
      const startedAt = now();
      marker = {
        v: 1,
        runId: options.createRunId?.() ?? defaultRunId(startedAt),
        startedAt,
        updatedAt: startedAt,
        state: early?.state ?? initialState,
        lastScreen: early?.lastScreen ?? null,
        lastAction: early?.lastAction ?? null,
        lastActionAt: early?.lastActionAt ?? null,
        trayRowCount: early?.trayRowCount ?? null,
        jsHeapBytes: null,
        ...options.identity,
      };
      early = null;
      await write();
      return { exit: classifyPreviousRun(previous), previous };
    },
    noteScreen: (screen) => {
      if ((marker ?? early)?.lastScreen === screen) {
        return;
      }
      update({ lastScreen: screen, lastAction: `screen:${screen}`, lastActionAt: now() });
    },
    noteAction: (action, details) => {
      const patch: Partial<RunMarker> = { lastAction: action, lastActionAt: now() };
      if (details?.trayRowCount != null) {
        patch.trayRowCount = details.trayRowCount;
      }
      update(patch);
    },
    noteTrayRowCount: (count) => {
      if ((marker ?? early)?.trayRowCount === count) {
        return;
      }
      update({ trayRowCount: count });
    },
    noteAppState: (state) => {
      if (!marker) {
        early = { ...earlyState(), state };
        return writeChain;
      }
      if (marker.state === state) {
        return writeChain;
      }
      marker = { ...marker, state };
      return write();
    },
    flush: () => write(),
    getMarker: () => marker,
  };
}

function safeHeap(read: () => number | null): number | null {
  try {
    return finiteOrNull(read());
  } catch {
    return null;
  }
}

type HermesInstrumentedStats = { js_heapSize?: number; js_allocatedBytes?: number };

/** Hermes' live heap size; null off Hermes (jest, remote debugging). */
export function readHermesHeapBytes(): number | null {
  const hermes = (globalThis as { HermesInternal?: { getInstrumentedStats?: () => HermesInstrumentedStats } })
    .HermesInternal;
  const stats = hermes?.getInstrumentedStats?.();
  return finiteOrNull(stats?.js_heapSize ?? stats?.js_allocatedBytes);
}
