import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, type AppStateStatus } from 'react-native';

import { getObservabilityAppContext, getObservabilityUpdateContext } from './context';
import { capturePostHogEvent, registerPostHogRunProperties } from './posthog';
import {
  buildPreviousRunUncleanProperties,
  createRunMarkerRecorder,
  isUncleanExit,
  readHermesHeapBytes,
  type PreviousRunReport,
  type RunMarkerAppState,
  type RunMarkerRecorder,
} from './run-marker';

/*
  App wiring for the run marker (see run-marker.ts). Started once from the root
  layout. Events:
    - `app_previous_run_unclean` — the previous run died in the foreground
      (or iOS-inactive). See buildPreviousRunUncleanProperties for properties.
    - every event of this run carries `previous_run_exit`
      (none | background_exit | foreground_died | inactive_died).
*/

let recorder: RunMarkerRecorder | null = null;

function toMarkerState(state: AppStateStatus | null | undefined): RunMarkerAppState {
  if (state === 'background' || state === 'inactive') {
    return state;
  }
  return 'active';
}

export function reportPreviousRun(report: PreviousRunReport, nowMs: number) {
  registerPostHogRunProperties({ previous_run_exit: report.exit });
  if (report.previous && isUncleanExit(report.exit)) {
    capturePostHogEvent(
      'app_previous_run_unclean',
      buildPreviousRunUncleanProperties(report.previous, report.exit, nowMs, {
        otaUpdateId: getObservabilityUpdateContext().ota_update_id,
      }),
    );
  }
}

export function startRunMarkerTracking(): void {
  // Jest renders the root layout in places; keep its storage and AppState clean.
  if (recorder || process.env.NODE_ENV === 'test') {
    return;
  }
  const appContext = getObservabilityAppContext();
  const instance = createRunMarkerRecorder({
    storage: AsyncStorage,
    identity: {
      appVersion: appContext.appVersion,
      buildNumber: appContext.buildNumber,
      otaUpdateId: getObservabilityUpdateContext().ota_update_id,
      platform: appContext.platform,
    },
    readJsHeapBytes: readHermesHeapBytes,
  });
  recorder = instance;

  AppState.addEventListener('change', (next) => {
    void instance.noteAppState(toMarkerState(next));
  });

  void instance
    .start(toMarkerState(AppState.currentState))
    .then((report) => reportPreviousRun(report, Date.now()))
    .catch(() => {
      // Best-effort: diagnostics never break launch.
    });
}

/** The screen the user is on (PostHog screen name). Coalesced write. */
export function noteRunScreen(screen: string): void {
  recorder?.noteScreen(screen);
}

/** A key user action (e.g. `scan_add`), optionally with the tray size at that moment. */
export function noteRunAction(action: string, details?: { trayRowCount?: number | null }): void {
  recorder?.noteAction(action, details);
}

export function noteRunTrayRowCount(count: number): void {
  recorder?.noteTrayRowCount(count);
}
