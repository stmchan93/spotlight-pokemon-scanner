import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { useIsFocused } from '@react-navigation/native';
import {
  Animated,
  AppState,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  View,
  type FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { ArrowDown, CheckCircle, EditPencil, ShareIos, Trash } from 'iconoir-react-native';
import * as Haptics from 'expo-haptics';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import {
  RARITY_BUCKET_LABELS,
  RARITY_FILTER_BUCKETS,
  type CardFavoriteEntry,
  type DealAlert,
  type RarityFilterBucket,
} from '@spotlight/api-client';
import {
  AppliedFilterChips,
  IconButton,
  PillButton,
  SearchField,
  StateCard,
  Text,
  colors,
  spacing,
  textStyles,
  useSpotlightTheme,
} from '@spotlight/design-system';

import {
  AnimatedFlatList,
  PageSwipeGuard,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';
import { EditDoneButton } from '@/components/edit-done-button';
import { useTabPagerLock } from '@/components/tab-pager/tab-pager-page-context';
import { useScrollToTop } from '@/components/scroll-to-top-fab';
import { CardActionsSheet, type CardActionsSheetAction } from '@/features/cards/components/card-actions-sheet';
import { ConfirmDeleteSheet } from '@/features/cards/components/confirm-delete-sheet';
import { saveCardDetailPreviewFromFavorite } from '@/features/cards/card-detail-preview-session';
import { prefetchCardDetail } from '@/features/cards/card-detail-prefetch';
import { claimCardDetailOpen } from '@/features/cards/card-detail-open-guard';
import {
  WISHLIST_HEADER_BAR_HEIGHT,
  WISHLIST_TITLE_HIDE_DISTANCE,
  WishlistHeader,
} from '@/features/wishlist/components/wishlist-header';
import { DealRadarBand } from '@/features/wishlist/components/deal-radar-band';
import { WatchlistEmptyState } from '@/features/wishlist/components/watchlist-empty-state';
import {
  TargetPriceSheet,
  type TargetPriceSubmitMethod,
  type TargetPriceSubmitResult,
} from '@/features/wishlist/components/target-price-sheet';
import { WatchlistRow } from '@/features/wishlist/components/watchlist-row';
import { WatchlistColumnHeader } from '@/features/wishlist/components/watchlist-column-header';
import { nextWatchPillMode, watchChartPoints, type WatchPillMode } from '@/features/wishlist/watch-change';
import { useWatchPillMode } from '@/features/wishlist/watch-pill-mode-store';
import { buildDealShareMessage, isDealAlertLive } from '@/features/wishlist/deal-radar';
import {
  TARGET_STATE_ORDER,
  compareTargetDistance,
  resolveWatchTarget,
  type ResolvedWatchTarget,
} from '@/features/wishlist/watch-target';
import { useWatchHitMoments } from '@/features/wishlist/watch-hit-moments';
import { useDealAlerts } from '@/features/wishlist/use-deal-alerts';
import { buildWatchShareContent } from '@/features/wishlist/wishlist-share';
import {
  AnalyticsEvent,
  watchlistKindForCardId,
  type WatchlistItemKind,
} from '@/lib/observability/analytics-events';
import { getCardImageUrl } from '@/lib/card-images';
import { withLoadDeadline } from '@/lib/load-deadline';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useForegroundRefetch } from '@/lib/use-foreground-refetch';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';
import {
  WATCHLIST_TREND_ACCESS,
} from '@/features/wishlist/watchlist-trend-access';
import { SharePostSheet } from '@/features/social/components/share-post-sheet';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { isNewTargetPastFreeAlerts, PAYWALL_AFTER_SHEET_MS } from '@/features/monetization/pro-gates';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { useAppServices } from '@/providers/app-providers';

// A watch is a (card, printing): one card watched in two printings is two rows,
// keyed by `watchKey`. The printing leads the row's condition line.
//
// A wishlist tracks the CARD, not a specific copy. Condition/grade only ever
// populate for cards the user also owns; per Figma 4173:82045 owned favorites
// show that line ("PSA 10" / "Near Mint") and unowned ones stay two-line —
// there is no copy to describe. The slab-case thumbnail frame still marks
// graded copies.

type WishlistFilterKey = 'all' | 'az' | 'price' | 'owned' | 'unowned' | RarityFilterBucket;

/** How a target was set, for `watch_target_set.target_source`. */
type TargetSource = 'row_prompt' | 'suggestion' | 'sheet';

/** An explicit sort (A-Z, Price) is a flat list; everything else groups by target state. */
function isSortFilterKey(key: WishlistFilterKey): boolean {
  return key === 'az' || key === 'price';
}

function isRarityFilterKey(key: WishlistFilterKey): key is RarityFilterBucket {
  return (RARITY_FILTER_BUCKETS as readonly string[]).includes(key);
}

// One virtualized row of the wishlist: one watch. One flat list — no grid and
// no state section headers (owner, 2026-11-28).
type WishlistRow = { key: string; entry: CardFavoriteEntry };

const FILTERS: readonly { key: WishlistFilterKey; label: string; hasArrow?: boolean }[] = [
  { key: 'all', label: 'All' },
  { key: 'az', label: 'A-Z' },
  { key: 'price', label: 'Price', hasArrow: true },
  { key: 'unowned', label: 'Unowned' },
  { key: 'owned', label: 'Owned' },
  // Rarity chips (labels live in the api-client — the single client home).
  ...RARITY_FILTER_BUCKETS.map((key) => ({ key, label: RARITY_BUCKET_LABELS[key] })),
];

/**
 * The `contentOffset.y` this list RESTS at — the origin every scroll-driven
 * measurement on this screen (the title's fade, the "Back to top" threshold, the
 * "Back to top" target) has to be taken from.
 *
 * ZERO, on BOTH platforms, and that is a fact about this list rather than a
 * default nobody checked. Home's feed and every Collection page run
 * `contentInsetAdjustmentBehavior="automatic"`, so UIKit insets them and they
 * rest at `-insets.top` on iOS. This list sets no such prop — RN's default is
 * `"never"` — and the screen's `SafeAreaView` consumes only the left/right
 * edges, so nothing insets it: it genuinely sits at 0, the floating bar's height
 * is reserved as ordinary `paddingTop`, and `scrollToOffset({ offset: 0 })`
 * needs no `scrollToOverflowEnabled` to survive RN's clamp at 0.
 *
 * Named rather than inlined so that the day this list goes `"automatic"`, there
 * is ONE number to change instead of three silently-wrong zeros.
 */
const LIST_REST_OFFSET = 0;

/**
 * testID suffix for a row: the bare card id for a main-printing watch (what the
 * tests and Maestro flows have always used), card id + printing otherwise.
 */
function rowTestKey(entry: CardFavoriteEntry): string {
  return entry.watchVariant ? `${entry.cardId}:${entry.watchVariant}` : entry.cardId;
}

/**
 * A watch younger than a day has one price at most, so "$0.00 since watched"
 * and a one-point chart read as broken — the trend stays hidden that first day.
 */
const NEW_WATCH_WINDOW_MS = 24 * 60 * 60 * 1000;

export function isNewWatch(entry: Pick<CardFavoriteEntry, 'favoritedAt'>, now = Date.now()): boolean {
  const watchedAt = entry.favoritedAt ? Date.parse(entry.favoritedAt) : Number.NaN;
  return Number.isFinite(watchedAt) && now - watchedAt < NEW_WATCH_WINDOW_MS;
}

/**
 * Whether the "since watched" change and sparkline have anything to say: past
 * the first day AND at least two prices. A thinly priced card can sit on one
 * point for weeks — it shows neither a trend nor a label then.
 */
export function hasWatchTrend(
  entry: Pick<CardFavoriteEntry, 'favoritedAt' | 'sinceWatchedPoints'>,
  now = Date.now(),
): boolean {
  return !isNewWatch(entry, now) && (entry.sinceWatchedPoints ?? []).length >= 2;
}

const EMPTY_FAVORITES: CardFavoriteEntry[] = [];

/**
 * Embeds the Watchlist as a page of another screen's `CollapsibleTabPager`
 * (Home → WATCHLIST, Figma 6642:5964) instead of as a screen of its own.
 */
export type WatchlistPageEmbedding = {
  page: CollapsiblePageProps;
  /** The pager's ref for this page, so it can keep the pages' offsets in step. */
  scrollRef?: RefObject<CollapsibleScrollTarget | null>;
  /** This page is the one on screen: gates the on-focus re-reads. */
  isActive: boolean;
  /** Edit mode owns every gesture, so the host pager has to stand down too. */
  onEditModeChange?: (editMode: boolean) => void;
};

/** The Watchlist as its own screen: floating `WishlistHeader` over the list. */
export function WishlistScreen() {
  return <WatchlistView />;
}

/** A refocus this soon after a good read skips the re-read (bottom-tab / Profile sub-tab hopping). */
const WATCHLIST_REFOCUS_FRESH_MS = 30_000;

/**
 * The Watchlist as a page under the Home profile sheet: no top bar of its own
 * (Home's sheet is the chrome), so Edit moves beside the view toggle, and the
 * catalog-search bubble goes — Search is a bottom tab.
 */
export function WatchlistPage(props: WatchlistPageEmbedding) {
  return <WatchlistView embedding={props} />;
}

function WatchlistView({ embedding }: { embedding?: WatchlistPageEmbedding } = {}) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { isGuest } = useGuestGate();
  // Ekalight Pro: price alerts past the free cards (inert while the flag is off).
  const {
    gateActive: proGateActive,
    isPro,
    limits: proLimits,
    noteWouldHit,
    openGate: openProGate,
    paywallEnabled,
  } = useProGate();
  const isRouteFocused = useIsFocused();
  // Embedded, "in view" means Home is focused AND this is its active tab.
  const isFocused = isRouteFocused && (embedding?.isActive ?? true);
  // Guests never reach this screen: the route renders GuestScannerRedirect.
  const { spotlightRepository, dataVersion, watchlistStore } = useAppServices();
  // Your own identity, for the `spotlight://` link the share message carries.
  // A caught deal, as a message. Separate from the wishlist share above: that
  // one sends a profile REFERENCE, a deal is always text because the listing
  // URL is the payload and it has to survive leaving the app.
  const [dealShareBody, setDealShareBody] = useState<string | null>(null);
  // The card whose target price is being edited, or null when the sheet is shut.
  const [targetEntry, setTargetEntry] = useState<CardFavoriteEntry | null>(null);
  // Which affordance opened the sheet: the no-target prompt, or an edit.
  const [targetSheetOrigin, setTargetSheetOrigin] = useState<'row_prompt' | 'sheet'>('sheet');
  const openTargetSheet = useCallback((entry: CardFavoriteEntry, origin: 'row_prompt' | 'sheet' = 'sheet') => {
    setTargetSheetOrigin(origin);
    setTargetEntry(entry);
  }, []);
  // Rows live in the shared watchlist store so watches toggled on other screens
  // (card page, scanner tray, Collection) land here without a refetch.
  const watchlistSnapshot = useSyncExternalStore(watchlistStore.subscribe, watchlistStore.getSnapshot);
  const favorites = watchlistSnapshot.entries ?? EMPTY_FAVORITES;
  const isStale = watchlistSnapshot.stale;
  const setFavorites = watchlistStore.setEntries;
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<WishlistFilterKey>('all');
  // The applied filter as a removable chip (Figma 6813:15734); ALL is no filter.
  const appliedFilterChips = useMemo(() => {
    const applied = FILTERS.find((filter) => filter.key === activeFilter && filter.key !== 'all');
    return applied
      ? [{ accessibilityLabel: `Remove filter ${applied.label}`, id: applied.key, label: applied.label.toUpperCase() }]
      : [];
  }, [activeFilter]);
  // What every row's price pill shows; persisted per owner.
  const [pillMode, setPillMode] = useWatchPillMode();
  // Robinhood tap-to-flip: any pill cycles the mode for all rows.
  const handleCyclePillMode = useCallback(() => {
    const next = nextWatchPillMode(pillMode);
    capturePostHogEvent(AnalyticsEvent.watchlistPillModeChanged, { mode: next, via: 'tap' });
    setPillMode(next);
  }, [pillMode, setPillMode]);
  // Picking "To target" from the menu also drops an explicit A-Z / Price sort,
  // so the list reads closest-to-target first (the default order).
  const handleSelectPillMode = useCallback((mode: WatchPillMode) => {
    if (mode === 'toTarget' && isSortFilterKey(activeFilter)) {
      setActiveFilter('all');
    }
    capturePostHogEvent(AnalyticsEvent.watchlistPillModeChanged, { mode, via: 'menu' });
    setPillMode(mode);
  }, [activeFilter, setPillMode]);
  // Bulk multi-select "edit mode" (mirrors the Collection screen). While active
  // the FAB is hidden, tapping a card toggles selection instead of opening it,
  // and the bottom edit bar drives un-favorite in bulk. (It used to hide the
  // JS tab bar too; UIKit owns the bar now and it can't be hidden per-screen.)
  const [editMode, setEditMode] = useState(false);
  // Edit mode owns every gesture on the screen; the tab pager stands down too.
  useTabPagerLock(editMode);
  const onEditModeChange = embedding?.onEditModeChange;
  useEffect(() => {
    onEditModeChange?.(editMode);
  }, [editMode, onEditModeChange]);
  useEffect(() => () => onEditModeChange?.(false), [onEditModeChange]);
  // The edit bar sits above the tab bar; the blur under the bar would reach it.

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const ownScrollRef = useRef<FlatList<WishlistRow>>(null);
  const scrollRef = (embedding?.scrollRef ?? ownScrollRef) as RefObject<FlatList<WishlistRow> | null>;

  // Last card rests 16pt above the tab bar. Standalone, the list is not inset
  // by UIKit (see `LIST_REST_OFFSET`); embedded in the Watchlist pager it runs
  // `contentInsetAdjustmentBehavior="automatic"`, so UIKit's home-indicator
  // inset is netted out there.
  const standaloneBottomPadding = usePageBottomPadding();
  const embeddedBottomPadding = usePageBottomPadding({ automaticInset: true });
  const listBottomPadding = embedding?.page ? embeddedBottomPadding : standaloneBottomPadding;

  const {
    alerts: dealAlerts,
    markSeen: markDealSeen,
    markTapped: markDealTapped,
    refresh: refreshDealAlerts,
    unseenCount: dealUnseenCount,
    dismiss: dismissDeal,
  } = useDealAlerts();

  // A failed or timed-out read keeps whatever rows are already on screen and
  // surfaces a Retry; it never blanks the list or leaves the loader spinning.
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);
  const lastLoadedAtRef = useRef(0);
  const loadFavorites = useCallback(async () => {
    const readToken = watchlistStore.beginRead();
    try {
      // Bounded so the loader / Retry always settles, even on a hung read.
      const result = await withLoadDeadline(spotlightRepository.getCardFavorites());
      watchlistStore.commitRead(readToken, result);
      setErrorMessage(null);
      lastLoadedAtRef.current = Date.now();
      setLastLoadedAt(lastLoadedAtRef.current);
    } catch {
      setErrorMessage('Could not load your watchlist right now.');
    }
  }, [spotlightRepository, watchlistStore]);

  const handleRetry = useCallback(async () => {
    setIsLoading(true);
    try {
      await loadFavorites();
    } finally {
      setIsLoading(false);
    }
  }, [loadFavorites]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    void loadFavorites().finally(() => {
      if (!cancelled) {
        setIsLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dataVersion, loadFavorites]);

  // Re-read quietly every time the tab comes into view, and whenever a watch
  // written elsewhere marks the list stale while it's on screen. The ONLY skip
  // is the focus the screen was mounted at (Android's MountOnFirstFocus, a deep
  // link): the mount load above is that read. iOS native tabs mount this screen
  // HIDDEN at launch, so its first real visit is a later focus and must re-read
  // — skipping it showed a list as old as the app session.
  const focusedAtMountRef = useRef(isFocused);
  const hasFocusedOnceRef = useRef(false);
  const wasFocusedRef = useRef(false);
  useEffect(() => {
    const justFocused = isFocused && !wasFocusedRef.current;
    wasFocusedRef.current = isFocused;
    if (!isFocused) {
      return;
    }
    if (justFocused) {
      const justFirstFocus = !hasFocusedOnceRef.current;
      const isMountFocus = justFirstFocus && focusedAtMountRef.current;
      hasFocusedOnceRef.current = true;
      if (isMountFocus && !isStale) {
        return;
      }
      // Tab hopping: a revisit inside the window keeps the fresh rows (watches made elsewhere mark it stale).
      const isRevisit = !justFirstFocus;
      if (isRevisit && !isStale && Date.now() - lastLoadedAtRef.current < WATCHLIST_REFOCUS_FRESH_MS) {
        return;
      }
      void loadFavorites();
      void refreshDealAlerts();
      return;
    }
    if (isStale) {
      void loadFavorites();
    }
  }, [isFocused, isStale, loadFavorites, refreshDealAlerts]);

  // Back from the background: re-read only after a failure or a stale read.
  useForegroundRefetch({
    enabled: !isGuest,
    failed: errorMessage !== null,
    isLoading,
    lastLoadedAt,
    onRefetch: () => { void loadFavorites(); },
  });

  // A deal push opens this tab, often while it is already the focused one, so
  // focus never changes: re-read the band whenever the app comes back to it.
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void refreshDealAlerts();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [isFocused, refreshDealAlerts]);

  /*
    The bar FLOATS: the bubbles stay pinned at the top while the centred
    "Watchlist" title slides up out of the row, so the list scrolls beneath the
    whole thing. The offset is handed to `WishlistHeader` raw — the bar owns the
    motion, this screen only measures the scroll.
  */
  const scrollY = useRef(new Animated.Value(0)).current;
  // `pointerEvents` is not animatable, so the departed title is disarmed from JS
  // or it stays an invisible label over the first list row.
  const [isTitleHidden, setIsTitleHidden] = useState(false);

  /*
    THE HOOK'S HANDLER IS NOT PASSED AS `onScroll`. `useScrollToTop(ref,
    onScroll)` wraps whatever it is handed in a plain JS `useCallback`, so
    handing it the `Animated.event` below and using the result as the list's
    `onScroll` would silently drop the native driver from `scrollY` and put the
    floating bar's motion on the bridge. (Worse: an `Animated.event` with
    `useNativeDriver: true` is an OBJECT, not a function, so anything expecting
    to call it throws on the first scroll.) The hook is therefore given NO
    handler, and its `handleScroll` is invoked from INSIDE the listener that
    already rides on the native event — the same shape `feed-screen` uses.
  */
  // No "Back to top" FAB — removed app-wide 2026-09-10 (user request). The hook
  // stays for the scroll/layout trackers the list still feeds.
  const {
    handleScroll: trackScrollTopVisibility,
    handleLayout,
  } = useScrollToTop(scrollRef, undefined, LIST_REST_OFFSET);

  const handleScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: true,
        // The listener rides ON the animated event; wrapping `onScroll` in an
        // arrow function would silently drop the native driver.
        listener: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          // TRAVEL, not the raw offset. Identical here because this list rests
          // at 0, but written against `LIST_REST_OFFSET` so it stays correct if
          // the list is ever inset — comparing the raw offset on an inset list
          // disarms the title a whole safe-area inset after it has faded out.
          const travelled = event.nativeEvent.contentOffset.y - LIST_REST_OFFSET;
          const hidden = travelled >= WISHLIST_TITLE_HIDE_DISTANCE;
          setIsTitleHidden((previous) => (previous === hidden ? previous : hidden));
          // Plain JS, but still inside the natively-driven handler. See above.
          trackScrollTopVisibility(event);
        },
      }),
    [scrollY, trackScrollTopVisibility],
  );

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await Promise.all([loadFavorites(), refreshDealAlerts()]);
    setIsRefreshing(false);
  }, [loadFavorites, refreshDealAlerts]);

  // The deal payload carries only a card id (+ printing), so the band is joined
  // against the watchlist for the name and art: by watch key first, then by
  // card id for a deal whose printing isn't (or is no longer) watched.
  const favoritesById = useMemo(() => {
    const byKey = new Map<string, CardFavoriteEntry>();
    for (const entry of favorites) {
      byKey.set(entry.watchKey, entry);
      if (!byKey.has(entry.cardId)) {
        byKey.set(entry.cardId, entry);
      }
    }
    return byKey;
  }, [favorites]);

  /*
    Opening a deal WRITES `tappedAt` first, and waits for it.

    That column is what the deal radar is judged on — engagement, reliance,
    concentration are all computed from it — so it is a requirement of the tap,
    not telemetry alongside it. `Linking.openURL` hands the app to the browser a
    beat later, and a fire-and-forget request loses exactly the taps that matter
    most. The listing still opens if the write fails (see `markTapped`).
  */
  const handleOpenDeal = useCallback(async (alert: DealAlert, card: CardFavoriteEntry | null) => {
    // Ended while the band sat on screen: eBay would show "similar items".
    if (!isDealAlertLive(alert)) {
      void refreshDealAlerts();
      return;
    }
    capturePostHogEvent('watch_deal_tapped', {
      cardId: alert.cardId,
      discountPct: alert.discountPct ?? null,
      kind: alert.kind,
    });
    await markDealTapped(alert.id);
    if (alert.url) {
      void Linking.openURL(alert.url).catch(() => {
        // A dead listing URL is the marketplace's problem, not a screen error.
      });
    }
  }, [markDealTapped, refreshDealAlerts]);

  const handleShareDeal = useCallback((alert: DealAlert, card: CardFavoriteEntry | null) => {
    // An un-watched card still shares: the alert carries its own name.
    const shareCard = card ?? (alert.cardName ? { name: alert.cardName } : null);
    const body = buildDealShareMessage(alert, shareCard, card?.currencyCode ?? 'USD');
    if (!body) {
      return;
    }
    capturePostHogEvent('watch_deal_shared', { cardId: alert.cardId, kind: alert.kind });
    setDealShareBody(body);
  }, []);

  /*
    Set or clear a target price on a watched card.

    `setCardFavoriteTarget` does not throw — `not_watchlisted` IS the server's
    404, meaning the card left the watchlist (another device, or while this
    sheet was open). That is a real answer with a plain sentence, so it is
    passed through for the sheet to say and the watchlist is re-synced to drop
    the row that is already gone server-side.
  */
  const saveTarget = useCallback(async (
    target: CardFavoriteEntry,
    targetPriceCents: number | null,
    targetSource: TargetSource,
  ): Promise<TargetPriceSubmitResult> => {
    const { cardId, watchKey } = target;
    const hadTarget = target.targetPriceCents != null;
    const result = await spotlightRepository.setCardFavoriteTarget(cardId, targetPriceCents, {
      variant: target.watchVariant,
    });
    if (result.status === 'not_watchlisted') {
      void loadFavorites();
      return 'not_found';
    }
    if (result.status !== 'ok') {
      return 'error';
    }
    capturePostHogEvent(AnalyticsEvent.watchTargetSet, {
      source: 'watchlist',
      // `source` is the surface across the app; this is the affordance used.
      target_source: targetSource,
      cleared: targetPriceCents === null,
    });
    // The target saves either way; past the free alert cards its alert is Pro.
    const otherTargetedCards = favorites.filter((entry) => entry.watchKey !== watchKey && entry.targetPriceCents != null).length;
    const beyondFree = isNewTargetPastFreeAlerts({
      hadTarget,
      hasTarget: result.target.targetPriceCents != null,
      rowLocked: target.alertsLocked,
      otherTargetedCards,
      freeCards: proLimits?.priceAlertCards,
    });
    const pastFree = proGateActive && beyondFree;
    if (beyondFree && !proGateActive) {
      noteWouldHit('price_alert', { targeted_cards: otherTargetedCards + 1 });
    }
    // The row re-derives its state from the new target right away.
    setFavorites((current) => current.map((entry) => (
      entry.watchKey === watchKey
        ? {
          ...entry,
          targetPriceCents: result.target.targetPriceCents,
          ...(pastFree ? { alertsLocked: true } : {}),
        }
        : entry
    )));
    void refreshDealAlerts();
    if (pastFree) {
      // After the target sheet (a Modal) has slid away.
      setTimeout(() => openProGate('price_alert'), PAYWALL_AFTER_SHEET_MS);
    }
    return 'saved';
  }, [favorites, loadFavorites, noteWouldHit, openProGate, proGateActive, proLimits, refreshDealAlerts, setFavorites, spotlightRepository]);

  const handleSubmitTarget = useCallback(async (
    targetPriceCents: number | null,
    method: TargetPriceSubmitMethod,
  ): Promise<TargetPriceSubmitResult> => {
    if (!targetEntry) {
      return 'error';
    }
    const targetSource: TargetSource = method === 'suggestion' ? 'suggestion' : targetSheetOrigin;
    return saveTarget(targetEntry, targetPriceCents, targetSource);
  }, [saveTarget, targetEntry, targetSheetOrigin]);

  const visibleEntries = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    let entries = favorites;
    if (activeFilter === 'owned') {
      entries = entries.filter((entry) => entry.isOwned);
    } else if (activeFilter === 'unowned') {
      entries = entries.filter((entry) => !entry.isOwned);
    } else if (isRarityFilterKey(activeFilter)) {
      // Server-computed bucket; entries from older cached payloads carry no
      // rarityBucket and simply never match a rarity chip.
      entries = entries.filter((entry) => entry.rarityBucket === activeFilter);
    }
    if (normalized.length > 0) {
      entries = entries.filter((entry) =>
        [entry.name, entry.cardNumber, entry.setName]
          .join(' ')
          .toLowerCase()
          .includes(normalized),
      );
    }
    if (activeFilter === 'az') {
      // Same collation as Collection's A-Z: case/accent-insensitive.
      entries = [...entries].sort((left, right) =>
        left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }));
    } else if (activeFilter === 'price') {
      entries = [...entries].sort((left, right) => (right.marketPrice ?? 0) - (left.marketPrice ?? 0));
    }
    return entries;
  }, [activeFilter, favorites, query]);

  // One target read per watch, shared by grouping, the summary and the rows.
  const targetsByKey = useMemo(() => {
    const byKey = new Map<string, ResolvedWatchTarget>();
    for (const entry of favorites) {
      byKey.set(entry.watchKey, resolveWatchTarget(entry));
    }
    return byKey;
  }, [favorites]);


  const handleOpenDetail = useCallback((entry: CardFavoriteEntry) => {
    // A repeat tap while the page is still opening would stack a second one.
    if (!claimCardDetailOpen(entry.cardId)) {
      return;
    }
    // Favorites carry no owned slab → warm the default raw lane + hero image.
    prefetchCardDetail(
      spotlightRepository,
      entry.cardId,
      undefined,
      getCardImageUrl(entry, 'large') ?? entry.imageUrl,
    );
    const previewId = saveCardDetailPreviewFromFavorite(entry);
    router.push({
      pathname: '/cards/[cardId]',
      params: {
        cardId: entry.cardId,
        previewId,
        // Open on the watched printing so the Watch icon reads as on.
        ...(entry.watchVariant ? { variant: entry.watchVariant } : {}),
      },
    });
  }, [router, spotlightRepository]);

  // Selection is per watch (card + printing), keyed by `watchKey`.
  const toggleSelected = useCallback((watchKey: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(watchKey)) {
        next.delete(watchKey);
      } else {
        next.add(watchKey);
      }
      return next;
    });
  }, []);

  const handleExitEditMode = useCallback(() => {
    setEditMode(false);
    setSelectedIds(new Set());
    setDeleteError(null);
  }, []);

  // Tapping a row/tile toggles its selection in edit mode, else opens its detail
  // page.
  const handlePressEntry = useCallback((entry: CardFavoriteEntry) => {
    if (editMode) {
      toggleSelected(entry.watchKey);
      return;
    }
    capturePostHogEvent(AnalyticsEvent.watchlistRowOpened, { kind: watchlistKindForCardId(entry.cardId) });
    handleOpenDetail(entry);
  }, [editMode, handleOpenDetail, toggleSelected]);

  // The row menu's Remove (and VoiceOver's) takes it off the list. Drop it optimistically,
  // then persist; re-sync from the backend if the unfavorite didn't stick. The
  // event fires only once the write lands.
  // Only THIS printing leaves; another printing of the same card stays.
  const handleRemoveEntry = useCallback((entry: CardFavoriteEntry) => {
    const { cardId, watchKey, watchVariant } = entry;
    setFavorites((current) => current.filter((favorite) => favorite.watchKey !== watchKey));
    void spotlightRepository.setCardFavorite(cardId, false, { variant: watchVariant })
      .then(() => {
        capturePostHogEvent(AnalyticsEvent.watchlistItemRemoved, {
          count: 1,
          kind: watchlistKindForCardId(cardId),
          source: 'watchlist_row_menu',
          has_printing: watchVariant != null,
        });
      })
      .catch(() => {
        void loadFavorites();
      });
  }, [loadFavorites, setFavorites, spotlightRepository]);

  // Long-press menu (owner 2026-11-30: replaced swipe-to-remove/target, which
  // fought the tab pager's horizontal swipe). `menuEntry` outlives the open
  // flag so the rows stay put while the sheet slides away.
  const [menuEntry, setMenuEntry] = useState<CardFavoriteEntry | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // Set target / Share open their own native presentation, which must wait for
  // the menu's Modal to finish dismissing (presenting over it freezes iOS) —
  // queued here and fired from the menu's `onDismiss`, as Collection does.
  const pendingMenuActionRef = useRef<(() => void) | null>(null);
  const openRowMenu = useCallback((entry: CardFavoriteEntry) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    capturePostHogEvent(AnalyticsEvent.watchlistRowMenuOpened);
    setMenuEntry(entry);
    setIsMenuOpen(true);
  }, []);
  const closeRowMenu = useCallback(() => setIsMenuOpen(false), []);
  const handleRowMenuDismissed = useCallback(() => {
    const run = pendingMenuActionRef.current;
    pendingMenuActionRef.current = null;
    run?.();
  }, []);
  const menuHasTarget = menuEntry != null
    && (targetsByKey.get(menuEntry.watchKey)?.state ?? 'none') !== 'none';
  const menuActions = useMemo<CardActionsSheetAction[]>(() => {
    if (!menuEntry) {
      return [];
    }
    return [
      {
        key: 'target',
        label: menuHasTarget ? 'Edit target…' : 'Set target…',
        Icon: EditPencil,
        onPress: () => {
          capturePostHogEvent(AnalyticsEvent.watchlistRowMenuAction, { action: 'target', has_target: menuHasTarget });
          pendingMenuActionRef.current = () => openTargetSheet(menuEntry, menuHasTarget ? 'sheet' : 'row_prompt');
          setIsMenuOpen(false);
        },
      },
      {
        key: 'share',
        label: 'Share',
        Icon: ShareIos,
        onPress: () => {
          capturePostHogEvent(AnalyticsEvent.watchlistRowMenuAction, { action: 'share' });
          const { message, url } = buildWatchShareContent(menuEntry);
          pendingMenuActionRef.current = () => {
            void Share.share(url ? { message, url } : { message }).catch(() => undefined);
          };
          setIsMenuOpen(false);
        },
      },
      {
        key: 'remove',
        label: 'Remove from Watchlist',
        Icon: Trash,
        destructive: true,
        onPress: () => {
          capturePostHogEvent(AnalyticsEvent.watchlistRowMenuAction, { action: 'remove' });
          setIsMenuOpen(false);
          handleRemoveEntry(menuEntry);
        },
      },
    ];
  }, [handleRemoveEntry, menuEntry, menuHasTarget, openTargetSheet]);

  const allVisibleSelected = visibleEntries.length > 0
    && visibleEntries.every((entry) => selectedIds.has(entry.watchKey));

  const handleToggleSelectAll = useCallback(() => {
    setSelectedIds(allVisibleSelected
      ? new Set()
      : new Set(visibleEntries.map((entry) => entry.watchKey)));
  }, [allVisibleSelected, visibleEntries]);

  const selectedCount = selectedIds.size;

  // Bulk un-favorite: optimistically drop the selected cards, then persist each
  // toggle; if any fail, re-sync from the backend (restores the stragglers) and
  // surface an inline error.
  const handleConfirmBulkRemove = useCallback(() => {
    if (selectedIds.size === 0 || isDeleting) {
      return;
    }
    const removed = favorites.filter((favorite) => selectedIds.has(favorite.watchKey));
    setIsDeleting(true);
    setDeleteError(null);
    setFavorites((current) => current.filter((favorite) => !selectedIds.has(favorite.watchKey)));
    void Promise.allSettled(removed.map((entry) => (
      spotlightRepository.setCardFavorite(entry.cardId, false, { variant: entry.watchVariant })
    )))
      .then((results) => {
        // One event per (kind, has_printing) carrying the count of writes that
        // landed, not one per card — clearing a long watchlist should not cost
        // more than building it did.
        const removedByGroup = new Map<string, { count: number; hasPrinting: boolean; kind: WatchlistItemKind }>();
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            const entry = removed[index];
            const kind = watchlistKindForCardId(entry.cardId);
            const hasPrinting = entry.watchVariant != null;
            const groupKey = `${kind}:${hasPrinting}`;
            const group = removedByGroup.get(groupKey) ?? { count: 0, hasPrinting, kind };
            group.count += 1;
            removedByGroup.set(groupKey, group);
          }
        });
        removedByGroup.forEach(({ count, hasPrinting, kind }) => {
          capturePostHogEvent(AnalyticsEvent.watchlistItemRemoved, {
            count,
            kind,
            source: 'watchlist_bulk',
            has_printing: hasPrinting,
          });
        });
        setDeleteConfirmOpen(false);
        setEditMode(false);
        setSelectedIds(new Set());
        if (results.some((result) => result.status === 'rejected')) {
          void loadFavorites();
          setDeleteError('Some cards could not be removed.');
        }
      })
      .finally(() => {
        setIsDeleting(false);
      });
  }, [favorites, isDeleting, loadFavorites, selectedIds, setFavorites, spotlightRepository]);

  // Catalog search. Same destination the floating magnifier FAB had; it is a
  // bubble in the top bar now (see `WishlistHeader`), which also keeps it
  // reachable on an empty wishlist without an overlay hanging over the empty
  // copy.
  const handleOpenCatalogSearch = useCallback(() => {
    router.push('/catalog/search' as never);
  }, [router]);

  const showLoading = isLoading && favorites.length === 0;
  const hasContent = !showLoading && visibleEntries.length > 0;

  // The whole screen is one virtualized FlatList: the search + filter chrome
  // rides along as the list header, and the wishlist renders one card per row
  // so large wishlists stay smooth without a "View More" gate.
  // Default order is CLOSEST TO TARGET, one flat list: every watch with a
  // target first (at target, then close, then watching; each by distance %
  // ascending, unknown last), then every watch without one. An explicit A-Z /
  // Price sort keeps its own order.
  const orderedEntries = useMemo(() => {
    if (isSortFilterKey(activeFilter)) {
      return visibleEntries;
    }
    const distanceOf = (entry: CardFavoriteEntry) => targetsByKey.get(entry.watchKey)?.distancePct ?? null;
    const rankOf = (entry: CardFavoriteEntry) => TARGET_STATE_ORDER.indexOf(targetsByKey.get(entry.watchKey)?.state ?? 'none');
    // Array.prototype.sort is stable: equal keys keep the fetched order.
    return [...visibleEntries].sort((left, right) => (
      rankOf(left) - rankOf(right) || compareTargetDistance(distanceOf(left), distanceOf(right))
    ));
  }, [activeFilter, targetsByKey, visibleEntries]);

  // Only once the list is real and on screen: a moment on a hidden tab would be
  // marked seen without being seen.
  const hitMoments = useWatchHitMoments(
    targetsByKey,
    isFocused && !isLoading && watchlistSnapshot.entries != null,
  );

  const listData = useMemo<WishlistRow[]>(
    () => (hasContent ? orderedEntries.map((entry) => ({ key: entry.watchKey, entry })) : []),
    [hasContent, orderedEntries],
  );

  const targetActions = useMemo<TargetActions>(() => ({
    onEditTarget: openTargetSheet,
    // Server-locked alerts show a Pro way in, until this user is Pro; never while the paywall flag is off.
    onUnlockAlerts: isPro || !paywallEnabled ? null : () => openProGate('price_alert'),
    targetsByKey,
  }), [isPro, openProGate, openTargetSheet, paywallEnabled, targetsByKey]);

  // Every watch renders through here. Long-press opens the row menu; edit mode
  // turns the row into a selection target instead (no menu then).
  const renderWatchRow = useCallback((entry: CardFavoriteEntry) => (
    <WishlistListRow
      editMode={editMode}
      entry={entry}
      hitMoment={hitMoments.has(entry.watchKey)}
      onCyclePillMode={handleCyclePillMode}
      onOpenMenu={openRowMenu}
      onPress={handlePressEntry}
      onRemove={handleRemoveEntry}
      pillMode={pillMode}
      selected={editMode && selectedIds.has(entry.watchKey)}
      targetActions={targetActions}
    />
  ), [
    editMode,
    handleCyclePillMode,
    handlePressEntry,
    handleRemoveEntry,
    hitMoments,
    openRowMenu,
    pillMode,
    selectedIds,
    targetActions,
  ]);

  const renderItem = useCallback(
    ({ item }: { item: WishlistRow }) => renderWatchRow(item.entry),
    [renderWatchRow],
  );

  // The top bar FLOATS over the list (its bubbles pin, its title leaves); the
  // search + filter chrome rides along as the scrolling list header, starting
  // below the height the list reserves for that bar.
  const listHeader = (
    <View>
      {/*
        The Deals band rides at the TOP of the list header — above search and
        the filter chips, because it is not part of the watchlist and the
        filters do not apply to it. It renders NOTHING when there are no deals
        (or when the radar is off), and it owns its own gutter/margin so that
        empty case leaves no gap either — a wrapper here would still spend its
        margin on nothing.
      */}
      <DealRadarBand
        alerts={dealAlerts}
        cardsById={favoritesById}
        onDismissDeal={dismissDeal}
        onMarkSeen={markDealSeen}
        onOpenDeal={(alert, card) => void handleOpenDeal(alert, card)}
        onShareDeal={handleShareDeal}
        style={[styles.dealBand, { paddingHorizontal: theme.layout.pageGutter }]}
        unseenCount={dealUnseenCount}
      />

      <View style={[styles.controls, { paddingHorizontal: theme.layout.pageGutter }]}>
        <View style={styles.searchRow}>
          <View style={styles.searchFieldWrap}>
            <SearchField
              accessibilityLabel="Search your watchlist"
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              containerTestID="wishlist-search-input"
              onChangeText={setQuery}
              placeholder="Search your watchlist"
              returnKeyType="search"
              size="collection"
              surface="muted"
              uppercasePlaceholder
              value={query}
            />
          </View>
          {/* Embedded there is no top bar, so Edit / Done ride here. */}
          {embedding ? (
            editMode ? (
              <EditDoneButton onPress={handleExitEditMode} testID="wishlist-edit-done" />
            ) : (
              <IconButton
                accessibilityLabel="Edit watchlist"
                onPress={() => setEditMode(true)}
                shape="rounded"
                size={40}
                testID="wishlist-edit-toggle"
                variant="filled"
              >
                <EditPencil color={theme.colors.gray900} height={18} strokeWidth={1.5} width={18} />
              </IconButton>
            )
          ) : null}
        </View>

        {/* A drag on the chips scrolls them; it never switches tabs. The row
            bleeds to the screen edges (content starts on the gutter) so a
            clipped chip at the right edge signals there is more to scroll. */}
        <PageSwipeGuard style={{ marginHorizontal: -theme.layout.pageGutter }}>
        <ScrollView
          contentContainerStyle={[styles.filterRow, { paddingHorizontal: theme.layout.pageGutter }]}
          horizontal
          showsHorizontalScrollIndicator={false}
          testID="wishlist-filter-row"
        >
          {/* Exactly the Collection chip (owner, 12/1): the same PillButton
              props as FilterChipRow — tone="filter", caption, uppercase, and the
              Price sort arrow trailing. */}
          {FILTERS.map((filter) => {
            const isSelected = filter.key === activeFilter;
            return (
              <PillButton
                key={filter.key}
                label={filter.label}
                labelRole="caption"
                uppercase
                trailing={filter.hasArrow ? (
                  // Down, because the sort is descending (highest price first).
                  <ArrowDown
                    color={isSelected ? theme.colors.gray0 : theme.colors.gray900}
                    height={12}
                    width={12}
                  />
                ) : undefined}
                onPress={() => {
                  if (filter.key !== activeFilter) {
                    capturePostHogEvent(AnalyticsEvent.watchlistFilterSelected, { filter: filter.key });
                  }
                  setActiveFilter(filter.key);
                }}
                selected={isSelected}
                testID={`wishlist-filter-${filter.key}`}
                tone="filter"
              />
            );
          })}
        </ScrollView>
        </PageSwipeGuard>

        {appliedFilterChips.length > 0 ? (
          <PageSwipeGuard style={{ marginHorizontal: -theme.layout.pageGutter }}>
            <AppliedFilterChips
              chips={appliedFilterChips}
              inset={theme.layout.pageGutter}
              onRemove={() => setActiveFilter('all')}
              style={styles.appliedFilters}
              testID="wishlist-applied-filters"
            />
          </PageSwipeGuard>
        ) : null}

      </View>

      {errorMessage && favorites.length > 0 ? (
        <StateCard
          actionLabel="Retry"
          actionTestID="wishlist-retry"
          actionVariant="secondary"
          message={errorMessage}
          onActionPress={() => { void handleRetry(); }}
          style={[styles.errorCard, { marginHorizontal: theme.layout.pageGutter }]}
          testID="wishlist-error"
          title="Couldn't refresh your watchlist"
          variant="muted"
        />
      ) : null}

      <View style={styles.listTopSpacer} />

      {/* G3: CARD · 1M CHART · [PRICE ▾], over the rows' three columns. */}
      {hasContent ? (
        <WatchlistColumnHeader mode={pillMode} onSelectMode={handleSelectPillMode} />
      ) : null}
    </View>
  );

  const listEmpty = showLoading ? (
    <Text style={[styles.emptyText, { color: theme.colors.gray600 }]} testID="wishlist-loading">
      Loading your watchlist…
    </Text>
  ) : errorMessage ? (
    <StateCard
      actionLabel="Retry"
      actionTestID="wishlist-retry"
      centered
      message={errorMessage}
      onActionPress={() => { void handleRetry(); }}
      style={[styles.errorCard, { marginHorizontal: theme.layout.pageGutter }]}
      testID="wishlist-error"
      title="Couldn't load your watchlist"
    />
  ) : favorites.length === 0 ? (
    <WatchlistEmptyState />
  ) : (
    <Text style={[styles.emptyText, { color: theme.colors.gray600 }]} testID="wishlist-empty">
      No cards match your filters.
    </Text>
  );

  const embeddedPage = embedding?.page;
  const Container = embedding ? View : SafeAreaView;
  return (
    <Container
      {...(embedding ? {} : { edges: ['left', 'right'] as const })}
      style={[styles.safeArea, { backgroundColor: colors.gray0 }]}
    >
      <View
        // Embedded: keeps the scroller on the `subviews[0]` chain (see the
        // Collection page's wrapper in portfolio-screen).
        collapsable={false}
        style={styles.listWrap}
        testID="wishlist-list"
      >
        <AnimatedFlatList
          ref={scrollRef}
          {...(embeddedPage
            ? {
                // The host pager's chrome padding assumes every page is
                // UIKit-inset; see `CollapsibleTabPager`'s `contentInsetTop`.
                contentInsetAdjustmentBehavior: 'automatic' as const,
                scrollToOverflowEnabled: embeddedPage.scrollToOverflowEnabled,
              }
            : {})}
          contentContainerStyle={embeddedPage ? [
            embeddedPage.contentContainerStyle,
            { paddingBottom: listBottomPadding },
          ] : [
            {
              /*
                Reserve the FLOATING bar's height. It contributes nothing to
                layout, so without this the search/filter block starts under the
                bubbles.

                `insets.top` is part of the reservation here, unlike on Home:
                that list is inset by UIKit
                (`contentInsetAdjustmentBehavior="automatic"`) and would
                double-count the status bar. This one is not inset at all (see
                `LIST_REST_OFFSET`), so the safe area has to be paid for
                explicitly — on both platforms.
              */
              paddingTop: insets.top + WISHLIST_HEADER_BAR_HEIGHT,
              paddingBottom: listBottomPadding,
            },
          ]}
          data={listData}
          keyExtractor={(item) => item.key}
          ListEmptyComponent={listEmpty}
          ListHeaderComponent={listHeader}
          onLayout={handleLayout}
          // Embedded, the pager's native-driven event drives the profile
          // collapse; spread it as-is or it loses the native driver.
          onScroll={embeddedPage ? embeddedPage.onScroll : handleScroll}
          refreshControl={(
            <RefreshControl
              onRefresh={handleRefresh}
              progressViewOffset={embeddedPage?.progressViewOffset}
              refreshing={isRefreshing}
              testID="wishlist-refresh-control"
              tintColor={theme.colors.gray400}
            />
          )}
          renderItem={renderItem}
          scrollEventThrottle={embeddedPage?.scrollEventThrottle ?? 16}
          testID="wishlist-scroll"
        />
      </View>

      {/*
        AFTER the list, so tree order paints the bar on top of it, and so UIKit's
        `subviews[0]` walk still reaches the scroller for minimize-on-scroll.
      */}
      {embedding ? null : (
      <WishlistHeader
        editMode={editMode}
        floating
        onOpenSearch={handleOpenCatalogSearch}
        onToggleEditMode={() => (editMode ? handleExitEditMode() : setEditMode(true))}
        // This list is not inset, so it rests at 0 and the title's fade starts
        // the moment the page moves. See `LIST_REST_OFFSET`.
        scrollRestOffset={LIST_REST_OFFSET}
        scrollY={scrollY}
        titleVisible={!isTitleHidden}
      />
      )}

      {/* No floating catalog-search FAB here either. It was a magnifier circle
          pinned above the tab bar; the same action is a bubble in the top bar
          now, beside Edit (`WishlistHeader`). The shared `CollectionAddFab`
          component still exists — Insights renders it. */}
      {/* No `<AppBottomTabBar>` here. Wishlist was a PUSHED stack screen that had
          to draw its own JS tab bar; it is a real tab now (`(tabs)/wishlist.tsx`)
          and Apple's native iOS 26 bar from `(tabs)/_layout.tsx` is already on
          screen — rendering ours as well stacked two bars on top of each other. */}

      {editMode ? (
        <View
          style={[
            styles.editBar,
            {
              backgroundColor: theme.colors.gray0,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
          testID="wishlist-edit-bar"
        >
          {deleteError ? (
            <Text
              style={[theme.typography.overline, styles.editError, { color: theme.colors.dangerStrong }]}
              testID="wishlist-edit-error"
            >
              {deleteError}
            </Text>
          ) : null}
          <Text
            style={[theme.typography.overline, styles.editCount, { color: theme.colors.gray500 }]}
            testID="wishlist-edit-count"
          >
            {`${selectedCount} selected`}
          </Text>
          <View style={styles.editActions}>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={handleToggleSelectAll}
              style={styles.editAction}
              testID="wishlist-edit-select-all"
            >
              <CheckCircle color={theme.colors.gray900} height={22} width={22} />
              <Text style={[theme.typography.caption, { color: theme.colors.gray900 }]}>
                {allVisibleSelected ? 'Unselect All' : 'Select All'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={selectedCount === 0}
              hitSlop={8}
              onPress={selectedCount === 0 ? undefined : () => setDeleteConfirmOpen(true)}
              style={[styles.editAction, selectedCount === 0 ? styles.editActionDisabled : null]}
              testID="wishlist-edit-delete"
            >
              <Trash color={theme.colors.dangerStrong} height={22} width={22} />
              <Text style={[theme.typography.caption, { color: theme.colors.dangerStrong }]}>
                Delete
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <ConfirmDeleteSheet
        confirmLabel="Remove"
        confirmPending={isDeleting}
        message={`You're about to remove ${selectedCount} card${selectedCount === 1 ? '' : 's'} from your Watchlist. Are you sure you want to proceed?`}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={handleConfirmBulkRemove}
        testID="wishlist-bulk-remove-sheet"
        title="Remove from Watchlist"
        visible={deleteConfirmOpen}
      />

      {/*
        The deal share: a caught deal is the most forwardable thing this app
        produces, so it gets its own sheet.
      */}
      {dealShareBody ? (
        <SharePostSheet
          onClose={() => setDealShareBody(null)}
          payload={{ kind: 'text', body: dealShareBody }}
          testID="wishlist-deal-share-sheet"
          title="Send deal to"
          visible
        />
      ) : null}

      <CardActionsSheet
        actions={menuActions}
        onClose={closeRowMenu}
        onDismiss={handleRowMenuDismissed}
        testID="watchlist-row-menu"
        title={menuEntry?.name ?? ''}
        visible={isMenuOpen && menuEntry != null}
      />

      <TargetPriceSheet
        entry={targetEntry}
        onClose={() => setTargetEntry(null)}
        onSubmit={handleSubmitTarget}
      />
    </Container>
  );
}

/** Target wiring for list rows. */
type TargetActions = {
  /** Row menu / "$40" tag tap → sheet; a first target passes `row_prompt`. */
  onEditTarget: (entry: CardFavoriteEntry, origin?: 'row_prompt' | 'sheet') => void;
  /** Ekalight Pro: opens the paywall from an alert-locked row; null once Pro. */
  onUnlockAlerts: (() => void) | null;
  targetsByKey: ReadonlyMap<string, ResolvedWatchTarget>;
};

function targetFor(actions: TargetActions, entry: CardFavoriteEntry): ResolvedWatchTarget {
  return actions.targetsByKey.get(entry.watchKey) ?? resolveWatchTarget(entry);
}

type WishlistListRowProps = {
  editMode?: boolean;
  entry: CardFavoriteEntry;
  /** The one-time "Hit target" moment: badge + green tint while it lasts. */
  hitMoment?: boolean;
  onCyclePillMode: () => void;
  onOpenMenu?: (entry: CardFavoriteEntry) => void;
  onPress: (entry: CardFavoriteEntry) => void;
  onRemove?: (entry: CardFavoriteEntry) => void;
  pillMode: WatchPillMode;
  selected?: boolean;
  targetActions: TargetActions;
};

function WishlistListRow({
  editMode = false,
  entry,
  hitMoment = false,
  onCyclePillMode,
  onOpenMenu,
  onPress,
  onRemove,
  pillMode,
  selected = false,
  targetActions,
}: WishlistListRowProps) {
  const target = targetFor(targetActions, entry);
  // The 1M chart rides the trend paywall switch: a target never forces it on.
  const sparkPoints = WATCHLIST_TREND_ACCESS === 'full' ? watchChartPoints(entry) : null;

  return (
    <WatchlistRow
      editMode={editMode}
      entry={entry}
      alertsLocked={entry.alertsLocked === true && targetActions.onUnlockAlerts != null}
      hitMoment={hitMoment}
      onCyclePillMode={onCyclePillMode}
      onEditTarget={(origin) => targetActions.onEditTarget(entry, origin)}
      onOpenMenu={onOpenMenu ? () => onOpenMenu(entry) : undefined}
      onRemove={onRemove ? () => onRemove(entry) : undefined}
      onUnlockAlerts={targetActions.onUnlockAlerts ?? undefined}
      onPress={() => onPress(entry)}
      pillMode={pillMode}
      selected={editMode && selected}
      sparkPoints={sparkPoints}
      target={target}
      testID={`wishlist-row-${rowTestKey(entry)}`}
    />
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  listWrap: {
    flex: 1,
  },
  controls: {
    // 12 above and below the search input (owner, 2026-12-01).
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  // Same 24 rhythm the controls block uses, so the band reads as the first
  // block under the floating bar and the search row keeps its own gap.
  dealBand: {
    marginTop: 24,
  },
  searchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  searchFieldWrap: {
    flex: 1,
  },
  // Figma 6813:14257 chip rail: 8 between chips; the gutter inset is applied inline.
  filterRow: {
    gap: spacing.xxs,
  },
  // 12 under the filter row (the controls' gap), as Search (Figma 6813:15734).
  appliedFilters: {
    marginTop: 0,
  },
  // 16px gap below the filter row before the first ruled row (Figma 1874-21756
  // rhythm: search → 16 → chips → 16 → list). The old 32px doubled up the
  // removed listContainer marginTop with the list's own paddingTop.
  listTopSpacer: {
    height: 16,
  },
  errorCard: {
    marginTop: 16,
  },
  emptyText: {
    ...textStyles.body,
    paddingHorizontal: 16,
    paddingVertical: 32,
    textAlign: 'center',
  },
  editBar: {
    alignItems: 'center',
    bottom: 0,
    left: 0,
    paddingTop: 12,
    position: 'absolute',
    right: 0,
  },
  editError: {
    paddingBottom: 4,
    paddingHorizontal: 16,
    textAlign: 'center',
  },
  editCount: {
    paddingBottom: 4,
  },
  editActions: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 8,
  },
  editAction: {
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  editActionDisabled: {
    opacity: 0.4,
  },
});
