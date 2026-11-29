import { useRef, useState } from 'react';
import { Dimensions, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Check, NavArrowDown } from 'iconoir-react-native';

import {
  AppText,
  PopoverSurface,
  layout,
  popoverTransformOrigin,
  radii,
  shadows,
  spacing,
  usePopoverTransition,
  useSpotlightTheme,
  type PopoverAnchorRect,
} from '@spotlight/design-system';

import {
  WATCH_CHART_WINDOW_LABEL,
  WATCH_PILL_MODES,
  WATCH_PILL_MODE_HEADERS,
  WATCH_PILL_MODE_LABELS,
  type WatchPillMode,
} from '@/features/wishlist/watch-change';
import {
  WATCHLIST_CARD_FLEX,
  WATCHLIST_CHART_FLEX,
  WATCHLIST_COLUMN_GAP,
  WATCHLIST_PILL_COLUMN_WIDTH,
} from '@/features/wishlist/components/watchlist-row';

/*
  The Watchlist's column header ("G3"): CARD · 1M CHART · [PRICE ▾], each over
  its row column (same flex split and fixed pill width as the row). The third label opens a small menu to pick what the
  price pills show; tapping a pill cycles the same mode.
*/

const MENU_WIDTH = 200;
const MENU_ROW_HEIGHT = 40;
const SCREEN_MARGIN = spacing.xxs;
const ANCHOR_GAP = spacing.xxxs;

export type WatchlistColumnHeaderProps = {
  mode: WatchPillMode;
  onSelectMode: (mode: WatchPillMode) => void;
};

export function WatchlistColumnHeader({ mode, onSelectMode }: WatchlistColumnHeaderProps) {
  const theme = useSpotlightTheme();
  const triggerRef = useRef<View>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchor, setAnchor] = useState<PopoverAnchorRect | null>(null);

  const openMenu = () => {
    const node = triggerRef.current;
    if (node && typeof node.measureInWindow === 'function') {
      node.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
    }
    setMenuOpen(true);
  };

  return (
    <View style={styles.row} testID="wishlist-column-header">
      <View style={[styles.column, styles.cardColumn]} testID="wishlist-column-header-col-card">
        <AppText color="gray500" numberOfLines={1} testID="wishlist-column-header-card" variant="overlineMedium">
          CARD
        </AppText>
      </View>
      <View style={[styles.column, styles.chartColumn]} testID="wishlist-column-header-col-chart">
        <AppText color="gray500" numberOfLines={1} testID="wishlist-column-header-chart" variant="overlineMedium">
          {`${WATCH_CHART_WINDOW_LABEL} CHART`}
        </AppText>
      </View>
      <View style={styles.modeColumn} testID="wishlist-column-header-col-pill">
        <Pressable
          accessibilityHint="Choose what the price pills show"
          accessibilityLabel={`Pills show ${WATCH_PILL_MODE_LABELS[mode]}`}
          accessibilityRole="button"
          hitSlop={8}
          onPress={openMenu}
          ref={triggerRef}
          style={styles.modeTrigger}
          testID="wishlist-column-header-mode"
        >
          <AppText color="gray900" numberOfLines={1} testID="wishlist-column-header-mode-label" variant="overlineMedium">
            {WATCH_PILL_MODE_HEADERS[mode]}
          </AppText>
          <NavArrowDown color={theme.colors.gray900} height={12} strokeWidth={2} width={12} />
        </Pressable>
      </View>
      <WatchPillModeMenu
        anchor={anchor}
        onClose={() => setMenuOpen(false)}
        onSelect={(next) => {
          setMenuOpen(false);
          onSelectMode(next);
        }}
        selected={mode}
        visible={menuOpen}
      />
    </View>
  );
}

type WatchPillModeMenuProps = {
  visible: boolean;
  anchor: PopoverAnchorRect | null;
  selected: WatchPillMode;
  onSelect: (mode: WatchPillMode) => void;
  onClose: () => void;
};

/** Same anchored popover motion as the scanner's binder-layout menu. */
function WatchPillModeMenu({ visible, anchor, selected, onSelect, onClose }: WatchPillModeMenuProps) {
  const theme = useSpotlightTheme();
  const transition = usePopoverTransition(visible);
  if (!visible) {
    return null;
  }
  const screen = Dimensions.get('window');
  const cardHeight = WATCH_PILL_MODES.length * MENU_ROW_HEIGHT + spacing.xxs * 2;
  const anchorBottom = anchor ? anchor.y + anchor.height : spacing.xxxl * 3;
  const opensUp = anchor != null && anchorBottom + ANCHOR_GAP + cardHeight + SCREEN_MARGIN > screen.height;
  const verticalStyle = opensUp && anchor
    ? { bottom: screen.height - anchor.y + ANCHOR_GAP }
    : { top: anchorBottom + ANCHOR_GAP };
  // Right-aligned under the trigger, which sits at the row's right edge.
  const rawLeft = anchor ? anchor.x + anchor.width - MENU_WIDTH : screen.width - MENU_WIDTH - layout.pageGutter;
  const left = Math.max(SCREEN_MARGIN, Math.min(rawLeft, screen.width - MENU_WIDTH - SCREEN_MARGIN));
  const origin = popoverTransformOrigin({ anchor, cardLeft: left, cardWidth: MENU_WIDTH, opensUp });
  const close = () => transition.dismiss(onClose);

  return (
    <Modal animationType="none" onRequestClose={close} transparent visible>
      <Pressable
        accessibilityLabel="Close"
        accessibilityRole="button"
        onPress={close}
        style={StyleSheet.absoluteFill}
        testID="wishlist-pill-mode-menu-backdrop"
      />
      <PopoverSurface
        origin={origin}
        style={[styles.menu, shadows.card, { backgroundColor: theme.colors.gray0, left, ...verticalStyle }]}
        testID="wishlist-pill-mode-menu"
        transition={transition}
      >
        {WATCH_PILL_MODES.map((option) => {
          const isSelected = option === selected;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              key={option}
              onPress={() => transition.dismiss(() => onSelect(option))}
              style={({ pressed }) => [
                styles.menuRow,
                { backgroundColor: pressed ? theme.colors.gray100 : 'transparent' },
              ]}
              testID={`wishlist-pill-mode-menu-${option}`}
            >
              <AppText color="gray900" variant="control">{WATCH_PILL_MODE_LABELS[option]}</AppText>
              {isSelected ? <Check color={theme.colors.gray900} height={18} strokeWidth={2} width={18} /> : null}
            </Pressable>
          );
        })}
      </PopoverSurface>
    </Modal>
  );
}

const styles = StyleSheet.create({
  cardColumn: {
    flexGrow: WATCHLIST_CARD_FLEX,
  },
  chartColumn: {
    flexGrow: WATCHLIST_CHART_FLEX,
  },
  column: {
    flexBasis: 0,
    flexShrink: 1,
    minWidth: 0,
  },
  menu: {
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    overflow: 'hidden',
    paddingHorizontal: spacing.xxs,
    paddingVertical: spacing.xxs,
    position: 'absolute',
    width: MENU_WIDTH,
  },
  menuRow: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    flexDirection: 'row',
    height: MENU_ROW_HEIGHT,
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
  },
  // Can be wider than the pill ("TO TARGET ▾"); it grows leftward over the chart's label space.
  modeColumn: {
    alignItems: 'flex-end',
    flexShrink: 0,
    minWidth: WATCHLIST_PILL_COLUMN_WIDTH,
  },
  modeTrigger: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: WATCHLIST_COLUMN_GAP,
    paddingBottom: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
  },
});
