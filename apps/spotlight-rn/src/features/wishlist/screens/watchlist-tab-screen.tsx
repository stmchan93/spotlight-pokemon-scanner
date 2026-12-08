import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageTabs, glassNavBubbleSizes, layout, spacing, useSpotlightTheme, type PageTab } from '@spotlight/design-system';

import {
  CollapsibleTabPager,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';
import { useTabPagerInnerPosition } from '@/components/tab-pager/tab-pager-page-context';
import { useTabsPage } from '@/contexts/tabs-page-context';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { getAutomaticScrollInsetBottom } from '@/lib/tab-bar-insets';
import {
  useAssistantPageContext,
  type AssistantPageExtra,
} from '@/features/assistant/page-context/assistant-page-context';
import { LIVE_SHOW_CHIP_HEIGHT, LiveShowChip, LiveShowPill } from '@/features/events/components/live-show-pill';
import {
  LIVE_SHOW_PILL_GAP,
  liveShowPillOffset,
  useLiveShowPill,
} from '@/features/events/hooks/use-live-show-pill';
import { MarketAnalyticsPage } from '@/features/market/screens/market-analytics-page';
import { WatchlistPage } from '@/features/wishlist/screens/wishlist-screen';
import { WATCHLIST_PAGE_TABS, type WatchlistPageTab } from '@/lib/watchlist-tab';


const TABS: readonly PageTab<WatchlistPageTab>[] = [
  { value: 'watchlist', label: 'Watchlist' },
  { value: 'market', label: 'Market Analytics' },
];

type WatchlistTabScreenProps = {
  /** A page the route asked for (`/wishlist?tab=market`). */
  requestedTab?: WatchlistPageTab | null;
  /** Called once `requestedTab` is applied, so the route can clear its param. */
  onRequestedTabHandled?: () => void;
  testID?: string;
};

/**
 * The WATCHLIST bottom tab: WATCHLIST and MARKET ANALYTICS under one underline
 * rail, the same rail and drag-following pages Home's profile tabs use.
 * MARKET ANALYTICS mounts on first visit, so opening the tab reads only the
 * watchlist.
 */
export function WatchlistTabScreen({
  requestedTab = null,
  onRequestedTabHandled,
  testID = 'watchlist-tab',
}: WatchlistTabScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const { activePage } = useTabsPage();
  const [activeTab, setActiveTab] = useState<WatchlistPageTab>('watchlist');
  // Read by selectTab so its identity stays stable (the route effect depends on it).
  const activeTabRef = useRef<WatchlistPageTab>('watchlist');
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<WatchlistPageTab>>(() => new Set(['watchlist']));
  const [isWatchlistEditing, setIsWatchlistEditing] = useState(false);
  // MARKET ANALYTICS' zoomed set owns right swipes (back to the overview), not this pager.
  const [isMarketZoomed, setIsMarketZoomed] = useState(false);

  const selectTab = useCallback((next: WatchlistPageTab) => {
    if (next !== activeTabRef.current) {
      capturePostHogEvent(AnalyticsEvent.watchlistPageTabSelected, { tab: next });
    }
    activeTabRef.current = next;
    setActiveTab(next);
    setVisitedTabs((current) => (current.has(next) ? current : new Set(current).add(next)));
  }, []);

  useEffect(() => {
    if (!requestedTab) {
      return;
    }
    selectTab(requestedTab);
    onRequestedTabHandled?.();
  }, [onRequestedTabHandled, requestedTab, selectTab]);

  useTabPagerInnerPosition({
    count: WATCHLIST_PAGE_TABS.length,
    index: WATCHLIST_PAGE_TABS.indexOf(activeTab),
  });

  // MARKET ANALYTICS publishes its game/window/zoomed set while it is on screen;
  // WATCHLIST falls through to the route's own context (`/wishlist`).
  const marketAssistantContextRef = useRef<AssistantPageExtra | null>(null);
  useAssistantPageContext(() => (activeTab === 'market' ? marketAssistantContextRef.current : null));

  const watchlistScrollRef = useRef<CollapsibleScrollTarget>(null);
  const marketScrollRef = useRef<CollapsibleScrollTarget>(null);
  const pageRefs = useMemo(
    () => ({ watchlist: watchlistScrollRef, market: marketScrollRef }),
    [],
  );

  const isPageActive = activePage === 'portfolio';
  // No top buttons here: the LIVE show pill sits 8 under the safe area, the rail 12 under it.
  const liveShowPill = useLiveShowPill();
  const headerHeight = insets.top + spacing.xs + liveShowPillOffset(liveShowPill);

  const renderPage = (tab: WatchlistPageTab, page: CollapsiblePageProps) => {
    if (!visitedTabs.has(tab)) {
      return <View style={styles.fill} testID={`${testID}-${tab}-placeholder`} />;
    }
    if (tab === 'market') {
      return (
        <MarketAnalyticsPage
          assistantContextRef={marketAssistantContextRef}
          onZoomedChange={setIsMarketZoomed}
          page={page}
          scrollRef={marketScrollRef}
          testID={`${testID}-market-page`}
        />
      );
    }
    return (
      <WatchlistPage
        isActive={isPageActive && activeTab === 'watchlist'}
        onEditModeChange={setIsWatchlistEditing}
        page={page}
        scrollRef={watchlistScrollRef}
      />
    );
  };

  return (
    <SafeAreaView
      edges={['left', 'right']}
      style={[styles.fill, { backgroundColor: theme.colors.gray0 }]}
      testID={testID}
    >
      <CollapsibleTabPager
        // UIKit's bottom (home-indicator) inset, netted out of the pages'
        // minHeight floor like the top one below; see the prop.
        contentInsetBottom={getAutomaticScrollInsetBottom()}
        // Pages run `contentInsetAdjustmentBehavior="automatic"`, so UIKit already
        // insets them by the top safe area; the chrome must not reserve it twice.
        contentInsetTop={Platform.OS === 'ios' ? insets.top : 0}
        disabled={isWatchlistEditing || (activeTab === 'market' && isMarketZoomed)}
        header={(
          // No toolbar (the SCAN pill was removed, owner 2026-11-30): just the
          // safe area plus a little air above the WATCHLIST | MARKET ANALYTICS rail.
          <View style={{ backgroundColor: theme.colors.gray0, height: headerHeight }} testID={`${testID}-header`}>
            {liveShowPill.visible ? (
              <LiveShowPill
                pill={liveShowPill}
                style={[styles.livePill, { top: insets.top + LIVE_SHOW_PILL_GAP }]}
                testID={`${testID}-live-show-pill`}
              />
            ) : null}
          </View>
        )}
        onChange={selectTab}
        order={WATCHLIST_PAGE_TABS}
        pageRefs={pageRefs}
        // Same height as the header, so nothing collapses and the rail stays put.
        pinnedTopInset={headerHeight}
        renderPage={renderPage}
        tabBar={
          <View style={{ backgroundColor: theme.colors.gray0 }}>
            <PageTabs
              onChange={selectTab}
              tabs={TABS}
              testID={`${testID}-tabs`}
              uppercase
              value={activeTab}
              variant="underline"
            />
          </View>
        }
        testID={`${testID}-pager`}
        value={activeTab}
      />
      {/* Collapsed: top-right, centred on the row where other tabs' buttons sit; above the rail. */}
      <LiveShowChip
        pill={liveShowPill}
        style={[
          styles.liveChip,
          { top: insets.top + (glassNavBubbleSizes.medium - LIVE_SHOW_CHIP_HEIGHT) / 2 },
        ]}
        testID={`${testID}-live-show-chip`}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  livePill: {
    left: layout.pageGutter,
    position: 'absolute',
    right: layout.pageGutter,
  },
  liveChip: {
    position: 'absolute',
    right: layout.pageGutter,
    zIndex: 5,
  },
});
