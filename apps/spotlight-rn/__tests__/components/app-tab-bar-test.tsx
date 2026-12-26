import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { colors, shadows } from '@spotlight/design-system';

import {
  AppTabBar,
  getAppTabBarHeight,
  getTabBarGeometry,
  TAB_ACCESSIBILITY_LABELS,
  TAB_BAR_ROW_WIDTH,
  valueAtPosition,
} from '@/components/tab-pager/app-tab-bar';

let mockAvatarURL: string | null = null;
let mockRaster: unknown = null;
let mockLiquidGlass = false;

jest.mock('@spotlight/design-system', () => ({
  ...jest.requireActual('@spotlight/design-system'),
  isLiquidGlassAvailable: () => mockLiquidGlass,
}));

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ currentUser: mockAvatarURL ? { avatarURL: mockAvatarURL } : null }),
}));

jest.mock('@/components/circular-tab-avatar', () => ({
  TAB_ICON_POINTS: 28,
  useCircularTabAvatar: () => mockRaster,
}));

function renderBar(focusedPage = 0, onSelectPage = jest.fn()) {
  // The reanimated jest mock reads `.value` straight off a plain object.
  const position = { value: focusedPage } as never;
  render(<AppTabBar bottomInset={34} focusedPage={focusedPage} onSelectPage={onSelectPage} position={position} />);
  return onSelectPage;
}

describe('AppTabBar', () => {
  beforeEach(() => {
    mockAvatarURL = null;
    mockRaster = null;
    mockLiquidGlass = false;
  });

  it('draws icons only, naming each tab for screen readers in bar order', () => {
    renderBar();
    // No text labels under the icons (owner, 2026-12-10).
    expect(screen.UNSAFE_queryAllByType(Text)).toHaveLength(0);
    expect(screen.queryByTestId('app-tab-label-index')).toBeNull();
    const spoken = ['index', 'chat', 'scan', 'wishlist', 'profile'].map(
      (tab) => screen.getByTestId(`app-tab-${tab}`).props.accessibilityLabel,
    );
    expect(spoken).toEqual(['Home', 'Chat', 'Scan', 'Watchlist', 'Profile']);
    expect(screen.queryByTestId('app-tab-search')).toBeNull();
    expect(screen.queryByTestId('app-tab-social')).toBeNull();
    expect(screen.queryByTestId('app-tab-settings')).toBeNull();
    // Owner rule: never "Wishlist" in any casing, not even in a spoken label.
    expect(Object.values(TAB_ACCESSIBILITY_LABELS).join(' ')).not.toMatch(/wishlist/i);
  });

  it('centres the icon in the full row height now that there is no label', () => {
    renderBar();
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-index').props.style)).toMatchObject({
      alignItems: 'center',
      justifyContent: 'center',
    });
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-index').props.style).paddingTop).toBeUndefined();
  });

  it('draws WATCHLIST from the eye rasters, outline + filled', () => {
    renderBar();
    const sources = screen
      .getByTestId('app-tab-wishlist')
      .findAll((node: { props: { source?: unknown } }) => node.props.source != null)
      .map((node: { props: { source?: unknown } }) => node.props.source);
    expect(new Set(sources).size).toBeGreaterThanOrEqual(2);
  });

  it('marks the focused page selected for accessibility', () => {
    renderBar(2);
    expect(screen.getByTestId('app-tab-scan').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('app-tab-index').props.accessibilityState).toEqual({ selected: false });
  });

  it('reports taps by page index, including a re-tap of the focused page (scroll-to-top)', () => {
    const onSelectPage = renderBar(1);
    fireEvent.press(screen.getByTestId('app-tab-profile'));
    fireEvent.press(screen.getByTestId('app-tab-wishlist'));
    fireEvent.press(screen.getByTestId('app-tab-chat'));
    expect(onSelectPage.mock.calls).toEqual([[4], [3], [1]]);
  });

  it('selects on touch-down like UITabBar, once per tap', () => {
    const onSelectPage = renderBar(0);
    fireEvent(screen.getByTestId('app-tab-scan'), 'pressIn');
    // The finger has not lifted yet: the selection is already under way.
    expect(onSelectPage.mock.calls).toEqual([[2]]);
    fireEvent(screen.getByTestId('app-tab-scan'), 'pressOut');
    fireEvent.press(screen.getByTestId('app-tab-scan'));
    // The release does not select again.
    expect(onSelectPage.mock.calls).toEqual([[2]]);
    // Assistive activation (no press-in) still selects.
    fireEvent.press(screen.getByTestId('app-tab-chat'));
    expect(onSelectPage.mock.calls).toEqual([[2], [1]]);
  });

  it('has no Settings control: Settings lives on Profile (Figma 6977:2159)', () => {
    renderBar();
    expect(screen.queryByTestId('app-tab-settings')).toBeNull();
    expect(screen.queryByTestId('app-tab-settings-button')).toBeNull();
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

  it('falls back to the circular raster, then to the glyph', () => {
    mockRaster = { uri: 'data:image/png;base64,PNG' };
    const first = render(
      <AppTabBar bottomInset={0} focusedPage={0} onSelectPage={jest.fn()} position={{ value: 0 } as never} />,
    );
    expect(screen.getByTestId('app-tab-bar-avatar-image').props.source).toEqual(mockRaster);
    first.unmount();

    mockRaster = null;
    renderBar();
    expect(screen.queryByTestId('app-tab-bar-avatar')).toBeNull();
    expect(screen.getAllByTestId('app-tab-bar-avatar-glyph').length).toBeGreaterThan(0);
  });

  it('falls back from a photo that fails to load instead of drawing an empty circle', () => {
    mockAvatarURL = 'https://example.com/broken.jpg';
    renderBar();
    fireEvent(screen.getByTestId('app-tab-bar-avatar-image'), 'error');
    expect(screen.queryByTestId('app-tab-bar-avatar-image')).toBeNull();
    expect(screen.getAllByTestId('app-tab-bar-avatar-glyph').length).toBeGreaterThan(0);
  });

  it('draws both the light material and the dark scanner slab, so the drag can blend them', () => {
    renderBar();
    expect(screen.getByTestId('app-tab-bar-dark')).toBeTruthy();
    // Jest has no Liquid Glass and runs as iOS: the pre-26 blur bar.
    expect(screen.getByTestId('app-tab-bar-blur')).toBeTruthy();
  });

  it('never fades the light material: the dark slab covers it on Scan instead', () => {
    renderBar(2);
    // An effect view at alpha < 1 can come back see-through after a
    // full-screen presentation ("the footer glass disappears").
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-bar-blur').props.style).opacity).toBeUndefined();
  });

  it('rebuilds the light material when the pager bumps its glass epoch', () => {
    const position = { value: 0 } as never;
    const view = render(
      <AppTabBar bottomInset={34} focusedPage={0} glassEpoch={0} onSelectPage={jest.fn()} position={position} />,
    );
    const before = screen.getByTestId('app-tab-bar-blur').children[0];
    view.rerender(
      <AppTabBar bottomInset={34} focusedPage={0} glassEpoch={1} onSelectPage={jest.fn()} position={position} />,
    );
    const after = screen.getByTestId('app-tab-bar-blur').children[0];
    // A new key is a new native effect view, not the old one re-shown.
    expect(after).not.toBe(before);
  });

  it('is 16 + 54 + max(25, inset) on light pages and 8 + 54 + max(25, inset) on Scan', () => {
    // Figma 6711:2913 (light, 95 tall) and 6813:14890 (Scan, 87 tall).
    expect(getAppTabBarHeight(0, 'light')).toBe(16 + 54 + 25);
    expect(getAppTabBarHeight(34, 'light')).toBe(16 + 54 + 34);
    expect(getAppTabBarHeight(0, 'scan')).toBe(8 + 54 + 25);
    expect(getAppTabBarHeight(34, 'scan')).toBe(8 + 54 + 34);
  });

  it('draws each look at its own height, anchored over the same bottom padding', () => {
    renderBar(0);
    const light = StyleSheet.flatten(screen.getByTestId('app-tab-bar').props.style);
    expect(light).toMatchObject({ height: 104, paddingBottom: 34 });
    screen.unmount();

    renderBar(2);
    const scan = StyleSheet.flatten(screen.getByTestId('app-tab-bar').props.style);
    expect(scan).toMatchObject({ height: 96, paddingBottom: 34 });
  });

  it('lays the row out as five equal icon cells side by side, gap 0, centered at 324', () => {
    expect(TAB_BAR_ROW_WIDTH).toBe(324);
    expect(getTabBarGeometry(393)).toEqual({
      cellWidths: [64, 64, 64, 64, 64],
      // Selection = the cell grown by 2 either side (Figma inset 0/-2).
      pillLefts: [0, 64, 128, 192, 256],
      pillWidths: [68, 68, 68, 68, 68],
      rowWidth: 324,
    });

    renderBar();
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-bar-row').props.style)).toMatchObject({
      height: 54,
      paddingHorizontal: 2,
      width: 324,
    });
    const cell = (tab: string) => StyleSheet.flatten(screen.getByTestId(`app-tab-${tab}`).props.style);
    for (const tab of ['index', 'chat', 'scan', 'wishlist', 'profile']) {
      expect(cell(tab)).toMatchObject({ width: 64 });
    }
  });

  it('scales the whole row down on a window narrower than the row + glass', () => {
    const narrow = getTabBarGeometry(320);
    expect(narrow.rowWidth).toBeCloseTo(312);
    expect(narrow.pillLefts[4]! + narrow.pillWidths[4]!).toBeCloseTo(narrow.rowWidth);
  });

  it.each([
    [0, 0, 68],
    [1, 64, 68],
    [2, 128, 68],
    [3, 192, 68],
    [4, 256, 68],
  ])('puts the selection pill over page %i at x %i, %ipt wide', (page, left, width) => {
    renderBar(page);
    const pill = StyleSheet.flatten(screen.getByTestId('app-tab-bar-selection').props.style);
    expect(pill.width).toBe(width);
    expect(pill.transform).toEqual([{ translateX: left }]);
    expect(pill).toMatchObject({ borderRadius: 999, bottom: 0, top: 0 });
  });

  it('slides the pill between cells in step with the drag, clamped at the ends', () => {
    const { pillLefts, pillWidths } = getTabBarGeometry(393);
    // Halfway from SCAN to WATCHLIST.
    expect(valueAtPosition(2.5, pillLefts)).toBe((128 + 192) / 2);
    // Values may be uneven: interpolates between neighbours.
    expect(valueAtPosition(0.5, [10, 30, 90])).toBe(20);
    // Overscroll past either end holds the end cell.
    expect(valueAtPosition(-0.4, pillLefts)).toBe(0);
    expect(valueAtPosition(4.3, pillWidths)).toBe(68);
  });

  it('on a tap slide, puts the pill on its own path and never darkens over Scan', () => {
    const { pillLefts } = getTabBarGeometry(393);
    // The strip is crossing Scan, but the bar is halfway through HOME -> PROFILE.
    const tapSlide = { progress: { value: 0.5 }, route: { value: { from: 0, to: 4 } } } as never;
    render(
      <AppTabBar bottomInset={34} focusedPage={4} onSelectPage={jest.fn()} position={{ value: 2 } as never} tapSlide={tapSlide} />,
    );
    const pill = StyleSheet.flatten(screen.getByTestId('app-tab-bar-selection').props.style);
    expect(pill.transform).toEqual([{ translateX: valueAtPosition(2, pillLefts) }]);
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-bar-dark').props.style).opacity).toBe(0);
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-bar').props.style)).toMatchObject({ height: 104 });
    screen.unmount();

    // Tapping INTO Scan fades the dark bar in with the pill.
    const intoScan = { progress: { value: 0.5 }, route: { value: { from: 0, to: 2 } } } as never;
    render(
      <AppTabBar bottomInset={34} focusedPage={2} onSelectPage={jest.fn()} position={{ value: 2 } as never} tapSlide={intoScan} />,
    );
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-bar-dark').props.style).opacity).toBe(0.5);
  });

  it('fills the light selection pill with #E8E8E8 at 80% (Figma 7127:4256)', () => {
    expect(colors.tabBarSelection).toBe('rgba(232, 232, 232, 0.8)');
  });

  it('sizes icons: home and eye 25, avatar 21', () => {
    renderBar();
    const box = (tab: string) => StyleSheet.flatten(screen.getByTestId(`app-tab-icon-${tab}`).props.style);
    expect(box('index')).toMatchObject({ height: 25, width: 25 });
    expect(box('wishlist')).toMatchObject({ height: 25, width: 25 });
    mockAvatarURL = 'https://example.com/me.jpg';
    screen.unmount();
    renderBar();
    expect(StyleSheet.flatten(screen.getByTestId('app-tab-bar-avatar').props.style)).toMatchObject({ height: 21, width: 21 });
  });

  it('draws the iOS 26 glass capsule 4pt outside the row with the 0/8 blur-40 12% lift', () => {
    mockLiquidGlass = true;
    renderBar(0);
    const capsule = StyleSheet.flatten(screen.getByTestId('app-tab-bar-glass-lift').props.style);
    expect(capsule).toMatchObject({
      bottom: 34 - 4,
      height: 54 + 8,
      marginLeft: -(324 / 2 + 4),
      shadowOffset: { height: 8, width: 0 },
      shadowRadius: 20,
      width: 324 + 8,
    });
    expect(capsule.shadowOpacity).toBeCloseTo(shadows.tabBarCapsule.shadowOpacity);
    expect(shadows.tabBarCapsule.shadowOpacity).toBe(0.12);
  });
});
