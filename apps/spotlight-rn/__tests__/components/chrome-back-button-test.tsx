import { screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import {
  GlassNavBubble,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  colors,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';

import { renderWithProviders } from '../test-utils';

describe('ChromeBackButton', () => {
  const originalOS = Platform.OS;
  afterEach(() => {
    Platform.OS = originalOS;
  });

  function materialOn(os: typeof Platform.OS, surface?: 'onLight' | 'onDark') {
    Platform.OS = os;
    renderWithProviders(<ChromeBackButton onPress={jest.fn()} surface={surface} />);
    const material = screen.UNSAFE_getByType(GlassNavBubble).props.material;
    screen.unmount();
    return material;
  }

  it('on Android matches the header bubbles (frost, not the gray fallback puck)', () => {
    expect(materialOn('android')).toBe('frost');
    expect(materialOn('android', 'onDark')).toBeUndefined();
    expect(materialOn('ios')).toBeUndefined();
  });

  it('forces frost on every platform when asked (bars whose siblings are frost)', () => {
    Platform.OS = 'ios';
    renderWithProviders(<ChromeBackButton material="frost" onPress={jest.fn()} />);
    expect(screen.UNSAFE_getByType(GlassNavBubble).props.material).toBe('frost');
  });

  it("draws the same iconoir glyph weight as Home's Settings (Menu) bubble on Android", () => {
    Platform.OS = 'android';
    renderWithProviders(<ChromeBackButton onPress={jest.fn()} />);
    const back = screen.getByTestId('iconoir-nav-arrow-left');
    expect(back.props).toMatchObject({
      color: colors.gray900,
      height: glassNavBubbleGlyphSize,
      strokeWidth: glassNavBubbleGlyphStrokeWidth,
      width: glassNavBubbleGlyphSize,
    });
    screen.unmount();

    renderWithProviders(<ChromeBackButton glyph="close" onPress={jest.fn()} />);
    expect(screen.getByTestId('iconoir-xmark').props.height).toBe(glassNavBubbleGlyphSize);
    expect(screen.getByLabelText('Close')).toBeTruthy();
  });

  it('keeps the tabler glyphs on iOS unless the screen asks for iconoir', () => {
    Platform.OS = 'ios';
    renderWithProviders(<ChromeBackButton onPress={jest.fn()} />);
    expect(screen.queryByTestId('iconoir-nav-arrow-left')).toBeNull();
    screen.unmount();
    renderWithProviders(<ChromeBackButton iosGlyphs="iconoir" onPress={jest.fn()} />);
    expect(screen.getByTestId('iconoir-nav-arrow-left')).toBeTruthy();
  });
});
