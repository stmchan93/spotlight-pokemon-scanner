import { type ComponentProps, type ReactElement, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import {
  CARD_GAMES,
  MOCK_ASSISTANT_SEED_THREAD_ID,
  MOCK_ASSISTANT_SLAB_THREAD_ID,
  type SpotlightRepository,
} from '@spotlight/api-client';
import { ProgressBar, Text, colors, spacing, textStyles } from '@spotlight/design-system';

import { StaticTabsPageProvider } from '@/contexts/tabs-page-context';
import { AssistantScreen } from '@/features/assistant/screens/assistant-screen';
import { SignedOutFlow } from '@/features/auth/components/signed-out-flow';
import { AccountScreen } from '@/features/auth/screens/account-screen';
import { ChangePasswordScreen } from '@/features/auth/screens/change-password-screen';
import { clearCardDetailCache } from '@/features/cards/card-detail-prefetch';
import { CardSimilarSection } from '@/features/cards/components/card-similar-section';
import { CardDetailScreen } from '@/features/cards/screens/card-detail-screen';
import { PriceScrubChart } from '@/features/cards/components/price-scrub-chart';
import { ScanCandidateReviewScreen } from '@/features/cards/screens/scan-candidate-review-screen';
import { CatalogSearchFilterSheet, type SearchFilters } from '@/features/catalog/components/catalog-search-filter-sheet';
import { CatalogSearchScreen } from '@/features/catalog/screens/catalog-search-screen';
import { ExpansionBrowserScreen } from '@/features/catalog/screens/expansion-browser-screen';
import { SearchSurface } from '@/features/catalog/search-surface';
import { DEFAULT_SEARCH_FILTERS, setSessionSearchFilters } from '@/features/catalog/search-filters';
import { addRecentSearch, clearRecentSearches } from '@/features/catalog/recent-searches-store';
import { ExpansionDetailScreen } from '@/features/catalog/screens/expansion-detail-screen';
import { EventDetailScreen } from '@/features/events/screens/event-detail-screen';
import { EventsScreen } from '@/features/events/screens/events-screen';
import { setCardsToCheckOverride } from '@/features/grading/cards-to-check-flag';
import { resetGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { resetGradingCheckSession } from '@/features/grading/grading-check-session';
import { resetGradingCandidates } from '@/features/grading/use-grading-candidates';
import { GradingCandidatesScreen } from '@/features/grading/screens/grading-candidates-screen';
import { GradingCheckScreen } from '@/features/grading/screens/grading-check-screen';
import { GradingCardScreen } from '@/features/grading/screens/grading-card-screen';
import { GradingPlanScreen } from '@/features/grading/screens/grading-plan-screen';
import { InsightsScreen } from '@/features/insights/screens/insights-screen';
import { clearProEntitlements, setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';
import { PaywallScreen, type PaywallServices } from '@/features/monetization/screens/paywall-screen';
import { InventoryBrowserScreen } from '@/features/inventory/screens/inventory-browser-screen';
import { ComingUpBlock } from '@/features/meta-feed/components/coming-up-block';
import { HotCardsBlock } from '@/features/meta-feed/components/hot-cards-block';
import { MetaPulseBlock } from '@/features/meta-feed/components/meta-pulse-block';
import { NewsBlock } from '@/features/meta-feed/components/news-block';
import { SetSpotlightBlock } from '@/features/meta-feed/components/set-spotlight-block';
import {
  CALENDAR_BLOCK_LIMIT,
  NEWS_FEED_BLOCK_LIMIT,
  useCalendar,
  useHotCards,
  useMetaExposure,
  useMetaPulse,
  useNewsFeed,
  useSetSpotlight,
} from '@/features/meta-feed/hooks/use-meta-feed';
import { CalendarScreen } from '@/features/meta-feed/screens/calendar-screen';
import { MetaGroupScreen } from '@/features/meta-feed/screens/meta-group-screen';
import { MetaScreen } from '@/features/meta-feed/screens/meta-screen';
import { NewsScreen } from '@/features/meta-feed/screens/news-screen';
import { SetSpotlightScreen } from '@/features/meta-feed/screens/set-spotlight-screen';
import type { CollapsibleScrollTarget } from '@/components/page-tab-pager';
import { MarketAnalyticsPage } from '@/features/market/screens/market-analytics-page';
import type { ZoomedSet } from '@/features/market/components/set-performance-view';
import { PortfolioScreen } from '@/features/portfolio/screens/portfolio-screen';
import { HomeScreen } from '@/features/home/screens/home-screen';
import { SalesHistoryScreen } from '@/features/portfolio/screens/sales-history-screen';
import { setDevProfileOverrides } from '@/features/profile/profile-service';
import { EditProfileScreen } from '@/features/profile/screens/edit-profile-screen';
import { SettingsScreen } from '@/features/settings/screens/settings-screen';
import { FollowListScreen } from '@/features/profile/screens/follow-list-screen';
import { PublicProfileScreen } from '@/features/profile/screens/public-profile-screen';
import { TopTrendsBlock } from '@/features/market/components/top-trends-block';
import { setDevDmOverrides } from '@/features/social/dm-service';
import { BlockedAccountsScreen } from '@/features/social/screens/blocked-accounts-screen';
import { DmInboxScreen } from '@/features/social/screens/dm-inbox-screen';
import { DmThreadScreen } from '@/features/social/screens/dm-thread-screen';
import { FeedScreen } from '@/features/social/screens/feed-screen';
import { NewPostScreen } from '@/features/social/screens/new-post-screen';
import { NotificationsScreen } from '@/features/social/screens/notifications-screen';
import { PostDetailScreen } from '@/features/social/screens/post-detail-screen';
import { setDevFeedItemsOverride, setDevSocialOverrides } from '@/features/social/social-service';
import { useTopMovers } from '@/features/market/use-top-movers';
import { TargetPriceSheet } from '@/features/wishlist/components/target-price-sheet';
import { WishlistScreen } from '@/features/wishlist/screens/wishlist-screen';
import { WatchlistTabScreen } from '@/features/wishlist/screens/watchlist-tab-screen';
import {
  createDevRepository,
  type DevGradingCandidates,
  DEV_EXPANSION_ID,
  DEV_EXPANSION_NAME,
  DEV_GRADED_CARD_ID,
  DEV_SEALED_CARD_ID,
  DEV_SEARCH_QUERY,
} from '@/dev/dev-repository';
import { DEV_FEED_FOLLOWED_AUTHOR_ID, devFeedItems, devFeedNews } from '@/dev/dev-feed-data';
import { devImageUriForUrl } from '@/dev/dev-fixtures';
import { candidateFor, DevScannerScreen, devScannerPricingMatrices } from '@/dev/dev-scanner-screen';
import { DEV_SCAN_BINDER, DEV_SCAN_SINGLE } from '@/dev/dev-scanner-fixtures';
import { DevPackRipScreen } from '@/dev/dev-pack-rip';
import {
  DEV_CONVERSATION_ID,
  DEV_POST_ID,
  DEV_PROFILE_HANDLE,
  DEV_PROFILE_ID,
  devDmOverrides,
  devProfile,
  devProfileOverrides,
  devSearchCollectorOverrides,
  devSocialOverrides,
  DEV_COLLECTORS_QUERY,
} from '@/dev/dev-social-data';
import { AppProviders, useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

/**
 * Dev-only host behind `spotlight://dev/<screen>` (see `app/dev/[screen].tsx`).
 *
 * Renders the REAL container screens inside a nested `AppProviders` whose
 * repository is the seeded mock from `dev-repository.ts` — `useAppServices()`
 * reads the nearest provider, so the subtree fetches deterministic data while
 * production paths stay untouched. Used by the /sync-design workflow to take
 * pixel-reproducible simulator screenshots (registry entries are listed in
 * design-map.json at the repo root).
 *
 * Adding a screen = one registry entry below + a design-map.json deepLink.
 */
const devScreens: Record<string, () => ReactElement> = {
  // Card must exist in mock-data's `mockCardDetails` (sm7-1, mcdonalds25-21,
  // xyp-111) or the PDP renders its error state. Two PDP states, per the Figma
  // sections: UNOWNED browse (ADD ITEM/SHARE footer, trend list) and OWNED
  // edit-in-place (Inventory panel, SAVE/CANCEL footer).
  'card-detail': () => <CardDetailScreen cardId="sm7-1" onBack={() => undefined} />,
  // Figma 6322:9011 — sits below the PDP fold, so it gets its own route.
  'card-similar': () => <DevCardSimilarScreen />,
  // Figma 5476:7127 / 5528:730 — mock feed from MockSpotlightRepository.
  events: () => <EventsScreen />,
  'event-detail': () => <EventDetailScreen eventId="hawaii-2026-10" onBack={() => undefined} />,
  'card-detail-owned': () => (
    <CardDetailScreen cardId="mcdonalds25-21" onBack={() => undefined} />
  ),
  // Sealed product PDP (ETB): no number/configurator/add/watch; served by the
  // dev repository's sealed override, not mock-data.
  'card-detail-sealed': () => (
    <CardDetailScreen cardId={DEV_SEALED_CARD_ID} onBack={() => undefined} />
  ),
  // App Store screenshots: the PDP opened on the PSA lane, so the Price Trend
  // block shows the full PSA 10 → PSA 1 ladder under the eBay mark. Served by
  // the dev repository's graded override (gradedReference picks the lane).
  'price-trend-graded': () => (
    <CardDetailScreen cardId={DEV_GRADED_CARD_ID} onBack={() => undefined} />
  ),
  // Feed data comes from the social-service override installed on mount below,
  // not the mock repository — the feed reads Supabase-direct.
  feed: () => <FeedScreen />,
  'feed-empty': () => <FeedScreen />,
  // YOUR POSTS: the dev viewer's posts + reposts from the social fixtures.
  'feed-your-posts': () => <FeedScreen initialTab="yourPosts" />,
  insights: () => <InsightsScreen />,
  portfolio: () => <PortfolioScreen />,
  // Home → FOR YOU (the default tab).
  home: () => <HomeScreen />,
  // Home → CARD SHOWS (Figma 7347:6232).
  'home-events': () => <HomeScreen requestedTab="events" />,
  // Home's other profile tabs (Figma 6642:5964 + owner, 2026-11-22), opened the
  // way `/?tab=…` opens them.
  'portfolio-masterset': () => <PortfolioScreen requestedProfileTab="masterset" />,
  'portfolio-watchlist': () => <PortfolioScreen requestedProfileTab="watchlist" />,
  'portfolio-market': () => <PortfolioScreen requestedProfileTab="market" />,
  // Profile → CARD SHOWS (Figma 7373:17283).
  'portfolio-events': () => <PortfolioScreen requestedProfileTab="events" />,
  // The WATCHLIST bottom tab's two pages (Figma 6775:16938).
  'watchlist-tab': () => <WatchlistTabScreen />,
  'watchlist-tab-market': () => <WatchlistTabScreen requestedTab="market" />,
  // Market Analytics alone, scrolled to the falling sets (the sim has no
  // scroll input), a zoomed set, a plain-name ranking and a sentence ranking.
  'market-analytics': () => <DevMarketAnalytics />,
  'market-analytics-sets': () => <DevMarketAnalytics scrollY={700} />,
  'market-analytics-set': () => (
    <DevMarketAnalytics zoomedSet={{ setId: 'sv8', game: 'pokemon', name: 'Surging Sparks', logoUrl: null }} />
  ),
  // The zoomed set scrolled to its full card list (sub-$1 bulk, unpriced and unmoved rows).
  'market-analytics-set-cards': () => (
    <DevMarketAnalytics
      scrollY={480}
      zoomedSet={{ setId: 'sv8', game: 'pokemon', name: 'Surging Sparks', logoUrl: null }}
    />
  ),
  'market-analytics-search-name': () => <DevMarketAnalytics query="surging" />,
  'market-analytics-search': () => <DevMarketAnalytics query="top 20 charizard gainers 90 days" />,
  'card-detail-price-position': () => <CardDetailScreen cardId="sm7-1" onBack={() => undefined} />,
  // PDP price chart with a $20 watch target the series runs through (label placement).
  'price-chart-target': () => <DevPriceChartTarget />,
  // Ask Ekalight on the mock repository: empty chat (Home), the seeded saved
  // thread, and the Scanner entry with two tray cards as context.
  assistant: () => <AssistantScreen onBack={() => undefined} onOpenCard={() => undefined} source="home" />,
  'assistant-thread': () => (
    <AssistantScreen
      initialThreadId={MOCK_ASSISTANT_SEED_THREAD_ID}
      onBack={() => undefined}
      onOpenCard={() => undefined}
      source="home"
    />
  ),
  // A raw copy beside its slabs (CGC/PSA/BGS templates + a vector-fallback grader).
  'assistant-slabs': () => (
    <AssistantScreen
      initialThreadId={MOCK_ASSISTANT_SLAB_THREAD_ID}
      onBack={() => undefined}
      onOpenCard={() => undefined}
      source="home"
    />
  ),
  'assistant-scanner': () => (
    <AssistantScreen
      cardIds={['xyp-111', 'mcdonalds25-21']}
      onBack={() => undefined}
      onOpenCard={() => undefined}
      source="scanner"
    />
  ),
  // The Top Trends section alone (Figma 4969:4101), fed by the dev
  // repository's `getTopMovers` — the feed route also carries it, but this
  // isolates the block for a tight diff against the "Title content" frame.
  'top-trends': () => <DevTopTrendsScreen />,
  // The meta feed blocks alone, in feed order, fed by the mock
  // repository's meta feed reads (docs/meta-feed-mockup/Main.dc.html). The
  // feed route carries them too, around Top Trends.
  'meta-blocks': () => <DevMetaBlocksScreen />,
  // The pages those blocks open (docs/meta-feed-mockup/Meta, Set, News.dc.html;
  // v2/MetaV4, GroupV6, CalendarV5.dc.html).
  meta: () => <MetaScreen onBack={() => undefined} onOpenGroup={() => undefined} />,
  'meta-group': () => (
    <MetaGroupScreen
      groupKey="vintage:graded:psa10"
      onBack={() => undefined}
      onOpenCard={() => undefined}
    />
  ),
  calendar: () => <CalendarScreen onBack={() => undefined} onOpenEvent={() => undefined} />,
  'set-spotlight': () => (
    <SetSpotlightScreen onBack={() => undefined} onOpenCard={() => undefined} setId="cel25" />
  ),
  news: () => <NewsScreen onBack={() => undefined} onOpenCard={() => undefined} />,
  wishlist: () => <WishlistScreen />,
  // Zero watches: the teaching empty state (repository built without favorites).
  'watchlist-empty': () => <WishlistScreen />,
  // The watchlist target sheet over the PDP: the optional post-Watch prompt
  // and the edit sheet a Watchlist long-press opens.
  'target-sheet': () => <DevTargetSheetScreen mode="afterWatch" />,
  'target-sheet-edit': () => <DevTargetSheetScreen mode="edit" />,
  // App Store screenshots: the real scanner over a still photo (the simulator
  // has no camera), tray pre-filled from dev-scanner-fixtures.ts. Single card
  // in the reticle, and the 3x3 binder page with all nine rows.
  scanner: () => <DevScannerScreen mode="single" />,
  'scanner-binder': () => <DevScannerScreen mode="binder" />,
  'pack-rip': () => <DevPackRipScreen />,
  // ── Typography audit routes (2026-10-18). Repository-backed screens read the
  // seeded mock; the Supabase-backed social screens read the fixtures installed
  // through the services' setDev*Overrides seams (see dev-social-data.ts).
  inventory: () => <InventoryBrowserScreen onBack={noop} onOpenAddCard={noop} onOpenEntry={noop} />,
  'sales-history': () => <SalesHistoryScreen onBack={noop} />,
  // Form fields come from the auth provider's test user (EXPO_PUBLIC_DEV_SCREENS=1
  // signs it in), so name is filled and bio/location/link show their placeholders.
  'edit-profile': () => <EditProfileScreen />,
  // The gear on Home (Figma 6642:6202); replaced the hamburger drawer.
  settings: () => <SettingsScreen />,
  'public-profile': () => <PublicProfileScreen handle={DEV_PROFILE_HANDLE} onBack={noop} />,
  // The same profile WITH a cover photo (Figma 7373:15018's header variant).
  'public-profile-cover': () => <PublicProfileScreen handle={DEV_PROFILE_HANDLE} onBack={noop} />,
  'follow-list': () => <FollowListScreen mode="followers" onBack={noop} userID={DEV_PROFILE_ID} />,
  'post-detail': () => <PostDetailScreen postId={DEV_POST_ID} />,
  'new-post': () => <NewPostScreen />,
  notifications: () => <NotificationsScreen />,
  messages: () => <DmInboxScreen />,
  conversation: () => (
    <DmThreadScreen
      conversationId={DEV_CONVERSATION_ID}
      otherUser={{
        avatarUrl: null,
        displayName: devProfile.displayName,
        handle: devProfile.handle,
        userId: devProfile.userID,
      }}
      title={devProfile.displayName ?? undefined}
    />
  ),
  // "Treecko" matches five mock catalog rows; `onSelectGame` turns the browse grid on.
  'catalog-search': () => (
    <CatalogSearchScreen initialQuery="Treecko" onClose={noop} onOpenCard={noop} onSelectGame={noop} />
  ),
  // Search landing (Figma 6597:5654): SINGLES + SEALED rails, the first three sets with progress.
  'expansion-browser': () => (
    <ExpansionBrowserScreen onClose={noop} onOpenCard={noop} onSelectExpansion={noop} />
  ),
  // Search as the bottom-bar TAB (Figma 6642:12483 CARDS / 6642:14400 PEOPLE):
  // no close / Ask button, CARDS | PEOPLE tabs, filter button. PEOPLE reads the
  // dev profile fixtures and the mock's top holdings.
  'search-cards': () => (
    <ExpansionBrowserScreen mode="tab" onClose={noop} onOpenCard={noop} onSelectExpansion={noop} />
  ),
  // Search's filter sheet (Figma 6813:15189), opened on its GRADED state with
  // PSA 10 / 9.5 picked, a sort, two games and a price range.
  'search-filter-sheet': () => <DevSearchFilterSheetScreen />,
  // The sheet's other states: nothing picked (6808:13144), UNGRADED with its checklist (6808:13146).
  'search-filter-sheet-default': () => <DevSearchFilterSheetScreen initial={DEFAULT_SEARCH_FILTERS} key="default" />,
  'search-filter-sheet-ungraded': () => <DevSearchFilterSheetScreen initial={DEV_SEARCH_FILTERS_UNGRADED} key="ungraded" />,
  // Search as the bottom-bar tab (Figma 6813:16067 flow): landing 16172,
  // FOCUSED 16128, TYPING 16068; results CARDS 6813:13617, SEALED 13782,
  // COLLECTORS 13905. Session filters cleared; recent searches seeded.
  search: () => <DevSearchScreen />,
  'search-focused': () => <DevSearchScreen initialFocusText="" />,
  'search-typing': () => <DevSearchScreen initialFocusText="Gen" />,
  'search-results': () => <DevSearchScreen initialQuery={DEV_SEARCH_QUERY} />,
  // RESULTS with applied-filter chips under the field (Figma 6813:15572).
  'search-results-filtered': () => <DevSearchScreen filters={DEV_SEARCH_FILTERS_APPLIED} initialQuery={DEV_SEARCH_QUERY} />,
  'search-results-sealed': () => <DevSearchScreen initialQuery={DEV_SEARCH_QUERY} initialTab="sealed" />,
  'search-results-collectors': () => <DevSearchScreen initialQuery={DEV_COLLECTORS_QUERY} initialTab="people" />,
  'search-people': () => (
    <ExpansionBrowserScreen
      initialSearchTab="people"
      mode="tab"
      onClose={noop}
      onOpenCard={noop}
      onSelectExpansion={noop}
    />
  ),
  // Set page (Figma 6425:3296): faded unowned tiles, rarity chips, and Grovyle
  // (#003) held raw + PSA 10, so its − opens the "which copy?" sheet.
  'expansion-detail': () => (
    <ExpansionDetailScreen
      expansionId={DEV_EXPANSION_ID}
      expansionName={DEV_EXPANSION_NAME}
      onClose={noop}
      onOpenCard={noop}
    />
  ),
  login: () => <DevLoginScreen />,
  account: () => <AccountScreen />,
  'blocked-accounts': () => <BlockedAccountsScreen onBack={noop} />,
  'change-password': () => <ChangePasswordScreen />,
  'scan-review': () => <DevScanReviewScreen />,
  // Labeled 20pt bar (Figma 6607:8860) across fill widths: label fully on the
  // track, straddling the fill edge, fully on the fill, and both ends.
  'progress-bar': () => <DevProgressBarScreen />,
  // Grading agent (docs/grading-agent-plan-2026-11-29.md): card view per
  // verdict and the collection plan.
  'grading-card': () => (
    <GradingCardScreen
      cardId="sv2-232"
      cardNumber="232/193"
      imageUrl={devImageUriForUrl('https://images.pokemontcg.io/sv2/232.png')}
      name="Mega Dragonite"
      onClose={noop}
      setName="Paldea Evolved"
      source="card"
      variant="Holofoil"
    />
  ),
  'grading-card-sell-raw': () => (
    <GradingCardScreen
      cardId="sm7-1"
      cardNumber="001/096"
      imageUrl={devImageUriForUrl('https://images.pokemontcg.io/sm7/1.png')}
      name="Treecko"
      onClose={noop}
      setName="Celestial Storm"
      source="card"
      variant={null}
    />
  ),
  // PSA verdict with the "CGC: +$180 more, back ~6 weeks sooner" hint.
  'grading-card-alternative': () => (
    <GradingCardScreen
      cardId="swsh7-215"
      cardNumber="215/203"
      imageUrl={devImageUriForUrl('https://images.pokemontcg.io/swsh7/215.png')}
      name="Umbreon VMAX"
      onClose={noop}
      setName="Evolving Skies"
      source="card"
      variant="Holofoil"
    />
  ),
  'grading-plan': () => (
    <GradingPlanScreen onClose={noop} onOpenCard={noop} rawCardCount={87} source="collection" />
  ),
  // Cards to check (docs/grading-gems-plan-2026-12-29.md): the Collection button,
  // the list in each state, and one card's check. Fixtures: devGradingCandidates.
  'grading-candidates-button': () => <PortfolioScreen />,
  'grading-candidates-button-scan-more': () => <PortfolioScreen />,
  'grading-candidates-money': renderDevGradingCandidates,
  'grading-candidates-single': renderDevGradingCandidates,
  'grading-candidates-scan-more': renderDevGradingCandidates,
  'grading-candidates-caught-up': renderDevGradingCandidates,
  'grading-candidates-pending': renderDevGradingCandidates,
  'grading-candidates-over-limit': renderDevGradingCandidates,
  // The whole-collection answer: a free user's, then a Pro's.
  'grading-candidates-collection-free': renderDevGradingCandidates,
  'grading-candidates-collection-pro': renderDevGradingCandidates,
  // A best bet goes straight to its answer; Umbreon asks "How does yours look?".
  'grading-candidates-check': () => (
    <GradingCheckScreen
      cardId="base2-28"
      cardNumber="28/64"
      name="Vaporeon"
      onClose={noop}
      setName="Jungle"
      source="list"
      variant="Unlimited"
    />
  ),
  'grading-candidates-check-question': renderDevGradingQuestion,
  'grading-candidates-check-keep-raw': () => (
    <GradingCheckScreen
      cardId="sv3pt5-168"
      cardNumber="168/165"
      name="Charmander"
      onClose={noop}
      setName="151"
      source="list"
      variant="Holofoil"
    />
  ),
  // Free checks used up: opens the paywall route.
  'grading-candidates-check-over-limit': renderDevGradingQuestion,
  // Ekalight Pro (docs/ekalight-pro-revenuecat-plan-2026-11-29.md): the paywall's
  // states with mock store packages, and gated surfaces with the flag on.
  'paywall': () => <PaywallScreen onClose={noop} services={DEV_PAYWALL_SERVICES} source="settings" />,
  'paywall-pro': () => (
    <PaywallScreen
      onClose={noop}
      services={{ ...DEV_PAYWALL_SERVICES, managementUrl: async () => 'https://apps.apple.com/account/subscriptions' }}
      source="settings"
    />
  ),
  'paywall-guest': () => <PaywallScreen forceGuest onClose={noop} services={DEV_PAYWALL_SERVICES} source="settings" />,
  'paywall-preview': () => (
    <PaywallScreen onClose={noop} services={DEV_PAYWALL_UNAVAILABLE('staging')} source="settings" />
  ),
  'paywall-unavailable': () => (
    <PaywallScreen onClose={noop} services={DEV_PAYWALL_UNAVAILABLE('production')} source="settings" />
  ),
  'grading-plan-pro-locked': () => (
    <GradingPlanScreen onClose={noop} onOpenCard={noop} rawCardCount={87} source="collection" />
  ),
  'grading-card-pro-locked': () => (
    <GradingCardScreen
      cardId="swsh7-215"
      cardNumber="215/203"
      imageUrl={devImageUriForUrl('https://images.pokemontcg.io/swsh7/215.png')}
      name="Umbreon VMAX"
      onClose={noop}
      setName="Evolving Skies"
      source="card"
      variant="Holofoil"
    />
  ),
};

// Mock store packages (USD, as the store would format them) for the paywall dev screens.
const DEV_PAYWALL_SERVICES: Partial<PaywallServices> = {
  availability: () => 'available',
  loadPackages: async () => [
    { id: 'annual', kind: 'annual', title: 'Annual', priceString: '$39.99', periodSuffix: '/yr', trialText: '7-day free trial', priceAmount: 39.99 },
    { id: 'monthly', kind: 'monthly', title: 'Monthly', priceString: '$4.99', periodSuffix: '/mo', trialText: null, priceAmount: 4.99 },
  ],
  purchase: async () => ({ status: 'cancelled' }),
  restore: async () => ({ status: 'restored', pro: false }),
  managementUrl: async () => null,
};

function DEV_PAYWALL_UNAVAILABLE(appEnv: string): Partial<PaywallServices> {
  return { availability: () => 'no_module', appEnv: () => appEnv };
}

const DEV_SESSION_OWNER_KEY = 'dev-screens';

const DEV_PROGRESS_VALUES = [0, 0.08, 0.45, 0.5, 0.92, 1];

function DevProgressBarScreen() {
  return (
    <View style={{ backgroundColor: colors.gray0, flex: 1, gap: spacing.lg, padding: spacing.md, paddingTop: 120 }}>
      {DEV_PROGRESS_VALUES.map((fraction) => (
        <ProgressBar
          key={fraction}
          label={`${Math.round(fraction * 100)}%`}
          size="lg"
          track="accent"
          value={fraction}
        />
      ))}
    </View>
  );
}

function noop() {
  return undefined;
}

// All as a free user with the paywall on, except `-pro`.
const devGradingCandidates: Readonly<Record<string, DevGradingCandidates>> = {
  'grading-candidates-button': 'money',
  'grading-candidates-button-scan-more': 'scan_more',
  'grading-candidates-money': 'money',
  'grading-candidates-single': 'single',
  'grading-candidates-scan-more': 'scan_more',
  'grading-candidates-caught-up': 'caught_up',
  'grading-candidates-pending': 'pending',
  'grading-candidates-over-limit': 'over_limit',
  'grading-candidates-collection-free': 'collection',
  'grading-candidates-collection-pro': 'collection',
  'grading-candidates-check': 'money',
  'grading-candidates-check-question': 'money',
  'grading-candidates-check-keep-raw': 'caught_up',
  'grading-candidates-check-over-limit': 'over_limit',
};

function renderDevGradingCandidates() {
  return <GradingCandidatesScreen onClose={noop} onOpenCard={noop} onScan={noop} source="collection" />;
}

function renderDevGradingQuestion() {
  return (
    <GradingCheckScreen
      cardId="swsh7-215"
      cardNumber="215/203"
      name="Umbreon VMAX"
      onClose={noop}
      setName="Evolving Skies"
      source="list"
      variant="Holofoil"
    />
  );
}

// Mirrors app/(modal)/login.tsx: the signed-out stepper over the root auth
// provider's actions. Nothing is called until a button is tapped.
function DevLoginScreen() {
  const auth = useAuth();
  return (
    <SignedOutFlow
      appleSignInAvailable={auth.appleSignInAvailable}
      configurationIssue={auth.configurationIssue}
      emailAuth={auth}
      errorMessage={auth.errorMessage}
      isBusy={auth.isBusy}
      onAppleSignIn={noop}
      onClose={noop}
      onGoogleSignIn={noop}
    />
  );
}

function DevCardSimilarScreen() {
  const { spotlightRepository } = useAppServices();
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingHorizontal: 16, paddingTop: 75 }}>
      <CardSimilarSection cardId="sm7-1" enabled onPressCard={noop} repository={spotlightRepository} />
    </View>
  );
}

// The "N cards found" review the PDP opens from a scan: the hero fixture as the
// closest match over its own still, the binder cards as the similar rail.
function DevScanReviewScreen() {
  const similar = DEV_SCAN_BINDER.slice(0, 5).map(candidateFor);
  return (
    <ScanCandidateReviewScreen
      candidates={similar}
      closestMatch={candidateFor(DEV_SCAN_SINGLE)}
      normalizedImageDimensions={{ width: 630, height: 880 }}
      normalizedImageUri={Image.resolveAssetSource(DEV_SCAN_SINGLE.image)?.uri ?? null}
      onBack={noop}
      onOpenCandidate={noop}
      totalCount={similar.length + 1}
    />
  );
}

// Screens whose data comes from the Supabase-layer services rather than the
// repository. Their overrides are installed during render (see DevScreenHost).
const socialOverrideScreens = new Set([
  'feed-your-posts',
  'public-profile',
  'public-profile-cover',
  'search-people',
  'follow-list',
  'post-detail',
  'notifications',
  'messages',
  'conversation',
  'blocked-accounts',
]);

// A bundled landscape photo stands in for an uploaded cover.
const DEV_COVER_URI = Image.resolveAssetSource(require('../../assets/images/events/events-header.jpg'))?.uri ?? null;
const devCoverProfileOverrides = {
  ...devProfileOverrides,
  profiles: devProfileOverrides.profiles.map((candidate) =>
    candidate.userID === devProfile.userID ? { ...candidate, coverURL: DEV_COVER_URI } : candidate),
};

function setSocialOverridesInstalled(installed: boolean) {
  setDevSocialOverrides(installed ? devSocialOverrides : null);
  setDevProfileOverrides(installed ? devProfileOverrides : null);
  setDevDmOverrides(installed ? devDmOverrides : null);
}

const DEV_SEARCH_FILTERS: SearchFilters = {
  ...DEFAULT_SEARCH_FILTERS,
  condition: 'graded',
  games: ['pokemon', 'onepiece'],
  grades: { PSA: ['10', '9.5'] },
  priceMax: 1255,
  priceMin: 10,
  sort: 'price_asc',
};

const DEV_SEARCH_FILTERS_UNGRADED: SearchFilters = {
  ...DEV_SEARCH_FILTERS,
  condition: 'ungraded',
  grades: {},
};

// PRICE: LOW TO HIGH · a price range · POKÉMON · RAW, as the results frame draws them.
const DEV_SEARCH_FILTERS_APPLIED: SearchFilters = {
  ...DEFAULT_SEARCH_FILTERS,
  condition: 'ungraded',
  games: ['pokemon'],
  priceMax: 1255,
  priceMin: 10,
  sort: 'price_asc',
};

function DevSearchFilterSheetScreen({ initial = DEV_SEARCH_FILTERS }: { initial?: SearchFilters }) {
  const [filters, setFilters] = useState<SearchFilters>(initial);
  return (
    <>
      <SearchSurface mode="tab" />
      <CatalogSearchFilterSheet active={filters} games={CARD_GAMES} onApply={setFilters} onClose={noop} visible />
    </>
  );
}

// Three that match TYPING's "Gen", so it draws four suggestion rows with the card name.
const DEV_RECENT_SEARCHES = ['Gengar PSA 10', 'Gengar VMAX', 'Gengar ex'];

function DevSearchScreen({
  filters = DEFAULT_SEARCH_FILTERS,
  ...props
}: Omit<ComponentProps<typeof SearchSurface>, 'mode'> & { filters?: SearchFilters }) {
  const { sessionOwnerKey } = useAppServices();
  // Applied filters live for the app session; start the dev route from `filters`.
  useEffect(() => {
    setSessionSearchFilters(filters);
    clearRecentSearches(sessionOwnerKey);
    [...DEV_RECENT_SEARCHES].reverse().forEach((query) => addRecentSearch(sessionOwnerKey, query));
  }, [filters, sessionOwnerKey]);
  return <SearchSurface mode="tab" {...props} />;
}

function DevTargetSheetScreen({ mode }: { mode: 'afterWatch' | 'edit' }) {
  return (
    <>
      <CardDetailScreen cardId="sm7-1" onBack={() => undefined} />
      <TargetPriceSheet
        entry={{
          cardId: 'sm7-1',
          watchVariant: null,
          watchKey: 'sm7-1|',
          cardNumber: '001/096',
          currencyCode: 'USD',
          favoritedAt: '2026-09-23T00:00:00.000Z',
          imageUrl: 'https://images.scrydex.com/pokemon/sm7-1/small',
          isOwned: false,
          largeImageUrl: null,
          marketPrice: 12.4,
          name: 'Treecko',
          setName: 'Celestial Storm',
          smallImageUrl: null,
          targetPriceCents: mode === 'edit' ? 1000 : null,
        }}
        mode={mode}
        onClose={() => undefined}
        onSubmit={async () => 'saved'}
      />
    </>
  );
}

function DevTopTrendsScreen() {
  const { movers, loading } = useTopMovers();
  return (
    <ScrollView
      contentContainerStyle={styles.topTrendsContent}
      style={styles.topTrends}
      testID="dev-top-trends"
    >
      <TopTrendsBlock loading={loading} movers={movers} onPressCard={() => undefined} />
    </ScrollView>
  );
}

function DevMetaBlocksScreen() {
  const pulse = useMetaPulse();
  const exposure = useMetaExposure();
  const hot = useHotCards();
  const spotlight = useSetSpotlight();
  const calendar = useCalendar({ limit: CALENDAR_BLOCK_LIMIT });
  const news = useNewsFeed({ limit: NEWS_FEED_BLOCK_LIMIT });
  const noop = () => undefined;
  return (
    <ScrollView
      contentContainerStyle={styles.topTrendsContent}
      style={styles.topTrends}
      testID="dev-meta-blocks"
    >
      <MetaPulseBlock exposure={exposure.data} onOpenGroup={noop} onOpenMeta={noop} pulse={pulse.data} />
      <HotCardsBlock hot={hot.data} onPressCard={noop} />
      <SetSpotlightBlock onOpenLink={noop} onOpenSet={noop} onPressCard={noop} spotlight={spotlight.data} />
      <ComingUpBlock feed={calendar.data} onOpenCalendar={noop} onOpenEvent={noop} />
      <NewsBlock feed={news.data} onOpenLink={noop} onOpenNews={noop} />
    </ScrollView>
  );
}

/** FOR YOU's news source on the feed routes: `devFeedNews` on `feed`, nothing on `feed-empty`. */
function withDevFeedNews(repository: SpotlightRepository, screen: string): SpotlightRepository {
  return new Proxy(repository, {
    get(target, property, receiver) {
      if (property === 'fetchNewsFeed') {
        return async () => ({ items: screen === 'feed' ? devFeedNews : [], nextCursor: null });
      }
      return Reflect.get(target, property, receiver);
    },
  });
}

export function DevScreenHost({ screen }: { screen: string }) {
  const [repository, setRepository] = useState<SpotlightRepository | null>(null);

  // Installed during render, not in an effect: a child screen's data effect
  // fires before this component's own effects, so an effect-installed
  // override misses the child's first fetch.
  if (screen === 'feed' || screen === 'feed-empty') {
    setDevFeedItemsOverride(screen === 'feed' ? devFeedItems : []);
    // FOR YOU's follow controls read the viewer's follow set: WabiSabi is followed.
    setDevProfileOverrides({
      profiles: [],
      followers: [],
      following: screen === 'feed' ? [{ ...devProfile, userID: DEV_FEED_FOLLOWED_AUTHOR_ID }] : [],
    });
  }
  if (socialOverrideScreens.has(screen)) {
    setSocialOverridesInstalled(true);
  }
  if (screen === 'search-results-collectors') {
    setDevProfileOverrides(devSearchCollectorOverrides);
  }
  if (screen === 'public-profile-cover') {
    setDevProfileOverrides(devCoverProfileOverrides);
  }

  useEffect(() => {
    let cancelled = false;
    // The PDP's module-level caches are keyed by cardId only — clear them so a
    // real session's data never bleeds into a dev screenshot (or vice versa).
    clearCardDetailCache();
    // Each dev screen's mock decides the paywall flag; never reuse another's.
    clearProEntitlements(DEV_SESSION_OWNER_KEY);
    setCardsToCheckOverride(screen.startsWith('grading-candidates') ? true : null);
    resetGradingCandidates();
    resetGradingCheckSession();
    if (screen === 'paywall-pro') {
      setRevenueCatPro(DEV_SESSION_OWNER_KEY, true);
    }
    void createDevRepository({
      rawPricingMatrices: devScannerPricingMatrices,
      seedFavorites: screen !== 'watchlist-empty',
      grading: screen.startsWith('grading-'),
      proGate: screen.endsWith('-pro-locked') || (screen in devGradingCandidates && !screen.endsWith('-pro')),
      gradingCandidates: devGradingCandidates[screen],
    }).then((repo) => {
      if (!cancelled) {
        setRepository(screen === 'feed' || screen === 'feed-empty' ? withDevFeedNews(repo, screen) : repo);
      }
    });
    return () => {
      cancelled = true;
      clearCardDetailCache();
      resetGradingPlanAvailability();
      setCardsToCheckOverride(null);
      resetGradingCandidates();
      resetGradingCheckSession();
      setDevFeedItemsOverride(null);
      setSocialOverridesInstalled(false);
      if (screen === 'feed' || screen === 'feed-empty' || screen === 'search-results-collectors') {
        setDevProfileOverrides(null);
      }
    };
  }, [screen]);

  const renderScreen = devScreens[screen];

  if (!renderScreen) {
    return (
      <View style={styles.fallback}>
        <Text style={textStyles.headline}>Unknown dev screen “{screen}”</Text>
        <Text style={styles.fallbackBody}>
          Registered: {Object.keys(devScreens).sort().join(', ')}
        </Text>
      </View>
    );
  }

  if (!repository) {
    // Deliberately blank (no spinner) so a too-early screenshot is obviously
    // wrong rather than subtly mid-animation.
    return <View style={styles.fallback} />;
  }

  return (
    <AppProviders sessionOwnerKey={DEV_SESSION_OWNER_KEY} spotlightRepository={repository}>
      <StaticTabsPageProvider page="portfolio">
        <StatusBar style="dark" />
        {renderScreen()}
      </StaticTabsPageProvider>
    </AppProviders>
  );
}

const devMarketPage = {
  contentContainerStyle: { minHeight: 0, paddingTop: 59 },
  onScroll: () => undefined,
  progressViewOffset: 59,
  scrollEventThrottle: 16,
  scrollToOverflowEnabled: true,
};

function DevMarketAnalytics({
  scrollY,
  query,
  zoomedSet,
}: {
  scrollY?: number;
  query?: string;
  zoomedSet?: ZoomedSet;
}) {
  const scrollRef = useRef<CollapsibleScrollTarget | null>(null);
  useEffect(() => {
    if (!scrollY) {
      return undefined;
    }
    // After the mock read lands and the sections lay out.
    const timer = setTimeout(() => {
      (scrollRef.current as unknown as { scrollTo: (o: { y: number; animated: boolean }) => void } | null)
        ?.scrollTo({ y: scrollY, animated: false });
    }, 1200);
    return () => clearTimeout(timer);
  }, [scrollY]);
  return (
    <View style={styles.topTrends}>
      <MarketAnalyticsPage
        initialQuery={query}
        initialZoomedSet={zoomedSet}
        page={devMarketPage}
        scrollRef={scrollRef}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: {
    alignItems: 'center',
    backgroundColor: colors.canvas,
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  fallbackBody: {
    ...textStyles.body,
    color: colors.gray600,
    textAlign: 'center',
  },
  topTrends: {
    backgroundColor: colors.gray0,
    flex: 1,
  },
  // Clear the pinned status bar so the title row lands where the feed puts it.
  topTrendsContent: {
    paddingTop: 59,
  },
});

const DEV_CHART_DAY = 86_400_000;
const DEV_CHART_END = Date.UTC(2026, 10, 30);
const DEV_CHART_START = DEV_CHART_END - 30 * DEV_CHART_DAY;
// Three shapes against a $20 target: crossing the default (top-right) spot,
// crossing both right-hand spots, and the owner's Pikachu ex ~$22-26 report.
const DEV_CHART_SERIES: { title: string; values: number[] }[] = [
  { title: 'Crosses top-right', values: [26, 25.4, 24.8, 25.1, 24.2, 23.6, 23.9, 22.8, 22.1, 21.4, 20.9, 20.6, 20.7, 20.5] },
  { title: 'Climbs through the line at the right', values: [17, 17.2, 16.8, 17.1, 16.9, 17.3, 17, 17.2, 17.1, 18, 19.4, 20.8, 22.5, 24] },
  { title: 'Pikachu ex ~$22-26', values: [24, 25.5, 26, 24.8, 23.4, 22.6, 23.2, 22.4, 22.1, 22.9, 23.6, 22.3, 21.6, 22.2] },
];

function DevPriceChartTarget() {
  return (
    <ScrollView contentContainerStyle={{ gap: spacing.lg, paddingTop: 80, backgroundColor: colors.gray0 }}>
      {DEV_CHART_SERIES.map(({ title, values }) => (
        <View key={title}>
          <Text style={[textStyles.body, { paddingHorizontal: spacing.sm }]}>{title}</Text>
          <PriceScrubChart
            areaFill
            color={colors.purple500}
            cursor="drop"
            fillGrid={false}
            height={210}
            onScrub={() => undefined}
            points={values.map((v, index) => ({
              t: DEV_CHART_START + (index * 30 * DEV_CHART_DAY) / (values.length - 1),
              v,
            }))}
            referenceLine={{ value: 20, label: 'Target $20', color: colors.targetLine }}
            variant="line"
            windowEndMs={DEV_CHART_END}
            windowStartMs={DEV_CHART_START}
          />
        </View>
      ))}
    </ScrollView>
  );
}
