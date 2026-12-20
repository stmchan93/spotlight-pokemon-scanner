import { BlurView } from 'expo-blur';
import { ProfileCircle } from 'iconoir-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Image, Platform, Pressable, StyleSheet, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import Reanimated, {
  interpolateColor,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { G, Path } from 'react-native-svg';

import {
  GlassSurface,
  colors,
  isLiquidGlassAvailable,
  layout,
  radii,
  shadows,
} from '@spotlight/design-system';

import { useCircularTabAvatar } from '@/components/circular-tab-avatar';
import {
  NEW_TAB_LAYOUT,
  SCAN_PAGE_INDEX,
  TAB_PAGER_ORDER,
  pageSelectedness,
  scanProximity,
  type PagerTab,
} from '@/lib/tab-pager';
import { useAuth } from '@/providers/auth-provider';

/**
 * The app's bottom tab bar, drawn in JS so the strip above it can be dragged.
 *
 * ONE BAR, TWO LOOKS, BLENDED BY THE DRAG. Every page but Scan gets the light
 * bar; Scan gets the solid black scanner bar (Figma 6145:5694 / 6322:9081).
 * Both are drawn at once and cross-faded by `scanProximity(position)`, and every
 * colour (icon tints, the selection pill) is interpolated on the UI
 * thread from the same strip position, so dragging toward Scan darkens the bar
 * in step with the finger.
 *
 * ICONS ONLY (owner, 2026-12-10): no text labels; each icon sits centred in the
 * row and the tab's name lives on as its accessibility label.
 *
 * LIGHT MATERIAL, per platform — the same rule `GlassSurface` follows:
 *   - iOS 26 (real Liquid Glass): a `GlassView` capsule behind the items, like
 *     the system bar this replaced;
 *   - older iOS: a full-width `BlurView` with a hairline — the classic UITabBar;
 *   - Android: solid `canvasElevated`, which is exactly what the Material bar
 *     was pinned to (no wallpaper-derived Material You colours).
 *
 * GEOMETRY (Figma 6711:2913 light, 6813:14890 Scan). Both looks share the
 * ROW: a centered 349pt row of five uneven cells (68/77/66/91/75, each
 * overlapping the next by 8) sitting `max(25, home indicator)` above the
 * bottom edge. The new layout (Figma 7073:24960, plus WATCHLIST) is a row of
 * five equal icon cells with no overlap. They differ only ABOVE the row: 16pt on the light bar, 8pt on
 * Scan's dark bar. The bar is anchored at the bottom and its height follows the
 * drag, so only its top edge moves and nothing inside it jumps.
 * `getAppTabBarHeight(inset, look)` gives each look's height: pages inset by
 * the light one, the scanner reserves the Scan one.
 */

/** What a screen reader announces for each tab (the bar draws no text). */
export const TAB_ACCESSIBILITY_LABELS: Record<PagerTab, string> = {
  index: 'Home',
  search: 'Search',
  scan: 'Scan',
  wishlist: 'Watchlist',
  social: 'Social',
  chat: 'Chat',
  profile: 'Profile',
};

// Figma 6711:2913: home and eye draw at 24, search / viewfinder / avatar at 20.
const ICON_SIZE = 25;
const SMALL_ICON_SIZE = 21;
const AVATAR_SIZE = SMALL_ICON_SIZE;

// Legacy cell widths, sized when each cell still carried its label: 18pt side
// padding + the label's width (Figma's 349pt row).
const LEGACY_TAB_CELL_WIDTHS: Record<PagerTab, number> = {
  index: 67,
  search: 77,
  scan: 65,
  wishlist: 93,
  social: 75,
  chat: 64,
  profile: 78,
};
// New layout: five equal icon-only cells side by side, no overlap (gap 0,
// owner 2026-12-06). Not a Figma value: Figma 7073:24960 still sized four
// labelled cells (68/66/65/78).
const NEW_TAB_CELL_WIDTH = 64;
const NEW_TAB_CELL_WIDTHS: Record<PagerTab, number> = {
  index: NEW_TAB_CELL_WIDTH,
  search: NEW_TAB_CELL_WIDTH,
  scan: NEW_TAB_CELL_WIDTH,
  wishlist: NEW_TAB_CELL_WIDTH,
  social: NEW_TAB_CELL_WIDTH,
  chat: NEW_TAB_CELL_WIDTH,
  profile: NEW_TAB_CELL_WIDTH,
};
const TAB_CELL_WIDTHS = NEW_TAB_LAYOUT ? NEW_TAB_CELL_WIDTHS : LEGACY_TAB_CELL_WIDTHS;
// Adjacent cells overlap by this much: none in the new layout, Figma's -8 in the legacy one.
const CELL_OVERLAP = NEW_TAB_LAYOUT ? 0 : layout.tabBarCellOverlap;
// Row padding either side of the cells (Figma "Tab Bar Buttons" px-2).
const ROW_PADDING_X = 2;
// The selection pill overhangs its cell by 2 on each side (Figma inset 0/-2).
const PILL_OVERHANG = 2;
const CELL_WIDTHS = TAB_PAGER_ORDER.map((tab) => TAB_CELL_WIDTHS[tab]);
/** The row's natural width: 349 legacy, 324 new layout. */
export const TAB_BAR_ROW_WIDTH = CELL_WIDTHS.reduce((sum, w) => sum + w, 0)
  - CELL_OVERLAP * (CELL_WIDTHS.length - 1)
  + ROW_PADDING_X * 2;

export type TabBarGeometry = {
  /** Width of each cell, in bar order. */
  cellWidths: number[];
  /** Left edge of the selection pill per page, in row coordinates. */
  pillLefts: number[];
  /** Width of the selection pill per page. */
  pillWidths: number[];
  overlap: number;
  rowWidth: number;
};

/**
 * Cell and pill geometry for a window width. Figma's 349pt row fits every
 * supported iPhone; on a narrower window the whole row scales down so the
 * glass capsule still clears the screen edges.
 */
export function getTabBarGeometry(windowWidth: number): TabBarGeometry {
  const available = windowWidth - layout.tabBarGlassOutset * 2;
  const scale = available > 0 ? Math.min(1, available / TAB_BAR_ROW_WIDTH) : 1;
  const overlap = CELL_OVERLAP * scale;
  const pad = ROW_PADDING_X * scale;
  const overhang = PILL_OVERHANG * scale;
  const cellWidths = CELL_WIDTHS.map((w) => w * scale);
  const pillLefts: number[] = [];
  const pillWidths: number[] = [];
  let x = pad;
  cellWidths.forEach((w) => {
    pillLefts.push(x - overhang);
    pillWidths.push(w + overhang * 2);
    x += w - overlap;
  });
  return { cellWidths, overlap, pillLefts, pillWidths, rowWidth: TAB_BAR_ROW_WIDTH * scale };
}

/**
 * Piecewise-linear value at strip position `x` (in pages) through one value per
 * page, clamped at both ends. Drives the pill's x and width between cells.
 */
export function valueAtPosition(x: number, values: readonly number[]): number {
  'worklet';
  const last = values.length - 1;
  const clamped = Math.min(Math.max(x, 0), last);
  const index = Math.min(Math.floor(clamped), last - 1);
  if (index < 0) {
    return values[0] ?? 0;
  }
  const t = clamped - index;
  return values[index]! + (values[index + 1]! - values[index]!) * t;
}

// Unselected tabs on light pages are full-strength ink: gray600 on the light
// bar read as disabled ("feels greyed out", user 2026-11-16). The selected tab
// is marked by its pill and filled icon, not by dimming the others.
const LIGHT_UNSELECTED = colors.gray900;
const LIGHT_SELECTED = colors.gray900;
const DARK_UNSELECTED = colors.gray300;
const DARK_SELECTED = colors.gray0;
const LIGHT_PILL = colors.tabBarSelection;
const DARK_PILL = colors.gray800;

export type TabBarLook = 'light' | 'scan';

/**
 * Total bar height for a given home-indicator / navigation-bar inset: 16 + 54
 * + max(25, inset) on light pages, 8 + 54 + max(25, inset) on Scan. Defaults
 * to Scan's, which is what the scanner reserves; the pager passes 'light' for
 * the pages it insets.
 */
export function getAppTabBarHeight(bottomInset: number, look: TabBarLook): number {
  const top = look === 'light' ? layout.tabBarLightTopPadding : layout.tabBarScanTopPadding;
  return top + layout.tabBarRowHeight + tabBarBottomPadding(bottomInset);
}

function tabBarBottomPadding(bottomInset: number): number {
  return Math.max(layout.tabBarMinBottomPadding, bottomInset);
}

/**
 * The WINDOW's bottom inset (home indicator / Android navigation bar), never a
 * tab bar. `initialWindowMetrics` first, like the scanner's own layout, so the
 * bar and the scanner's reserved space are always computed from the same number.
 */
export function useTabBarBottomInset(): number {
  const insets = useSafeAreaInsets();
  return initialWindowMetrics?.insets.bottom ?? insets.bottom;
}

type TabIcons = { filled: ImageSourcePropType; outline: ImageSourcePropType; size: number };

const TAB_ICONS: Partial<Record<PagerTab, TabIcons>> = {
  index: {
    outline: require('../../../assets/images/tab-icons/home.png'),
    filled: require('../../../assets/images/tab-icons/home-filled.png'),
    size: ICON_SIZE,
  },
  // Figma 6642:16373: iconoir Search; selected = the same glyph, heavier
  // (`tools/generate_tab_icons.py`).
  search: {
    outline: require('../../../assets/images/tab-icons/search.png'),
    filled: require('../../../assets/images/tab-icons/search-filled.png'),
    // The raster is the full 24-grid glyph; Figma draws that grid at 20.
    size: SMALL_ICON_SIZE,
  },
  // Figma 6775:16938: iconoir Eye; selected = iconoir solid Eye.
  wishlist: {
    outline: require('../../../assets/images/tab-icons/wishlist.png'),
    filled: require('../../../assets/images/tab-icons/wishlist-filled.png'),
    size: ICON_SIZE,
  },
};

function blendColor(selected: number, scan: number): string {
  'worklet';
  const light = interpolateColor(selected, [0, 1], [LIGHT_UNSELECTED, LIGHT_SELECTED]);
  const dark = interpolateColor(selected, [0, 1], [DARK_UNSELECTED, DARK_SELECTED]);
  return interpolateColor(scan, [0, 1], [light, dark]);
}

/** Viewfinder: four corner brackets filling the 20pt icon box (Figma 6711:2913). */
function ViewfinderGlyph({ color }: { color: string }) {
  return (
    <Svg fill="none" height={SMALL_ICON_SIZE} viewBox="0 0 20 20" width={SMALL_ICON_SIZE}>
      <Path
        d="M1 6.5V4a3 3 0 0 1 3-3h2.5M13.5 1H16a3 3 0 0 1 3 3v2.5M19 13.5V16a3 3 0 0 1-3 3h-2.5M6.5 19H4a3 3 0 0 1-3-3v-2.5"
        stroke={color}
        strokeLinecap="round"
        strokeWidth={1.4}
      />
    </Svg>
  );
}

// Figma 7373:16525 "flare": a 22pt box — the 19pt four-point star at (0,3) and
// the 8pt flare at (14,0). Outlines as Figma exports them (stroke already
// expanded to fills), so the weight matches the design at any tint.
const CHAT_GLYPH_SIZE = 22;
const SPARKLE_STAR_PATH =
  'M9.5 1.48151L7.12908 6.56205C7.01254 6.81179 6.81179 7.01254 6.56205 7.12908L1.48151 9.5L6.56205 11.8709C6.81179 11.9875 7.01254 12.1882 7.12908 12.4379L9.5 17.5185L11.8709 12.4379C11.9875 12.1882 12.1882 11.9875 12.4379 11.8709L17.5185 9.5L12.4379 7.12908C12.1882 7.01254 11.9875 6.81179 11.8709 6.56205L9.5 1.48151ZM8.43682 0.6771C8.85813 -0.2257 10.1419 -0.2257 10.5632 0.677099L13.0322 5.96782L18.3229 8.43682C19.2257 8.85813 19.2257 10.1419 18.3229 10.5632L13.0322 13.0322L10.5632 18.3229C10.1419 19.2257 8.85813 19.2257 8.43682 18.3229L5.96782 13.0322L0.6771 10.5632C-0.2257 10.1419 -0.2257 8.85813 0.677099 8.43682L5.96782 5.96782L8.43682 0.6771Z';
const SPARKLE_FLARE_PATH =
  'M4 1.09521L3.10155 3.02046C3.05738 3.1151 2.98131 3.19117 2.88667 3.23534L0.961416 4.13379L2.88667 5.03224C2.98131 5.07641 3.05738 5.15248 3.10155 5.24712L4 7.17237L4.89845 5.24712C4.94262 5.15248 5.01869 5.07641 5.11333 5.03224L7.03858 4.13379L5.11333 3.23534C5.01869 3.19117 4.94262 3.1151 4.89845 3.02046L4 1.09521ZM3.59711 0.790374C3.75676 0.448261 4.24324 0.448261 4.40289 0.790374L5.33851 2.79528L7.34342 3.7309C7.68553 3.89055 7.68553 4.37703 7.34342 4.53668L5.33851 5.4723L4.40289 7.4772C4.24324 7.81932 3.75676 7.81932 3.59711 7.4772L2.66149 5.4723L0.656585 4.53668C0.314472 4.37703 0.314472 3.89055 0.656585 3.7309L2.66149 2.79528L3.59711 0.790374Z';

// The outer contour of each outline above: the same sparkles, solid.
const SPARKLE_STAR_FILLED_PATH = SPARKLE_STAR_PATH.slice(SPARKLE_STAR_PATH.indexOf('ZM') + 1);
const SPARKLE_FLARE_FILLED_PATH = SPARKLE_FLARE_PATH.slice(SPARKLE_FLARE_PATH.indexOf('ZM') + 1);

/**
 * CHAT: the outlined sparkles (Figma 7373:16526 star + 7373:16527 flare);
 * `filled` is the selected tab's solid version (owner, 2026-12-20).
 */
function ChatGlyph({ color, filled = false }: { color: string; filled?: boolean }) {
  return (
    <Svg
      fill="none"
      height={CHAT_GLYPH_SIZE}
      testID={filled ? 'app-tab-chat-glyph-filled' : 'app-tab-chat-glyph'}
      viewBox={`0 0 ${CHAT_GLYPH_SIZE} ${CHAT_GLYPH_SIZE}`}
      width={CHAT_GLYPH_SIZE}
    >
      <G transform="translate(0 3)">
        <Path clipRule="evenodd" d={filled ? SPARKLE_STAR_FILLED_PATH : SPARKLE_STAR_PATH} fill={color} fillRule="evenodd" />
      </G>
      <G transform="translate(14 0)">
        <Path clipRule="evenodd" d={filled ? SPARKLE_FLARE_FILLED_PATH : SPARKLE_FLARE_PATH} fill={color} fillRule="evenodd" />
      </G>
    </Svg>
  );
}

/** Two copies of a glyph that cannot take an animated colour, cross-faded light -> dark. */
function CrossfadeGlyph({
  scan,
  render,
  lightColor,
  darkColor,
}: {
  darkColor: string;
  lightColor: string;
  render: (color: string) => ReactNode;
  scan: SharedValue<number>;
}) {
  const darkStyle = useAnimatedStyle(() => ({ opacity: scan.value }));
  const lightStyle = useAnimatedStyle(() => ({ opacity: 1 - scan.value }));
  return (
    <View style={styles.smallGlyphBox}>
      <Reanimated.View style={[StyleSheet.absoluteFill, styles.center, lightStyle]}>{render(lightColor)}</Reanimated.View>
      <Reanimated.View style={[StyleSheet.absoluteFill, styles.center, darkStyle]}>{render(darkColor)}</Reanimated.View>
    </View>
  );
}

/**
 * CHAT's sparkles: outlined, cross-faded to solid black as the Chat page
 * arrives (like the filled Home/Watchlist icons), and light -> dark over Scan.
 */
function ChatTabIcon({ page, position, scan }: { page: number; position: SharedValue<number>; scan: SharedValue<number> }) {
  const filled = useAnimatedStyle(() => ({ opacity: pageSelectedness(position.value, page) }));
  const outline = useAnimatedStyle(() => ({ opacity: 1 - pageSelectedness(position.value, page) }));
  return (
    <View style={styles.smallGlyphBox}>
      <Reanimated.View style={[StyleSheet.absoluteFill, styles.center, outline]}>
        <CrossfadeGlyph
          darkColor={DARK_UNSELECTED}
          lightColor={LIGHT_UNSELECTED}
          render={(color) => <ChatGlyph color={color} />}
          scan={scan}
        />
      </Reanimated.View>
      <Reanimated.View style={[StyleSheet.absoluteFill, styles.center, filled]}>
        <ChatGlyph color={LIGHT_SELECTED} filled />
      </Reanimated.View>
    </View>
  );
}

function TintedIcon({
  icons,
  page,
  position,
  scan,
}: {
  icons: TabIcons;
  page: number;
  position: SharedValue<number>;
  scan: SharedValue<number>;
}) {
  const tint = useAnimatedStyle(() => ({
    tintColor: blendColor(pageSelectedness(position.value, page), scan.value),
  }));
  // The filled variant (Figma 4299:95029) fades in as the page arrives.
  const filled = useAnimatedStyle(() => ({ opacity: pageSelectedness(position.value, page) }));
  const outline = useAnimatedStyle(() => ({ opacity: 1 - pageSelectedness(position.value, page) }));
  return (
    <View style={[styles.glyphBox, { height: icons.size, width: icons.size }]} testID={`app-tab-icon-${TAB_PAGER_ORDER[page]}`}>
      <Reanimated.Image source={icons.outline} style={[{ height: icons.size, width: icons.size }, tint, outline]} />
      <Reanimated.Image
        source={icons.filled}
        style={[{ height: icons.size, width: icons.size }, styles.iconOverlay, tint, filled]}
      />
    </View>
  );
}

/**
 * The account photo, drawn directly from its URL (a React view can clip it;
 * the circular raster only existed because a NATIVE tab item could not), then
 * the raster, then the outline glyph.
 */
function SocialAvatar({ focused, scan }: { focused: boolean; scan: SharedValue<number> }) {
  const { currentUser } = useAuth();
  const avatarURL = currentUser?.avatarURL ?? null;
  const raster = useCircularTabAvatar();
  const [failedURL, setFailedURL] = useState<string | null>(null);
  useEffect(() => setFailedURL(null), [avatarURL]);

  const photo = avatarURL && failedURL !== avatarURL ? { uri: avatarURL } : raster;
  if (!photo) {
    return (
      <CrossfadeGlyph
        darkColor={DARK_UNSELECTED}
        lightColor={focused ? LIGHT_SELECTED : LIGHT_UNSELECTED}
        scan={scan}
        render={(color) => (
          <ProfileCircle
            color={color}
            height={SMALL_ICON_SIZE}
            strokeWidth={1.6}
            testID="app-tab-bar-avatar-glyph"
            width={SMALL_ICON_SIZE}
          />
        )}
      />
    );
  }
  return (
    <View style={styles.avatarClip} testID="app-tab-bar-avatar">
      <Image
        onError={() => setFailedURL(avatarURL)}
        source={photo}
        style={styles.avatarImage}
        testID="app-tab-bar-avatar-image"
      />
    </View>
  );
}

const GLASS_LIFT_SHADOW_OPACITY = shadows.tabBarCapsule.shadowOpacity;

function LightMaterial({
  bottomPadding,
  glassEpoch,
  rowWidth,
  scan,
}: {
  bottomPadding: number;
  glassEpoch: number;
  rowWidth: number;
  scan: SharedValue<number>;
}) {
  // Android's solid View is not an effect view, so it may fade.
  const fade = useAnimatedStyle(() => ({ opacity: 1 - scan.value }));
  // Fades the lift's shadow only. Never put opacity < 1 on the glass or its
  // parents: UIKit's effect view stops rendering after it has sat at alpha 0
  // (Scan) across a full-screen presentation, leaving a see-through bar. The
  // opaque dark slab drawn above covers the glass on Scan instead.
  const lift = useAnimatedStyle(() => ({
    shadowOpacity: GLASS_LIFT_SHADOW_OPACITY * (1 - scan.value),
  }));
  if (Platform.OS === 'ios' && isLiquidGlassAvailable()) {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="app-tab-bar-glass">
        {/* The lift separates the capsule from what is under it; glass over
            white with no shadow reads as a washed-out smear. */}
        <Reanimated.View
          style={[
            styles.glassCapsule,
            {
              // Figma BG: the row's frame grown by the outset on every side.
              bottom: bottomPadding - layout.tabBarGlassOutset,
              marginLeft: -(rowWidth / 2 + layout.tabBarGlassOutset),
              width: rowWidth + layout.tabBarGlassOutset * 2,
            },
            shadows.tabBarCapsule,
            lift,
          ]}
          testID="app-tab-bar-glass-lift"
        >
          {/* Figma 6876:3759: CLEAR glass (frost 4, the content shows through), with
              frostTint as its floor so labels stay legible over busy pages.
              Keyed by `glassEpoch`: rebuilt fresh after the pager was frozen or
              covered, since UIKit can bring an effect view back blank. */}
          <GlassSurface
            key={glassEpoch}
            fallbackColor={colors.canvasElevated}
            glassEffectStyle="clear"
            glassTintColor={colors.frostTint}
            style={styles.glassFill}
          />
        </Reanimated.View>
      </View>
    );
  }
  if (Platform.OS === 'ios') {
    return (
      // No opacity here either: a BlurView is the same UIKit effect view as the
      // glass. The opaque dark slab covers it on Scan.
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.hairline]} testID="app-tab-bar-blur">
        <BlurView intensity={50} key={glassEpoch} style={StyleSheet.absoluteFill} tint="systemChromeMaterialLight" />
      </View>
    );
  }
  return (
    <Reanimated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.solid, fade]}
      testID="app-tab-bar-solid"
    />
  );
}

export type AppTabBarProps = {
  bottomInset: number;
  /** The settled/focused page, for accessibility state. */
  focusedPage: number;
  /**
   * Bumped by the pager when it comes back from being covered (pushed screen,
   * full-screen presentation, background). Re-keys the light material's effect
   * view so it is rebuilt rather than left blank. Defaults to 0.
   */
  glassEpoch?: number;
  onSelectPage: (page: number) => void;
  /** Strip position in pages (0 = Home), shared with the pager. */
  position: SharedValue<number>;
  /**
   * A bar-tap slide, driven by the pager independently of the strip. While
   * `route` is set the bar ignores `position` and shows `from -> to` at
   * `progress` (0..1). Omitted, the bar always follows `position`.
   */
  tapSlide?: TabBarTapSlide;
};

export type TabBarTapRoute = { from: number; to: number };

export type TabBarTapSlide = {
  progress: SharedValue<number>;
  route: SharedValue<TabBarTapRoute | null>;
};

/**
 * The bar's own position and Scan darkness. A swipe: both follow the strip, so
 * the pill tracks the finger. A tap: the pill slides from the old tab to the new
 * one on its own clock (the strip crossing several pages, the camera included,
 * dropped frames and made it look like a jump), and the darkness fades between
 * the two ENDS, so passing over Scan never flashes the bar dark.
 */
function useBarMotion(position: SharedValue<number>, tapSlide: TabBarTapSlide | undefined) {
  const route = tapSlide?.route;
  const progress = tapSlide?.progress;
  const barPosition = useDerivedValue(() => {
    const tap = route?.value;
    if (!tap || !progress) {
      return position.value;
    }
    return tap.from + (tap.to - tap.from) * progress.value;
  });
  const scan = useDerivedValue(() => {
    const tap = route?.value;
    if (!tap || !progress) {
      return scanProximity(position.value);
    }
    const from = scanProximity(tap.from);
    return from + (scanProximity(tap.to) - from) * progress.value;
  });
  return { barPosition, scan };
}

export function AppTabBar({
  bottomInset,
  focusedPage,
  glassEpoch = 0,
  onSelectPage,
  position: stripPosition,
  tapSlide,
}: AppTabBarProps) {
  const { barPosition: position, scan } = useBarMotion(stripPosition, tapSlide);
  // Like UITabBar, a tab is chosen on touch DOWN, not on release: waiting for
  // the finger to lift added a tap's whole contact time (~100ms) before
  // anything moved. `onPress` stays for assistive activation (VoiceOver,
  // Switch Control), which fires no press-in; this flag stops a finger's tap
  // from selecting twice.
  const pressedInRef = useRef(false);
  const { width: windowWidth } = useWindowDimensions();
  const geometry = getTabBarGeometry(windowWidth);
  const { cellWidths, overlap, pillLefts, pillWidths, rowWidth } = geometry;
  const bottomPadding = tabBarBottomPadding(bottomInset);
  const lightHeight = getAppTabBarHeight(bottomInset, 'light');
  const scanHeight = getAppTabBarHeight(bottomInset, 'scan');

  const dark = useAnimatedStyle(() => ({ opacity: scan.value }));
  // Only the top edge moves: 16 above the row on light pages, 8 on Scan.
  const height = useAnimatedStyle(() => ({
    height: lightHeight + (scanHeight - lightHeight) * scan.value,
  }));
  const pill = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(scan.value, [0, 1], [LIGHT_PILL, DARK_PILL]),
    // The pill slides with the strip (or a tap's own slide) and takes each
    // cell's own width on the way.
    transform: [{ translateX: valueAtPosition(position.value, pillLefts) }],
    width: valueAtPosition(position.value, pillWidths),
  }));

  return (
    <Reanimated.View
      accessibilityRole="tablist"
      style={[styles.bar, { paddingBottom: bottomPadding }, height]}
      testID="app-tab-bar"
    >
      <LightMaterial bottomPadding={bottomPadding} glassEpoch={glassEpoch} rowWidth={rowWidth} scan={scan} />
      <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.darkSlab, dark]} testID="app-tab-bar-dark" />
      <View style={[styles.row, { width: rowWidth, paddingHorizontal: ROW_PADDING_X * (rowWidth / TAB_BAR_ROW_WIDTH) }]} testID="app-tab-bar-row">
        <Reanimated.View pointerEvents="none" style={[styles.selection, pill]} testID="app-tab-bar-selection" />
        {TAB_PAGER_ORDER.map((tab, page) => {
          const isSelected = page === focusedPage;
          const icons = TAB_ICONS[tab];
          let icon: ReactNode;
          if (icons) {
            icon = <TintedIcon icons={icons} page={page} position={position} scan={scan} />;
          } else if (page === SCAN_PAGE_INDEX) {
            icon = (
              <CrossfadeGlyph
                darkColor={DARK_SELECTED}
                lightColor={LIGHT_UNSELECTED}
                render={(color) => <ViewfinderGlyph color={color} />}
                scan={scan}
              />
            );
          } else if (tab === 'chat') {
            icon = <ChatTabIcon page={page} position={position} scan={scan} />;
          } else {
            // SOCIAL today, PROFILE in the new layout: the account photo.
            icon = <SocialAvatar focused={isSelected} scan={scan} />;
          }
          return (
            <Pressable
              accessibilityLabel={TAB_ACCESSIBILITY_LABELS[tab]}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              key={tab}
              onPress={() => {
                if (pressedInRef.current) {
                  pressedInRef.current = false;
                  return;
                }
                onSelectPage(page);
              }}
              onPressIn={() => {
                pressedInRef.current = true;
                onSelectPage(page);
              }}
              style={[
                styles.tab,
                { marginRight: page < TAB_PAGER_ORDER.length - 1 && overlap > 0 ? -overlap : 0, width: cellWidths[page] },
              ]}
              testID={`app-tab-${tab}`}
            >
              <View style={styles.iconSlot}>{icon}</View>
            </Pressable>
          );
        })}
      </View>
    </Reanimated.View>
  );
}

/**
 * The bar frozen on one page, for surfaces rendered outside the pager (the
 * scanner dev-screen route used for design screenshots).
 */
export function StaticAppTabBar({ page, onSelectPage }: { onSelectPage?: (page: number) => void; page: number }) {
  const position = useSharedValue(page);
  const bottomInset = useTabBarBottomInset();
  return (
    <AppTabBar
      bottomInset={bottomInset}
      focusedPage={page}
      onSelectPage={onSelectPage ?? (() => undefined)}
      position={position}
    />
  );
}

const styles = StyleSheet.create({
  avatarClip: {
    // Backing so a transparent photo still reads. No ring: a border also
    // pushed the photo 1pt off-centre inside this clip.
    backgroundColor: colors.gray200,
    borderCurve: 'continuous',
    borderRadius: AVATAR_SIZE / 2,
    height: AVATAR_SIZE,
    overflow: 'hidden',
    width: AVATAR_SIZE,
  },
  avatarImage: {
    height: AVATAR_SIZE,
    width: AVATAR_SIZE,
  },
  bar: {
    // Bottom-anchored: the row keeps its place while the height follows the
    // drag. The 349 row is wider than 393 - 2 x 25, so it centers (x = 22),
    // exactly as Figma's justify-center does.
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'flex-end',
    left: 0,
    paddingHorizontal: layout.tabBarSidePadding,
    position: 'absolute',
    right: 0,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkSlab: {
    backgroundColor: colors.scannerTray,
  },
  glassCapsule: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: layout.tabBarRowHeight + layout.tabBarGlassOutset * 2,
    left: '50%',
    position: 'absolute',
  },
  glassFill: {
    ...StyleSheet.absoluteFillObject,
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
  glyphBox: {
    height: ICON_SIZE,
    width: ICON_SIZE,
  },
  smallGlyphBox: {
    height: SMALL_ICON_SIZE,
    width: SMALL_ICON_SIZE,
  },
  hairline: {
    borderTopColor: colors.gray200,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  iconOverlay: {
    left: 0,
    position: 'absolute',
    top: 0,
  },
  iconSlot: {
    alignItems: 'center',
    height: layout.tabBarIconSlotHeight,
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    height: layout.tabBarRowHeight,
  },
  selection: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
  },
  solid: {
    backgroundColor: colors.canvasElevated,
  },
  tab: {
    // No label under the icon: the icon slot centres in the full row height.
    alignItems: 'center',
    justifyContent: 'center',
  },
});
