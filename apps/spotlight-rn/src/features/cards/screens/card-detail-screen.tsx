import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Linking,
  Platform,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  FadeInUp,
  FadeOutUp,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';

import {
  buildWatchKey,
  deckConditionOptions,
  gameHasListingsData,
  gradersForGame,
  pricedGradersForCard,
  type CardDetailRecord,
  type CardFavoriteEntry,
  type CardPriceTrendList as CardPriceTrendListRecord,
  type CardPriceTrendRow,
  type CardEbayListingsRecord,
  type Collection,
  type CardRecentSalesRecord,
  type DeckConditionCode,
  type InventoryCardEntry,
  type MarketHistoryOption,
  type SimilarCard,
  type SlabContext,
} from '@spotlight/api-client';
import {
  Button,
  GlassNavBubble,
  GlassNavBubbleGroup,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  glassNavBubbleGroupWidth,
  glassNavBubbleSizes,
  Text,
  TrendTriangle,
  colors,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';
import { ShareIos, Trash } from 'iconoir-react-native';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { useTrackCardDetailViewed } from '@/features/cards/card-detail-analytics';
import { AddToCollectionSheet } from '@/features/cards/components/add-to-collection-sheet';
import {
  AddToCollectionsSheet,
  type AddToCollectionsToast,
} from '@/features/cards/components/add-to-collections-sheet';
import {
  InventoryEntryMenu,
  type InventoryEntryMenuAnchor,
} from '@/features/cards/components/inventory-entry-menu';
import { ConfirmDeleteSheet } from '@/features/cards/components/confirm-delete-sheet';
import {
  GradeConditionSheet,
  type GradeConditionOption,
} from '@/features/cards/components/grade-condition-sheet';
import { OwnedEntryEditFields } from '@/features/cards/components/owned-entry-edit-fields';
import { CardConfigurator } from '@/features/cards/components/card-configurator';
import { GradingAnalysisSheet } from '@/features/cards/components/grading-analysis-sheet';
import { WorthGradingButton } from '@/features/cards/components/worth-grading-button';
import { InventoryDropdown, InventoryQtyPill } from '@/features/cards/components/inventory-dropdown';
import { CardDetailHero } from '@/features/cards/components/card-detail-hero';
import { useReduceMotion } from '@/features/scanner/use-reduce-motion';
import { printingImageFor, printingImagesForEntries } from '@/features/cards/printing-image';
import { watchlistCardBasicsFromDetail } from '@/features/wishlist/watchlist-store';
import { CardPriceChartSection } from '@/features/cards/components/card-price-chart-section';
import { CardPriceTrendList } from '@/features/cards/components/card-price-trend-list';
import { CardPriceTrendSkeleton } from '@/features/cards/components/card-price-trend-skeleton';
import { CardProductDetails } from '@/features/cards/components/card-product-details';
import { CardSimilarSection } from '@/features/cards/components/card-similar-section';
import { CardRecentSalesPanel } from '@/features/cards/components/card-recent-sales-panel';
import { CardLowestListedPanel } from '@/features/cards/components/card-lowest-listed-panel';
import {
  buildEbaySearchUrl,
  buildTcgPlayerCardUrl,
  buildTcgPlayerSearchUrl,
  resolveCardTcgPlayerProductId,
} from '@/features/cards/marketplace-urls';
import {
  cardDetailPreviewFromCatalogResult,
  cardDetailPreviewFromInventoryEntry,
  getCardDetailPreview,
  saveCardDetailPreviewFromCatalogResult,
  saveCardDetailPreviewFromInventoryEntry,
} from '@/features/cards/card-detail-preview-session';
import { noteCardAdded } from '@/features/cards/card-added-notice';
import {
  findPrintingOption,
  matchWatchedPrinting,
  otherWatchedPrintingLabels,
  resolveMainPrintingLabel,
  pickerLabelForWatchKey,
  relabelWatchKeys,
  watchVariantForKey,
} from '@/features/cards/watch-printings';
import {
  TargetPriceSheet,
  type TargetPriceSubmitResult,
} from '@/features/wishlist/components/target-price-sheet';
import {
  defaultLaneFromPreview,
  getCardDetailCached,
  getCardPriceTrendsCached,
  invalidateCardDetailCache,
  laneKey,
  prefetchCardDetail,
  type CardDetailLane,
} from '@/features/cards/card-detail-prefetch';
import {
  getScanCandidateReviewSession,
} from '@/features/scanner/scan-candidate-review-session';
import { PRICE_UNAVAILABLE_CAPTION, formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { keyboardClearance } from '@/lib/keyboard-insets';
import { useAssistantPageContext } from '@/features/assistant/page-context/assistant-page-context';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { isNewTargetPastFreeAlerts, PAYWALL_AFTER_SHEET_MS } from '@/features/monetization/pro-gates';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { useAppServices } from '@/providers/app-providers';
import { useScreenTransitionSettled } from '@/lib/use-screen-transition-settled';
import { releaseCardDetailOpen } from '@/features/cards/card-detail-open-guard';

// Identity block shows the bare number (Figma 992-7373 / 1080-3404: "095/094",
// no "#" prefix). Null when the card has none — blank, or the "--" placeholder
// list rows use for unnumbered cards — so the line drops it instead.
function displayNumber(value?: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  const bare = trimmed.startsWith('#') ? trimmed.slice(1).trim() : trimmed;
  return bare && bare !== '--' ? bare : null;
}

// Catalog release dates arrive as "YYYY/MM/DD" / "YYYY-MM-DD" (or a bare year).
// Render like the Figma identity line ("Jun 10, 2000"); fall back to the year,
// then the raw string. Built from local Y/M/D parts to avoid a UTC off-by-one.
// Caption for a loaded card with no price anywhere (no trend rows, no market
// price): says so plainly, and why when the set has not released yet.
function noPriceDataCaption(releaseDate?: string | null, nowMs: number = Date.now()): string {
  const ymd = (releaseDate ?? '').trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    const release = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
    if (!Number.isNaN(release.getTime()) && release.getTime() > nowMs) {
      return `No price data yet. Releases ${formatReleaseDate(releaseDate)}.`;
    }
  }
  return 'No price data yet.';
}

function formatReleaseDate(value?: string | null): string | null {
  const raw = (value ?? '').trim();
  if (!raw) {
    return null;
  }
  const ymd = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    const date = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }
  }
  const yearMatch = raw.match(/\b(\d{4})\b/);
  return yearMatch ? yearMatch[1] : raw;
}

// Short baseline-date label for the position caption ("since added Mar 12") —
// month + day only, per the approved copy. Built from local Y/M/D parts to
// avoid a UTC off-by-one; null when the value isn't a parseable Y-M-D date.
function formatShortMonthDay(value?: string | null): string | null {
  const raw = (value ?? '').trim();
  const ymd = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!ymd) {
    return null;
  }
  const date = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Numeric grade scale shared by PSA/BGS/CGC slab grading lanes.
const numericGradeOptions: readonly string[] = [
  '10',
  '9.5',
  '9',
  '8.5',
  '8',
  '7.5',
  '7',
  '6.5',
  '6',
  '5.5',
  '5',
  '4.5',
  '4',
  '3.5',
  '3',
  '2.5',
  '2',
  '1.5',
  '1',
] as const;

// EN/JP language selector (Figma 1640:4087). Pre-fills to English; a JP card's
// PDP can switch the lens to Japanese. UI-only for now (not sent to the backend).
const languageOptions: readonly string[] = ['EN', 'JP'] as const;

// Reddit-style auto-hiding bars (px deltas, tuned by feel on-device). Scrolling
// down past DOWN_HIDE_DELTA hides the top/bottom bars; they stay hidden on a slow
// scroll up and only re-appear on an up-flick faster than FAST_UP_REVEAL_DELTA per
// frame, or once you're within TOP_REVEAL_THRESHOLD of the top.
// Chart card side padding (Figma 6322:8974 — readout 20 in from the card edge).
const CHART_CARD_GUTTER = 20;
const TOP_REVEAL_THRESHOLD = 8;
const SCROLL_DOWN_HIDE_DELTA = 2;
const FAST_UP_REVEAL_DELTA = 9;
// Owned-copies list drop-out from the Qty pill.
const INVENTORY_EXPAND_MS = 200;

type DropdownOption = {
  id: string;
  label: string;
};

type CardDetailScreenProps = {
  cardId: string;
  entryId?: string;
  /**
   * Opened from the scanner: the page is the physical card just scanned, i.e.
   * a NEW copy (add mode), even when older copies of this card are owned.
   */
  fromScan?: boolean;
  /** Condition code to open on (the scan tray's picked condition). */
  initialCondition?: string;
  /** Printing label to open on (e.g. a watchlist row's printing). */
  initialVariant?: string;
  onBack: () => void;
  previewId?: string;
  scanReviewId?: string;
};

function deckConditionLabel(code: string | null): string | null {
  if (!code) {
    return null;
  }
  return deckConditionOptions.find((option) => option.code === code)?.label ?? null;
}

export function CardDetailScreen({
  cardId,
  entryId,
  fromScan = false,
  initialCondition,
  initialVariant,
  onBack,
  previewId,
  scanReviewId,
}: CardDetailScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const router = useRouter();
  // First frame = hero, identity, configurator and skeletons; the chart, Price
  // Trend rows, card text and Similar cards mount once the push has finished.
  // A warm cache answers within a frame of mount, and building those views
  // mid-transition stalled Android's slide-in (session replay, 1.3.4).
  const transitionSettled = useScreenTransitionSettled();
  // The page is now in front of the tile that opened it: further taps on that
  // tile are impossible, so the double-push guard can let go.
  useEffect(() => {
    if (transitionSettled) {
      releaseCardDetailOpen(cardId);
    }
  }, [cardId, transitionSettled]);
  useEffect(() => () => releaseCardDetailOpen(cardId), [cardId]);
  const { gate } = useGuestGate();
  // Ekalight Pro: a target past the free alert cards (inert while the flag is off).
  const { gateActive: proGateActive, limits: proLimits, usage: proUsage, noteWouldHit, openGate: openProGate } = useProGate();
  const {
    spotlightRepository,
    dataVersion,
    refreshData,
    inventoryEntriesCache,
    portfolioDashboardCache,
    prependOptimisticInventoryEntry,
    removeOptimisticInventoryEntries,
    activeCollectionID,
    watchlistStore,
  } = useAppServices();
  // The card currently DISPLAYED. Starts as the routed `cardId`, but the EN/JP
  // language toggle repoints it to the other-language counterpart IN PLACE (no
  // navigation), so every card-derived fetch keys off this, not the route prop.
  const [activeCardId, setActiveCardId] = useState(cardId);
  // Mirror of `activeCardId` for async callbacks that have to check whether the
  // page moved on (an in-place EN/JP swap) before applying their answer.
  const activeCardIdRef = useRef(activeCardId);
  // Optimistic chip highlight during a swap, before the counterpart detail (and
  // its real `language`) lands. Cleared once the new detail arrives.
  const [languageOverride, setLanguageOverride] = useState<string | null>(null);
  const [detail, setDetail] = useState<CardDetailRecord | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isFavoritePending, setIsFavoritePending] = useState(false);
  // Watches are per PRINTING: which printings of this card are watched ('' =
  // main printing) and each one's target. The Watch icon reads the selected one.
  // Keys are PICKER labels ("First Edition"), not the stored TCGplayer keys.
  const [watchState, setWatchState] = useState<{
    favoritedAt: string | null;
    targets: Record<string, number | null>;
    watchedVariants: string[];
    marketPrices: Record<string, number | null>;
  }>({
    favoritedAt: null,
    targets: {},
    watchedVariants: [],
    marketPrices: {},
  });
  // Public wishlist count shown as social proof; mutates optimistically
  // alongside the favorite toggle.
  // The entry handed to the target sheet, or null while it is shut.
  const [targetSheetEntry, setTargetSheetEntry] = useState<CardFavoriteEntry | null>(null);
  const [gradingSheetOpen, setGradingSheetOpen] = useState(false);
  // Set by a successful watch; opens the optional target prompt once.
  const [promptTargetAfterWatch, setPromptTargetAfterWatch] = useState(false);
  // Configurator local state.
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);
  const [selectedGrader, setSelectedGrader] = useState<string | null>(null);
  const [selectedGrade, setSelectedGrade] = useState<string | null>(null);
  const [selectedCondition, setSelectedCondition] = useState<DeckConditionCode | null>(null);
  const [quantity, setQuantity] = useState(1);
  // The "Add to Collection" sheet hosts Grade + Quantity (moved out of the
  // always-visible configurator). Opened by ADD ITEM (add) or Edit (owned line).
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  // ADD TO sheet (hero grid-plus): instant adds into named collections + watch switch.
  const [addToSheetOpen, setAddToSheetOpen] = useState(false);
  const [addToCollections, setAddToCollections] = useState<Collection[]>([]);
  const [addToCollectionsLoading, setAddToCollectionsLoading] = useState(false);
  const [addToPendingIDs, setAddToPendingIDs] = useState<ReadonlySet<string>>(new Set());
  // collectionID → deckEntryID for adds made while the sheet is open (✓ + undo).
  const [addToSessionAdds, setAddToSessionAdds] = useState<ReadonlyMap<string, string>>(new Map());
  const [addToToast, setAddToToast] = useState<AddToCollectionsToast | null>(null);
  // The add sheet owns its OWN variant/grader/grade/condition, seeded from the page
  // when it opens. Editing the sheet must NOT change what the PDP shows behind it.
  const [addVariant, setAddVariant] = useState<string | null>(null);
  const [addGrader, setAddGrader] = useState<string | null>(null);
  const [addGrade, setAddGrade] = useState<string | null>(null);
  const [addCondition, setAddCondition] = useState<DeckConditionCode | null>(null);
  // The add sheet also owns its OWN language (EN/JP). Toggling it re-targets
  // which card the ADD writes to (this card vs its other-language counterpart)
  // but must NEVER swap the PDP behind the sheet. null = follow the page.
  const [addLanguageChip, setAddLanguageChip] = useState<string | null>(null);
  // The counterpart's detail, loaded sheet-locally when the sheet's language
  // targets it — the page's `detail` stays untouched.
  const [addCounterpartDetail, setAddCounterpartDetail] = useState<CardDetailRecord | null>(null);
  const [isAddPending, setIsAddPending] = useState(false);
  // Confirm-delete bottom sheet for an OWNED entry (Figma 1874:23102 "Delete from
  // PDP"): the trash affordance in the header opens it; CONFIRM removes the entry.
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [isDeletePending, setIsDeletePending] = useState(false);
  // Per-entry "..." actions sheet (Add another / Delete). `entryActionsEntry` is
  // the row the menu was opened on; `deleteTargetEntry` is the row a Delete will
  // act on (defaults to the selected/pinned entry for the header trash).
  const [entryActionsEntry, setEntryActionsEntry] = useState<InventoryCardEntry | null>(null);
  const [entryActionsAnchor, setEntryActionsAnchor] = useState<InventoryEntryMenuAnchor | null>(null);
  const [deleteTargetEntry, setDeleteTargetEntry] = useState<InventoryCardEntry | null>(null);
  // Owned-card inline edit mode (Figma 1874:21729): Quantity + Cost Basis edited
  // on the page; Variant/Grader/Grade/Condition reuse the page configurator state.
  // SAVE persists via replace + cost-basis; the grade/condition picker is hosted
  // here. Seeded from the owned entry once per entry id.
  const [editQuantity, setEditQuantity] = useState(1);
  const [editCostBasisText, setEditCostBasisText] = useState('');
  const [editGradePickerOpen, setEditGradePickerOpen] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const seededEditEntryIdRef = useRef<string | null>(null);
  // The stored cost basis the field was last seeded from, so a later, fresher
  // read of the same entry can correct a field seeded off a stale cached row.
  const seededCostBasisRef = useRef<number | null>(null);
  // Once the user edits Cost Basis, a background data refresh (which can swap the
  // selectedEntry reference / id) must not silently reset what they typed.
  const editCostBasisDirtyRef = useRef(false);
  // True once the user taps a variant chip on THIS card. The variant seed can
  // resolve to a label the stored entry does not actually carry (a NULL-variant
  // raw row seeds "Normal"/the first option; a stored label can differ from the
  // catalog option in case). Saving that seeded label changes the entry's
  // identity key, turning a quantity-only SAVE into a destructive replace
  // (zero old row + insert new row) instead of an update-in-place — see
  // handleSaveEdit. Only a variant the USER picked may move the stored identity.
  const editVariantDirtyRef = useRef(false);

  const [priceTrends, setPriceTrends] = useState<CardPriceTrendListRecord | null>(null);
  const [priceTrendsLoading, setPriceTrendsLoading] = useState(false);
  // Inline "last solds" accordion under graded trend rows. Sales are cached
  // per row key for this screen's lifetime (the backend's shared 24h cache is
  // the credit gate; this map just avoids re-fetch flicker on re-expand).
  const [expandedTrendRowKey, setExpandedTrendRowKey] = useState<string | null>(null);
  const [recentSalesByRowKey, setRecentSalesByRowKey] = useState<
    Record<string, CardRecentSalesRecord | null>
  >({});
  const [recentSalesLoadingKey, setRecentSalesLoadingKey] = useState<string | null>(null);
  // Lowest-listed (eBay Browse active listings) mirrors the recent-sales cache.
  // eBay Browse is a free app-token call (no Scrydex credits), fetched in
  // parallel with recent sales when a graded row expands.
  const [lowestListedByRowKey, setLowestListedByRowKey] = useState<
    Record<string, CardEbayListingsRecord | null>
  >({});
  const [lowestListedLoadingKey, setLowestListedLoadingKey] = useState<string | null>(null);

  // A language swap / different card invalidates the sales; a lane change
  // (raw↔graded) just collapses the accordion.
  useEffect(() => {
    setExpandedTrendRowKey(null);
    setRecentSalesByRowKey({});
    setRecentSalesLoadingKey(null);
  }, [activeCardId]);
  useEffect(() => {
    setExpandedTrendRowKey(null);
  }, [priceTrends?.mode]);
  // The lane key (mode|variant|grader) of the most recent trend fetch, so the
  // lens-change effect refetches only when the resolved lane actually differs
  // from what the early parallel fetch already loaded (no double fetch for the
  // common raw/Normal case).
  const lastFetchedLaneKeyRef = useRef<string | null>(null);
  // Tracks the dataVersion the caches were last validated against, so a real
  // bump (pull-to-refresh / mutation) invalidates this card's cached detail +
  // trends, while the initial mount keeps any navigation-prefetched entries.
  const cacheDataVersionRef = useRef<number | null>(null);
  // On an EN/JP swap, the variant LABEL the user had selected — re-resolved
  // against the counterpart card's (differently-id'd) variant list by name.
  const pendingVariantLabelRef = useRef<string | null>(null);
  // Same idea for the Add sheet's OWN variant: the sheet's EN/JP toggle (which
  // re-targets the ADD, never the page) re-resolves `addVariant` against the
  // target card's options by name (the sheet's variant is independent of the
  // page's, so it needs its own carry-over).
  const pendingAddVariantLabelRef = useRef<string | null>(null);

  // Defensive: keep activeCardId in sync if the route prop ever changes without a
  // remount. Normally the route `key` remounts the screen, so this is inert; it
  // never fires during an in-place language swap (the prop stays put then).
  useEffect(() => {
    setActiveCardId(cardId);
  }, [cardId]);

  const scanReviewSession = useMemo(
    () => getScanCandidateReviewSession(scanReviewId),
    [scanReviewId],
  );
  const scanPreviewCandidate = useMemo(() => {
    return scanReviewSession?.candidates.find((candidate) => candidate.cardId === cardId) ?? null;
  }, [cardId, scanReviewSession]);
  const scanDetailPreview = useMemo(() => {
    return scanPreviewCandidate ? cardDetailPreviewFromCatalogResult(scanPreviewCandidate) : null;
  }, [scanPreviewCandidate]);
  const savedDetailPreview = useMemo(() => {
    const preview = getCardDetailPreview(previewId);
    return preview?.cardId === cardId ? preview : null;
  }, [cardId, previewId]);
  const dashboardDetailPreview = useMemo(() => {
    const inventoryEntry = (inventoryEntriesCache ?? portfolioDashboardCache?.inventoryItems)?.find((entry) => (
      entryId ? entry.id === entryId : entry.cardId === cardId
    ));

    return inventoryEntry ? cardDetailPreviewFromInventoryEntry(inventoryEntry) : null;
  }, [cardId, entryId, inventoryEntriesCache, portfolioDashboardCache]);
  const detailPreview = scanDetailPreview ?? savedDetailPreview ?? dashboardDetailPreview;
  // Floating Ekalight bubble: which card (the printing on screen) and how it is
  // being viewed, read at tap time.
  useAssistantPageContext(() => {
    const name = detail?.name ?? detailPreview?.name ?? '';
    const setName = detail?.setName ?? detailPreview?.setName ?? '';
    const slab = selectedGrader && selectedGrader !== 'Raw';
    return {
      label: [name, setName].filter(Boolean).join(' · ') || null,
      params: {
        card_id: activeCardId,
        variant: selectedVariant,
        grader: slab ? selectedGrader : null,
        grade: slab ? selectedGrade : null,
        condition: slab ? null : selectedCondition,
      },
    };
  });
  // Which TCG this card is from. Declared up here because the marketplace-link
  // and comps callbacks below close over it AND list it as a dependency — a
  // dependency array is evaluated during render, so a later `const` would be a
  // temporal-dead-zone ReferenceError, not just untidy.
  //
  // `undefined` is a real, common value (payloads from a backend that predates
  // multi-game carry no game) and every reader must treat it as Pokémon — which
  // is exactly what the capability helpers do.
  const cardGame = detail?.game ?? detailPreview?.game;
  // Waits for this card's full detail so `game` is the real one.
  useTrackCardDetailViewed(cardId, detail?.game, detail?.cardId === cardId);
  // Sealed product (booster box, ETB, tin…): no number, condition, grade,
  // printing or language. Added as one condition-less entry and watched like a
  // card. Declared up here for the same dependency-array reason as `cardGame`.
  const isSealed = (detail?.productKind ?? detailPreview?.productKind) === 'sealed';
  // A card Scrydex does not list, carried from TCGplayer alone: raw TCGplayer
  // pricing only — no graded lanes or graded comps, whatever its
  // game. Otherwise it looks and behaves like any other card.
  const catalogSource = detail?.catalogSource ?? detailPreview?.catalogSource;
  const isTcgplayerOnly = catalogSource === 'tcgplayer';
  // A TCGplayer-only card that Scrydex later added is superseded: its detail
  // names the Scrydex card, and the page moves there (replace, so Back skips
  // the stale id). Once per card id.
  const canonicalCardId = detail?.cardId === cardId ? detail.canonicalCardId?.trim() || null : null;
  const redirectedFromCardIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!canonicalCardId || canonicalCardId === cardId || redirectedFromCardIdRef.current === cardId) {
      return;
    }
    redirectedFromCardIdRef.current = cardId;
    router.replace({ pathname: '/cards/[cardId]', params: { cardId: canonicalCardId } });
  }, [canonicalCardId, cardId, router]);
  // Sealed has one TCGplayer product and no condition facet (TCGplayer lists
  // sealed as "Unopened", so a Near Mint filter would zero the page).
  const sealedMarketplaceUrl = useMemo(() => {
    if (!isSealed) {
      return null;
    }
    const productId = resolveCardTcgPlayerProductId({
      variants: detail?.tcgPlayerVariants,
      mainProductId: detail?.tcgPlayerProductId,
      cardId: detail?.cardId,
    });
    return (
      buildTcgPlayerCardUrl({
        productId,
        cardNumber: '',
        name: detail?.name ?? detailPreview?.name ?? '',
        setName: detail?.setName ?? detailPreview?.setName ?? '',
        game: cardGame,
      })
    );
  }, [cardGame, detail, detailPreview?.name, detailPreview?.setName, isSealed]);

  useEffect(() => {
    let cancelled = false;
    setErrorMessage(null);
    // Intentionally do NOT null `detail` here: on a language swap (activeCardId
    // changes mid-mount) keeping the prior card visible until the counterpart
    // detail resolves avoids a blank "Loading card…" flash. The fetch below
    // replaces it; the request token guards against a stale result landing late.

    // Drop cached detail+trends for this card when dataVersion actually bumps
    // (refresh/mutation), but keep prefetched entries on the first mount.
    if (cacheDataVersionRef.current !== null && cacheDataVersionRef.current !== dataVersion) {
      invalidateCardDetailCache(activeCardId);
      lastFetchedLaneKeyRef.current = null;
    }
    cacheDataVersionRef.current = dataVersion;

    // Read through the short-TTL cache so a navigation prefetch (or a recent
    // visit) resolves instantly; otherwise this fires and populates it.
    void getCardDetailCached(spotlightRepository, activeCardId)
      .then((nextDetail) => {
        if (cancelled) {
          return;
        }

        if (!nextDetail) {
          setDetail(null);
          setErrorMessage('We could not find this card in the local catalog.');
          return;
        }

        setDetail(nextDetail);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }

        setErrorMessage('Could not load this card right now.');
      });

    return () => {
      cancelled = true;
    };
  }, [activeCardId, dataVersion, spotlightRepository]);

  // Per-MOUNT reset, keyed on the route prop `cardId` (NOT activeCardId) so it
  // fires only on a real navigation/remount — never on an in-place EN/JP swap,
  // which must preserve the user's grade/grader/condition/variant.
  useEffect(() => {
    setWatchState({ favoritedAt: null, targets: {}, watchedVariants: [], marketPrices: {} });
    setSelectedVariant(null);
    setSelectedGrader(null);
    setSelectedGrade(null);
    setSelectedCondition(null);
    setQuantity(1);
    setPriceTrends(null);
    setPriceTrendsLoading(false);
    setLanguageOverride(null);
    setAddLanguageChip(null);
    setAddCounterpartDetail(null);
    lastFetchedLaneKeyRef.current = null;
    pendingVariantLabelRef.current = null;
    pendingAddVariantLabelRef.current = null;
    seededCardIdRef.current = null;
    seededVariantCardIdRef.current = null;
    seededGradedFallbackCardIdRef.current = null;
    editVariantDirtyRef.current = false;
  }, [cardId]);

  // A target belongs to the CARD, so an in-place EN/JP swap invalidates it —
  // unlike the configurator state above, which the swap deliberately keeps.
  useEffect(() => {
    activeCardIdRef.current = activeCardId;
    setTargetSheetEntry(null);
    setPromptTargetAfterWatch(false);
  }, [activeCardId]);

  useEffect(() => {
    if (!detail) {
      return;
    }
    // Older servers send no printings: a watch there is the main printing's.
    // Stored keys ("1st Edition") become picker labels ("First Edition") so the
    // picker finds its watch; comparing the two spellings hid the watch.
    const labels = detail.watchPrintingLabels;
    const watchedVariants = (detail.watchedVariants ?? (detail.isFavorite ? [''] : []))
      .map((key) => pickerLabelForWatchKey(key, labels));
    setWatchState({
      favoritedAt: detail.favoritedAt ?? null,
      targets: relabelWatchKeys(
        detail.watchTargetsCents
          ?? (detail.targetPriceCents != null ? { '': detail.targetPriceCents } : {}),
        labels,
      ),
      watchedVariants,
      marketPrices: relabelWatchKeys(detail.watchMarketPrices ?? {}, labels),
    });
    // The counterpart detail (real `language`) is in — drop the optimistic chip
    // override so the toggle reflects the loaded card.
    setLanguageOverride(null);
  }, [detail]);

  // Owned entries for this card from the already-loaded inventory cache. The PDP
  // detail fast path resolves WITHOUT the heavy full-collection fetch (so its
  // image + variants paint immediately), so owned context comes from here.
  const cachedOwnedEntries = useMemo(() => {
    const source = inventoryEntriesCache ?? portfolioDashboardCache?.inventoryItems ?? [];
    return source.filter((entry) => entry.cardId === activeCardId);
  }, [activeCardId, inventoryEntriesCache, portfolioDashboardCache]);

  // Last owned entry this mounted screen resolved — survives an EN/JP swap that
  // empties every live pool (the counterpart detail owns nothing and the
  // inventory cache may not be loaded yet).
  const pinnedEntryRef = useRef<InventoryCardEntry | null>(null);
  // A scan-opened page (no explicit entryId) is a new copy: owned copies stay
  // listed in the Inventory dropdown but none is pre-selected for editing —
  // otherwise an unrelated old copy's condition/printing seeds the page.
  const opensAsNewCopy = !entryId && (fromScan || scanReviewId != null);
  // null until the user taps the Qty pill; until then the default applies.
  const [inventoryToggle, setInventoryToggle] = useState<boolean | null>(null);

  const selectedEntry = useMemo(() => {
    // An explicit entryId pins the EDITED entry by id across every pool — even
    // after an EN/JP swap, when the entry's cardId no longer matches the
    // displayed activeCardId (SAVE then retargets the entry to the displayed
    // printing). The cardId-filtered pools below come back empty in that state,
    // which used to null out selectedEntry and turn SAVE into a silent no-op.
    if (entryId) {
      const allCached = inventoryEntriesCache ?? portfolioDashboardCache?.inventoryItems ?? [];
      const pinned =
        detail?.ownedEntries.find((entry) => entry.id === entryId)
        ?? allCached.find((entry) => entry.id === entryId)
        ?? (detailPreview?.ownedEntry?.id === entryId ? detailPreview.ownedEntry : null)
        ?? (pinnedEntryRef.current?.id === entryId ? pinnedEntryRef.current : null);
      if (pinned) {
        return pinned;
      }
    }

    if (opensAsNewCopy) {
      return null;
    }

    // Prefer authoritative owned entries if a full detail carried them; else the
    // inventory cache; else the navigation preview's single owned entry.
    const ownedPool = detail?.ownedEntries.length ? detail.ownedEntries : cachedOwnedEntries;
    if (ownedPool.length > 0) {
      return ownedPool.find((entry) => entry.id === entryId) ?? ownedPool[0] ?? null;
    }

    const previewEntry = detailPreview?.ownedEntry ?? null;
    if (previewEntry && (!entryId || previewEntry.id === entryId)) {
      return previewEntry;
    }

    /*
      SWAPPED AWAY FROM THE CARD WE OPENED ON, WITH NO `entryId` TO PIN BY.

      The pools above are filtered by `activeCardId`, which the EN/JP toggle has
      just repointed at the counterpart — a card the owner does NOT own. They
      come back empty, `selectedEntry` goes null, and the screen silently stops
      being an EDIT: the owned fields unmount and the CTA becomes ADD, so saving
      files a SECOND holding instead of moving the one you were editing
      (user, 2026-09-10: "i changed the toggle to english and it was save
      instead of update").

      The `entryId` branch at the top already covered this, but only for the
      entrances that pass one. The Collection tab — the ordinary way to open a
      card you own — pushes `{ cardId }` alone, so the pin was inert exactly
      where the bug bites. Hold the entry the screen resolved BEFORE the swap.

      Gated on having actually swapped (`activeCardId !== cardId`) so a card you
      simply do not own never inherits a stale pin.
    */
    if (activeCardId !== cardId && pinnedEntryRef.current) {
      return pinnedEntryRef.current;
    }

    return null;
  }, [
    activeCardId,
    cachedOwnedEntries,
    cardId,
    detail,
    detailPreview?.ownedEntry,
    entryId,
    inventoryEntriesCache,
    opensAsNewCopy,
    portfolioDashboardCache,
  ]);

  // Record the resolution AFTER the memo so the ref lags one render behind —
  // exactly what the pin fallback above needs when the pools churn.
  useEffect(() => {
    // Only while the screen is still on the card it opened on: once a swap is in
    // flight the pin IS the answer, and re-recording from it would be circular.
    if (selectedEntry && activeCardId === cardId) {
      pinnedEntryRef.current = selectedEntry;
    }
  }, [activeCardId, cardId, selectedEntry]);

  const ownedSlabContext = selectedEntry?.slabContext ?? scanReviewSession?.slabContext ?? null;

  // Every owned entry of the DISPLAYED card, for the Inventory dropdown (Figma
  // 2481:2067) — same pool preference as selectedEntry: authoritative detail
  // entries, else the inventory cache, else the navigation preview's single one.
  const inventoryEntries = useMemo<InventoryCardEntry[]>(() => {
    if (detail?.ownedEntries.length) {
      return detail.ownedEntries;
    }
    if (cachedOwnedEntries.length) {
      return cachedOwnedEntries;
    }
    return detailPreview?.ownedEntry ? [detailPreview.ownedEntry] : [];
  }, [cachedOwnedEntries, detail?.ownedEntries, detailPreview?.ownedEntry]);
  // The owned-copies list always starts collapsed behind the Qty pill; it opens
  // only on a tap (owner, 2026-11-16, reversing the scan-opens-it rule).
  const inventoryExpanded = inventoryToggle ?? false;

  // Variant options for the configurator: prefer catalog variantOptions, fall
  // back to the market-history available variants.
  const variantOptions = useMemo<MarketHistoryOption[]>(() => {
    const fromDetail = detail?.variantOptions ?? [];
    if (fromDetail.length > 0) {
      return fromDetail;
    }
    return detail?.marketHistory?.availableVariants ?? [];
  }, [detail?.marketHistory?.availableVariants, detail?.variantOptions]);

  // Seed grader/grade/condition defaults exactly once per card, after a source
  // (full detail or an owned-entry preview) has resolved — so the grader/grade
  // lens matches an owned slab instead of latching to the empty-state Raw
  // default. The variant default is seeded in a separate effect below because
  // variantOptions only resolves with full detail, which can land after the
  // owned-entry preview makes hasSource true.
  const seededCardIdRef = useRef<string | null>(null);
  useEffect(() => {
    const hasSource = detail != null || selectedEntry != null || ownedSlabContext != null;
    if (!hasSource || seededCardIdRef.current === cardId) {
      return;
    }
    seededCardIdRef.current = cardId;

    if (ownedSlabContext?.grader) {
      // Match against THIS GAME's graders: an SGC-graded Lorcana card must seed
      // to SGC, not fall through to PSA because SGC isn't a Pokémon lane.
      const graderMatch = gradersForGame(cardGame).find(
        (option) => option.toLowerCase() === ownedSlabContext.grader.toLowerCase(),
      );
      setSelectedGrader(graderMatch ?? 'PSA');
      setSelectedGrade(ownedSlabContext.grade ?? '10');
    } else {
      setSelectedGrader('Raw');
      const ownedCondition = selectedEntry?.kind === 'raw' ? selectedEntry.conditionCode ?? null : null;
      const routeCondition = deckConditionOptions.find((option) => option.code === initialCondition)?.code ?? null;
      setSelectedCondition(ownedCondition ?? routeCondition ?? deckConditionOptions[0]?.code ?? null);
    }
  }, [cardGame, cardId, detail, initialCondition, ownedSlabContext, selectedEntry]);

  // Seed the variant default once the variant list actually resolves. Kept
  // separate from the grader seed because variantOptions is empty until full
  // detail loads — seeding it alongside an early owned-entry preview would
  // latch selectedVariant to null and never recover (the per-card guard blocks
  // re-seeding). Prefers the owned variant, then "Normal" (most cards aren't
  // holofoil and the catalog's first option isn't always Normal), then the
  // first available option.
  const seededVariantCardIdRef = useRef<string | null>(null);
  const routeVariantLabelRef = useRef<string | null>(initialVariant?.trim() || null);
  useEffect(() => {
    // Wait until the ACTIVE card's own detail (hence its variant list) has loaded,
    // so an EN/JP swap re-resolves against the counterpart's options — not the
    // outgoing card's (which we keep visible during the swap to avoid a flash).
    if (
      variantOptions.length === 0
      || detail?.cardId !== activeCardId
      || seededVariantCardIdRef.current === activeCardId
    ) {
      return;
    }
    seededVariantCardIdRef.current = activeCardId;

    // Preference order: the variant carried over from an EN/JP swap (matched by
    // NAME), then the owned variant, then "Normal", then the first option.
    // A routed printing (watchlist row) is honored on the first seed only.
    const carriedLabel = pendingVariantLabelRef.current ?? routeVariantLabelRef.current;
    pendingVariantLabelRef.current = null;
    routeVariantLabelRef.current = null;
    const carriedMatch = findPrintingOption(variantOptions, carriedLabel);
    // Slabs seed from slabContext.variantName (the print variant the graded
    // price is keyed by) so a no-op edit save can't drift the identity.
    const ownedVariant = selectedEntry?.kind === 'raw'
      ? selectedEntry.variantName?.trim()
      : ownedSlabContext?.variantName?.trim();
    // An alias counts: a copy saved as "Normal" opens on the merged "Unlimited" chip.
    const variantMatch = findPrintingOption(variantOptions, ownedVariant);
    const normalVariant = variantOptions.find(
      (option) => option.label.trim().toLowerCase() === 'normal',
    );
    setSelectedVariant(
      carriedMatch?.id ?? variantMatch?.id ?? normalVariant?.id ?? variantOptions[0]?.id ?? null,
    );
  }, [activeCardId, detail?.cardId, ownedSlabContext, selectedEntry, variantOptions]);

  // Graded-only fallback: ~971 grail cards (e.g. Poncho-wearing Pikachu
  // xyp_ja-207/208) have NO raw pricing but DO have graded pricing. The seeds
  // above default a non-owned card to the Raw lane, so those cards open on an
  // empty Raw price panel (a blank page). Once the ACTIVE card's full detail is
  // in, detect an empty raw lane and — if graded data exists — flip the default
  // to a graded lane (PSA 10, or the first offered grader) so a chart shows.
  //
  // "No raw pricing" signal (all must hold): no top-level raw marketPrice, no
  // raw market-history current price / history points, and no raw variant list
  // (variantOptions AND marketHistory.availableVariants both empty). "Graded
  // available" = the backend sent a `gradedReference` naming the headline lane.
  const seededGradedFallbackCardIdRef = useRef<string | null>(null);
  useEffect(() => {
    // Gate on the ACTIVE card's own loaded detail so an EN/JP swap re-evaluates
    // against the counterpart (whose raw/graded availability can differ).
    if (!detail || detail.cardId !== activeCardId) {
      return;
    }
    // Once per card, mirroring the seed guards above (prevents a re-render loop
    // and never fights a later manual grader change).
    if (seededGradedFallbackCardIdRef.current === activeCardId) {
      return;
    }
    // Only correct the still-seeded Raw default. If the user already switched
    // the grader, or an owned slab seeded a graded grader, leave it alone.
    if (selectedGrader !== 'Raw') {
      return;
    }
    seededGradedFallbackCardIdRef.current = activeCardId;

    // The backend sets gradedReference ONLY for a graded-only card (no raw price)
    // and names the exact headline graded lane. Absent → leave Raw.
    const reference = detail.gradedReference;
    if (!reference?.grader || isTcgplayerOnly) {
      return;
    }
    const matchedGrader =
      gradersForGame(cardGame).find(
        (option) => option !== 'Raw' && option.toLowerCase() === reference.grader.toLowerCase(),
      ) ?? reference.grader;
    setSelectedGrader(matchedGrader);
    setSelectedGrade(reference.grade ?? '10');
  }, [activeCardId, cardGame, detail, isTcgplayerOnly, selectedGrader]);

  // Reset the per-lane selection whenever the grader switches so the grade
  // label always reflects the active lane.
  const handleSelectGrader = useCallback((grader: string) => {
    // User taps only (seeding calls setSelectedGrader directly): how often people
    // look at graded prices, and which grader.
    const previous = selectedGrader ?? 'Raw';
    if (grader !== previous) {
      capturePostHogEvent('pdp_price_tab_selected', { tab: grader, previous, game: cardGame ?? 'pokemon' });
    }
    setSelectedGrader(grader);
    if (grader === 'Raw') {
      setSelectedCondition((current) => current ?? deckConditionOptions[0]?.code ?? null);
    } else {
      setSelectedGrade((current) => current ?? ownedSlabContext?.grade ?? '10');
    }
  }, [cardGame, ownedSlabContext, selectedGrader]);

  // User-driven variant pick (configurator chip). Marks the variant dirty so an
  // owned-entry SAVE knows the variant reflects USER intent, not just the seed
  // — see editVariantDirtyRef / handleSaveEdit.
  const handleSelectVariant = useCallback((variantId: string) => {
    editVariantDirtyRef.current = true;
    setSelectedVariant(variantId);
  }, []);

  const isRawLane = selectedGrader == null || selectedGrader === 'Raw';

  // Resolve the active variant label (configurator uses option ids).
  const selectedVariantLabel = useMemo(() => {
    if (!selectedVariant) {
      return null;
    }
    return variantOptions.find((option) => option.id === selectedVariant)?.label ?? null;
  }, [selectedVariant, variantOptions]);

  // The TCGplayer product every raw "open on TCGplayer" tap lands on: the
  // selected printing's own product, else the card's main product.
  const tcgPlayerProductId = useMemo(
    () => resolveCardTcgPlayerProductId({
      variants: detail?.tcgPlayerVariants,
      selectedVariantLabel,
      mainProductId: detail?.tcgPlayerProductId,
      cardId: detail?.cardId,
    }),
    [detail?.cardId, detail?.tcgPlayerProductId, detail?.tcgPlayerVariants, selectedVariantLabel],
  );

  // The printing a watch acts on: the picker's, or none for sealed/no printings.
  const watchPrintingLabel = isSealed ? null : selectedVariantLabel;
  const mainPrintingLabel = useMemo(
    () => (isSealed ? null : resolveMainPrintingLabel(variantOptions, detail?.marketHistory?.selectedVariant)),
    [detail?.marketHistory?.selectedVariant, isSealed, variantOptions],
  );
  const selectedWatchKey = matchWatchedPrinting(
    watchPrintingLabel,
    watchState.watchedVariants,
    mainPrintingLabel,
  );
  // The selected printing's Watchlist target (USD cents → dollars) for the chart's target line.
  const selectedWatchTargetCents = selectedWatchKey !== undefined ? watchState.targets[selectedWatchKey] ?? null : null;
  const selectedWatchTargetUsd = selectedWatchTargetCents != null && selectedWatchTargetCents > 0
    ? selectedWatchTargetCents / 100
    : null;
  const otherWatchedPrintings = useMemo(
    () => (isSealed
      ? []
      : otherWatchedPrintingLabels(watchPrintingLabel, watchState.watchedVariants, variantOptions, mainPrintingLabel)),
    [isSealed, mainPrintingLabel, variantOptions, watchPrintingLabel, watchState.watchedVariants],
  );
  const handleSelectWatchedPrinting = useCallback((label: string) => {
    const option = variantOptions.find((candidate) => candidate.label === label);
    if (option) {
      editVariantDirtyRef.current = true;
      setSelectedVariant(option.id);
    }
  }, [variantOptions]);

  // Monotonic request token. Each fetch claims the next token; only the most
  // recent token's result is applied. This survives benign effect re-runs (e.g.
  // when seeding flips selectedGrader and the early effect re-runs) — unlike a
  // per-effect cancel flag, which would drop the in-flight result. Bumped on
  // cardId change / unmount so a navigation away can't apply a stale lane.
  const trendRequestTokenRef = useRef(0);
  useEffect(() => {
    return () => {
      trendRequestTokenRef.current += 1;
    };
  }, [activeCardId]);

  // Shared lane fetch used by BOTH the early parallel fetch (on mount, from the
  // preview's default lane — no waiting on variantOptions/seeding) and the
  // lens-change fetch (after the user switches grader/variant). Reads through
  // the short-TTL cache, flips the loading flag, and records the fetched lane
  // key so the lens-change effect can skip a redundant refetch.
  const fetchTrendsForLane = useCallback(
    (lane: CardDetailLane) => {
      const key = laneKey(activeCardId, lane);
      lastFetchedLaneKeyRef.current = key;
      const token = trendRequestTokenRef.current + 1;
      trendRequestTokenRef.current = token;
      // No graded pricing exists for a TCGplayer-only card (an owned slab of
      // one still seeds a graded lens): show nothing rather than ask.
      if (lane.mode === 'graded' && isTcgplayerOnly) {
        setPriceTrends(null);
        setPriceTrendsLoading(false);
        return Promise.resolve();
      }
      setPriceTrendsLoading(true);
      return getCardPriceTrendsCached(spotlightRepository, activeCardId, lane)
        .then((next) => {
          if (trendRequestTokenRef.current !== token) {
            return;
          }
          setPriceTrends(next);
          setPriceTrendsLoading(false);
        })
        .catch(() => {
          if (trendRequestTokenRef.current !== token) {
            return;
          }
          // Allow a later lens change / refresh to retry this lane.
          if (lastFetchedLaneKeyRef.current === key) {
            lastFetchedLaneKeyRef.current = null;
          }
          setPriceTrends(null);
          setPriceTrendsLoading(false);
        });
    },
    [activeCardId, isTcgplayerOnly, spotlightRepository],
  );

  // EARLY parallel fetch: as soon as the card id + early owned context are
  // known, fetch the default lane (computed from the preview, mirroring the
  // grader/variant seeds) IN PARALLEL with getCardDetail — without waiting for
  // variantOptions or the seeding effects to settle. Guarded by the lane-key
  // ref so it fires at most once per lane.
  useEffect(() => {
    // Once the lane is resolved/seeded (selectedGrader set), the lens-change
    // effect owns fetching — so don't let the default lane stomp a graded lens
    // on a dataVersion bump. This only kicks off the pre-seed default fetch.
    if (selectedGrader != null) {
      return;
    }
    const lane = defaultLaneFromPreview(detailPreview);
    if (lastFetchedLaneKeyRef.current === laneKey(activeCardId, lane)) {
      return;
    }
    void fetchTrendsForLane(lane);
    // Intentionally keyed on activeCardId + the early lane signal only, NOT on the
    // seeded selection state, so it runs before seeding completes.
  }, [activeCardId, dataVersion, detailPreview, fetchTrendsForLane, selectedGrader]);

  // LENS-CHANGE fetch: once the user's lane resolves (grader/variant seeded or
  // changed), refetch ONLY when it differs from the lane already fetched. The
  // common raw/Normal default matches the early fetch's lane key, so this is a
  // no-op there (no double fetch); switching grader/variant refetches the new
  // lane.
  useEffect(() => {
    // Gate on the ACTIVE card's own detail so a swap fetches trends for the
    // counterpart with its re-resolved variant label, not the outgoing card's.
    if (!detail || detail.cardId !== activeCardId || selectedGrader == null) {
      return;
    }
    const lane: CardDetailLane = {
      mode: isRawLane ? 'raw' : 'graded',
      // Carry the selected printing on BOTH lanes. The backend graded resolver
      // reads it as slab_context.variantName; without it, graded always returns
      // the base printing's price (e.g. Unlimited) regardless of the chip. The
      // variant is part of laneKey, so switching the printing in graded mode
      // changes the key and triggers a refetch below.
      variant: selectedVariantLabel ?? null,
      grader: isRawLane ? null : selectedGrader,
    };
    if (lastFetchedLaneKeyRef.current === laneKey(activeCardId, lane)) {
      return;
    }
    void fetchTrendsForLane(lane);
  }, [activeCardId, detail, fetchTrendsForLane, isRawLane, selectedGrader, selectedVariantLabel]);

  // Tap a Price-Trend row → open the marketplace for that exact grade/condition.
  // Raw rows deep-link to a TCGplayer search (filtered to the condition + printing) —
  // instant, no network. Graded rows resolve the most-recent eBay SOLD listing for
  // that card+grader+grade via Scrydex (cached 24h on the backend, and per-row here),
  // then open it. The row `key` carries the structured identity:
  //   graded: "<grader>|<grade>|<variantKey>"   raw: "<variantKey>|<condition>"
  // Graded rows show the recent-sales average once that row's comps have
  // loaded (Scrydex's graded figure until then). Display only: collection
  // totals and history keep the provider price.
  const displayedPriceTrends = useMemo<CardPriceTrendListRecord | null>(() => {
    if (isSealed) {
      // One "Market Price" row: sealed has no conditions, so a "Near Mint" label
      // would be wrong. Falls back to the detail's price when trends are empty.
      const row = priceTrends?.rows[0];
      if (row) {
        return { mode: 'raw', provider: 'tcgplayer', rows: [{ ...row, label: 'Market Price' }] };
      }
      if (priceTrendsLoading || detail?.marketPrice == null) {
        return priceTrends;
      }
      return {
        mode: 'raw',
        provider: 'tcgplayer',
        rows: [{
          label: 'Market Price',
          key: 'market',
          currentPrice: detail.marketPrice,
          currencyCode: detail.currencyCode,
          points: detail.marketHistory?.points?.map((point) => point.value) ?? [],
          trendPct: null,
        }],
      };
    }
    if (!priceTrends || priceTrends.mode !== 'graded') {
      return priceTrends;
    }
    let changed = false;
    const rows = priceTrends.rows.map((row) => {
      const average = recentSalesByRowKey[row.key]?.recentAverage;
      if (!average) {
        return row;
      }
      changed = true;
      return { ...row, currentPrice: average.amount, currencyCode: average.currencyCode };
    });
    return changed ? { ...priceTrends, rows } : priceTrends;
  }, [detail, isSealed, priceTrends, priceTrendsLoading, recentSalesByRowKey]);

  const handleTrendRowPress = useCallback((row: CardPriceTrendRow) => {
    if (isSealed) {
      if (sealedMarketplaceUrl) {
        capturePostHogEvent('pricing_link_opened', { marketplace: 'tcgplayer', lane: 'sealed' });
        void Linking.openURL(sealedMarketplaceUrl);
      }
      return;
    }
    if (!detail || !priceTrends) {
      return;
    }

    if (priceTrends.mode === 'graded') {
      // The graded row key format varies by backend version: "PSA 10" (space) on
      // staging vs "PSA|10|<variant>" (pipe) on newer builds. Normalize pipes to
      // spaces and take the first two tokens so both shapes yield grader + grade.
      const [grader, grade] = row.key.replace(/\|/g, ' ').trim().split(/\s+/);
      if (!grader || !grade) {
        return;
      }
      // Printing scope for the backend's serve-time comp filter (drops
      // off-variant rows like a GameStop-stamp promo comp under a Holofoil
      // row). Pipe keys carry it as the 3rd segment; space keys (staging)
      // fall back to the configurator's selected print variant.
      const keyVariant = row.key.split('|')[2]?.trim();
      const variantName = keyVariant || selectedVariantLabel || null;
      // No listings source for this game → the row has nothing to expand INTO,
      // so the tap is a no-op rather than an accordion that opens on emptiness.
      //
      // This guard is not redundant with hiding the graded lanes: Lorcana has
      // real graded pricing and NO sold-comps source, so it reaches here. And
      // it must sit before the fetches, not just before the render — the
      // recent-sales call is `refresh: true` and costs a Scrydex credit, which
      // is not something to spend on an endpoint that cannot answer.
      if (!gameHasListingsData(cardGame)) {
        return;
      }
      // Accordion: toggle the inline last-solds panel for this row (instead of
      // kicking straight out to the eBay browser search).
      if (expandedTrendRowKey === row.key) {
        setExpandedTrendRowKey(null);
        return;
      }
      setExpandedTrendRowKey(row.key);
      const recentCached = recentSalesByRowKey[row.key];
      const listedCached = lowestListedByRowKey[row.key];
      // Kept under its original name: the saved dashboard queries it, and one
      // chevron opens BOTH panels, so `listed_cache` rides along rather than
      // becoming a second expand event.
      capturePostHogEvent('pdp_recent_sales_expanded', {
        grader,
        grade,
        cache: recentCached !== undefined ? 'warm' : 'cold',
        listed_cache: listedCached !== undefined ? 'warm' : 'cold',
      });
      // Recent sales (Scrydex sold comps). refresh:true is credit-safe: the
      // backend's shared 24h TTL only hits Scrydex when the cache is stale —
      // ~one credit per card+grader+grade per day across ALL users; every other
      // expand is a SQLite read. Guarded by its own per-row cache.
      if (recentCached === undefined) {
        setRecentSalesLoadingKey(row.key);
        void spotlightRepository
          .getCardRecentSales({
            cardId: activeCardId,
            slabContext: { grader, grade, variantName },
            source: 'ebay',
            // 20 rows for the panel's "Show more" — same single cached Scrydex
            // page (fetched at 25) either way, so no extra credit cost.
            limit: 20,
            refresh: true,
          })
          .then((record) => {
            setRecentSalesByRowKey((current) => ({ ...current, [row.key]: record }));
          })
          .catch(() => {
            setRecentSalesByRowKey((current) => ({ ...current, [row.key]: null }));
          })
          .finally(() => {
            setRecentSalesLoadingKey((current) => (current === row.key ? null : current));
          });
      }
      // Lowest listed (eBay Browse active listings). Free app-token call — NO
      // Scrydex credits — fetched in parallel and cached per row for the session.
      if (listedCached === undefined) {
        setLowestListedLoadingKey(row.key);
        void spotlightRepository
          .getCardEbayListings({
            cardId: activeCardId,
            slabContext: { grader, grade, variantName },
            limit: 20,
          })
          .then((record) => {
            setLowestListedByRowKey((current) => ({ ...current, [row.key]: record }));
          })
          .catch(() => {
            setLowestListedByRowKey((current) => ({ ...current, [row.key]: null }));
          })
          .finally(() => {
            setLowestListedLoadingKey((current) => (current === row.key ? null : current));
          });
      }
      return;
    }

    // Raw lane → TCGplayer product search for this exact card, filtered to the tapped
    // condition (Near Mint, etc.) so the user lands on that grade's price. The raw row
    // key is the bare condition code ("NM", staging) or "<variant>|<condition>" (pipe);
    // the condition is the last non-empty segment in both shapes.
    //
    // We deliberately keep Condition but NOT Printing: the Printing facet over-constrains
    // promos (their printing rarely matches TCGplayer's categorization), zeroing results
    // so TCGplayer falls back to unrelated popular cards (a Mew promo surfacing Charizard).
    const condition = row.key.split('|').filter(Boolean).pop() ?? null;
    // Prefer an exact product-page deep link for the selected printing; fall back
    // to the keyword search when no product_id resolves.
    const url = buildTcgPlayerCardUrl({
      productId: tcgPlayerProductId,
      name: detail.name,
      cardNumber: detail.cardNumber,
      setName: detail.setName,
      condition,
      game: cardGame,
    });
    if (url) {
      capturePostHogEvent('pricing_link_opened', { marketplace: 'tcgplayer', lane: 'raw' });
      void Linking.openURL(url);
    }
  }, [
    activeCardId,
    cardGame,
    detail,
    expandedTrendRowKey,
    isSealed,
    priceTrends,
    lowestListedByRowKey,
    recentSalesByRowKey,
    sealedMarketplaceUrl,
    selectedVariantLabel,
    tcgPlayerProductId,
    spotlightRepository,
  ]);

  // Content for the expanded graded row: the last-solds panel, fed from the
  // per-row fetch cache. The "See all on eBay" link is derived from the REAL
  // sold titles (far better recall than our guessed keyword query).
  const expandedTrendContent = useMemo(() => {
    if (!expandedTrendRowKey || !detail || priceTrends?.mode !== 'graded') {
      return null;
    }
    // Games with no listings data get NO comps block at all — not an empty one.
    // Scrydex's `/{game}/v1/cards/{id}/listings` returns zero rows for One
    // Piece, so both panels would render their empty states plus a "See more on
    // eBay" footer that leads somewhere equally empty. Two skeletons that never
    // fill read as a broken screen, and the honest answer is "this surface does
    // not exist for this game".
    //
    // Belt-and-braces with the grading lanes being hidden already (no graded
    // lane → `mode` is never 'graded' → we return above): that guard is about
    // GRADED PRICING, this one is about LISTINGS, and they are separate claims
    // that a future game could split.
    if (!gameHasListingsData(cardGame)) {
      return null;
    }
    const [grader, grade] = expandedTrendRowKey.replace(/\|/g, ' ').trim().split(/\s+/);
    const record = recentSalesByRowKey[expandedTrendRowKey] ?? null;
    const listedRecord = lowestListedByRowKey[expandedTrendRowKey] ?? null;

    // Way out of an EMPTY panel: the same title-derived eBay search the provider
    // logo opens, differing only in which side of eBay it lands on. Built here
    // because the panels only receive a `record` — they have no card identity.
    // A null url (nothing to search for) leaves the handler undefined, which is
    // what stops the panel rendering a footer that would do nothing.
    const ebayFallbackParams = {
      name: detail.name,
      cardNumber: detail.cardNumber,
      setName: detail.setName,
      grader,
      grade,
      variant: selectedVariantLabel,
      language: detail.language,
      game: cardGame,
    };
    const soldFallbackUrl = buildEbaySearchUrl(ebayFallbackParams);
    const activeFallbackUrl = buildEbaySearchUrl({
      ...ebayFallbackParams,
      listingType: 'active',
    });
    const openEbayFallback = (url: string | null, surface: string) => {
      if (!url) {
        return;
      }
      capturePostHogEvent('pricing_link_opened', {
        marketplace: 'ebay',
        lane: 'graded',
        surface,
      });
      void Linking.openURL(url);
    };
    return (
      <View key={expandedTrendRowKey}>
        {/* Two stacked sections in the dropdown: sold comps (Scrydex) first,
            then the cheapest live listings (eBay Browse) right under it. */}
        {/* No window caption: the list is the newest sales on record for this
            grade, which reach back years on thin combos. Each row shows its
            own sold date. */}
        <View style={[styles.compsSectionHeader, styles.compsSectionHeaderRow]}>
          <Text style={[theme.typography.labelStrong, { color: theme.colors.gray900 }]}>
            Recent Sales
          </Text>
          {/*
            DISCLOSURE, not decoration. Once comps load, the graded row's price
            IS this average (see displayedPriceTrends) — the number silently
            changed from the provider's figure and nothing said so. Naming the
            sample is what lets someone judge it: an average of 3 sales and an
            average of 1 deserve very different trust, and only this caption
            tells them apart.
          */}
          {record?.recentAverage ? (
            <Text style={[theme.typography.overline, { color: theme.colors.gray400 }]}>
              {/* The backend now sends the LAST sale (sampleSize 1); older
                  backends still send a multi-sale median. */}
              {record.recentAverage.sampleSize === 1
                ? `Last sale · ${formatCurrency(record.recentAverage.amount, record.recentAverage.currencyCode)}`
                : `Avg. last ${record.recentAverage.sampleSize} sales · ${formatCurrency(record.recentAverage.amount, record.recentAverage.currencyCode)}`}
            </Text>
          ) : null}
        </View>
        <CardRecentSalesPanel
          isLoading={recentSalesLoadingKey === expandedTrendRowKey}
          onShowMorePress={() => {
          }}
          onSalePress={() => {
            capturePostHogEvent('pricing_link_opened', {
              marketplace: 'ebay',
              lane: 'graded',
              surface: 'pdp_recent_sales_row',
            });
          }}
          onSeeMoreOnEbayPress={
            soldFallbackUrl
              ? ({ hasRows }) =>
                  openEbayFallback(
                    soldFallbackUrl,
                    hasRows ? 'pdp_recent_sales' : 'pdp_recent_sales_empty',
                  )
              : undefined
          }
          record={record}
          testID="detail-recent-sales"
        />
        <View
          style={[
            styles.compsSectionHeader,
            styles.compsSectionHeaderSecond,
            styles.compsSectionHeaderRow,
          ]}
        >
          <Text style={[theme.typography.labelStrong, { color: theme.colors.gray900 }]}>
            Lowest Listed
          </Text>
          {/* NOT a time window — these are CURRENT active listings, so we label
              it "Current listings" (labeling it 90 days would be wrong). */}
          <Text style={[theme.typography.overline, { color: theme.colors.gray400 }]}>
            Current listings
          </Text>
        </View>
        <CardLowestListedPanel
          isLoading={lowestListedLoadingKey === expandedTrendRowKey}
          onShowMorePress={() => {
          }}
          onListingPress={() => {
            capturePostHogEvent('pricing_link_opened', {
              marketplace: 'ebay',
              lane: 'graded',
              surface: 'pdp_lowest_listed_row',
            });
          }}
          onSeeMoreOnEbayPress={
            activeFallbackUrl
              ? ({ hasRows }) =>
                  openEbayFallback(
                    activeFallbackUrl,
                    hasRows ? 'pdp_lowest_listed' : 'pdp_lowest_listed_empty',
                  )
              : undefined
          }
          record={listedRecord}
          testID="detail-lowest-listed"
        />
      </View>
    );
  }, [
    cardGame,
    detail,
    expandedTrendRowKey,
    lowestListedByRowKey,
    lowestListedLoadingKey,
    priceTrends?.mode,
    recentSalesByRowKey,
    recentSalesLoadingKey,
    selectedVariantLabel,
    theme,
  ]);

  // Tap the provider logo (eBay / TCGplayer) in the Price-Trend header → open the
  // marketplace for the grade/grader currently selected on the PDP (the dropdown),
  // mirroring the per-row deep-links but keyed off the live configurator selection:
  //   raw lane    → TCGplayer search filtered to Near Mint (the standard raw price)
  //   graded lane → eBay sold + completed listings for the selected grader + grade
  // so switching the dropdown to "CGC 9.5" makes the eBay link land on CGC 9.5.
  const handleProviderPress = useCallback(() => {
    if (isSealed) {
      if (sealedMarketplaceUrl) {
        capturePostHogEvent('pricing_link_opened', { marketplace: 'tcgplayer', lane: 'sealed' });
        void Linking.openURL(sealedMarketplaceUrl);
      }
      return;
    }
    if (!detail || !priceTrends) {
      return;
    }

    if (priceTrends.mode === 'graded') {
      // Prefer the dropdown's live grader+grade; if it hasn't seeded yet, fall
      // back to the top graded row so the tap is never a dead end.
      let grader = selectedGrader;
      let grade = selectedGrade;
      if (!grader || grader === 'Raw' || !grade) {
        const [rowGrader, rowGrade] = (priceTrends.rows[0]?.key ?? '')
          .replace(/\|/g, ' ')
          .trim()
          .split(/\s+/);
        grader = grader && grader !== 'Raw' ? grader : rowGrader;
        grade = grade ?? rowGrade;
      }
      if (!grader || grader === 'Raw' || !grade) {
        return;
      }
      const ebayUrl = buildEbaySearchUrl({
        name: detail.name,
        cardNumber: detail.cardNumber,
        setName: detail.setName,
        grader,
        grade,
        // Scope sold comps to the selected printing/edition (1st Edition vs
        // Unlimited) so the recent-sales list isn't a mix of both.
        variant: selectedVariantLabel,
        language: detail.language,
        game: cardGame,
      });
      if (ebayUrl) {
        capturePostHogEvent('pricing_link_opened', { marketplace: 'ebay', lane: 'graded' });
        void Linking.openURL(ebayUrl);
      }
      return;
    }

    // Raw lane → exact TCGplayer product page for the selected printing at Near
    // Mint when we can resolve a product_id; otherwise fall back to the keyword
    // search (printing intentionally omitted there; see handleTrendRowPress for
    // why the Printing facet zeroes out promos).
    const url = buildTcgPlayerCardUrl({
      productId: tcgPlayerProductId,
      name: detail.name,
      cardNumber: detail.cardNumber,
      setName: detail.setName,
      condition: 'Near Mint',
      game: cardGame,
    });
    if (url) {
      capturePostHogEvent('pricing_link_opened', { marketplace: 'tcgplayer', lane: 'raw' });
      void Linking.openURL(url);
    }
  }, [
    cardGame,
    detail,
    isSealed,
    priceTrends,
    sealedMarketplaceUrl,
    selectedGrade,
    selectedGrader,
    selectedVariantLabel,
    tcgPlayerProductId,
  ]);

  // `promptTarget`: the hero heart used to follow a watch with the target sheet;
  // the ADD TO sheet's switch doesn't (no sheet-on-sheet). Target stays on Watchlist.
  const handleToggleFavorite = useCallback((options: { surface: string; promptTarget: boolean }) => {
    if (isFavoritePending) {
      return;
    }

    const previousWatchState = watchState;
    const nextIsFavorite = selectedWatchKey === undefined;
    // Watch the selected printing; unwatch exactly the stored key covering it
    // (a legacy '' watch leaves as "no variant").
    const variant = nextIsFavorite
      ? watchPrintingLabel
      : watchVariantForKey(selectedWatchKey ?? '');
    const storedKey = variant ?? '';
    const applyWatched = (watched: boolean) => {
      setWatchState((current) => {
        const others = current.watchedVariants.filter((key) => key !== storedKey);
        const targets = { ...current.targets };
        if (!watched) {
          delete targets[storedKey];
        }
        return {
          ...current,
          targets,
          watchedVariants: watched ? [...others, storedKey] : others,
        };
      });
    };
    applyWatched(nextIsFavorite);
    setIsFavoritePending(true);
    // NOTE: likeCount is the public "like" (card_likes), NOT the wishlist, so the
    // wishlist heart must NOT touch it. (Earlier it optimistically bumped likeCount
    // back when likes reused favorites; the separate card_likes feature ended that.)

    void spotlightRepository.setCardFavorite(activeCardId, nextIsFavorite, { variant })
      .then((result) => {
        // Reported off the SERVER's answer, not the optimistic flip above, so a
        // write that silently disagreed with the UI is not counted as a save.
        capturePostHogEvent(
          result.isFavorite ? AnalyticsEvent.watchlistItemAdded : AnalyticsEvent.watchlistItemRemoved,
          {
            source: 'card_detail',
            surface: options.surface,
            kind: isSealed ? 'sealed' : 'card',
            has_printing: variant != null,
          },
        );
        applyWatched(result.isFavorite);
        setWatchState((current) => ({
          ...current,
          favoritedAt: current.favoritedAt ?? result.favoritedAt ?? null,
          // The watched printing's own price, for the target prompt below.
          marketPrices: result.watchMarketPrice != null
            ? { ...current.marketPrices, [storedKey]: result.watchMarketPrice }
            : current.marketPrices,
        }));
        setIsFavoritePending(false);
        // The Watchlist tab is already mounted; show (or drop) the row there now.
        watchlistStore.applyWatchWrite(
          { ...result, watchVariant: result.watchVariant ?? variant ?? null },
          detail?.cardId === activeCardId ? watchlistCardBasicsFromDetail(detail) : null,
        );
        if (nextIsFavorite && result.isFavorite && options.promptTarget) {
          setPromptTargetAfterWatch(true);
        }
        // The short-TTL detail cache still holds the pre-toggle `isFavorite`;
        // without this, reopening the PDP within the TTL shows the stale heart
        // state (favorite persisted to the wishlist but the cached card detail
        // didn't). Drop it so the next open refetches the true favorite state.
        invalidateCardDetailCache(activeCardId);
      })
      .catch(() => {
        setWatchState(previousWatchState);
        setErrorMessage('Could not update watchlist right now.');
        setIsFavoritePending(false);
      });
  }, [
    activeCardId,
    detail,
    isFavoritePending,
    isSealed,
    selectedWatchKey,
    spotlightRepository,
    watchPrintingLabel,
    watchState,
    watchlistStore,
  ]);

  // EN/JP toggle: derived from the loaded card's language + its other-language
  // counterpart. Shown only when a confident counterpart link exists. Switching
  // swaps the displayed card IN PLACE (no navigation) — see handleSwitchLanguage.
  const currentCardLanguage = detail?.language ?? null;
  const counterpartCardId = detail?.counterpartCardId ?? null;
  const hasLanguageCounterpart = Boolean(
    currentCardLanguage && counterpartCardId && detail?.counterpartLanguage,
  );
  // Optimistic override highlights the tapped chip instantly; otherwise reflect
  // the loaded card's own language.
  const selectedLanguageChip =
    languageOverride ?? (currentCardLanguage === 'japanese' ? 'JP' : 'EN');
  const languageToggleOptions = hasLanguageCounterpart ? [...languageOptions] : [];

  // Warm the counterpart's detail + default lane so the EN/JP swap is instant.
  useEffect(() => {
    if (counterpartCardId) {
      void prefetchCardDetail(spotlightRepository, counterpartCardId);
    }
  }, [counterpartCardId, spotlightRepository]);

  const handleSwitchLanguage = useCallback(
    (chip: string) => {
      const target = chip === 'JP' ? 'japanese' : 'english';
      if (!counterpartCardId || target === currentCardLanguage) {
        return;
      }
      // Swap the displayed card IN PLACE — the page stays mounted (scroll, open
      // sheets, and the language-agnostic grade/grader/condition all preserved).
      // The variant carries over by NAME (re-resolved against the counterpart's
      // options in the variant-seed effect); art + price trends refetch for the
      // counterpart. No router navigation, matching the prior no-back-stack intent.
      pendingVariantLabelRef.current = selectedVariantLabel;
      seededVariantCardIdRef.current = null;
      lastFetchedLaneKeyRef.current = null;
      setPriceTrends(null);
      setPriceTrendsLoading(true);
      setLanguageOverride(chip);
      setActiveCardId(counterpartCardId);
    },
    [counterpartCardId, currentCardLanguage, selectedVariantLabel],
  );

  const hasDisplayContent = detail != null || detailPreview != null;
  const showNoPriceData = detail != null
    && detail.cardId === activeCardId
    && !isSealed
    && isRawLane
    && !priceTrendsLoading
    && priceTrends != null
    && priceTrends.rows.length === 0
    && detail.marketPrice == null
    && !detail.priceStatus;

  const displayName = detail?.name ?? detailPreview?.name ?? '';
  const displayImageUrl = detail?.largeImageUrl
    ?? detail?.imageUrl
    ?? detailPreview?.largeImageUrl
    ?? detailPreview?.imageUrl
    ?? null;
  // A printing with its own art (the version a scan matched, an owned alt-art
  // copy's, or any art-changing printing the card detail lists) shows it in
  // the header while selected; before the picker seeds, the routed printing
  // (else the owned copy's) counts. The preview belongs to the routed card, so
  // an EN/JP swap drops it; the detail's list follows the card on screen.
  const heroPrintingImages = useMemo(
    () => [
      ...(detailPreview?.printingImages ?? []),
      ...(printingImagesForEntries(
        inventoryEntries.map((entry) => ({
          printingLabel: entry.variantName,
          printingImageUrl: entry.printingImageUrl,
        })),
      ) ?? []),
    ],
    [detailPreview?.printingImages, inventoryEntries],
  );
  const detailPrintingImages = detail?.cardId === activeCardId ? detail?.printingImages : undefined;
  const heroPrintingLabel = activeCardId === cardId
    ? selectedVariantLabel ?? (selectedVariant ? null : initialVariant ?? selectedEntry?.variantName)
    : selectedVariantLabel;
  const heroPrintingImageUrl = (activeCardId === cardId
    ? printingImageFor(heroPrintingImages, heroPrintingLabel)
    : null)
    ?? printingImageFor(detailPrintingImages, heroPrintingLabel);
  const heroImageUrl = heroPrintingImageUrl ?? displayImageUrl;

  /*
    Open the target-price sheet for this card.

    The current target rides on the card detail payload, so the sheet can open
    on the real value immediately — opening on an empty field while a $40 target
    exists would make the very next Save a silent clear.
  */
  const handleOpenTargetSheet = useCallback(() => {
    const cardIdForTarget = activeCardId;
    // The sheet is pinned to the printing selected NOW (a legacy '' watch keeps
    // its key), so switching the picker underneath it can't retarget the write.
    const watchVariant = selectedWatchKey !== undefined
      ? watchVariantForKey(selectedWatchKey)
      : watchPrintingLabel;
    const fallbackEntry: CardFavoriteEntry = {
      cardId: cardIdForTarget,
      watchVariant,
      watchKey: buildWatchKey(cardIdForTarget, watchVariant),
      cardNumber: detail?.cardNumber ?? detailPreview?.cardNumber ?? '',
      currencyCode: detail?.currencyCode ?? 'USD',
      favoritedAt: watchState.favoritedAt,
      imageUrl: displayImageUrl ?? '',
      isOwned: inventoryEntries.length > 0,
      largeImageUrl: detail?.largeImageUrl ?? null,
      // The WATCHED printing's market: the card's headline is its main
      // printing (Unlimited $3.02 on a 1st Edition $9.72 watch, 2026-09-29).
      marketPrice: watchState.marketPrices[watchVariant ?? '']
        ?? (watchVariant == null || watchVariant === mainPrintingLabel ? detail?.marketPrice ?? null : null),
      name: displayName,
      setName: detail?.setName ?? detailPreview?.setName ?? '',
      smallImageUrl: detail?.imageUrl ?? null,
      targetPriceCents: null,
    };

    // An unwatched printing has no target by definition; a watched one carries
    // it on the detail payload.
    const cents = selectedWatchKey !== undefined ? watchState.targets[selectedWatchKey] ?? null : null;
    setTargetSheetEntry({ ...fallbackEntry, targetPriceCents: cents });
  }, [
    activeCardId,
    detail,
    detailPreview,
    displayImageUrl,
    displayName,
    inventoryEntries.length,
    mainPrintingLabel,
    selectedWatchKey,
    watchPrintingLabel,
    watchState.favoritedAt,
    watchState.marketPrices,
    watchState.targets,
  ]);

  /*
    Write (or clear) the target.

    `setCardFavoriteTarget` never throws — `not_watchlisted` IS the server's 404
    and means the card has to be watched first. Wanting a price alert on a card
    IS wanting to watch it, so that case watches the card and retries once
    rather than handing back a dead end.
  */
  const handleSubmitTarget = useCallback(async (
    cents: number | null,
  ): Promise<TargetPriceSubmitResult> => {
    const cardIdForTarget = activeCardId;
    // The printing the sheet was opened for, not whatever the picker shows now.
    const variant = targetSheetEntry?.cardId === cardIdForTarget ? targetSheetEntry.watchVariant : null;
    const storedKey = variant ?? '';
    const applySaved = (saved: number | null) => {
      setTargetSheetEntry((current) => (
        current && current.cardId === cardIdForTarget
          ? { ...current, targetPriceCents: saved }
          : current
      ));
      if (activeCardIdRef.current === cardIdForTarget) {
        setWatchState((current) => ({ ...current, targets: { ...current.targets, [storedKey]: saved } }));
      }
    };

    const kind = isSealed ? 'sealed' : 'card';
    const hadTarget = targetSheetEntry?.cardId === cardIdForTarget && targetSheetEntry.targetPriceCents != null;
    const ownWatchKey = buildWatchKey(cardIdForTarget, variant);
    const rowLocked = watchlistStore.getSnapshot().entries?.find((entry) => entry.watchKey === ownWatchKey)?.alertsLocked;
    const otherTargetedCards = () => {
      const entries = watchlistStore.getSnapshot().entries;
      const ownKey = ownWatchKey;
      return entries
        ? entries.filter((entry) => entry.watchKey !== ownKey && entry.targetPriceCents != null).length
        : proUsage?.priceAlertCards ?? 0;
    };
    const reportTargetSet = () => {
      capturePostHogEvent(AnalyticsEvent.watchTargetSet, {
        source: 'card_detail',
        cleared: cents === null,
      });
      // The target saved; past the free alert cards its alert is Pro.
      const otherTargeted = otherTargetedCards();
      const beyondFree = isNewTargetPastFreeAlerts({
        hadTarget,
        hasTarget: cents !== null,
        rowLocked,
        otherTargetedCards: otherTargeted,
        freeCards: proLimits?.priceAlertCards,
      });
      if (beyondFree && proGateActive) {
        setTimeout(() => openProGate('price_alert'), PAYWALL_AFTER_SHEET_MS);
      } else if (beyondFree) {
        noteWouldHit('price_alert', { targeted_cards: otherTargeted + 1 });
      }
    };

    const result = await spotlightRepository.setCardFavoriteTarget(cardIdForTarget, cents, { variant });
    if (result.status === 'ok') {
      applySaved(result.target.targetPriceCents);
      reportTargetSet();
      return 'saved';
    }
    if (result.status !== 'not_watchlisted') {
      return 'error';
    }

    // Nothing to clear on a card that isn't watched — the state the user asked
    // for already holds, so report it truthfully instead of watching the card
    // as a side effect of turning an alert OFF.
    if (cents === null) {
      applySaved(null);
      reportTargetSet();
      return 'saved';
    }

    const favorited = await spotlightRepository.setCardFavorite(cardIdForTarget, true, { variant })
      .catch(() => null);
    if (!favorited?.isFavorite) {
      return 'error';
    }
    watchlistStore.applyWatchWrite(
      { ...favorited, watchVariant: favorited.watchVariant ?? variant ?? null },
      detail?.cardId === cardIdForTarget ? watchlistCardBasicsFromDetail(detail) : null,
    );
    // Setting a target on an unwatched printing watches it — that IS an add.
    capturePostHogEvent(AnalyticsEvent.watchlistItemAdded, {
      source: 'target_price',
      kind,
      has_printing: variant != null,
    });
    if (activeCardIdRef.current === cardIdForTarget) {
      setWatchState((current) => ({
        ...current,
        favoritedAt: current.favoritedAt ?? favorited.favoritedAt ?? null,
        watchedVariants: current.watchedVariants.includes(storedKey)
          ? current.watchedVariants
          : [...current.watchedVariants, storedKey],
      }));
    }
    invalidateCardDetailCache(cardIdForTarget);

    const retry = await spotlightRepository.setCardFavoriteTarget(cardIdForTarget, cents, { variant });
    if (retry.status !== 'ok') {
      return 'error';
    }
    applySaved(retry.target.targetPriceCents);
    reportTargetSet();
    return 'saved';
  }, [
    activeCardId,
    detail,
    isSealed,
    noteWouldHit,
    openProGate,
    proGateActive,
    proLimits,
    proUsage,
    spotlightRepository,
    targetSheetEntry,
    watchlistStore,
  ]);

  useEffect(() => {
    if (!promptTargetAfterWatch) {
      return;
    }
    setPromptTargetAfterWatch(false);
    handleOpenTargetSheet();
  }, [handleOpenTargetSheet, promptTargetAfterWatch]);

  // Grading lanes come from the GAME, both in whether there are any and in
  // which. One Piece has none — Scrydex returns no graded prices for it — so a
  // PSA chip there would be a control leading to a permanently empty chart.
  // Lorcana has real ones, but NOT Pokémon's: its priced slabs span eight
  // companies (PSA, CGC, SGC, BGS, TAG, ACE, AGS, CCIC), so handing it the
  // Pokémon four would hide most of its data. `gradersForGame` owns both facts;
  // this screen only asks. (`cardGame` is declared near the top; see the note.)
  //
  // The PAGE's lanes are the ones we can price: a TCGplayer-only card gets Raw
  // only (plus an owned slab's own grader, so its lens stays visible and an
  // edit keeps it a slab). The add sheet still offers every grader — a slab of
  // it is ownable, it just values at "—".
  const ownedSlabGrader = ownedSlabContext?.grader ?? null;
  const availableGraders = useMemo(() => {
    const priced: string[] = [...pricedGradersForCard(cardGame, catalogSource)];
    if (isTcgplayerOnly && ownedSlabGrader && !priced.includes(ownedSlabGrader)) {
      priced.push(ownedSlabGrader);
    }
    return priced;
  }, [cardGame, catalogSource, isTcgplayerOnly, ownedSlabGrader]);
  const addSheetGraders = useMemo(() => [...gradersForGame(cardGame)], [cardGame]);
  // "Worth grading?" needs PSA comps: a non-sealed, non-TCGplayer-only card whose game prices PSA.
  const showWorthGrading = !isSealed
    && !isTcgplayerOnly
    && pricedGradersForCard(cardGame, catalogSource).includes('PSA');
  // The selected printing's Near Mint row; unknown while the chart is on a graded lane.
  const gradingRawRow = priceTrends?.mode === 'raw' ? priceTrends.rows.find((row) => row.key === 'NM') : undefined;
  const gradingRawPriceUsd = gradingRawRow?.currencyCode === 'USD' ? gradingRawRow.currentPrice ?? null : null;
  const displayCardNumber = detail?.cardNumber ?? detailPreview?.cardNumber ?? '';
  const displaySetName = detail?.setName ?? detailPreview?.setName ?? '';
  // Card number + set name share one line, dot-separated ("052 · Scarlet &
  // Violet Black Star Promos"). Either part may be missing.
  // Sealed shows its product type where a card shows its number
  // ("Elite Trainer Box · SV: Prismatic Evolutions").
  const displaySealedType = detail?.sealedProductType?.trim() || null;
  const displaySetId = detail?.setId ?? null;
  // The set name opens its set page (user, 2026-11-21).
  const handleOpenSet = useCallback(() => {
    if (!displaySetId) return;
    router.push({
      pathname: '/catalog/expansion/[expansionId]',
      params: { expansionId: displaySetId, name: displaySetName, ...(cardGame ? { game: cardGame } : {}) },
    });
  }, [cardGame, displaySetId, displaySetName, router]);
  const identityLeadPart = isSealed ? displaySealedType : displayNumber(displayCardNumber);
  const identityNumberSetLine = isSealed
    ? [displaySealedType, displaySetName.trim() || null].filter(Boolean).join(' · ')
    : [
      displayNumber(displayCardNumber),
      displaySetName.trim() || null,
    ]
      .filter(Boolean)
      .join(' · ');
  // Release date + illustrator (Figma 1965:25870): "Jun 10, 2000 · Illus. Yuka
  // Morii". Either part may be missing; the line is omitted when both are.
  const displayArtist = detail?.artist?.trim() || null;
  const displayReleaseLabel = formatReleaseDate(detail?.releaseDate);
  const identityDetailLine = [
    displayReleaseLabel,
    displayArtist ? `Illus. ${displayArtist}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // "▲ $142.00 (31.00%) since added Mar 12" — the position line under the
  // identity meta (Robinhood-style total return since the baseline captured
  // the day the position opened). Exactly ONE line ever renders, with a strict
  // precedence: an OWNED entry's since-added baseline always wins; a
  // wishlisted-but-unowned card falls back to the detail's favoriteContext
  // ("since wishlisted"); neither → nothing. When the baseline date is LATER
  // than the add/wishlist date the position predates price tracking
  // (earliest-tracked fallback), so the caption switches to the honest
  // "since we started tracking it". A flat position still renders on the PDP
  // (unlike list rows) — gray, no triangle, no sign.
  const sinceAddedDisplay = (() => {
    const source = selectedEntry != null
      ? {
          amount: selectedEntry.sinceAddedChangeAmount,
          percent: selectedEntry.sinceAddedChangePercent,
          baselineDate: selectedEntry.sinceAddedBaselineDate,
          openedDate: selectedEntry.addedAt,
          currencyCode: selectedEntry.currencyCode ?? 'USD',
          label: 'since added',
        }
      : detail?.favoriteContext != null
        ? {
            amount: detail.favoriteContext.sinceAddedChangeAmount,
            percent: detail.favoriteContext.sinceAddedChangePercent,
            baselineDate: detail.favoriteContext.sinceAddedBaselineDate,
            openedDate: detail.favoriteContext.favoritedAt,
            currencyCode: detail.currencyCode ?? 'USD',
            label: 'since watched',
          }
        : null;
    if (source == null || source.amount == null || source.baselineDate == null) {
      return null;
    }
    const dateLabel = formatShortMonthDay(source.baselineDate);
    if (!dateLabel) {
      return null;
    }
    const openedDate = (source.openedDate ?? '').slice(0, 10);
    const baselineIsLater =
      openedDate.length === 10 && source.baselineDate.slice(0, 10) > openedDate;
    const label = baselineIsLater ? 'since we started tracking it' : source.label;
    const percentSuffix =
      source.percent != null ? ` (${Math.abs(source.percent).toFixed(2)}%)` : '';
    const direction: 'up' | 'down' | 'flat' =
      source.amount > 0 ? 'up' : source.amount < 0 ? 'down' : 'flat';
    return {
      direction,
      amountLabel: `${formatCurrency(Math.abs(source.amount), source.currencyCode)}${percentSuffix}`,
      caption: `${label} ${dateLabel}`,
      color:
        direction === 'flat'
          ? colors.gray600
          : direction === 'down'
            ? colors.red400
            : colors.green400,
    };
  })();

  // Carried into the log-transaction flow as the note so a bought/sold/traded
  // entry started from this card keeps its identity.
  const transactionLabel = [displayName, displayNumber(displayCardNumber) ?? '', displaySetName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' · ');

  const marketplaceUrl = useMemo(() => {
    if (sealedMarketplaceUrl) {
      return sealedMarketplaceUrl;
    }
    const condition = deckConditionLabel(selectedCondition);
    // Exact product page for the selected printing when the detail payload
    // carries product ids; otherwise the keyword search (also the path before
    // `detail` resolves, where only preview fields are available).
    return (
      buildTcgPlayerCardUrl({
        productId: tcgPlayerProductId,
        cardNumber: displayCardNumber,
        name: displayName,
        setName: displaySetName,
        condition,
        printing: selectedVariantLabel,
        game: cardGame,
      })
    );
  }, [
    cardGame,
    detail,
    displayCardNumber,
    displayName,
    displaySetName,
    sealedMarketplaceUrl,
    selectedCondition,
    selectedVariantLabel,
    tcgPlayerProductId,
  ]);

  const handleShare = useCallback(() => {
    const message = [transactionLabel, marketplaceUrl].filter(Boolean).join('\n');
    if (!message) {
      return;
    }
    void Share.share(
      marketplaceUrl
        ? { message, url: marketplaceUrl }
        : { message },
    ).catch(() => undefined);
  }, [marketplaceUrl, transactionLabel]);

  // --- Add to Collection sheet's OWN selection (independent of the page) ---
  // The raw lane titles the dropdown "Condition" (Figma 1664:2201 — Near Mint…
  // Damaged); the graded lane titles it "Grade" (numeric).
  const addIsRaw = addGrader == null || addGrader === 'Raw';
  // The sheet's language decides which card the ADD writes to: the page's card,
  // or its other-language counterpart. The PDP behind the sheet NEVER changes —
  // only the page-level toggle swaps the displayed card.
  const activeCardLanguageChip = currentCardLanguage === 'japanese' ? 'JP' : 'EN';
  const addSelectedLanguageChip = addLanguageChip ?? activeCardLanguageChip;
  const addTargetsCounterpart =
    hasLanguageCounterpart && addSelectedLanguageChip !== activeCardLanguageChip;
  // Null while the counterpart detail is still resolving — CONFIRM stays
  // disabled and the variant list shows its loading state until it lands.
  const addDetail = addTargetsCounterpart
    ? (addCounterpartDetail?.cardId === counterpartCardId ? addCounterpartDetail : null)
    : detail;
  // Variant options for the ADD target (same preference order as the page's).
  const addVariantOptions = useMemo<MarketHistoryOption[]>(() => {
    if (!addTargetsCounterpart) {
      return variantOptions;
    }
    const fromDetail = addDetail?.variantOptions ?? [];
    if (fromDetail.length > 0) {
      return fromDetail;
    }
    return addDetail?.marketHistory?.availableVariants ?? [];
  }, [addDetail?.marketHistory?.availableVariants, addDetail?.variantOptions, addTargetsCounterpart, variantOptions]);
  const addVariantLabel = useMemo(() => {
    if (!addVariant) {
      return null;
    }
    return addVariantOptions.find((option) => option.id === addVariant)?.label ?? null;
  }, [addVariant, addVariantOptions]);
  // EN/JP toggle inside the Add sheet: sheet-local only. Queue the sheet's
  // current variant LABEL so it carries over (by name) to the target card's
  // options. Grader/grade/condition are language-agnostic and stay as-is.
  const handleSheetSwitchLanguage = useCallback(
    (chip: string) => {
      if (chip === addSelectedLanguageChip) {
        return;
      }
      pendingAddVariantLabelRef.current = addVariantLabel;
      setAddLanguageChip(chip);
    },
    [addSelectedLanguageChip, addVariantLabel],
  );
  // Load the counterpart's detail for the sheet (through the short-TTL cache —
  // it's prefetched on mount, so this usually resolves instantly). On failure,
  // snap the sheet back to the page's language instead of wedging CONFIRM.
  useEffect(() => {
    if (!addSheetOpen || !addTargetsCounterpart || !counterpartCardId) {
      return;
    }
    if (addCounterpartDetail?.cardId === counterpartCardId) {
      return;
    }
    let cancelled = false;
    void getCardDetailCached(spotlightRepository, counterpartCardId)
      .then((next) => {
        if (cancelled) {
          return;
        }
        if (!next) {
          setAddLanguageChip(null);
          setErrorMessage('Could not load the other-language card right now.');
          return;
        }
        setAddCounterpartDetail(next);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setAddLanguageChip(null);
        setErrorMessage('Could not load the other-language card right now.');
      });
    return () => {
      cancelled = true;
    };
  }, [addCounterpartDetail, addSheetOpen, addTargetsCounterpart, counterpartCardId, spotlightRepository]);
  // Re-resolve the sheet's variant by NAME once the target card's options are
  // in (counterpart options after a toggle, or the page's when toggling back).
  useEffect(() => {
    if (
      pendingAddVariantLabelRef.current == null
      || addDetail == null
      || addVariantOptions.length === 0
    ) {
      return;
    }
    const carriedLabel = pendingAddVariantLabelRef.current;
    pendingAddVariantLabelRef.current = null;
    const carriedMatch = addVariantOptions.find(
      (option) => option.label.toLowerCase() === carriedLabel.toLowerCase(),
    );
    setAddVariant(carriedMatch?.id ?? addVariantOptions[0]?.id ?? null);
  }, [addDetail, addVariantOptions]);
  const handleAddSelectGrader = useCallback((grader: string) => {
    setAddGrader(grader);
    if (grader === 'Raw') {
      setAddCondition((current) => current ?? deckConditionOptions[0]?.code ?? null);
    } else {
      setAddGrade((current) => current ?? ownedSlabContext?.grade ?? '10');
    }
  }, [ownedSlabContext]);
  const handleAddGradePick = useCallback((id: string) => {
    if (addIsRaw) {
      setAddCondition(id as DeckConditionCode);
    } else {
      setAddGrade(id);
    }
  }, [addIsRaw]);
  const addGradeTitle = addIsRaw ? 'Condition' : 'Grade';
  const addGradeLabel = addIsRaw
    ? deckConditionLabel(addCondition)
    : (addGrade ? `${addGrader} ${addGrade}` : null);
  const addGradePickerOptions = useMemo<DropdownOption[]>(() => {
    if (addIsRaw) {
      return deckConditionOptions.map((option) => ({ id: option.code, label: option.label }));
    }
    return numericGradeOptions.map((grade) => ({ id: grade, label: `${addGrader} ${grade}` }));
  }, [addIsRaw, addGrader]);
  const addGradePickerSelectedId = addIsRaw ? addCondition : addGrade;
  const addConfiguredSlabContext = useMemo<SlabContext | null>(() => {
    if (addIsRaw || !addGrader) {
      return null;
    }
    return {
      grader: addGrader,
      grade: addGrade,
      certNumber: null,
      variantName: addGrade ? `${addGrader} ${addGrade}` : null,
    };
  }, [addIsRaw, addGrade, addGrader]);

  const handleAddItem = useCallback(() => {
    // CONFIRM is disabled until the ADD target's detail resolves (the page's
    // card, or the counterpart when the sheet's EN/JP toggle picked it), so
    // this always runs with a loaded target card.
    if (isAddPending || !addDetail) {
      return;
    }
    setIsAddPending(true);
    const addedAt = new Date().toISOString();
    const addedQuantity = Math.max(1, quantity);
    // Sealed is one unopened line: no condition or printing, priced at the
    // product's market price (the backend's default raw read).
    const addedCondition = addIsRaw && !isSealed ? addCondition : null;
    const addedVariantName = isSealed
      ? null
      : addIsRaw ? (addVariantLabel ?? null) : addConfiguredSlabContext?.variantName ?? null;
    const addIsUnpricedSlab = !addIsRaw && addDetail.catalogSource === 'tcgplayer';
    // An add that came from a scan carries the scan id, so the confirmation
    // lands on the scan row and becomes a training label. Only when the card
    // being added is one the scan actually proposed: the sheet's EN/JP toggle
    // can retarget the add at a counterpart the matcher never returned, and
    // labelling the scan with that card would teach the matcher a wrong answer.
    const addSourceScanID = scanReviewSession?.candidates.some(
      (candidate) => candidate.cardId === addDetail.cardId,
    ) ? scanReviewSession.scanID : null;
    void spotlightRepository.createInventoryEntry({
      cardID: addDetail.cardId,
      slabContext: addConfiguredSlabContext,
      variantName: addIsRaw ? addedVariantName : null,
      condition: addedCondition,
      quantity: addedQuantity,
      sourceScanID: addSourceScanID,
      addedAt,
      // Adds land in the collection the Collection tab is showing; "All" has no
      // single target, so the backend files those into the default collection.
      collectionID: activeCollectionID,
    })
      .then((response) => {
        // Optimistic insert: surface the new card at the top of the Collection
        // immediately (using the REAL entry id from the create response so the
        // background refreshData() refetch reconciles by id instead of
        // duplicating). Only runs on success — a failed add never inserts.
        const conditionOption = addedCondition
          ? deckConditionOptions.find((option) => option.code === addedCondition) ?? null
          : null;
        // An alt-art printing shows its art until the refetch brings the server's.
        const addedPrintingImageUrl = addIsRaw && addDetail.cardId === cardId
          ? printingImageFor(heroPrintingImages, addedVariantName)
          : null;
        prependOptimisticInventoryEntry({
          id: response.deckEntryID,
          cardId: addDetail.cardId,
          name: addDetail.name,
          cardNumber: addDetail.cardNumber,
          setName: addDetail.setName,
          imageUrl: addDetail.imageUrl,
          largeImageUrl: addDetail.largeImageUrl ?? null,
          // A slab of a TCGplayer-only card has no graded price ("—"), and
          // the detail's price is the raw one.
          marketPrice: addIsUnpricedSlab ? 0 : addDetail.marketPrice ?? 0,
          hasMarketPrice: !addIsUnpricedSlab && addDetail.marketPrice != null,
          currencyCode: addDetail.currencyCode,
          quantity: addedQuantity,
          addedAt: response.addedAt || addedAt,
          kind: addIsRaw ? 'raw' : 'graded',
          variantName: addedVariantName,
          conditionCode: addedCondition,
          conditionLabel: conditionOption?.label ?? null,
          conditionShortLabel: conditionOption?.shortLabel ?? null,
          slabContext: addConfiguredSlabContext,
          isFavorite: addDetail.isFavorite ?? false,
          game: addDetail.game,
          catalogSource: addDetail.catalogSource,
          ...(addedPrintingImageUrl ? { printingImageUrl: addedPrintingImageUrl } : {}),
        });
        capturePostHogEvent('card_detail_add_item_succeeded', {
          kind: isSealed ? 'sealed' : addIsRaw ? 'raw' : 'graded',
          quantity: Math.max(1, quantity),
        });
        setAddSheetOpen(false);
        /*
          Pop ONE screen, not the whole stack: this page is reached from search,
          the Collection, the feed and the wishlist, so `back()` is right in every
          case — and from search the results stay up to add the next card.

          Android: let the native Modal finish detaching BEFORE popping, or the
          teardown races Fabric's mounting ("addViewAt: view already has a
          parent") and reloads the React host — reads as a crash.
        */
        const finishAddFlow = () => {
          refreshData();
          noteCardAdded('Added to your collection');
          router.back();
        };
        if (Platform.OS === 'android') {
          setTimeout(finishAddFlow, 150);
        } else {
          finishAddFlow();
        }
      })
      .catch(() => {
        setErrorMessage('Could not add this card right now.');
      })
      .finally(() => {
        setIsAddPending(false);
      });
  }, [
    activeCollectionID,
    addConfiguredSlabContext,
    addCondition,
    addDetail,
    addIsRaw,
    addVariantLabel,
    cardId,
    heroPrintingImages,
    isAddPending,
    isSealed,
    prependOptimisticInventoryEntry,
    quantity,
    refreshData,
    router,
    scanReviewSession,
    spotlightRepository,
  ]);

  // --- ADD TO sheet (Figma 7108:40233) ---
  // Collections holding this card: owned entries (unscoped read) + this session's adds.
  const addToContainedIDs = useMemo<ReadonlySet<string>>(() => {
    const ids = new Set<string>();
    for (const entry of inventoryEntries) {
      if (entry.collectionId) {
        ids.add(entry.collectionId);
      }
    }
    for (const collectionID of addToSessionAdds.keys()) {
      ids.add(collectionID);
    }
    return ids;
  }, [addToSessionAdds, inventoryEntries]);
  const addToChangedRef = useRef(false);

  const handleOpenAddTo = useCallback(() => {
    setAddToSessionAdds(new Map());
    setAddToToast(null);
    setAddToSheetOpen(true);
    setAddToCollectionsLoading(true);
    void spotlightRepository.listCollections()
      .then((snapshot) => setAddToCollections(snapshot.collections))
      .catch(() => setAddToToast({ message: 'Could not load your collections.' }))
      .finally(() => setAddToCollectionsLoading(false));
  }, [spotlightRepository]);

  // Optimistic count/value; a fresh collection borrows this card's art as its cover.
  const bumpAddToCollection = useCallback((collectionID: string, direction: 1 | -1) => {
    const unitValue = isRawLane && detail?.marketPrice != null ? detail.marketPrice : 0;
    setAddToCollections((current) => current.map((collection) => (
      collection.id === collectionID
        ? {
            ...collection,
            cardCount: Math.max(0, collection.cardCount + direction),
            totalValue: Math.max(0, collection.totalValue + direction * unitValue),
            coverImageUrl: collection.coverImageUrl ?? (direction > 0 ? heroImageUrl : null),
          }
        : collection
    )));
  }, [detail?.marketPrice, heroImageUrl, isRawLane]);

  // ⊕ adds ONE copy as the page shows it now: displayed language's card, selected
  // printing, and Raw+condition or the selected grader+grade.
  const addCurrentSelectionTo = useCallback(async (collection: Collection, options: { isNewCollection: boolean }) => {
    setAddToPendingIDs((current) => new Set(current).add(collection.id));
    const slabContext: SlabContext | null = isSealed || isRawLane || !selectedGrader
      ? null
      : {
          grader: selectedGrader,
          grade: selectedGrade,
          certNumber: null,
          variantName: selectedGrade ? `${selectedGrader} ${selectedGrade}` : null,
        };
    const sourceScanID = scanReviewSession?.candidates.some((candidate) => candidate.cardId === activeCardId)
      ? scanReviewSession.scanID
      : null;
    try {
      const response = await spotlightRepository.createInventoryEntry({
        cardID: activeCardId,
        slabContext,
        variantName: isSealed || slabContext ? null : selectedVariantLabel,
        condition: isSealed || slabContext ? null : selectedCondition,
        quantity: 1,
        sourceScanID,
        addedAt: new Date().toISOString(),
        collectionID: collection.id,
      });
      addToChangedRef.current = true;
      setAddToSessionAdds((current) => new Map(current).set(collection.id, response.deckEntryID));
      bumpAddToCollection(collection.id, 1);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      capturePostHogEvent('card_detail_add_item_succeeded', {
        kind: isSealed ? 'sealed' : slabContext ? 'graded' : 'raw',
        quantity: 1,
        surface: 'add_to_sheet',
        is_new_collection: options.isNewCollection,
      });
      setAddToToast({
        message: `Added to ${collection.name} · Tap to undo`,
        onUndo: () => {
          setAddToToast(null);
          void spotlightRepository.deletePortfolioEntry({ deckEntryID: response.deckEntryID })
            .then(() => {
              setAddToSessionAdds((current) => {
                const next = new Map(current);
                next.delete(collection.id);
                return next;
              });
              bumpAddToCollection(collection.id, -1);
            })
            .catch(() => setAddToToast({ message: 'Could not undo that add.' }));
        },
      });
    } catch {
      setAddToToast({ message: `Could not add to ${collection.name}.` });
    } finally {
      setAddToPendingIDs((current) => {
        const next = new Set(current);
        next.delete(collection.id);
        return next;
      });
    }
  }, [
    activeCardId,
    bumpAddToCollection,
    isRawLane,
    isSealed,
    scanReviewSession,
    selectedCondition,
    selectedGrade,
    selectedGrader,
    selectedVariantLabel,
    spotlightRepository,
  ]);

  const handleAddToCollection = useCallback((collection: Collection) => {
    if (addToPendingIDs.has(collection.id)) {
      return;
    }
    void addCurrentSelectionTo(collection, { isNewCollection: false });
  }, [addCurrentSelectionTo, addToPendingIDs]);

  // ✓ is not destructive: removal stays in the Collection screen.
  const handlePressContained = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  // CREATE = make the collection, put it on top, then add this card into it.
  const handleCreateCollectionAndAdd = useCallback(async (name: string) => {
    const created = await spotlightRepository.createCollection(name);
    capturePostHogEvent(AnalyticsEvent.collectionCreated, {
      collection_count_after: addToCollections.length + 1,
      surface: 'add_to_sheet',
    });
    setAddToCollections((current) => [created, ...current.filter((entry) => entry.id !== created.id)]);
    // Resolve once created; an add failure surfaces as a toast, not a re-create.
    void addCurrentSelectionTo(created, { isNewCollection: true });
  }, [addCurrentSelectionTo, addToCollections.length, spotlightRepository]);

  const handleCloseAddTo = useCallback(() => {
    setAddToSheetOpen(false);
    setAddToToast(null);
    if (addToChangedRef.current) {
      addToChangedRef.current = false;
      invalidateCardDetailCache(activeCardId);
      refreshData();
    }
  }, [activeCardId, refreshData]);

  // Opening the Add to Collection sheet always starts a fresh add at a fixed
  // default — first variant, Raw / Near Mint, quantity 1 — regardless of what the
  // PDP is currently showing. Edits stay local to the sheet (Figma 1640:4077).
  const handleOpenAddSheet = useCallback(() => {
    // Exception: a scan-opened page IS the scanned copy, so the sheet starts on
    // the printing + condition the page opened on (the scanned/picked ones).
    const scanRaw = opensAsNewCopy && selectedGrader === 'Raw';
    setAddVariant((opensAsNewCopy ? selectedVariant : null) ?? variantOptions[0]?.id ?? null);
    setAddGrader('Raw');
    setAddGrade(null);
    setAddCondition((scanRaw ? selectedCondition : null) ?? 'near_mint');
    setAddLanguageChip(null);
    pendingAddVariantLabelRef.current = null;
    setQuantity(1);
    setAddSheetOpen(true);
  }, [opensAsNewCopy, selectedCondition, selectedGrader, selectedVariant, variantOptions]);

  // Delete the owned entry behind this PDP (Figma 1874:23102). On success the
  // entry is gone, so close the sheet, recalc the portfolio (refreshData), and
  // pop back to where the user came from (Collection). Guarded so a stray tap
  // without an owned entry — or a double-tap — can't fire a delete.
  const handleConfirmDelete = useCallback(() => {
    // The "..." actions sheet targets a specific entry; the header trash falls
    // back to the pinned/selected one.
    const target = deleteTargetEntry ?? selectedEntry;
    const deckEntryID = target?.id;
    if (!deckEntryID || isDeletePending) {
      return;
    }
    const wasPinnedEntry = target?.id === selectedEntry?.id;
    setIsDeletePending(true);
    spotlightRepository
      .deletePortfolioEntry({ deckEntryID })
      .then(() => {
        setConfirmDeleteOpen(false);
        setDeleteTargetEntry(null);
        removeOptimisticInventoryEntries([deckEntryID]);
        refreshData();
        // Only leave the PDP when we deleted the entry it's pinned to; deleting a
        // DIFFERENT owned variant keeps you here (the inventory list just updates).
        if (wasPinnedEntry) {
          onBack();
        }
      })
      .catch(() => {
        setErrorMessage('Could not delete this item right now.');
      })
      .finally(() => {
        setIsDeletePending(false);
      });
  }, [
    deleteTargetEntry,
    isDeletePending,
    onBack,
    refreshData,
    removeOptimisticInventoryEntries,
    selectedEntry,
    spotlightRepository,
  ]);

  // Inventory dropdown row tap: re-open the PDP pinned to THAT entry (the same
  // prefetch + entryId push the Collection's Edit action uses), so its inline
  // edit fields and delete affordance target the tapped entry. The entry this
  // screen already has in context is a no-op — the page is its edit surface.
  const handlePressInventoryEntry = useCallback(
    (entry: InventoryCardEntry) => {
      if (entry.id === selectedEntry?.id) {
        return;
      }
      const preview = cardDetailPreviewFromInventoryEntry(entry);
      prefetchCardDetail(
        spotlightRepository,
        entry.cardId,
        defaultLaneFromPreview(preview),
        preview.largeImageUrl ?? preview.imageUrl,
      );
      router.push({
        pathname: '/cards/[cardId]',
        params: {
          cardId: entry.cardId,
          entryId: entry.id,
          previewId: saveCardDetailPreviewFromInventoryEntry(entry),
        },
      });
    },
    [router, selectedEntry?.id, spotlightRepository],
  );

  // "Similar cards" tile tap: push that card's PDP (raw lane) with a preview so
  // its art and name paint before the detail request lands.
  const handlePressSimilarCard = useCallback(
    (card: SimilarCard) => {
      prefetchCardDetail(spotlightRepository, card.cardId, undefined, card.imageUrl);
      router.push({
        pathname: '/cards/[cardId]',
        params: {
          cardId: card.cardId,
          previewId: saveCardDetailPreviewFromCatalogResult({
            cardId: card.cardId,
            cardNumber: card.number ?? '',
            currencyCode: card.currencyCode,
            id: card.cardId,
            imageUrl: card.imageUrl ?? '',
            marketPrice: card.priceNow,
            name: card.name,
            setName: card.setName ?? '',
          }),
        },
      });
    },
    [router, spotlightRepository],
  );

  // Inventory dropdown "...": open the per-entry actions popover (Add another /
  // Delete), anchored to the tapped "..." trigger.
  const handlePressInventoryEntryMenu = useCallback(
    (entry: InventoryCardEntry, anchor: InventoryEntryMenuAnchor | null) => {
      setEntryActionsAnchor(anchor);
      setEntryActionsEntry(entry);
    },
    [],
  );

  // Actions-sheet → "Add another to Collection": reuse the PDP's Add sheet. Close
  // the actions sheet FIRST, then present the Add sheet a beat later so the two
  // Modals never present/tear-down simultaneously (that collision froze the app).
  const handleEntryActionAdd = useCallback(() => {
    setEntryActionsEntry(null);
    setTimeout(() => setAddSheetOpen(true), 220);
  }, []);

  // Actions-sheet → "Delete this entry": target the tapped row, then open the
  // destructive confirm (same defer to avoid the Modal-teardown collision).
  const handleEntryActionDelete = useCallback(() => {
    const target = entryActionsEntry;
    setEntryActionsEntry(null);
    setDeleteTargetEntry(target);
    setTimeout(() => setConfirmDeleteOpen(true), 220);
  }, [entryActionsEntry]);

  // --- Owned-card inline edit mode (Figma 1874:21729) ---------------------
  // Page is in edit mode whenever it shows an owned entry. The Variant / Grader
  // / Grade / Condition reuse the page configurator state (already seeded from
  // the owned entry); we only add Quantity + Cost Basis here.
  const isOwnedEdit = selectedEntry != null;
  // Both header flanks take the wider of the back bubble and the trailing
  // trailing control: a lone share bubble, or the delete + share capsule when
  // an owned line is pinned.
  const headerSideWidth = selectedEntry
    ? Math.max(glassNavBubbleSizes.medium, glassNavBubbleGroupWidth(2, 'medium'))
    : glassNavBubbleSizes.medium;

  /*
    SEEDS ON A NEW ENTRY, AND AGAIN WHEN THE STORED BASIS ITSELF CHANGES.

    Seeding once per entry id was not enough. `selectedEntry` resolves from the
    first source that has the row — the card-detail response, then the shared
    inventory cache, then the preview the tapped row saved — so the FIRST
    resolution can be a cached row that predates a save. The field seeded off
    that stale row and then never re-seeded, because the id had not changed:
    the value only appeared once something else forced a remount, which is the
    "empty for ten or twenty seconds, then it shows up" report.

    A dirty field still wins — this must never overwrite what someone is
    typing — so the re-seed is limited to the case where the field is untouched
    and the stored number has actually moved.
  */
  useEffect(() => {
    if (!selectedEntry) {
      return;
    }
    const isNewEntry = seededEditEntryIdRef.current !== selectedEntry.id;
    const storedCostBasis = selectedEntry.costBasisPerUnit ?? null;
    const storedChanged = seededCostBasisRef.current !== storedCostBasis;
    if (!isNewEntry && !storedChanged) {
      return;
    }
    seededEditEntryIdRef.current = selectedEntry.id;
    seededCostBasisRef.current = storedCostBasis;
    if (isNewEntry) {
      setEditQuantity(Math.max(1, selectedEntry.quantity || 1));
    }
    if (!editCostBasisDirtyRef.current) {
      setEditCostBasisText(storedCostBasis != null ? String(storedCostBasis) : '');
    }
  }, [selectedEntry]);

  const handleChangeEditCostBasisText = useCallback((text: string) => {
    editCostBasisDirtyRef.current = true;
    setEditCostBasisText(text);
  }, []);

  const editIsRaw = selectedGrader == null || selectedGrader === 'Raw';
  // Figma 1874:21488 titles this "Condition" in both lanes and shows the bare
  // grade ("10"), not "PSA 10".
  const editGradeTitle = 'Condition';
  const editGradeLabel = editIsRaw ? deckConditionLabel(selectedCondition) : selectedGrade;
  const editGradePickerOptions = useMemo<GradeConditionOption[]>(() => {
    if (editIsRaw) {
      return deckConditionOptions.map((option) => ({ id: option.code, label: option.label }));
    }
    return numericGradeOptions.map((grade) => ({ id: grade, label: grade }));
  }, [editIsRaw]);
  const editGradePickerSelectedId = editIsRaw ? selectedCondition : selectedGrade;
  // "Updated <date>" stamp on the Cost Basis row, from the owned entry's date.
  const editUpdatedLabel = useMemo(() => {
    if (!selectedEntry || selectedEntry.costBasisPerUnit == null || !selectedEntry.addedAt) {
      return null;
    }
    const parsed = new Date(selectedEntry.addedAt);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    return `Updated ${parsed.getMonth() + 1}/${parsed.getDate()}/${parsed.getFullYear()}`;
  }, [selectedEntry]);
  const editSlabContext = useMemo<SlabContext | null>(() => {
    if (editIsRaw || !selectedGrader) {
      return null;
    }
    return {
      grader: selectedGrader,
      grade: selectedGrade,
      certNumber: ownedSlabContext?.certNumber ?? null,
      // Slab variant must be the PRINT variant the graded price is keyed by.
      // The configurator IS the edit UI, so save what it shows — its seed is the
      // stored slab variant, which keeps a no-op edit identity-stable (an
      // identity change would orphan the cost basis, mitigated by the follow-up
      // cost-basis write on the new row id). A variant with no graded price is
      // safe to store: the backend resolver falls back to an available graded
      // variant instead of blanking.
      variantName: selectedVariantLabel ?? ownedSlabContext?.variantName ?? null,
    };
  }, [editIsRaw, ownedSlabContext, selectedGrade, selectedGrader, selectedVariantLabel]);

  const editCostBasisPerUnit = useMemo(() => {
    const cleaned = editCostBasisText.replace(/[^0-9.]/g, '');
    if (!cleaned) {
      return null;
    }
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }, [editCostBasisText]);

  // Per-unit gain = current market − the SAVED cost basis (only when both known).
  // We intentionally read the persisted cost basis (not the live edit text) so the
  // gain pill doesn't recompute on every keystroke — it only moves once the user
  // taps SAVE (which refreshes `selectedEntry`).
  const editGainPerUnit = useMemo(() => {
    const savedCostBasis = selectedEntry?.costBasisPerUnit;
    if (savedCostBasis == null || !selectedEntry?.hasMarketPrice) {
      return null;
    }
    return Number((selectedEntry.marketPrice - savedCostBasis).toFixed(2));
  }, [selectedEntry]);
  const editGainLabel = editGainPerUnit == null
    ? null
    : formatCurrency(Math.abs(editGainPerUnit), selectedEntry?.currencyCode ?? 'USD');

  const handleEditGradePick = useCallback((id: string) => {
    if (editIsRaw) {
      setSelectedCondition(id as DeckConditionCode);
    } else {
      setSelectedGrade(id);
    }
    setEditGradePickerOpen(false);
  }, [editIsRaw]);

  // SAVE: persist identity/config + quantity via replace, then write the
  // authoritative per-unit cost basis (the replace response carries the row id,
  // which changes when the identity — grader/grade/variant/condition — changes).
  const handleSaveEdit = useCallback(() => {
    if (!selectedEntry || !detail || isSavingEdit) {
      return;
    }
    setIsSavingEdit(true);
    setErrorMessage(null);
    const costBasis = editCostBasisPerUnit;
    // Identity guard: the configurator's variant is SEEDED (the owned variant
    // when it matches a catalog option, else "Normal"/the first option), so for
    // a stored entry with no variant — or a label that differs from the option
    // in case — `selectedVariantLabel` is NOT what the row actually carries.
    // Saving that seeded label changes the entry's identity key, which makes
    // the backend REPLACE the row (zero the old id + insert a new one) instead
    // of updating in place — and on backends that don't thread the collection
    // through the replace path, the new row lands with collection_id=NULL, so
    // a quantity-only edit silently dropped the card out of its collection.
    // Unless the USER picked a variant this visit (editVariantDirtyRef) or
    // retargeted the card via the EN/JP swap, save the stored variant verbatim.
    // Sealed has no printings, so its stored (null) variant always stands: a
    // picked "Normal" replaced the row on a quantity edit (staging, 2026-09-29).
    const keepStoredVariant =
      isSealed || (!editVariantDirtyRef.current && activeCardId === selectedEntry.cardId);
    const savedRawVariantName = !editIsRaw
      ? null
      : keepStoredVariant && selectedEntry.kind === 'raw'
        ? selectedEntry.variantName ?? null
        : selectedVariantLabel;
    const savedSlabContext =
      editSlabContext == null
        ? null
        : keepStoredVariant && selectedEntry.kind === 'graded'
          ? { ...editSlabContext, variantName: ownedSlabContext?.variantName ?? null }
          : editSlabContext;
    spotlightRepository
      .replacePortfolioEntry({
        deckEntryID: selectedEntry.id,
        // activeCardId, NOT detail.cardId: the EN/JP toggle sets activeCardId
        // synchronously while `detail` refetches. A fast SAVE right after the
        // toggle used to persist the OLD printing from the stale detail.
        cardID: activeCardId,
        slabContext: savedSlabContext,
        variantName: savedRawVariantName,
        // Sealed is stored with no condition; sending the seeded default would
        // change its identity and replace the row instead of updating it.
        condition: editIsRaw && !isSealed ? selectedCondition : null,
        quantity: editQuantity,
        unitPrice: costBasis ?? 0,
        currencyCode: selectedEntry.currencyCode || 'USD',
        updatedAt: new Date().toISOString(),
      })
      .then(async (result) => {
        await spotlightRepository.updateDeckEntryCostBasis({
          deckEntryID: result.deckEntryID,
          costBasisPerUnit: costBasis,
        });
        return result;
      })
      .then((result) => {
        editCostBasisDirtyRef.current = false;
        // Optimistic edit: reflect the save into the shared inventory cache so
        // the Collection shows the change INSTANTLY instead of waiting on the
        // multi-second dashboard refetch (which then reconciles by id). An
        // identity change (variant/condition/grade/language) returns a NEW row
        // id, so drop the old row first. Display fields come from `detail` when
        // it matches the saved card; after a fast EN/JP toggle `detail` can
        // still be the other language's card mid-refetch, so fall back to the
        // existing entry's fields and let the refetch correct the visuals.
        const detailFresh = detail.cardId === activeCardId;
        const editIsUnpricedSlab = !editIsRaw
          && (detailFresh ? detail.catalogSource : selectedEntry.catalogSource) === 'tcgplayer';
        const conditionOption = editIsRaw && !isSealed
          ? deckConditionOptions.find((option) => option.code === selectedCondition) ?? null
          : null;
        if (result.deckEntryID !== selectedEntry.id) {
          removeOptimisticInventoryEntries([selectedEntry.id]);
        }
        const savedPrintingImageUrl = editIsRaw && activeCardId === cardId
          ? printingImageFor(heroPrintingImages, savedRawVariantName)
          : null;
        prependOptimisticInventoryEntry({
          id: result.deckEntryID,
          cardId: activeCardId,
          name: detailFresh ? detail.name : selectedEntry.name,
          cardNumber: detailFresh ? detail.cardNumber : selectedEntry.cardNumber,
          setName: detailFresh ? detail.setName : selectedEntry.setName,
          imageUrl: detailFresh ? detail.imageUrl : selectedEntry.imageUrl,
          largeImageUrl: detailFresh ? detail.largeImageUrl ?? null : selectedEntry.largeImageUrl,
          // Prefer the server-computed price for the NEW identity (grade/variant/
          // condition) so a just-graded entry shows the correct grade price
          // instantly. `detail.marketPrice` is the card's BASE (raw) price and is
          // wrong for a grade change; only fall back to it (or the old entry's
          // price) when the backend didn't return a market price.
          // A slab of a TCGplayer-only card has no graded price ("—").
          marketPrice: editIsUnpricedSlab
            ? 0
            : result.marketPrice != null
              ? result.marketPrice
              : detailFresh
                ? detail.marketPrice ?? 0
                : selectedEntry.marketPrice,
          hasMarketPrice: editIsUnpricedSlab
            ? false
            : result.marketPrice != null
              ? result.hasMarketPrice ?? true
              : detailFresh
                ? detail.marketPrice != null
                : selectedEntry.hasMarketPrice,
          currencyCode: result.currencyCode || selectedEntry.currencyCode || 'USD',
          quantity: editQuantity,
          addedAt: selectedEntry.addedAt,
          kind: editIsRaw ? 'raw' : 'graded',
          variantName: editIsRaw ? savedRawVariantName : savedSlabContext?.variantName ?? null,
          conditionCode: editIsRaw && !isSealed ? selectedCondition : null,
          conditionLabel: conditionOption?.label ?? null,
          conditionShortLabel: conditionOption?.shortLabel ?? null,
          slabContext: savedSlabContext,
          isFavorite: selectedEntry.isFavorite,
          game: selectedEntry.game,
          catalogSource: detailFresh ? detail.catalogSource : selectedEntry.catalogSource,
          // The cost basis was written by the call above, and it has to ride
          // into the cache with everything else. Omitted, this optimistic row
          // REPLACED the real one with the field missing — so the save landed
          // on the server and the screen you popped back to still showed the
          // old number until a full refetch reconciled it, which reads as the
          // edit having done nothing.
          costBasisPerUnit: costBasis,
          costBasisTotal: costBasis == null ? null : Number((costBasis * editQuantity).toFixed(2)),
          ...(savedPrintingImageUrl ? { printingImageUrl: savedPrintingImageUrl } : {}),
        });
        refreshData();
        // Same handoff as the add flow: this page cannot toast while
        // unmounting, so leave the notice for whichever screen we pop back to
        // (search / expansion consume it; elsewhere it just expires).
        noteCardAdded('Changes saved');
        onBack();
      })
      .catch(() => {
        setErrorMessage('Could not save your changes right now.');
      })
      .finally(() => {
        setIsSavingEdit(false);
      });
  }, [
    activeCardId,
    cardId,
    detail,
    editCostBasisPerUnit,
    editIsRaw,
    heroPrintingImages,
    editQuantity,
    editSlabContext,
    isSavingEdit,
    isSealed,
    onBack,
    ownedSlabContext,
    prependOptimisticInventoryEntry,
    refreshData,
    removeOptimisticInventoryEntries,
    selectedCondition,
    selectedEntry,
    selectedVariantLabel,
    spotlightRepository,
  ]);

  const isFavorite = selectedWatchKey !== undefined;

  // Auto-hiding top/bottom bars (Reddit-style). All scroll logic stays on the UI
  // thread — the worklet only writes shared values / withTiming (never setState),
  // so there's no gesture/scroll worklet hazard.
  const barsShown = useSharedValue(1);
  const lastScrollY = useSharedValue(0);
  // While the keyboard is up (editing Cost Basis) we FREEZE the auto-hide so the
  // bars don't jump, and lift the footer above the keyboard so SAVE/CANCEL stay
  // reachable. `keyboardLift` is the live keyboard height (animated).
  const barsFrozen = useSharedValue(false);
  const keyboardLift = useSharedValue(0);
  const [headerHeight, setHeaderHeight] = useState(56);
  const [footerHeight, setFooterHeight] = useState(76);

  // Keyboard-aware scroll for the Cost Basis input: the edit section sits low in
  // the page (behind the footer), so when its input focuses we scroll its bottom
  // just above the keyboard. We track the section's rect (content-relative, via
  // onLayout on the options group) and the live keyboard height.
  const scrollRef = useRef<Animated.ScrollView>(null);
  const { height: windowHeight } = useWindowDimensions();
  const editSectionRectRef = useRef({ y: 0, height: 0 });
  // The options group's y is relative to its white section; this is the section's y.
  const editSectionOffsetRef = useRef(0);
  const costBasisFocusedRef = useRef(false);
  const keyboardHeightRef = useRef(0);
  // Scroll room for the keyboard. The content reserved only `footerHeight`, so
  // with the keyboard up there was nothing left to scroll INTO: `scrollTo` below
  // clamped at max offset and left Cost Basis under the lifted footer, and the
  // rest of the page was unreachable. State, not the shared value, because this
  // is a layout inset the JS thread has to commit.
  const [keyboardInset, setKeyboardInset] = useState(0);

  const scrollEditSectionAboveKeyboard = useCallback(
    (keyboardHeight: number) => {
      if (!costBasisFocusedRef.current || keyboardHeight <= 0) {
        return;
      }
      const { height } = editSectionRectRef.current;
      const y = editSectionOffsetRef.current + editSectionRectRef.current.y;
      /*
        The footer rides above the keyboard, so the input must clear BOTH.
        `keyboardClearance`, not raw `keyboardHeight`: on this app's Android
        build (edge-to-edge, so the window never resizes for the IME) the
        reported height EXCLUDES the navigation bar — see
        `@/lib/keyboard-insets`, which exists because this exact subtraction
        was mis-derived three times before. Using the raw height under-reserved
        by one nav bar and scrolled the Cost Basis input that far UNDER the
        lifted footer: typed text hidden mid-typing on Android, while iOS —
        whose reported frame already reaches the screen bottom — was fine.
      */
      const available = windowHeight - keyboardClearance(keyboardHeight, insets.bottom) - footerHeight;
      const target = y + height + 12 - available;
      if (target > 0) {
        scrollRef.current?.scrollTo({ y: target, animated: true });
      }
    },
    [footerHeight, insets.bottom, windowHeight],
  );

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', (event) => {
      keyboardHeightRef.current = event.endCoordinates.height;
      // The full reported height on BOTH platforms is correct here — this app's
      // Android window is edge-to-edge and never resizes for the IME, so the
      // footer really does have the whole keyboard to climb. (An earlier fix
      // assumed `adjustResize` resized it and skipped the lift on Android,
      // which would have left footer AND input behind the keyboard.)
      keyboardLift.value = withTiming(event.endCoordinates.height, { duration: 220 });
      // Same number the footer climbs by, so the padding matches what the
      // footer + keyboard actually occlude.
      setKeyboardInset(event.endCoordinates.height);
      scrollEditSectionAboveKeyboard(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      keyboardHeightRef.current = 0;
      keyboardLift.value = withTiming(0, { duration: 220 });
      setKeyboardInset(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [keyboardLift, scrollEditSectionAboveKeyboard]);

  // The listener's own scroll runs BEFORE the padding above is committed, so it
  // can still clamp short. This re-aims once the taller content has laid out —
  // same target, so it is a no-op when the first attempt already landed.
  useEffect(() => {
    if (keyboardInset > 0) {
      scrollEditSectionAboveKeyboard(keyboardInset);
    }
  }, [keyboardInset, scrollEditSectionAboveKeyboard]);

  const handleCostBasisFocus = useCallback(() => {
    costBasisFocusedRef.current = true;
    // Freeze the header (shown) so the programmatic keyboard-scroll can't hide it.
    barsFrozen.value = true;
    barsShown.value = withTiming(1, { duration: 160 });
    // If the keyboard is already up (e.g. moving from another field), scroll now;
    // otherwise keyboardDidShow handles it once the keyboard animates in.
    scrollEditSectionAboveKeyboard(keyboardHeightRef.current);
  }, [barsFrozen, barsShown, scrollEditSectionAboveKeyboard]);

  const handleCostBasisBlur = useCallback(() => {
    costBasisFocusedRef.current = false;
    barsFrozen.value = false;
  }, [barsFrozen]);

  // CANCEL behaves contextually: while the user is mid-edit in the Cost Basis
  // field (keyboard up), the first CANCEL only discards the in-progress input and
  // dismisses the keyboard — keeping them ON the PDP. With the keyboard down it
  // closes the edit and returns to the prior screen as before. (Cost Basis is the
  // only text field here, so a visible keyboard means they're typing into it.)
  const handleCancelEdit = useCallback(() => {
    if (keyboardHeightRef.current > 0) {
      editCostBasisDirtyRef.current = false;
      setEditCostBasisText(
        selectedEntry?.costBasisPerUnit != null ? String(selectedEntry.costBasisPerUnit) : '',
      );
      costBasisFocusedRef.current = false;
      barsFrozen.value = false;
      Keyboard.dismiss();
      return;
    }
    onBack();
  }, [barsFrozen, onBack, selectedEntry]);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      'worklet';
      const y = event.contentOffset.y;
      const dy = y - lastScrollY.value;
      lastScrollY.value = y;
      // Keep the bars pinned (shown) while editing — don't let the keyboard's
      // programmatic scroll, or any scroll, hide them.
      if (barsFrozen.value) {
        return;
      }
      if (y <= TOP_REVEAL_THRESHOLD) {
        barsShown.value = withTiming(1, { duration: 160 });
      } else if (dy > SCROLL_DOWN_HIDE_DELTA) {
        barsShown.value = withTiming(0, { duration: 220 });
      } else if (dy < -FAST_UP_REVEAL_DELTA) {
        barsShown.value = withTiming(1, { duration: 160 });
      }
    },
  });

  const stickyHeaderStyle = useAnimatedStyle(
    () => ({
      opacity: barsShown.value,
      transform: [{ translateY: (barsShown.value - 1) * headerHeight }],
    }),
    [headerHeight],
  );
  // The action bar auto-hides on scroll exactly like the header (slides down +
  // fades via barsShown), AND rises above the keyboard while editing
  // (-keyboardLift). Editing sets barsFrozen so the scroll handler leaves
  // barsShown at 1 → the auto-hide term is 0 and only the keyboard lift applies.
  // footerHeight includes the safe-area padding, so at barsShown=0 the bar fully
  // clears the bottom edge; `box-none` on the wrapper means it can never trap
  // touches while hidden (the prior "off-screen + unresponsive" bug).
  const stickyFooterStyle = useAnimatedStyle(
    () => ({
      opacity: barsShown.value,
      transform: [
        { translateY: (1 - barsShown.value) * footerHeight - keyboardLift.value },
      ],
    }),
    [footerHeight],
  );

  if (!hasDisplayContent && !errorMessage) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.gray0 }]}>
        <View style={styles.loadingState}>
          <Text style={theme.typography.titleSmall}>Loading card...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!hasDisplayContent) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.gray0 }]}>
        <View style={styles.loadingState}>
          <Text style={theme.typography.titleSmall}>Card unavailable</Text>
          <Text style={[theme.typography.body, styles.errorCopy]}>{errorMessage}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      // Only inset the sides here — the sticky header/footer own the top/bottom
      // insets (they're absolutely positioned and would otherwise ignore the
      // SafeAreaView padding, sliding under the status bar / home indicator).
      edges={['left', 'right']}
      style={[styles.safeArea, { backgroundColor: colors.gray50 }]}
    >
      <Animated.ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.content,
          // The sticky footer is the bottom of the visible area here (it owns
          // the home-indicator inset), so the last section rests 16 above it.
          { paddingTop: headerHeight, paddingBottom: footerHeight + theme.layout.pageBottomPadding + keyboardInset },
        ]}
        keyboardShouldPersistTaps="handled"
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
        testID="detail-scroll"
      >
        <CardDetailHero
          imageUnavailable={detail != null && detail.cardId === activeCardId && !heroImageUrl}
          imageUrl={heroImageUrl}
          name={displayName}
          onPressAddTo={gate(handleOpenAddTo)}
          owned={inventoryEntries.length > 0 || addToSessionAdds.size > 0}
          testID="detail-hero-card"
          variant={isSealed ? 'product' : 'card'}
        />

        <View style={[styles.section, styles.identitySection]}>
        <View style={styles.identityRow}>
          <View style={[styles.identityBlock, styles.identityText]} testID="detail-identity">
            <Text style={theme.typography.titleLarge} testID="detail-name">
              {displayName}
            </Text>
            {identityNumberSetLine ? (
              <Text
                style={[theme.typography.bodyMedium, styles.identityMeta]}
                testID="detail-identity-number-set"
              >
                {displaySetId && displaySetName.trim() ? (
                  <>
                    {identityLeadPart ? `${identityLeadPart} · ` : ''}
                    <Text
                      accessibilityHint="Opens the set"
                      accessibilityRole="link"
                      onPress={handleOpenSet}
                      style={[theme.typography.bodyMedium, { color: theme.colors.purple500 }]}
                      testID="detail-identity-set-link"
                    >
                      {displaySetName.trim()}
                    </Text>
                  </>
                ) : identityNumberSetLine}
              </Text>
            ) : null}
            {identityDetailLine ? (
              <Text
                style={[theme.typography.bodyMedium, styles.identityMeta]}
                testID="detail-identity-meta"
              >
                {identityDetailLine}
              </Text>
            ) : null}
            {sinceAddedDisplay ? (
              <View style={styles.sinceAddedRow} testID="detail-since-added">
                {sinceAddedDisplay.direction !== 'flat' ? (
                  <TrendTriangle
                    color={sinceAddedDisplay.color}
                    direction={sinceAddedDisplay.direction}
                    testID="detail-since-added-icon"
                  />
                ) : null}
                <Text
                  style={[theme.typography.titleXsmall, { color: sinceAddedDisplay.color }]}
                  testID="detail-since-added-amount"
                >
                  {sinceAddedDisplay.amountLabel}
                </Text>
                <Text
                  style={theme.typography.captionMedium}
                  testID="detail-since-added-caption"
                >
                  {sinceAddedDisplay.caption}
                </Text>
              </View>
            ) : null}
            {otherWatchedPrintings.length > 0 ? (
              // Other printings of this card on the watchlist; each name jumps
              // the picker there so its Watch state is one tap away.
              <Text
                style={[theme.typography.captionMedium, { color: theme.colors.gray600 }]}
                testID="detail-watching-other-printings"
              >
                {"You're watching the "}
                {otherWatchedPrintings.map((label, index) => (
                  <Text key={label}>
                    {index === 0 ? '' : index === otherWatchedPrintings.length - 1 ? ' and ' : ', '}
                    <Text
                      accessibilityRole="button"
                      onPress={() => handleSelectWatchedPrinting(label)}
                      style={[styles.watchingPrintingLink, { color: theme.colors.gray900 }]}
                      testID={`detail-watching-printing-${label}`}
                    >
                      {label}
                    </Text>
                  </Text>
                ))}
              </Text>
            ) : null}
          </View>
          {/* Right edge: "✦ Grade" level with the name, "Qty: N ▾" at the bottom (Figma 6322:8769). */}
          <View style={styles.identityActions}>
            {showWorthGrading ? (
              <View style={styles.identityGradeSlot}>
                <WorthGradingButton onPress={() => setGradingSheetOpen(true)} testID="detail-worth-grading" />
              </View>
            ) : null}
            {inventoryEntries.length > 0 && !isSealed ? (
              <InventoryQtyPill
                entries={inventoryEntries}
                expanded={inventoryExpanded}
                onPress={() => setInventoryToggle(!inventoryExpanded)}
                testID="detail-inventory-header"
              />
            ) : null}
          </View>
        </View>
        {inventoryExpanded && inventoryEntries.length > 0 && !isSealed ? (
          // Drops out of the Qty pill rather than popping in, so the tap reads
          // as the pill expanding (design review 2026-11-16).
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(INVENTORY_EXPAND_MS)}
            exiting={reduceMotion ? undefined : FadeOutUp.duration(INVENTORY_EXPAND_MS)}
          >
            <InventoryDropdown
              entries={inventoryEntries}
              language={selectedLanguageChip}
              onPressEntry={handlePressInventoryEntry}
              onPressEntryMenu={handlePressInventoryEntryMenu}
              testID="detail-inventory"
            />
          </Animated.View>
        ) : null}
        </View>

        {/* The server withheld this card's current price (stale / untrusted):
            the chart keeps its history, the caption says there is no price now. */}
        {detail?.priceStatus && isRawLane ? (
          <Text
            style={[
              theme.typography.caption,
              styles.priceUnavailableCaption,
              { color: theme.colors.gray600 },
            ]}
            testID="detail-price-unavailable"
          >
            {PRICE_UNAVAILABLE_CAPTION}
          </Text>
        ) : null}

        {/* Loaded, raw lane, and nothing priced at all (e.g. a pre-release
            TCGplayer listing): say so instead of leaving a blank page. */}
        {showNoPriceData ? (
          <View style={[styles.chartCard, styles.noPriceDataCard]} testID="detail-no-price-data">
            <Text style={[theme.typography.body, { color: theme.colors.gray600 }]}>
              {noPriceDataCaption(detail?.releaseDate)}
            </Text>
          </View>
        ) : null}

        {/* Sealed: no chart yet. Graded on a TCGplayer-only card has no data. */}
        {isSealed || (isTcgplayerOnly && !isRawLane) ? null : (
          <CardPriceChartSection
            cardId={activeCardId}
            enabled={detail?.cardId === activeCardId}
            mode={displayedPriceTrends?.mode ?? (isRawLane ? 'raw' : 'graded')}
            preferredCondition={selectedCondition}
            preferredGrade={selectedGrade}
            repository={spotlightRepository}
            rows={displayedPriceTrends?.rows ?? []}
            rowsLoading={priceTrendsLoading}
            salesByRowKey={recentSalesByRowKey}
            gutter={CHART_CARD_GUTTER}
            // Raw lane: the logo by the delta opens TCGplayer for the charted
            // condition (the row-press deep link). The graded lane's chart is
            // eBay comps with no exact link, so it gets no logo.
            onOpenMarketplace={displayedPriceTrends?.mode === 'raw' ? handleTrendRowPress : undefined}
            graders={availableGraders}
            onSelectGrader={handleSelectGrader}
            selectedGrader={selectedGrader}
            salesEnabled={gameHasListingsData(cardGame)}
            style={styles.chartCard}
            testID="detail-price-chart"
            variantLabel={selectedVariantLabel}
            watchTargetUsd={selectedWatchTargetUsd}
            deferRender={!transitionSettled}
          />
        )}

        {showWorthGrading ? (
          <GradingAnalysisSheet
            cardId={activeCardId}
            cardName={displayName}
            cardNumber={displayNumber(displayCardNumber) ?? ''}
            game={cardGame}
            onClose={() => setGradingSheetOpen(false)}
            rawPriceUsd={gradingRawPriceUsd}
            setName={displaySetName}
            testID="detail-grading-sheet"
            variant={selectedVariantLabel}
            visible={gradingSheetOpen}
          />
        ) : null}

        <TargetPriceSheet
          entry={targetSheetEntry}
          mode="afterWatch"
          onClose={() => setTargetSheetEntry(null)}
          onSubmit={handleSubmitTarget}
        />

        {/* Product options + Price Trend share one white section (Figma 6322:8848). */}
        <View
          onLayout={(event) => {
            editSectionOffsetRef.current = event.nativeEvent.layout.y;
          }}
          style={[
            styles.section,
            styles.optionsSection,
            displayedPriceTrends && displayedPriceTrends.rows.length > 0 ? styles.optionsSectionFlushBottom : null,
          ]}
        >
          {isSealed ? null : (
            <View
              onLayout={(event) => {
                const { y, height } = event.nativeEvent.layout;
                editSectionRectRef.current = { y, height };
              }}
              style={styles.optionsGroup}
            >
              <CardConfigurator
                graders={availableGraders}
                languages={languageToggleOptions}
                onSelectGrader={handleSelectGrader}
                onSelectLanguage={handleSwitchLanguage}
                onSelectVariant={handleSelectVariant}
                selectedGrader={selectedGrader}
                selectedLanguage={selectedLanguageChip}
                selectedVariant={selectedVariant}
                testID="detail-configurator"
                variants={variantOptions}
                variantsLoading={detail == null && errorMessage == null}
              />

              {isOwnedEdit ? (
                <OwnedEntryEditFields
                  costBasisText={editCostBasisText}
                  gainLabel={editGainLabel}
                  gainPerUnit={editGainPerUnit}
                  gradeLabel={editGradeLabel}
                  gradeTitle={editGradeTitle}
                  onChangeCostBasisText={handleChangeEditCostBasisText}
                  onCostBasisBlur={handleCostBasisBlur}
                  onCostBasisFocus={handleCostBasisFocus}
                  onDecrement={() => setEditQuantity((current) => Math.max(1, current - 1))}
                  onIncrement={() => setEditQuantity((current) => current + 1)}
                  onOpenGradePicker={() => setEditGradePickerOpen(true)}
                  quantity={editQuantity}
                  testID="detail-owned-edit"
                  updatedLabel={editUpdatedLabel}
                />
              ) : null}
            </View>
          )}

          {/* Sealed product owned: quantity + cost basis only (no condition,
              printing or grade to edit). */}
          {isSealed && isOwnedEdit ? (
            <View
              onLayout={(event) => {
                const { y, height } = event.nativeEvent.layout;
                editSectionRectRef.current = { y, height };
              }}
              style={styles.optionsGroup}
            >
              <OwnedEntryEditFields
                costBasisText={editCostBasisText}
                gainLabel={editGainLabel}
                gainPerUnit={editGainPerUnit}
                gradeLabel={null}
                gradeTitle=""
                onChangeCostBasisText={handleChangeEditCostBasisText}
                onCostBasisBlur={handleCostBasisBlur}
                onCostBasisFocus={handleCostBasisFocus}
                onDecrement={() => setEditQuantity((current) => Math.max(1, current - 1))}
                onIncrement={() => setEditQuantity((current) => current + 1)}
                onOpenGradePicker={() => undefined}
                quantity={editQuantity}
                showGrade={false}
                testID="detail-owned-edit"
                updatedLabel={editUpdatedLabel}
              />
            </View>
          ) : null}

          {displayedPriceTrends && displayedPriceTrends.rows.length > 0 && transitionSettled ? (
            <View style={styles.trendBlock}>
              <CardPriceTrendList
                expandedContent={expandedTrendContent}
                expandedRowKey={displayedPriceTrends.mode === 'graded' ? expandedTrendRowKey : null}
                list={displayedPriceTrends}
                // Raw lane only: the TCGplayer logo opens the EXACT product page
                // (accurate). The graded lane's eBay logo opened a broad eBay
                // SEARCH (inaccurate), so its logo is now a static image — no link.
                onProviderPress={displayedPriceTrends.mode === 'graded' ? undefined : handleProviderPress}
                onRowPress={handleTrendRowPress}
                testID="detail-price-trends"
              />
            </View>
          ) : priceTrendsLoading || (displayedPriceTrends && displayedPriceTrends.rows.length > 0) ? (
            <View style={styles.trendBlock}>
              <CardPriceTrendSkeleton testID="detail-price-trends-skeleton" />
            </View>
          ) : null}
        </View>

        {detail?.cardText && transitionSettled ? (
          <CardProductDetails
            cardText={detail.cardText}
            style={styles.section}
            testID="detail-product-details"
          />
        ) : null}

        {/* "Similar cards" closes the page under Product Details (Figma
            6322:9011); fetches only after the main detail lands. */}
        {isSealed ? null : (
          <CardSimilarSection
            cardId={activeCardId}
            enabled={detail != null && transitionSettled}
            onPressCard={handlePressSimilarCard}
            repository={spotlightRepository}
            style={styles.section}
            testID="detail-similar"
          />
        )}

        <AddToCollectionsSheet
          cardImageUrl={heroImageUrl}
          collections={addToCollections}
          containedCollectionIDs={addToContainedIDs}
          loading={addToCollectionsLoading}
          onAddToCollection={handleAddToCollection}
          onClose={handleCloseAddTo}
          onCreateCollection={handleCreateCollectionAndAdd}
          onPressContained={handlePressContained}
          onToastDismiss={() => setAddToToast(null)}
          pendingCollectionIDs={addToPendingIDs}
          subtitle={[displayName.toUpperCase(), displayNumber(displayCardNumber)].filter(Boolean).join(' · ')}
          testID="detail-add-to-sheet"
          toast={addToToast}
          visible={addToSheetOpen}
          watch={{
            watched: isFavorite,
            onToggle: () => handleToggleFavorite({ surface: 'add_to_sheet', promptTarget: false }),
          }}
        />

        <AddToCollectionSheet
          confirmDisabled={isAddPending || !addDetail}
          confirmLabel="CONFIRM"
          gradeLabel={addGradeLabel}
          gradeTitle={addGradeTitle}
          graders={addSheetGraders}
          languages={languageToggleOptions}
          onClose={() => setAddSheetOpen(false)}
          onConfirm={handleAddItem}
          onDecrement={() => setQuantity((current) => Math.max(1, current - 1))}
          quantityOnly={isSealed}
          onIncrement={() => setQuantity((current) => current + 1)}
          gradeOptions={addGradePickerOptions}
          gradeSelectedId={addGradePickerSelectedId}
          onSelectGrade={handleAddGradePick}
          gradePickerTestID="detail-grade-sheet"
          onSelectGrader={handleAddSelectGrader}
          onSelectLanguage={handleSheetSwitchLanguage}
          onSelectVariant={setAddVariant}
          quantity={quantity}
          selectedGrader={addGrader}
          selectedLanguage={addSelectedLanguageChip}
          selectedVariant={addVariant}
          testID="detail-add-sheet"
          title="Add to Collection"
          variants={addVariantOptions}
          variantsLoading={addDetail == null && errorMessage == null}
          visible={addSheetOpen}
        />

        <ConfirmDeleteSheet
          confirmPending={isDeletePending}
          onClose={() => {
            setConfirmDeleteOpen(false);
            setDeleteTargetEntry(null);
          }}
          onConfirm={handleConfirmDelete}
          quantity={(deleteTargetEntry ?? selectedEntry)?.quantity ?? 1}
          testID="detail-delete-sheet"
          visible={confirmDeleteOpen}
        />

        <InventoryEntryMenu
          anchor={entryActionsAnchor}
          onAdd={handleEntryActionAdd}
          onClose={() => setEntryActionsEntry(null)}
          onDelete={handleEntryActionDelete}
          testID="detail-entry-actions"
          visible={entryActionsEntry != null}
        />

        <GradeConditionSheet
          onClose={() => setEditGradePickerOpen(false)}
          onSelect={handleEditGradePick}
          options={editGradePickerOptions}
          selectedId={editGradePickerSelectedId}
          testID="detail-edit-grade-sheet"
          title={editGradeTitle}
          visible={editGradePickerOpen}
        />
      </Animated.ScrollView>

      {/* Sticky top bar — lifted out of the ScrollView so it overlays the content
          and auto-hides on scroll (slides up + fades). */}
      <Animated.View
        onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
        style={[
          styles.stickyHeader,
          { backgroundColor: colors.gray0, paddingTop: insets.top + 8 },
          stickyHeaderStyle,
        ]}
      >
        <View style={styles.headerRow}>
          {/* Equal-width side zones flank the title so it's anchored to the true
              header center (Figma 1874:13992), regardless of how many icons sit
              on the right (the extra Delete icon used to shove it left). They're
              sized to the widest control rather than flexed: a flex-basis-0 side
              collapses under a long title and the title slides over the bubbles. */}
          <View style={[styles.headerSide, { width: headerSideWidth }]} testID="detail-header-leading">
            {/*
              The SAME chrome as Home's top bar (Figma 4299:94902): a 44pt
              frosted glass bubble leading and one frosted capsule trailing.
              This bar used to draw its own 40pt "regular" glass pills, which
              read as a different app next to Home (user, 2026-09-10).
            */}
            <ChromeBackButton iosGlyphs="iconoir" accessibilityLabel="Go back" material="frost" onPress={onBack} testID="detail-back" />
          </View>
          <Text
            ellipsizeMode="tail"
            numberOfLines={1}
            style={[theme.typography.titleMedium, styles.headerTitle]}
            testID="detail-header-title"
          >
            {displayName}
          </Text>
          <View
            style={[styles.headerSide, styles.headerSideRight, { width: headerSideWidth }]}
            testID="detail-header-trailing"
          >
            {/* Delete and share share ONE capsule, as Home's edit/share do.
                Share alone is a lone 44pt circle like Back — a one-slot capsule
                measures 48x44 and read as an oblong. */}
            {selectedEntry ? (
              <GlassNavBubbleGroup
                items={[
                  {
                    accessibilityLabel: 'Delete from collection',
                    children: (
                      <Trash color={theme.colors.gray900} height={glassNavBubbleGlyphSize} strokeWidth={glassNavBubbleGlyphStrokeWidth} width={glassNavBubbleGlyphSize} />
                    ),
                    onPress: gate(() => setConfirmDeleteOpen(true)),
                    testID: 'detail-delete',
                  },
                  {
                    accessibilityLabel: 'Share this card',
                    children: (
                      <ShareIos color={theme.colors.gray900} height={glassNavBubbleGlyphSize} strokeWidth={glassNavBubbleGlyphStrokeWidth} width={glassNavBubbleGlyphSize} />
                    ),
                    onPress: gate(handleShare),
                    testID: 'detail-share',
                  },
                ]}
                material="frost"
                size="medium"
                testID="detail-header-actions"
              />
            ) : (
              <GlassNavBubble
                accessibilityLabel="Share this card"
                material="frost"
                onPress={gate(handleShare)}
                size="medium"
                testID="detail-share"
              >
                <ShareIos color={theme.colors.gray900} height={glassNavBubbleGlyphSize} strokeWidth={glassNavBubbleGlyphStrokeWidth} width={glassNavBubbleGlyphSize} />
              </GlassNavBubble>
            )}
          </View>
        </View>
      </Animated.View>

      {/* Sticky action bar — also auto-hides on scroll (slides down + fades).
          Owned cards edit in place (UPDATE + CANCEL); new cards add (SAVE +
          SHARE). */}
      <Animated.View
        onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
        pointerEvents="box-none"
        style={[
          styles.stickyFooter,
          { backgroundColor: colors.gray0, paddingBottom: Math.max(insets.bottom, spacing.xxs) },
          stickyFooterStyle,
        ]}
      >
        {isOwnedEdit ? (
          <View style={styles.actionBar}>
            <Button
              disabled={isSavingEdit || !detail}
              label="UPDATE"
              labelStyleVariant="label"
              onPress={gate(handleSaveEdit)}
              shape="rounded"
              size="xs"
              style={styles.actionButton}
              testID="detail-save-edit"
              variant="accent"
            />
            <Button
              disabled={isSavingEdit}
              label="CANCEL"
              labelStyleVariant="label"
              onPress={handleCancelEdit}
              shape="rounded"
              size="xs"
              style={styles.actionButton}
              testID="detail-cancel-edit"
              variant="outline"
            />
          </View>
        ) : (
          <View style={styles.actionBar}>
            <Button
              disabled={isAddPending || !detail}
              // SAVE when you don't own it, UPDATE when editing an owned line
              // (user request 2026-09-04; was ADD ITEM / SAVE).
              label="SAVE"
              labelStyleVariant="label"
              onPress={gate(handleOpenAddSheet)}
              shape="rounded"
              size="xs"
              style={styles.actionButton}
              testID="detail-add-item"
              variant="accent"
            />
            <Button
              label="SHARE"
              labelStyleVariant="label"
              onPress={gate(handleShare)}
              shape="rounded"
              size="xs"
              style={styles.actionButton}
              testID="detail-share-button"
              variant="outline"
            />
          </View>
        )}
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  actionBar: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  compsSectionHeader: {
    paddingBottom: 2,
    paddingTop: 4,
  },
  // Title on the left, small-font window/scope caption on the right baseline.
  compsSectionHeaderRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  // Extra top gap so "Lowest Listed" reads as a distinct section under the
  // Recent Sales panel rather than crowding its footer.
  compsSectionHeaderSecond: {
    paddingTop: 10,
  },
  actionButton: {
    flex: 1,
  },
  // Gray page with stacked white sections 4px apart (Figma 6322:8756).
  content: {
    gap: 4,
  },
  // Inset white chart card, 8 off the page edges and 8 from its neighbors.
  noPriceDataCard: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.lg,
  },
  priceUnavailableCaption: {
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
  },
  chartCard: {
    backgroundColor: colors.gray0,
    borderCurve: 'continuous',
    borderRadius: radii.md,
    marginHorizontal: 8,
    marginVertical: 4,
    // The section's root is width 100%; with side margins that overflows right.
    width: 'auto',
    paddingBottom: 16,
    paddingHorizontal: CHART_CARD_GUTTER,
    paddingTop: 20,
  },
  errorCopy: {
    marginTop: 8,
    textAlign: 'center',
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  headerSide: {
    alignItems: 'center',
    flexDirection: 'row',
    // Fixed equal-width flanks (width set inline) → the title lands on the true center.
    flexShrink: 0,
    gap: 8,
  },
  headerSideRight: {
    justifyContent: 'flex-end',
  },
  stickyHeader: {
    elevation: 10,
    left: 0,
    // 16 under the toolbar row (Figma 4211:83798 — 60pt frame around 44pt
    // controls), so the title/actions clear the content below by the spec gap.
    paddingBottom: 16,
    paddingHorizontal: 16,
    paddingTop: 12,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 10,
  },
  stickyFooter: {
    borderCurve: 'continuous',
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    bottom: 0,
    elevation: 10,
    left: 0,
    paddingBottom: 8,
    position: 'absolute',
    right: 0,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    zIndex: 10,
  },
  headerTitle: {
    flex: 1,
    marginHorizontal: 8,
    textAlign: 'center',
  },
  identityBlock: {
    gap: 4,
  },
  identityMeta: {
    color: colors.gray600,
  },
  identityActions: {
    alignItems: 'flex-end',
    gap: 12,
    justifyContent: 'space-between',
  },
  // The name's first line is 30pt tall; the pill centres on it.
  identityGradeSlot: {
    justifyContent: 'center',
    minHeight: 30,
  },
  identityRow: {
    alignItems: 'stretch',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
  },
  identityText: {
    flex: 1,
  },
  identitySection: {
    gap: 12,
  },
  loadingState: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  optionsSection: {
    gap: spacing.xxl,
  },
  optionsSectionFlushBottom: {
    paddingBottom: 0,
  },
  section: {
    backgroundColor: colors.gray0,
    padding: 16,
    width: '100%',
  },
  optionsGroup: {
    // Product Options read as one continuous list — chips + the owned-edit
    // controls sit 16px apart (Figma 1874:21488), tighter than the 24px section gap.
    gap: 16,
    width: '100%',
  },
  safeArea: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  watchingPrintingLink: {
    textDecorationLine: 'underline',
  },
  sinceAddedRow: {
    alignItems: 'center',
    columnGap: 5,
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  trendBlock: {
    gap: 10,
    width: '100%',
  },
});
