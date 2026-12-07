import { Bell } from 'iconoir-react-native';
import { useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  PageTabs,
  SearchEntryPill,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  spacing,
  useSpotlightTheme,
  type PageTab,
} from '@spotlight/design-system';

import { EkalightAiSparkle } from '@/components/ekalight-ai-glyph';
import { BadgedBubble } from '@/components/home-header';
import { TabReselectActiveContext } from '@/components/tab-pager/use-tab-reselect';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import {
  AI_SEARCH_ACCESSIBILITY_LABEL,
  AI_SEARCH_HINTS,
  AI_SEARCH_PLACEHOLDER,
} from '@/features/catalog/ai-search-copy';
import { HomeEventsPage } from '@/features/home/pages/events-page';
import { OverviewPage } from '@/features/home/pages/overview-page';
import { SocialPage } from '@/features/home/pages/social-page';
import { useUnreadNotificationCount } from '@/features/social/use-unread-notification-count';
import { tabSwitchHaptic } from '@/lib/haptics';
import { GUEST_HOME_TAB, SEARCH_PUSH_HREF, profileHref, type HomeTab } from '@/lib/home-tab';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { useInPageTabViewed } from '@/lib/observability/use-in-page-tab-viewed';

const HOME_TABS: readonly PageTab<HomeTab>[] = [
  { label: 'OVERVIEW', value: 'overview' },
  { label: 'SOCIAL', value: 'social' },
  // Figma 7073:24819 labels it SHOW; the value stays `events` for ?tab=events links.
  { label: 'CARD SHOWS', value: 'events' },
];

// Figma 7118:45358: 20pt flare at the pill's trailing edge.
const AI_FLARE_SIZE = 20;

export const HOME_SEARCH_LABEL = AI_SEARCH_PLACEHOLDER;

type HomeScreenProps = {
  /** `/?tab=overview|social|events`: selected when it changes, then handed back. */
  requestedTab?: HomeTab | null;
  onRequestedTabHandled?: () => void;
};

/**
 * HOME in the new tab layout (Figma 7104:36581 / 6977:9085 / 7073:24819): the AI search
 * pill + bell, then OVERVIEW · SOCIAL · SHOW. Guests get SHOW only; the
 * other tabs, search and the bell ask them to sign in.
 */
export function HomeScreen({ onRequestedTabHandled, requestedTab = null }: HomeScreenProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { isGuest, openLogin } = useGuestGate();
  const unreadCount = useUnreadNotificationCount();
  const [tab, setTab] = useState<HomeTab>(isGuest ? GUEST_HOME_TAB : 'overview');
  // Pages mount on first visit and stay mounted, so switching back keeps scroll and data.
  const [visited, setVisited] = useState<ReadonlySet<HomeTab>>(() => new Set([tab]));

  useInPageTabViewed(AnalyticsEvent.homeTabViewed, tab);

  const selectTab = useCallback(
    (next: HomeTab) => {
      if (isGuest && next !== GUEST_HOME_TAB) {
        openLogin();
        return;
      }
      setTab(next);
      setVisited((current) => (current.has(next) ? current : new Set(current).add(next)));
    },
    [isGuest, openLogin],
  );

  // A guest who signs out mid-session falls back to the tab they may see.
  useEffect(() => {
    if (isGuest && tab !== GUEST_HOME_TAB) {
      selectTab(GUEST_HOME_TAB);
    }
  }, [isGuest, selectTab, tab]);

  useEffect(() => {
    if (!requestedTab) {
      return;
    }
    selectTab(requestedTab);
    onRequestedTabHandled?.();
  }, [onRequestedTabHandled, requestedTab, selectTab]);

  const openSearch = useCallback(() => {
    if (isGuest) {
      openLogin();
      return;
    }
    router.push(SEARCH_PUSH_HREF as Href);
  }, [isGuest, openLogin, router]);

  const openNotifications = useCallback(() => {
    if (isGuest) {
      openLogin();
      return;
    }
    router.push('/notifications' as Href);
  }, [isGuest, openLogin, router]);

  const openTrending = useCallback(() => {
    router.push('/trending' as Href);
  }, [router]);
  const openCollection = useCallback(() => {
    router.navigate(profileHref('collection') as Href);
  }, [router]);
  const openEvents = useCallback(() => selectTab('events'), [selectTab]);
  // A user's tap on the top tabs ticks; links and the guest fallback select silently.
  const pressTab = useCallback(
    (next: HomeTab) => {
      if (next !== tab && (!isGuest || next === GUEST_HOME_TAB)) {
        tabSwitchHaptic();
      }
      selectTab(next);
    },
    [isGuest, selectTab, tab],
  );

  const renderPage = (page: HomeTab): ReactNode => {
    switch (page) {
      case 'overview':
        return (
          <OverviewPage
            onOpenCollection={openCollection}
            onViewAllCards={openTrending}
            onViewAllSealed={openSearch}
            onViewAllShows={openEvents}
            testID="home-overview"
          />
        );
      case 'social':
        return <SocialPage testID="home-social" />;
      case 'events':
        return <HomeEventsPage testID="home-events" />;
    }
  };

  return (
    <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: theme.colors.gray0 }]} testID="home-screen">
      <View style={[styles.header, { paddingHorizontal: theme.layout.pageGutter }]} testID="home-header">
        <SearchEntryPill
          accessibilityLabel={AI_SEARCH_ACCESSIBILITY_LABEL}
          hints={AI_SEARCH_HINTS}
          label={HOME_SEARCH_LABEL}
          onPress={openSearch}
          style={styles.search}
          testID="home-search"
          trailing={<EkalightAiSparkle size={AI_FLARE_SIZE} />}
          variant="ai"
        />
        <BadgedBubble
          accessibilityLabel={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
          badgeColor={theme.colors.dangerStrong}
          count={isGuest ? 0 : unreadCount}
          onPress={openNotifications}
          testID="home-notifications"
        >
          <Bell
            color={theme.colors.gray900}
            height={glassNavBubbleGlyphSize}
            strokeWidth={glassNavBubbleGlyphStrokeWidth}
            width={glassNavBubbleGlyphSize}
          />
        </BadgedBubble>
      </View>
      {/* No fill behind the tabs (owner 2026-12-06); 16 above them. PageTabs draws the 0.5 gray-300 rail. */}
      <View style={styles.tabsSheet} testID="home-tabs-sheet">
        <PageTabs
          align="gutter-flush"
          onChange={pressTab}
          tabs={HOME_TABS}
          testID="home-tabs"
          value={tab}
          variant="underline"
        />
      </View>
      <View style={styles.pages}>
        {HOME_TABS.map(({ value }) =>
          visited.has(value) ? (
            <View
              key={value}
              style={[styles.page, value === tab ? null : styles.hidden]}
              testID={`home-page-${value}`}
            >
              {/* Only the visible page scrolls to top when HOME is tapped again. */}
              <TabReselectActiveContext.Provider value={value === tab}>
                {renderPage(value)}
              </TabReselectActiveContext.Provider>
            </View>
          ) : null,
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  hidden: {
    display: 'none',
  },
  page: {
    flex: 1,
  },
  pages: {
    flex: 1,
  },
  root: {
    flex: 1,
  },
  search: {
    flex: 1,
  },
  tabsSheet: {
    paddingTop: spacing.sm,
  },
});
