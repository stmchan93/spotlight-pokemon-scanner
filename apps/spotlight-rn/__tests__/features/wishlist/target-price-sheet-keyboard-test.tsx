import { act, render, screen } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';
import { Dimensions, Keyboard, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { CardFavoriteEntry } from '@spotlight/api-client';
import { SpotlightThemeProvider } from '@spotlight/design-system';

import {
  TargetPriceSheet,
  targetSheetBottomPadding,
} from '@/features/wishlist/components/target-price-sheet';

/*
  The target-price sheet sat in a KeyboardAvoidingView that, on iOS, added the
  keyboard height ON TOP OF the safe-area padding (dead space under "Clear
  target", sheet shoved toward the status bar) and on Android did nothing, so
  the keyboard covered TARGET. The keyboard now REPLACES the resting padding.
*/

const SAFE_BOTTOM = 34;
const SAFE_TOP = 47;
const KEYBOARD = 300;
const RESTING = Math.max(SAFE_BOTTOM, 16) + 8;

const safeAreaMetrics = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { bottom: SAFE_BOTTOM, left: 0, right: 0, top: SAFE_TOP },
};

function Wrapper({ children }: PropsWithChildren) {
  return (
    <SafeAreaProvider initialMetrics={safeAreaMetrics}>
      <SpotlightThemeProvider>{children}</SpotlightThemeProvider>
    </SafeAreaProvider>
  );
}

const entry = {
  cardId: 'card-1',
  currencyCode: 'USD',
  marketPrice: 12.5,
  name: 'Pikachu',
  target: null,
  targetPriceCents: null,
} as unknown as CardFavoriteEntry;

describe('targetSheetBottomPadding', () => {
  it('rests on the safe-area padding with the keyboard down', () => {
    expect(targetSheetBottomPadding(0, SAFE_BOTTOM, 'ios')).toBe(RESTING);
    expect(targetSheetBottomPadding(0, SAFE_BOTTOM, 'android')).toBe(RESTING);
    expect(targetSheetBottomPadding(0, 0, 'ios')).toBe(16 + 8);
  });

  it('iOS: the keyboard replaces the inset (its frame already covers the home indicator)', () => {
    expect(targetSheetBottomPadding(KEYBOARD, SAFE_BOTTOM, 'ios')).toBe(KEYBOARD + 12);
  });

  it('Android: keyboard plus the nav bar the reported height excludes, not the resting padding', () => {
    expect(targetSheetBottomPadding(KEYBOARD, 48, 'android')).toBe(KEYBOARD + 48 + 12);
    expect(targetSheetBottomPadding(KEYBOARD, 48, 'android')).not.toBe(
      KEYBOARD + Math.max(48, 16) + 8 + 48,
    );
  });
});

describe('TargetPriceSheet — keyboard', () => {
  const keyboardHandlers = new Map<string, (event: unknown) => void>();

  beforeEach(() => {
    // The sheet's spring-in runs on timers; fake them so it doesn't update
    // outside act().
    jest.useFakeTimers();
    keyboardHandlers.clear();
    jest
      .spyOn(Keyboard, 'addListener')
      .mockImplementation((event: string, handler: (payload: never) => void) => {
        keyboardHandlers.set(event, handler as (payload: unknown) => void);
        return { remove: () => keyboardHandlers.delete(event) } as never;
      });
  });

  afterEach(() => {
    screen.unmount();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function renderSheet() {
    render(
      <TargetPriceSheet entry={entry} onClose={jest.fn()} onSubmit={jest.fn()} />,
      { wrapper: Wrapper },
    );
  }

  function sheetStyle() {
    return StyleSheet.flatten(screen.getByTestId('wishlist-target-sheet').props.style);
  }

  async function fire(match: string, payload: unknown) {
    const found = Array.from(keyboardHandlers.entries()).find(([event]) =>
      event.toLowerCase().includes(match),
    );
    expect(found).toBeDefined();
    await act(async () => {
      found?.[1](payload);
    });
  }

  it('caps the sheet below the status bar', () => {
    renderSheet();
    const { maxHeight } = sheetStyle();
    expect(typeof maxHeight).toBe('number');
    expect(maxHeight).toBe(Dimensions.get('window').height - SAFE_TOP - 8);
  });

  it('keeps the Save target button outside the scrolling body', () => {
    renderSheet();
    expect(screen.getByTestId('wishlist-target-body')).not.toContainElement(
      screen.getByTestId('wishlist-target-save'),
    );
  });

  describe('on iOS', () => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'ios');
    });

    it('listens on keyboardWillChangeFrame / keyboardWillHide', () => {
      renderSheet();
      expect(keyboardHandlers.has('keyboardWillChangeFrame')).toBe(true);
      expect(keyboardHandlers.has('keyboardWillHide')).toBe(true);
    });

    it('replaces the safe-area padding with the keyboard, then resets on hide', async () => {
      renderSheet();
      expect(sheetStyle().paddingBottom).toBe(RESTING);

      await fire('changeframe', { endCoordinates: { height: KEYBOARD } });
      expect(sheetStyle().paddingBottom).toBe(KEYBOARD + 12);

      await fire('hide', { endCoordinates: { height: 0 } });
      expect(sheetStyle().paddingBottom).toBe(RESTING);
    });
  });

  describe('on Android', () => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'android');
    });

    it('listens on keyboardDidShow / keyboardDidHide', () => {
      renderSheet();
      expect(keyboardHandlers.has('keyboardDidShow')).toBe(true);
      expect(keyboardHandlers.has('keyboardDidHide')).toBe(true);
    });

    it('lifts above the keyboard (plus nav bar) instead of resting padding, then resets', async () => {
      renderSheet();
      expect(sheetStyle().paddingBottom).toBe(RESTING);

      await fire('show', { endCoordinates: { height: KEYBOARD } });
      expect(sheetStyle().paddingBottom).toBe(KEYBOARD + SAFE_BOTTOM + 12);

      await fire('hide', { endCoordinates: { height: 0 } });
      expect(sheetStyle().paddingBottom).toBe(RESTING);
    });
  });
});
