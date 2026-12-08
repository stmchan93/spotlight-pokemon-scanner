import { render } from '@testing-library/react-native';

import { useSafeKeepAwake } from '@/lib/use-safe-keep-awake';

const keepAwake = jest.requireMock('expo-keep-awake') as {
  activateKeepAwakeAsync: jest.Mock;
  deactivateKeepAwake: jest.Mock;
};

function Probe({ tag }: { tag: string }) {
  useSafeKeepAwake(tag);
  return null;
}

describe('useSafeKeepAwake', () => {
  const activityGone = () => Promise.reject(new Error(
    'Call to function \'ExpoKeepAwake.deactivate\' has been rejected. → Caused by: The current activity is no longer available',
  ));
  const unhandled = jest.fn();

  beforeEach(() => {
    keepAwake.activateKeepAwakeAsync.mockReset().mockResolvedValue(undefined);
    keepAwake.deactivateKeepAwake.mockReset().mockResolvedValue(undefined);
    unhandled.mockReset();
    process.on('unhandledRejection', unhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', unhandled);
  });

  it('activates on mount and deactivates on unmount with the tag', () => {
    const view = render(<Probe tag="scanner-screen" />);
    expect(keepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith('scanner-screen');
    view.unmount();
    expect(keepAwake.deactivateKeepAwake).toHaveBeenCalledWith('scanner-screen');
  });

  it('swallows "current activity is no longer available" from deactivate and activate', async () => {
    keepAwake.activateKeepAwakeAsync.mockImplementation(activityGone);
    keepAwake.deactivateKeepAwake.mockImplementation(activityGone);
    const view = render(<Probe tag="scanner-screen" />);
    view.unmount();
    // Let the rejections settle; an un-caught one would reach the handler.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setImmediate(resolve));
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('survives a synchronous throw from the native bridge', () => {
    keepAwake.deactivateKeepAwake.mockImplementation(() => {
      throw new Error('bridge');
    });
    const view = render(<Probe tag="t" />);
    expect(() => view.unmount()).not.toThrow();
  });
});
