import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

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

  it('draws HOME · CHAT · SCAN · WATCHLIST · PROFILE as icons only, named for screen readers', () => {
    renderBar();
    const tabs = ['index', 'chat', 'scan', 'wishlist', 'profile'];
    const spoken = tabs.map((tab) => screen.getByTestId(`app-tab-${tab}`).props.accessibilityLabel);
    expect(spoken).toEqual(['Home', 'Chat', 'Scan', 'Watchlist', 'Profile']);
    for (const tab of tabs) {
      expect(screen.queryByTestId(`app-tab-label-${tab}`)).toBeNull();
    }
    expect(screen.UNSAFE_queryAllByType(Text)).toHaveLength(0);
    expect(screen.queryByTestId('app-tab-search')).toBeNull();
    expect(screen.queryByTestId('app-tab-social')).toBeNull();
  });

  it('draws WATCHLIST as the eye, outline + filled', () => {
    renderBar();
    expect(screen.getByTestId('app-tab-wishlist')).toContainElement(screen.getByTestId('app-tab-icon-wishlist'));
    const sources = screen
      .getByTestId('app-tab-wishlist')
      .findAll((node: { props: { source?: unknown } }) => node.props.source != null)
      .map((node: { props: { source?: unknown } }) => node.props.source);
    expect(new Set(sources).size).toBeGreaterThanOrEqual(2);
  });

  it('draws CHAT as the sparkles and PROFILE as the account photo', () => {
    mockAvatarURL = 'https://example.test/me.png';
    renderBar();
    const glyphs = screen.getAllByTestId('app-tab-chat-glyph');
    expect(glyphs.length).toBeGreaterThan(0);
    // Figma 7373:16525: one 22pt glyph, the big star + the small flare.
    expect(glyphs[0]!.props.width).toBe(22);
    expect(glyphs[0]!.props.height).toBe(22);
    expect(screen.getByTestId('app-tab-chat')).toContainElement(glyphs[0]!);
    expect(screen.queryByTestId('ekalight-mark')).toBeNull();
    // Selected: a solid black copy cross-fades in over the outline.
    const filled = screen.getByTestId('app-tab-chat-glyph-filled');
    expect(screen.getByTestId('app-tab-chat')).toContainElement(filled);
    expect(filled.props.width).toBe(22);
    expect(screen.getByTestId('app-tab-profile')).toContainElement(screen.getByTestId('app-tab-bar-avatar-image'));
  });

  it('falls back to the person glyph on PROFILE without a photo', () => {
    renderBar();
    expect(screen.getByTestId('app-tab-profile')).toContainElement(
      screen.getAllByTestId('app-tab-bar-avatar-glyph')[0]!,
    );
  });

  it('reports taps by new page index and marks the focused one', () => {
    const onSelect = renderBar(1);
    expect(screen.getByTestId('app-tab-chat').props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(screen.getByTestId('app-tab-profile'));
    fireEvent.press(screen.getByTestId('app-tab-wishlist'));
    fireEvent.press(screen.getByTestId('app-tab-scan'));
    expect(onSelect.mock.calls).toEqual([[4], [3], [2]]);
  });

  it('lays out five equal icon cells side by side, gap 0', () => {
    // 5 x 64 + 2 x 2 padding, no overlap.
    expect(TAB_BAR_ROW_WIDTH).toBe(324);
    renderBar();
    const cell = (tab: string) => StyleSheet.flatten(screen.getByTestId(`app-tab-${tab}`).props.style);
    for (const tab of ['index', 'chat', 'scan', 'wishlist', 'profile']) {
      expect(cell(tab)).toMatchObject({ marginRight: 0, width: 64 });
    }
    const pill = StyleSheet.flatten(screen.getByTestId('app-tab-bar-selection').props.style);
    // Selection = the HOME cell grown by 2 either side.
    expect(pill.width).toBe(68);
    expect(pill.transform).toEqual([{ translateX: 0 }]);
  });

  it('keeps the bar height: 16 + 54 + inset on light pages', () => {
    renderBar(0);
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-bar').props.style)).toMatchObject({ height: 104 });
  });
});
