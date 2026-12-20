import { NavigationContext, NavigationRouteContext } from '@react-navigation/native';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { useReportWhenFocused, useScreenOpened } from '@/lib/observability/use-focused-reports';

function fakeTab(initiallyFocused: boolean) {
  let focused = initiallyFocused;
  let currentKey = initiallyFocused ? 'chat' : 'scan';
  const listeners: Record<string, Set<() => void>> = { blur: new Set(), focus: new Set() };
  const navigation = {
    addListener: (type: string, listener: () => void) => {
      listeners[type].add(listener);
      return () => listeners[type].delete(listener);
    },
    getState: () => ({ index: 0, routes: [{ key: currentKey }] }),
    isFocused: () => focused,
  };
  const set = (nextFocused: boolean, nextKey: string) => {
    focused = nextFocused;
    currentKey = nextKey;
    act(() => listeners[nextFocused ? 'focus' : 'blur'].forEach((listener) => listener()));
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NavigationContext.Provider value={navigation as never}>
      <NavigationRouteContext.Provider value={{ key: 'chat', name: 'chat' } as never}>
        {children}
      </NavigationRouteContext.Provider>
    </NavigationContext.Provider>
  );
  return {
    cover: () => set(false, 'chat'),
    leave: () => set(false, 'scan'),
    visit: () => set(true, 'chat'),
    wrapper,
  };
}

describe('useScreenOpened', () => {
  it('a tab mounted in the background reports only once it is visited', () => {
    const tab = fakeTab(false);
    const onOpen = jest.fn();
    renderHook(() => useScreenOpened(onOpen), { wrapper: tab.wrapper });
    expect(onOpen).not.toHaveBeenCalled();
    tab.visit();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('counts a return from another tab, not from a screen pushed on top', () => {
    const tab = fakeTab(true);
    const onOpen = jest.fn();
    renderHook(() => useScreenOpened(onOpen), { wrapper: tab.wrapper });
    expect(onOpen).toHaveBeenCalledTimes(1);
    tab.cover();
    tab.visit();
    expect(onOpen).toHaveBeenCalledTimes(1);
    tab.leave();
    tab.visit();
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('reports on mount with no navigator', () => {
    const onOpen = jest.fn();
    renderHook(() => useScreenOpened(onOpen));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('useReportWhenFocused', () => {
  it('holds a background limit until the visit, reports once, and re-arms after a reset', () => {
    const tab = fakeTab(false);
    const onReport = jest.fn();
    const { rerender } = renderHook(
      ({ active }: { active: boolean }) => useReportWhenFocused(active, onReport),
      { initialProps: { active: true }, wrapper: tab.wrapper },
    );
    expect(onReport).not.toHaveBeenCalled();
    tab.visit();
    tab.leave();
    tab.visit();
    expect(onReport).toHaveBeenCalledTimes(1);
    rerender({ active: false });
    rerender({ active: true });
    expect(onReport).toHaveBeenCalledTimes(2);
  });
});
