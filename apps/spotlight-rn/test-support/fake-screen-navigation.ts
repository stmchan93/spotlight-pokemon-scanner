type Listener = (event: { data?: { closing?: boolean } }) => void;

/**
 * Just enough of a screen's navigation object (for `NavigationContext`) to fire
 * native-stack's `transitionEnd` by hand.
 */
export function fakeScreenNavigation() {
  const listeners = new Map<string, Set<Listener>>();
  const navigation = {
    addListener: (type: string, listener: Listener) => {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
      return () => {
        set.delete(listener);
      };
    },
    isFocused: () => true,
  };
  const emit = (type: string, data?: { closing?: boolean }) => {
    listeners.get(type)?.forEach((listener) => listener({ data }));
  };
  return { emit, navigation };
}
