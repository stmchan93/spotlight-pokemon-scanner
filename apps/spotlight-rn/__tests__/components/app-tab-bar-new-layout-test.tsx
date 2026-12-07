import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { AppTabBar, TAB_BAR_ROW_WIDTH } from '@/components/tab-pager/app-tab-bar';

// The pager reads the switch once at load; this file runs with it ON.
jest.mock('@/lib/new-tab-layout', () => ({ isNewTabLayoutEnabled: () => true }));

let mockAvatarURL: string | null = null;

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ currentUser: mockAvatarURL ? { avatarURL: mockAvatarURL } : null }),
}));

jest.mock('@/components/circular-tab-avatar', () => ({
  TAB_ICON_POINTS: 28,
  useCircularTabAvatar: () => null,
}));

function renderBar(focusedPage = 0, onSelectPage = jest.fn()) {
  const position = { value: focusedPage } as never;
  render(<AppTabBar bottomInset={34} focusedPage={focusedPage} onSelectPage={onSelectPage} position={position} />);
  return onSelectPage;
}

describe('AppTabBar (new tab layout)', () => {
  beforeEach(() => {
    mockAvatarURL = null;
  });

  it('labels HOME · SCAN · CHAT · PROFILE in bar order (Figma 6977:15963)', () => {
    renderBar();
    const labels = ['index', 'scan', 'chat', 'profile'].map(
      (tab) => screen.getByTestId(`app-tab-label-${tab}`).props.children,
    );
    expect(labels).toEqual(['HOME', 'SCAN', 'CHAT', 'PROFILE']);
    expect(screen.queryByTestId('app-tab-search')).toBeNull();
    expect(screen.queryByTestId('app-tab-wishlist')).toBeNull();
    expect(screen.queryByTestId('app-tab-social')).toBeNull();
  });

  it('draws CHAT as the Ekalight mark and PROFILE as the account photo', () => {
    mockAvatarURL = 'https://example.test/me.png';
    renderBar();
    expect(screen.getAllByTestId('app-tab-chat-glyph').length).toBeGreaterThan(0);
    expect(screen.getByTestId('app-tab-profile')).toContainElement(screen.getByTestId('app-tab-bar-avatar-image'));
  });

  it('falls back to the person glyph on PROFILE without a photo', () => {
    renderBar();
    expect(screen.getByTestId('app-tab-profile')).toContainElement(
      screen.getAllByTestId('app-tab-bar-avatar-glyph')[0]!,
    );
  });

  it('reports taps by new page index and marks the focused one', () => {
    const onSelect = renderBar(2);
    expect(screen.getByTestId('app-tab-chat').props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(screen.getByTestId('app-tab-profile'));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it('lays out Figma 7073:24960: four cells side by side, gap 0 (was -8)', () => {
    // 68 + 66 + 65 + 78 + 2 x 2 padding, no overlap.
    expect(TAB_BAR_ROW_WIDTH).toBe(281);
    renderBar();
    const cell = (tab: string) => StyleSheet.flatten(screen.getByTestId(`app-tab-${tab}`).props.style);
    expect(cell('index')).toMatchObject({ marginRight: 0, width: 68 });
    expect(cell('scan')).toMatchObject({ marginRight: 0, width: 66 });
    expect(cell('chat')).toMatchObject({ marginRight: 0, width: 65 });
    expect(cell('profile')).toMatchObject({ marginRight: 0, width: 78 });
    const pill = StyleSheet.flatten(screen.getByTestId('app-tab-bar-selection').props.style);
    // Selection = the HOME cell grown by 2 either side (Figma Selection x -2, w 72).
    expect(pill.width).toBe(72);
    expect(pill.transform).toEqual([{ translateX: 0 }]);
  });
});
