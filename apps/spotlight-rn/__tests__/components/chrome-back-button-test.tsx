import { screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { GlassNavBubble } from '@spotlight/design-system';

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
});
