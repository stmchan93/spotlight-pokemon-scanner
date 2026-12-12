import {
  RUN_MARKER_STORAGE_KEY,
  buildPreviousRunUncleanProperties,
  classifyPreviousRun,
  createRunMarkerRecorder,
  parseRunMarker,
  type RunMarker,
} from '@/lib/observability/run-marker';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: jest.fn(async (key: string) => data.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
  };
}

const identity = { appVersion: '1.3.3', buildNumber: '41', otaUpdateId: 'upd-new', platform: 'android' };

function marker(overrides: Partial<RunMarker> = {}): RunMarker {
  return {
    v: 1,
    runId: 'run-1',
    startedAt: 1_000_000,
    updatedAt: 1_060_000,
    state: 'active',
    lastScreen: 'scan',
    lastAction: 'scan_add',
    lastActionAt: 1_055_000,
    trayRowCount: 167,
    jsHeapBytes: 150 * 1024 * 1024,
    platform: 'android',
    appVersion: '1.3.3',
    buildNumber: '41',
    otaUpdateId: 'upd-old',
    ...overrides,
  };
}

function manualTimers() {
  const pending: (() => void)[] = [];
  return {
    setTimer: (callback: () => void) => {
      pending.push(callback);
      return pending.length;
    },
    clearTimer: () => {
      pending.length = 0;
    },
    runAll: () => {
      pending.splice(0).forEach((callback) => callback());
    },
    pending,
  };
}

describe('run marker', () => {
  it('classifies how the previous run ended', () => {
    expect(classifyPreviousRun(null)).toBe('none');
    expect(classifyPreviousRun(marker({ state: 'background' }))).toBe('background_exit');
    expect(classifyPreviousRun(marker({ state: 'active' }))).toBe('foreground_died');
    expect(classifyPreviousRun(marker({ state: 'inactive' }))).toBe('inactive_died');
  });

  it('parses defensively', () => {
    expect(parseRunMarker(null)).toBeNull();
    expect(parseRunMarker('not json')).toBeNull();
    expect(parseRunMarker(JSON.stringify({ v: 2, runId: 'x', startedAt: 1, state: 'active' }))).toBeNull();
    expect(parseRunMarker(JSON.stringify({ v: 1, runId: 'x', startedAt: 1, state: 'weird' }))).toBeNull();
    expect(parseRunMarker(JSON.stringify(marker()))).toEqual(marker());
    expect(parseRunMarker(JSON.stringify({ v: 1, runId: 'x', startedAt: 5, state: 'background' }))).toEqual(
      expect.objectContaining({ updatedAt: 5, lastScreen: null, trayRowCount: null }),
    );
  });

  it('builds the unclean-exit event from the previous marker', () => {
    expect(buildPreviousRunUncleanProperties(marker(), 'foreground_died', 1_065_000, identity)).toEqual({
      exit_kind: 'foreground_died',
      last_screen: 'scan',
      last_action: 'scan_add',
      last_action_to_last_write_s: 5,
      seconds_since_last_action: 10,
      seconds_since_last_write: 5,
      run_duration_s: 60,
      tray_row_count: 167,
      js_heap_mb: 150,
      previous_app_version: '1.3.3',
      previous_build_number: '41',
      previous_ota_update_id: 'upd-old',
      bundle_changed: true,
    });
  });

  it('reports a foreground death, then claims the slot for this run', async () => {
    const storage = memoryStorage({ [RUN_MARKER_STORAGE_KEY]: JSON.stringify(marker()) });
    const recorder = createRunMarkerRecorder({
      storage,
      identity,
      now: () => 2_000_000,
      createRunId: () => 'run-2',
      readJsHeapBytes: () => 42,
    });

    const report = await recorder.start('active');

    expect(report.exit).toBe('foreground_died');
    expect(report.previous?.runId).toBe('run-1');
    expect(JSON.parse(storage.data.get(RUN_MARKER_STORAGE_KEY)!)).toEqual(expect.objectContaining({
      runId: 'run-2',
      state: 'active',
      jsHeapBytes: 42,
      otaUpdateId: 'upd-new',
    }));
  });

  it('a backgrounded run is a clean exit and is written immediately', async () => {
    const storage = memoryStorage();
    const timers = manualTimers();
    let clock = 0;
    const recorder = createRunMarkerRecorder({ storage, identity, now: () => clock, ...timers });
    expect((await recorder.start('active')).exit).toBe('none');

    clock = 1000;
    await recorder.noteAppState('background');
    expect(parseRunMarker(storage.data.get(RUN_MARKER_STORAGE_KEY))?.state).toBe('background');

    // Second launch: the previous run ended after leaving the foreground.
    const next = createRunMarkerRecorder({ storage, identity, now: () => 5000 });
    expect((await next.start('active')).exit).toBe('background_exit');
  });

  it('returning to the foreground re-arms the foreground-death check', async () => {
    const storage = memoryStorage();
    const recorder = createRunMarkerRecorder({ storage, identity, now: () => 1 });
    await recorder.start('active');
    await recorder.noteAppState('background');
    await recorder.noteAppState('active');
    expect(classifyPreviousRun(parseRunMarker(storage.data.get(RUN_MARKER_STORAGE_KEY)))).toBe('foreground_died');
  });

  it('coalesces screen/action notes into one trailing write', async () => {
    const storage = memoryStorage();
    const timers = manualTimers();
    let clock = 100;
    const recorder = createRunMarkerRecorder({ storage, identity, now: () => clock, ...timers });
    await recorder.start('active');
    storage.setItem.mockClear();

    clock = 200;
    recorder.noteScreen('scan');
    recorder.noteScreen('scan');
    clock = 300;
    recorder.noteAction('scan_add', { trayRowCount: 12 });
    expect(timers.pending).toHaveLength(1);
    expect(storage.setItem).not.toHaveBeenCalled();

    timers.runAll();
    await recorder.flush();
    const stored = parseRunMarker(storage.data.get(RUN_MARKER_STORAGE_KEY));
    expect(stored).toEqual(expect.objectContaining({
      lastScreen: 'scan',
      lastAction: 'scan_add',
      lastActionAt: 300,
      trayRowCount: 12,
    }));
  });

  it('keeps notes that arrive before the storage read finished', async () => {
    let release: (value: string | null) => void = () => {};
    const storage = {
      getItem: jest.fn(() => new Promise<string | null>((resolve) => { release = resolve; })),
      setItem: jest.fn(async () => {}),
    };
    const recorder = createRunMarkerRecorder({ storage, identity, now: () => 7 });
    const started = recorder.start('active');
    recorder.noteScreen('my_profile');
    recorder.noteTrayRowCount(3);
    void recorder.noteAppState('background');
    release(null);
    await started;
    expect(recorder.getMarker()).toEqual(expect.objectContaining({
      lastScreen: 'my_profile',
      trayRowCount: 3,
      state: 'background',
    }));
  });

  it('never throws when storage fails', async () => {
    const storage = {
      getItem: jest.fn(async () => {
        throw new Error('disk');
      }),
      setItem: jest.fn(async () => {
        throw new Error('disk');
      }),
    };
    const recorder = createRunMarkerRecorder({ storage, identity, readJsHeapBytes: () => { throw new Error('x'); } });
    await expect(recorder.start('active')).resolves.toEqual({ exit: 'none', previous: null });
    await expect(recorder.noteAppState('background')).resolves.toBeUndefined();
  });
});
