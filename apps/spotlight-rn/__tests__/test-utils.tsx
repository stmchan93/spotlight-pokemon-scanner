import type { ComponentType, PropsWithChildren } from 'react';
import { render } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as mockApiClient from './mock-api-client';
import {
  MockSpotlightRepository as RealMockSpotlightRepository,
  type SpotlightRepository,
} from './mock-api-client';
import { SpotlightThemeProvider } from '@spotlight/design-system';

import { AppProviders } from '@/providers/app-providers';
import { AuthProvider } from '@/providers/auth-provider';

jest.mock('@spotlight/api-client', () => mockApiClient);

const safeAreaMetrics = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { top: 59, right: 0, bottom: 34, left: 0 },
};

type TestProviderOptions = {
  spotlightRepository?: SpotlightRepository | null;
};

function PassThrough({ children }: PropsWithChildren) {
  return <>{children}</>;
}

// Tests that `jest.mock('@/providers/auth-provider', () => ({ useAuth }))` make
// the real `AuthProvider` undefined — they supply `useAuth` via the mock, so no
// provider is needed. Fall back to a pass-through in that case; tests that don't
// mock the module get the real (test-bypass) AuthProvider so `useGuestGate` /
// `useAuth` resolve.
const AuthWrapper = AuthProvider ?? PassThrough;

function Providers({
  children,
  spotlightRepository,
}: PropsWithChildren<TestProviderOptions>) {
  return (
    <SafeAreaProvider initialMetrics={safeAreaMetrics}>
      <SpotlightThemeProvider>
        <AuthWrapper>
          <AppProviders spotlightRepository={spotlightRepository}>{children}</AppProviders>
        </AuthWrapper>
      </SpotlightThemeProvider>
    </SafeAreaProvider>
  );
}

export function createTestSpotlightRepository(
  overrides: Partial<SpotlightRepository> = {},
): SpotlightRepository {
  const baseRepository = new RealMockSpotlightRepository();

  return {
    listCollections: (...args) => {
      return overrides.listCollections?.(...args) ?? baseRepository.listCollections(...args);
    },
    createCollection: (...args) => {
      return overrides.createCollection?.(...args) ?? baseRepository.createCollection(...args);
    },
    updateCollection: (...args) => {
      return overrides.updateCollection?.(...args) ?? baseRepository.updateCollection(...args);
    },
    deleteCollection: (...args) => {
      return overrides.deleteCollection?.(...args) ?? baseRepository.deleteCollection(...args);
    },
    loadPortfolioDashboard: (...args) => {
      return overrides.loadPortfolioDashboard?.(...args)
        ?? baseRepository.loadPortfolioDashboard(...args);
    },
    getPortfolioDashboard: (...args) => {
      return overrides.getPortfolioDashboard?.(...args)
        ?? baseRepository.getPortfolioDashboard(...args);
    },
    getPortfolioRange: (...args) => {
      return overrides.getPortfolioRange?.(...args)
        ?? baseRepository.getPortfolioRange(...args);
    },
    getPortfolioPerformance: (...args) => {
      return overrides.getPortfolioPerformance?.(...args)
        ?? baseRepository.getPortfolioPerformance(...args);
    },
    loadInventoryEntries: (...args) => {
      return overrides.loadInventoryEntries?.(...args)
        ?? baseRepository.loadInventoryEntries(...args);
    },
    getInventoryEntries: (...args) => {
      return overrides.getInventoryEntries?.(...args)
        ?? baseRepository.getInventoryEntries(...args);
    },
    getProfileDeckEntries: (...args) => {
      return overrides.getProfileDeckEntries?.(...args)
        ?? baseRepository.getProfileDeckEntries(...args);
    },
    getProfileWishlistEntries: (...args) => {
      return overrides.getProfileWishlistEntries?.(...args)
        ?? baseRepository.getProfileWishlistEntries(...args);
    },
    getProfilePortfolioSummary: (...args) => {
      return overrides.getProfilePortfolioSummary?.(...args)
        ?? baseRepository.getProfilePortfolioSummary(...args);
    },
    getProfilesTopHoldings: (...args) => {
      return overrides.getProfilesTopHoldings?.(...args)
        ?? baseRepository.getProfilesTopHoldings(...args);
    },
    uploadProfileAvatar: (...args) => {
      return overrides.uploadProfileAvatar?.(...args)
        ?? baseRepository.uploadProfileAvatar(...args);
    },
    uploadProfileCover: (...args) => {
      return overrides.uploadProfileCover?.(...args)
        ?? baseRepository.uploadProfileCover(...args);
    },
    uploadPostMedia: (...args) => {
      return overrides.uploadPostMedia?.(...args)
        ?? baseRepository.uploadPostMedia(...args);
    },
    loadCatalogCards: (...args) => {
      return overrides.loadCatalogCards?.(...args)
        ?? baseRepository.loadCatalogCards(...args);
    },
    searchCatalogCards: (...args) => {
      return overrides.searchCatalogCards?.(...args)
        ?? baseRepository.searchCatalogCards(...args);
    },
    searchCatalogCardsPage: (...args) => {
      return overrides.searchCatalogCardsPage?.(...args)
        ?? baseRepository.searchCatalogCardsPage(...args);
    },
    fetchTrendingSearches: (...args) => {
      // The base mock resolves [] (no trending searches) and void.
      return overrides.fetchTrendingSearches?.(...args) ?? baseRepository.fetchTrendingSearches(...args);
    },
    logSearchEvent: (...args) => {
      return overrides.logSearchEvent?.(...args) ?? baseRepository.logSearchEvent(...args);
    },
    matchScannerCapture: (...args) => {
      return overrides.matchScannerCapture?.(...args)
        ?? baseRepository.matchScannerCapture(...args);
    },
    matchScannerCaptureBatch: (...args) => {
      return overrides.matchScannerCaptureBatch?.(...args)
        ?? baseRepository.matchScannerCaptureBatch(...args);
    },
    prepareBinderPage: (...args) => {
      return overrides.prepareBinderPage?.(...args)
        ?? baseRepository.prepareBinderPage(...args);
    },
    fetchScanCandidates: (...args) => {
      return overrides.fetchScanCandidates?.(...args)
        ?? baseRepository.fetchScanCandidates(...args);
    },
    getScannerCandidates: (...args) => {
      return overrides.getScannerCandidates?.(...args)
        ?? baseRepository.getScannerCandidates(...args);
    },
    submitScanFeedback: (...args) => {
      return overrides.submitScanFeedback?.(...args)
        ?? baseRepository.submitScanFeedback(...args);
    },
    whosThatPokemon: (...args) => {
      return overrides.whosThatPokemon?.(...args)
        ?? baseRepository.whosThatPokemon(...args);
    },
    whosThatShareCard: (...args) => {
      return overrides.whosThatShareCard?.(...args)
        ?? baseRepository.whosThatShareCard(...args);
    },
    sendAssistantMessage: (...args) => {
      return overrides.sendAssistantMessage?.(...args)
        ?? baseRepository.sendAssistantMessage(...args);
    },
    getAssistantUsage: (...args) => {
      return overrides.getAssistantUsage?.(...args)
        ?? baseRepository.getAssistantUsage(...args);
    },
    listAssistantThreads: (...args) => {
      return overrides.listAssistantThreads?.(...args)
        ?? baseRepository.listAssistantThreads(...args);
    },
    getAssistantThreadMessages: (...args) => {
      return overrides.getAssistantThreadMessages?.(...args)
        ?? baseRepository.getAssistantThreadMessages(...args);
    },
    deleteAssistantThread: (...args) => {
      return overrides.deleteAssistantThread?.(...args)
        ?? baseRepository.deleteAssistantThread(...args);
    },
    deleteAllAssistantThreads: (...args) => {
      return overrides.deleteAllAssistantThreads?.(...args)
        ?? baseRepository.deleteAllAssistantThreads(...args);
    },
    setAssistantActionState: (...args) => {
      return overrides.setAssistantActionState?.(...args)
        ?? baseRepository.setAssistantActionState(...args);
    },
    undoAssistantAction: (...args) => {
      return overrides.undoAssistantAction?.(...args)
        ?? baseRepository.undoAssistantAction(...args);
    },
    setAssistantFeedback: (...args) => {
      return overrides.setAssistantFeedback?.(...args)
        ?? baseRepository.setAssistantFeedback(...args);
    },
    smartSearchCatalog: (...args) => {
      return overrides.smartSearchCatalog?.(...args)
        ?? baseRepository.smartSearchCatalog(...args);
    },
    loadCardDetail: (...args) => {
      return overrides.loadCardDetail?.(...args)
        ?? baseRepository.loadCardDetail(...args);
    },
    getCardDetail: (...args) => {
      return overrides.getCardDetail?.(...args)
        ?? baseRepository.getCardDetail(...args);
    },
    getCardMarketHistory: (...args) => {
      return overrides.getCardMarketHistory?.(...args)
        ?? baseRepository.getCardMarketHistory(...args);
    },
    getRawPricingMatrix: (...args) => {
      return overrides.getRawPricingMatrix?.(...args)
        ?? baseRepository.getRawPricingMatrix(...args);
    },
    getCardEbayListings: (...args) => {
      return overrides.getCardEbayListings?.(...args)
        ?? baseRepository.getCardEbayListings(...args);
    },
    getCardRecentSales: (...args) => {
      return overrides.getCardRecentSales?.(...args)
        ?? baseRepository.getCardRecentSales(...args);
    },
    getCardPriceTrends: (...args) => {
      return overrides.getCardPriceTrends?.(...args)
        ?? baseRepository.getCardPriceTrends(...args);
    },
    getTopMovers: (...args) => {
      return overrides.getTopMovers?.(...args)
        ?? baseRepository.getTopMovers(...args);
    },
    getTrendingCards: (...args) => {
      return overrides.getTrendingCards?.(...args)
        ?? baseRepository.getTrendingCards(...args);
    },
    getForYouCards: (...args) => {
      return overrides.getForYouCards?.(...args)
        ?? baseRepository.getForYouCards(...args);
    },
    dismissForYouCard: (...args) => {
      return overrides.dismissForYouCard?.(...args)
        ?? baseRepository.dismissForYouCard(...args);
    },
    getMarketAnalytics: (...args) => {
      return overrides.getMarketAnalytics?.(...args)
        ?? baseRepository.getMarketAnalytics(...args);
    },
    getMarketHeatmapSet: (...args) => {
      return overrides.getMarketHeatmapSet?.(...args)
        ?? baseRepository.getMarketHeatmapSet(...args);
    },
    getMarketSetPerformance: (...args) => {
      return overrides.getMarketSetPerformance?.(...args)
        ?? baseRepository.getMarketSetPerformance(...args);
    },
    getMarketSetCards: (...args) => {
      return overrides.getMarketSetCards?.(...args)
        ?? baseRepository.getMarketSetCards(...args);
    },
    searchMarketSets: (...args) => {
      return overrides.searchMarketSets?.(...args)
        ?? baseRepository.searchMarketSets(...args);
    },
    getCardPricePosition: (...args) => {
      return overrides.getCardPricePosition?.(...args)
        ?? baseRepository.getCardPricePosition(...args);
    },
    getCardGradingAnalysis: (...args) => {
      return overrides.getCardGradingAnalysis?.(...args)
        ?? baseRepository.getCardGradingAnalysis(...args);
    },
    // Grading agent: an override is used as-is (null is a real answer here).
    getCardGradingPlan: (...args) => {
      return overrides.getCardGradingPlan
        ? overrides.getCardGradingPlan(...args)
        : baseRepository.getCardGradingPlan(...args);
    },
    getCollectionGradingPlan: (...args) => {
      return overrides.getCollectionGradingPlan
        ? overrides.getCollectionGradingPlan(...args)
        : baseRepository.getCollectionGradingPlan(...args);
    },
    startCollectionGradingPlanJob: (...args) => {
      return overrides.startCollectionGradingPlanJob
        ? overrides.startCollectionGradingPlanJob(...args)
        : baseRepository.startCollectionGradingPlanJob(...args);
    },
    getCollectionGradingPlanJob: (...args) => {
      return overrides.getCollectionGradingPlanJob
        ? overrides.getCollectionGradingPlanJob(...args)
        : baseRepository.getCollectionGradingPlanJob(...args);
    },
    getGradingCandidates: (...args) => {
      return overrides.getGradingCandidates
        ? overrides.getGradingCandidates(...args)
        : baseRepository.getGradingCandidates(...args);
    },
    answerGradingCheck: (...args) => {
      return overrides.answerGradingCheck
        ? overrides.answerGradingCheck(...args)
        : baseRepository.answerGradingCheck(...args);
    },
    dismissGradingCandidate: (...args) => {
      return overrides.dismissGradingCandidate
        ? overrides.dismissGradingCandidate(...args)
        : baseRepository.dismissGradingCandidate(...args);
    },
    fetchMetaPulse: (...args) => {
      return overrides.fetchMetaPulse?.(...args)
        ?? baseRepository.fetchMetaPulse(...args);
    },
    fetchHotCards: (...args) => {
      return overrides.fetchHotCards?.(...args)
        ?? baseRepository.fetchHotCards(...args);
    },
    fetchSetSpotlight: (...args) => {
      return overrides.fetchSetSpotlight?.(...args)
        ?? baseRepository.fetchSetSpotlight(...args);
    },
    ensureNewsThread: (...args) => {
      return overrides.ensureNewsThread?.(...args)
        ?? baseRepository.ensureNewsThread(...args);
    },
    fetchNewsFeed: (...args) => {
      return overrides.fetchNewsFeed?.(...args)
        ?? baseRepository.fetchNewsFeed(...args);
    },
    fetchSimilarCards: (...args) => {
      return overrides.fetchSimilarCards?.(...args)
        ?? baseRepository.fetchSimilarCards(...args);
    },
    fetchMetaGroupDetail: (...args) => {
      return overrides.fetchMetaGroupDetail?.(...args)
        ?? baseRepository.fetchMetaGroupDetail(...args);
    },
    searchMetaTrends: (...args) => {
      return overrides.searchMetaTrends?.(...args)
        ?? baseRepository.searchMetaTrends(...args);
    },
    fetchMetaExposure: (...args) => {
      return overrides.fetchMetaExposure?.(...args)
        ?? baseRepository.fetchMetaExposure(...args);
    },
    fetchCalendar: (...args) => {
      return overrides.fetchCalendar?.(...args)
        ?? baseRepository.fetchCalendar(...args);
    },
    fetchSpotlightEvents: (...args) => {
      return overrides.fetchSpotlightEvents?.(...args)
        ?? baseRepository.fetchSpotlightEvents(...args);
    },
    fetchSpotlightEventMap: (...args) => {
      return overrides.fetchSpotlightEventMap?.(...args)
        ?? baseRepository.fetchSpotlightEventMap(...args);
    },
    getCardConditionHistory: (...args) => {
      return overrides.getCardConditionHistory?.(...args)
        ?? baseRepository.getCardConditionHistory(...args);
    },
    setCardFavorite: (...args) => {
      return overrides.setCardFavorite?.(...args)
        ?? baseRepository.setCardFavorite(...args);
    },
    setCardLike: (...args) => {
      return overrides.setCardLike?.(...args)
        ?? baseRepository.setCardLike(...args);
    },
    getCardFavorites: (...args) => {
      return overrides.getCardFavorites?.(...args)
        ?? baseRepository.getCardFavorites(...args);
    },
    getWatchlistSuggestions: (...args) => {
      return overrides.getWatchlistSuggestions?.(...args)
        ?? baseRepository.getWatchlistSuggestions(...args);
    },
    setCardFavoriteTarget: (...args) => {
      return overrides.setCardFavoriteTarget?.(...args)
        ?? baseRepository.setCardFavoriteTarget(...args);
    },
    listDealAlerts: (...args) => {
      return overrides.listDealAlerts?.(...args) ?? baseRepository.listDealAlerts(...args);
    },
    markDealAlertSeen: (...args) => {
      return overrides.markDealAlertSeen?.(...args)
        ?? baseRepository.markDealAlertSeen(...args);
    },
    markDealAlertTapped: (...args) => {
      return overrides.markDealAlertTapped?.(...args)
        ?? baseRepository.markDealAlertTapped(...args);
    },
    dismissDealAlert: (...args) => {
      return overrides.dismissDealAlert?.(...args)
        ?? baseRepository.dismissDealAlert(...args);
    },
    registerPushToken: (...args) => {
      return overrides.registerPushToken?.(...args)
        ?? baseRepository.registerPushToken(...args);
    },
    revokePushToken: (...args) => {
      return overrides.revokePushToken?.(...args)
        ?? baseRepository.revokePushToken(...args);
    },
    getNotificationPrefs: (...args) => {
      return overrides.getNotificationPrefs?.(...args)
        ?? baseRepository.getNotificationPrefs(...args);
    },
    setNotificationPrefs: (...args) => {
      return overrides.setNotificationPrefs?.(...args)
        ?? baseRepository.setNotificationPrefs(...args);
    },
    getAiSettings: (...args) => {
      return overrides.getAiSettings?.(...args) ?? baseRepository.getAiSettings(...args);
    },
    setAiSettings: (...args) => {
      return overrides.setAiSettings?.(...args) ?? baseRepository.setAiSettings(...args);
    },
    fetchAlertPreferences: (...args) => {
      return overrides.fetchAlertPreferences?.(...args)
        ?? baseRepository.fetchAlertPreferences(...args);
    },
    updateAlertPreferences: (...args) => {
      return overrides.updateAlertPreferences?.(...args)
        ?? baseRepository.updateAlertPreferences(...args);
    },
    getRawEbayListingCandidates: (...args) => {
      return overrides.getRawEbayListingCandidates?.(...args)
        ?? baseRepository.getRawEbayListingCandidates(...args);
    },
    getAddToCollectionOptions: (...args) => {
      return overrides.getAddToCollectionOptions?.(...args)
        ?? baseRepository.getAddToCollectionOptions(...args);
    },
    createInventoryEntry: (...args) => {
      return overrides.createInventoryEntry?.(...args)
        ?? baseRepository.createInventoryEntry(...args);
    },
    createInventoryEntriesBulk: (...args) => {
      return overrides.createInventoryEntriesBulk?.(...args)
        ?? baseRepository.createInventoryEntriesBulk(...args);
    },
    createPortfolioBuy: (...args) => {
      return overrides.createPortfolioBuy?.(...args)
        ?? baseRepository.createPortfolioBuy(...args);
    },
    replacePortfolioEntry: (...args) => {
      return overrides.replacePortfolioEntry?.(...args)
        ?? baseRepository.replacePortfolioEntry(...args);
    },
    movePortfolioEntry: (...args) => {
      return overrides.movePortfolioEntry?.(...args) ?? baseRepository.movePortfolioEntry(...args);
    },
    deletePortfolioEntry: (...args) => {
      return overrides.deletePortfolioEntry?.(...args)
        ?? baseRepository.deletePortfolioEntry(...args);
    },
    deletePortfolioEntriesBulk: (...args) => {
      return overrides.deletePortfolioEntriesBulk?.(...args)
        ?? baseRepository.deletePortfolioEntriesBulk(...args);
    },
    deleteAccount: (...args) => {
      return overrides.deleteAccount?.(...args)
        ?? baseRepository.deleteAccount(...args);
    },
    exportDeckEntriesCsv: (...args) => {
      return overrides.exportDeckEntriesCsv?.(...args)
        ?? baseRepository.exportDeckEntriesCsv(...args);
    },
    setPortfolioEntryQuantity: (...args) => {
      return overrides.setPortfolioEntryQuantity?.(...args)
        ?? baseRepository.setPortfolioEntryQuantity(...args);
    },
    updateDeckEntryCostBasis: (...args) => {
      return overrides.updateDeckEntryCostBasis?.(...args)
        ?? baseRepository.updateDeckEntryCostBasis(...args);
    },
    createPortfolioSale: (...args) => {
      return overrides.createPortfolioSale?.(...args)
        ?? baseRepository.createPortfolioSale(...args);
    },
    createPortfolioSalesBatch: (...args) => {
      return overrides.createPortfolioSalesBatch?.(...args)
        ?? baseRepository.createPortfolioSalesBatch(...args);
    },
    createCardTransaction: (...args) => {
      return overrides.createCardTransaction?.(...args)
        ?? baseRepository.createCardTransaction(...args);
    },
    listCardTransactions: (...args) => {
      return overrides.listCardTransactions?.(...args)
        ?? baseRepository.listCardTransactions(...args);
    },
    loadTransactionInsights: (...args) => {
      return overrides.loadTransactionInsights?.(...args)
        ?? baseRepository.loadTransactionInsights(...args);
    },
    markSalePaid: (...args) => {
      return overrides.markSalePaid?.(...args)
        ?? baseRepository.markSalePaid(...args);
    },
    voidSale: (...args) => {
      return overrides.voidSale?.(...args)
        ?? baseRepository.voidSale(...args);
    },
    getVendorWalletHandles: (...args) => {
      return overrides.getVendorWalletHandles?.(...args)
        ?? baseRepository.getVendorWalletHandles(...args);
    },
    updateVendorWalletHandles: (...args) => {
      return overrides.updateVendorWalletHandles?.(...args)
        ?? baseRepository.updateVendorWalletHandles(...args);
    },
    createLabelingSession: async (...args) => {
      return overrides.createLabelingSession?.(...args)
        ?? baseRepository.createLabelingSession(...args);
    },
    uploadLabelingSessionArtifact: async (...args) => {
      return overrides.uploadLabelingSessionArtifact?.(...args)
        ?? baseRepository.uploadLabelingSessionArtifact(...args);
    },
    completeLabelingSession: async (...args) => {
      return overrides.completeLabelingSession?.(...args)
        ?? baseRepository.completeLabelingSession(...args);
    },
    abortLabelingSession: async (...args) => {
      return overrides.abortLabelingSession?.(...args)
        ?? baseRepository.abortLabelingSession(...args);
    },
    listExpansions: async (...args) => {
      return overrides.listExpansions?.(...args)
        ?? baseRepository.listExpansions(...args);
    },
    listCardsInExpansion: async (...args) => {
      return overrides.listCardsInExpansion?.(...args)
        ?? baseRepository.listCardsInExpansion(...args);
    },
    listSealedInExpansion: async (...args) => {
      return overrides.listSealedInExpansion?.(...args)
        ?? baseRepository.listSealedInExpansion(...args);
    },
    getSetProgress: async (...args) => {
      return overrides.getSetProgress?.(...args)
        ?? baseRepository.getSetProgress(...args);
    },
    getAccessStatus: (...args) => {
      return overrides.getAccessStatus?.(...args)
        ?? baseRepository.getAccessStatus(...args);
    },
    getEntitlements: (...args) => {
      return overrides.getEntitlements?.(...args)
        ?? baseRepository.getEntitlements(...args);
    },
    refreshEntitlements: (...args) => {
      return overrides.refreshEntitlements?.(...args)
        ?? baseRepository.refreshEntitlements(...args);
    },
    redeemInviteCode: (...args) => {
      return overrides.redeemInviteCode?.(...args)
        ?? baseRepository.redeemInviteCode(...args);
    },
    joinAccessWaitlist: (...args) => {
      return overrides.joinAccessWaitlist?.(...args)
        ?? baseRepository.joinAccessWaitlist(...args);
    },
    setCardShowMode: (...args) => {
      return overrides.setCardShowMode?.(...args)
        ?? baseRepository.setCardShowMode(...args);
    },
    getAccessWhitelist: (...args) => {
      return overrides.getAccessWhitelist?.(...args)
        ?? baseRepository.getAccessWhitelist(...args);
    },
    addAccessWhitelistEmail: (...args) => {
      return overrides.addAccessWhitelistEmail?.(...args)
        ?? baseRepository.addAccessWhitelistEmail(...args);
    },
    removeAccessWhitelistEmail: (...args) => {
      return overrides.removeAccessWhitelistEmail?.(...args)
        ?? baseRepository.removeAccessWhitelistEmail(...args);
    },
  };
}

export function renderWithProviders(
  node: React.ReactElement,
  options: TestProviderOptions = {},
) {
  return render(node, {
    wrapper: ({ children }) => (
      <Providers spotlightRepository={options.spotlightRepository}>{children}</Providers>
    ),
  });
}

export function renderAppRouter(
  initialUrl = '/',
  routeOverrides: Record<string, ComponentType<any>> = {},
) {
  const routeMap: Record<string, ComponentType<any>> = {};
  const routeAliases = new Map<string, string>();

  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '_layout', modulePath: '@/app/_layout' },
    ],
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/_layout', modulePath: '@/app/(tabs)/_layout' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(stack)/_layout', modulePath: '@/app/(stack)/_layout' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(sheet)/_layout', modulePath: '@/app/(sheet)/_layout' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(modal)/_layout', modulePath: '@/app/(modal)/_layout' },
    ],
    optional: true,
  });

  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/index', modulePath: '@/app/(tabs)/index' },
      { key: 'index', modulePath: '@/app/index' },
    ],
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/chat', modulePath: '@/app/(tabs)/chat' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/profile', modulePath: '@/app/(tabs)/profile' },
    ],
    optional: true,
  });
  // `/social` redirects to Home's FOR YOU / CARD SHOWS.
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/social', modulePath: '@/app/(tabs)/social' },
      { key: 'social', modulePath: '@/app/social' },
    ],
  });
  // `/you` and `/portfolio` are both redirects to `/profile` (Collection). They have to
  // be registered or the redirect resolves to expo-router's Unmatched.
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/you', modulePath: '@/app/(tabs)/you' },
      { key: 'you', modulePath: '@/app/you' },
    ],
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/portfolio', modulePath: '@/app/(tabs)/portfolio' },
      { key: 'portfolio', modulePath: '@/app/portfolio' },
    ],
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/wishlist', modulePath: '@/app/(tabs)/wishlist' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/search', modulePath: '@/app/(tabs)/search' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(stack)/settings', modulePath: '@/app/(stack)/settings' },
    ],
    optional: true,
  });
  // `/events` redirects to `/?tab=events` (Home's CARD SHOWS).
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/events', modulePath: '@/app/(tabs)/events' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(stack)/sales-history', modulePath: '@/app/(stack)/sales-history' },
      { key: 'sales-history', modulePath: '@/app/sales-history' },
    ],
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(tabs)/scan', modulePath: '@/app/(tabs)/scan' },
      { key: 'scan', modulePath: '@/app/scan' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(modal)/account', modulePath: '@/app/(modal)/account' },
      { key: 'account', modulePath: '@/app/account' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      {
        key: '(modal)/cards/[cardId]/scan-review',
        modulePath: '@/app/(modal)/cards/[cardId]/scan-review',
      },
      { key: 'cards/[cardId]/scan-review', modulePath: '@/app/cards/[cardId]/scan-review' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(stack)/inventory/index', modulePath: '@/app/(stack)/inventory/index' },
      { key: 'inventory/index', modulePath: '@/app/inventory/index' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(stack)/cards/[cardId]', modulePath: '@/app/(stack)/cards/[cardId]' },
      { key: 'cards/[cardId]', modulePath: '@/app/cards/[cardId]' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(stack)/labeling/session', modulePath: '@/app/(stack)/labeling/session' },
      { key: 'labeling/session', modulePath: '@/app/labeling/session' },
    ],
    optional: true,
  });
  registerRoute(routeMap, routeAliases, {
    candidates: [
      { key: '(sheet)/catalog/search', modulePath: '@/app/(sheet)/catalog/search' },
      { key: 'catalog/search', modulePath: '@/app/catalog/search' },
    ],
    optional: true,
  });

  for (const [routeKey, component] of Object.entries(routeOverrides)) {
    routeMap[routeAliases.get(routeKey) ?? routeKey] = component;
  }

  const result = renderRouter(routeMap, {
    initialUrl,
  });

  // expo-router's `renderRouter` installs jest fake timers internally
  // (expo-router/src/testing-library). Left installed, the clock that
  // `waitFor`/`findBy*` polls on — and the one enforcing jest's own test
  // timeout — is frozen, so any assertion that needs time to elapse (a
  // debounce, an animation) can neither resolve nor time out: the suite hangs
  // forever instead of failing in seconds. Hand the clock back so router tests
  // behave like every other suite; a test that genuinely wants fake timers can
  // still call `jest.useFakeTimers()` after rendering.
  jest.useRealTimers();

  return result;
}

type RouteCandidate = {
  key: string;
  modulePath: string;
};

type RouteRegistration = {
  candidates: RouteCandidate[];
  optional?: boolean;
};

function registerRoute(
  routeMap: Record<string, ComponentType<any>>,
  routeAliases: Map<string, string>,
  registration: RouteRegistration,
) {
  for (const candidate of registration.candidates) {
    const component = tryLoadRouteComponent(candidate.modulePath);
    if (!component) {
      continue;
    }

    routeMap[candidate.key] = component;

    for (const alias of registration.candidates.map((entry) => entry.key)) {
      routeAliases.set(alias, candidate.key);
    }

    return;
  }

  if (!registration.optional) {
    throw new Error(
      `Unable to load route module for any of: ${registration.candidates
        .map((candidate) => candidate.modulePath)
        .join(', ')}`,
    );
  }
}

function tryLoadRouteComponent(modulePath: string): ComponentType<any> | null {
  try {
     
    const module = require(modulePath);
    return module.default ?? module;
  } catch (error) {
    if (
      error instanceof Error
      && (error.message.includes('Cannot find module')
        || error.message.includes('Could not locate module'))
    ) {
      return null;
    }

    throw error;
  }
}
