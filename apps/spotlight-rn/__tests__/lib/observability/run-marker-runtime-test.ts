import { reportPreviousRun } from '@/lib/observability/run-marker-runtime';

jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: jest.fn(),
  registerPostHogRunProperties: jest.fn(),
}));

const { capturePostHogEvent, registerPostHogRunProperties } = jest.requireMock('@/lib/observability/posthog') as {
  capturePostHogEvent: jest.Mock;
  registerPostHogRunProperties: jest.Mock;
};

const previous = {
  v: 1 as const,
  runId: 'r',
  startedAt: 0,
  updatedAt: 10_000,
  state: 'active' as const,
  lastScreen: 'scan',
  lastAction: 'scan_add',
  lastActionAt: 6_000,
  trayRowCount: 167,
  jsHeapBytes: null,
  platform: 'android',
  appVersion: '1.3.3',
  buildNumber: '41',
  otaUpdateId: null,
};

describe('reportPreviousRun', () => {
  beforeEach(() => jest.clearAllMocks());

  it('captures app_previous_run_unclean only for a foreground death, and tags the run either way', () => {
    reportPreviousRun({ exit: 'foreground_died', previous }, 12_000);
    expect(registerPostHogRunProperties).toHaveBeenCalledWith({ previous_run_exit: 'foreground_died' });
    expect(capturePostHogEvent).toHaveBeenCalledWith('app_previous_run_unclean', expect.objectContaining({
      exit_kind: 'foreground_died',
      last_action: 'scan_add',
      seconds_since_last_action: 6,
      tray_row_count: 167,
    }));

    jest.clearAllMocks();
    reportPreviousRun({ exit: 'background_exit', previous: { ...previous, state: 'background' } }, 12_000);
    expect(registerPostHogRunProperties).toHaveBeenCalledWith({ previous_run_exit: 'background_exit' });
    expect(capturePostHogEvent).not.toHaveBeenCalled();

    reportPreviousRun({ exit: 'none', previous: null }, 12_000);
    expect(capturePostHogEvent).not.toHaveBeenCalled();
  });
});
