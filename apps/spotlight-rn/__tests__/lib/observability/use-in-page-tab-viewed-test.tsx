import { NavigationContext } from '@react-navigation/native';
import { act, render } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { useInPageTabViewed } from '@/lib/observability/use-in-page-tab-viewed';

const mockCapturePostHogEvent = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: (...args: unknown[]) => mockCapturePostHogEvent(...args),
}));

function Probe({ tab }: { tab: string }) {
  useInPageTabViewed('profile_tab_viewed', tab);
  return null;
}

function fakeNavigation(initiallyFocused: boolean) {
  let focused = initiallyFocused;
  const listeners: Record<string, Set<() => void>> = { focus: new Set(), blur: new Set() };
  return {
    navigation: {
      isFocused: () => focused,
      addListener: (type: 'focus' | 'blur', listener: () => void) => {
        listeners[type].add(listener);
        return () => listeners[type].delete(listener);
      },
    },
    setFocused(next: boolean) {
      focused = next;
      listeners[next ? 'focus' : 'blur'].forEach((listener) => listener());
    },
  };
}

describe('useInPageTabViewed', () => {
  beforeEach(() => {
    mockCapturePostHogEvent.mockClear();
  });

  it('reports the first tab and each change, never the same tab twice', () => {
    const view = render(<Probe tab="collection" />);
    expect(mockCapturePostHogEvent).toHaveBeenCalledWith('profile_tab_viewed', { tab: 'collection' });

    view.rerender(<Probe tab="collection" />);
    expect(mockCapturePostHogEvent).toHaveBeenCalledTimes(1);

    view.rerender(<Probe tab="masterset" />);
    expect(mockCapturePostHogEvent).toHaveBeenNthCalledWith(2, 'profile_tab_viewed', { tab: 'masterset' });
    expect(mockCapturePostHogEvent).toHaveBeenCalledTimes(2);
  });

  it('waits for focus, so a pre-mounted pager neighbour does not report', () => {
    const fake = fakeNavigation(false);
    const wrap = (node: ReactNode) => (
      <NavigationContext.Provider value={fake.navigation as never}>{node}</NavigationContext.Provider>
    );
    const view = render(wrap(<Probe tab="collection" />));
    expect(mockCapturePostHogEvent).not.toHaveBeenCalled();

    act(() => fake.setFocused(true));
    expect(mockCapturePostHogEvent).toHaveBeenCalledWith('profile_tab_viewed', { tab: 'collection' });

    // Leaving and returning on the same tab is not a new tab view.
    act(() => fake.setFocused(false));
    act(() => fake.setFocused(true));
    expect(mockCapturePostHogEvent).toHaveBeenCalledTimes(1);

    view.rerender(wrap(<Probe tab="events" />));
    expect(mockCapturePostHogEvent).toHaveBeenNthCalledWith(2, 'profile_tab_viewed', { tab: 'events' });
  });
});
