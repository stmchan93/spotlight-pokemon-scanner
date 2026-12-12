import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Dimensions,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Search as SearchIcon } from 'iconoir-react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import type {
  CatalogSearchResult,
  DeckConditionCode,
  RawPricingMatrixVariant,
} from '@spotlight/api-client';
import {
  Button,
  PillButton,
  SelectionCheckCircle,
  Text,
  colors,
  spacing,
  textStyles,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';

import { CachedImage, imageCachePolicy } from '@/components/cached-image';
import {
  candidateImageForPrinting,
  cardNumberWithVersion,
  versionLabelForPrinting,
} from '@/features/cards/printing-image';
import { useAppServices } from '@/providers/app-providers';

import {
  matchConfidenceColor,
  matchPercentFromScore,
} from './change-card-picker-helpers';
import {
  buildScanPriceSelection,
  conditionCodeToDeckCondition,
  type ScanPriceSheetSelection,
} from './scan-price-sheet';

type ChangeCardPickerProps = {
  visible: boolean;
  candidates: readonly CatalogSearchResult[];
  activeCandidateIndex: number;
  /** Local URI of the photo the user captured for this scan, shown beside the match. */
  capturedImageUri?: string | null;
  /**
   * Total candidates available for this scan on the backend (may exceed
   * `candidates.length` when more pages can still be fetched). Drives the header
   * "N SIMILAR" count and whether "load more" should fetch from the server.
   */
  totalCount?: number;
  /** True while a "load more candidates" page request is in flight. */
  isLoadingMore?: boolean;
  /** Fetch the next page of candidates from the backend and append them. */
  onLoadMoreCandidates?: () => void;
  /**
   * Scan lane of the capture being changed. Printings only exist on the raw
   * lane — a graded slab is priced by its cert, not by its printing — so the
   * variant chips are skipped (and the pricing-matrix call never made) on
   * 'slabs'.
   */
  mode?: 'raw' | 'slabs';
  /** Printing currently chosen for this capture, if any (drives chip selection). */
  selectedVariantKey?: string | null;
  /**
   * Label of that printing. With none chosen, a candidate whose photo matched
   * an art version (`matchedVariant`) is shown as that version; another
   * printing shows the card's own art.
   */
  selectedVariantLabel?: string | null;
  /** Condition currently chosen for this capture; a printing swap preserves it. */
  selectedConditionCode?: DeckConditionCode | null;
  /** A printing chip was tapped — re-prices the tray row on that printing. */
  onSelectVariant?: (selection: ScanPriceSheetSelection) => void;
  onClose: () => void;
  onSelectCandidate: (candidateIndex: number) => void;
  /** Tap the matched (hero) card image → open that card's detail page. */
  onOpenMatchedCard?: (candidate: CatalogSearchResult) => void;
  /**
   * Height of chrome drawn OVER the sheet's bottom edge (the tab pager's bar on
   * the Scan tab, which also owns the home-indicator inset). Defaults to the
   * bottom safe-area inset.
   */
  bottomInset?: number;
  testID?: string;
};

const INITIAL_VISIBLE_COUNT = 10;
const LOAD_MORE_STEP = 10;
const DISMISS_DISTANCE = 70;
const DISMISS_VELOCITY = 0.25;
const SCREEN_HEIGHT = Dimensions.get('window').height;
const HERO_IMAGE_HEIGHT = 200;

export function ChangeCardPicker({
  visible,
  candidates,
  activeCandidateIndex,
  capturedImageUri,
  totalCount,
  isLoadingMore = false,
  mode = 'raw',
  selectedVariantKey,
  selectedVariantLabel = null,
  selectedConditionCode,
  onLoadMoreCandidates,
  onClose,
  onSelectCandidate,
  onSelectVariant,
  onOpenMatchedCard,
  bottomInset,
  testID = 'change-card-picker',
}: ChangeCardPickerProps) {
  const insets = useSafeAreaInsets();
  const { spotlightRepository } = useAppServices();
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [pendingSelection, setPendingSelection] = useState<number | null>(null);
  const translateY = useRef(new Animated.Value(0)).current;

  // Reset the paged list only when the sheet OPENS. Picking a row changes
  // `activeCandidateIndex` while the sheet stays up, and that must not
  // collapse the list back to the first page after a "load more".
  useEffect(() => {
    if (visible) {
      setVisibleCount(INITIAL_VISIBLE_COUNT);
      translateY.setValue(0);
    }
  }, [translateY, visible]);

  useEffect(() => {
    if (visible) {
      setPendingSelection(activeCandidateIndex);
    }
  }, [activeCandidateIndex, visible]);

  const dismissWithAnimation = () => {
    Animated.timing(translateY, {
      toValue: SCREEN_HEIGHT,
      duration: 200,
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) {
        onClose();
      }
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      // Claim the touch only once it becomes a real downward drag — leaving
      // taps to pass through to the handle Pressable (tap-to-collapse).
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gesture) => {
        return Math.abs(gesture.dy) > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx);
      },
      onPanResponderMove: (_evt, gesture) => {
        if (gesture.dy > 0) {
          translateY.setValue(gesture.dy);
        }
      },
      onPanResponderRelease: (_evt, gesture) => {
        if (gesture.dy > DISMISS_DISTANCE || gesture.vy > DISMISS_VELOCITY) {
          translateY.setValue(Math.max(gesture.dy, 0));
          dismissWithAnimation();
        } else {
          Animated.timing(translateY, {
            toValue: 0,
            duration: 160,
            useNativeDriver: false,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.timing(translateY, {
          toValue: 0,
          duration: 160,
          useNativeDriver: false,
        }).start();
      },
    }),
  ).current;

  const selectedIndex = pendingSelection ?? activeCandidateIndex;
  const heroCandidate = candidates[selectedIndex] ?? candidates[0] ?? null;
  const heroMatchPct = matchPercentFromScore(heroCandidate?.matchScore);
  const heroImageUrl = candidateImageForPrinting(heroCandidate, selectedVariantLabel);
  // The matched image is tappable only when we can actually open a card detail.
  const canOpenMatch = Boolean(onOpenMatchedCard && heroCandidate?.cardId);

  const visibleCandidates = useMemo(() => {
    return candidates.slice(0, Math.min(visibleCount, candidates.length));
  }, [candidates, visibleCount]);

  const resolvedTotal = totalCount ?? candidates.length;
  // More rows are already loaded locally than we're currently showing.
  const hasMoreLocal = visibleCount < candidates.length;
  // The backend still has candidates we haven't fetched into `candidates` yet.
  const hasMoreRemote = candidates.length < resolvedTotal;
  const canLoadMore = hasMoreLocal || hasMoreRemote;

  // When a remote page lands, `candidates` grows; reveal the freshly appended
  // rows so the user sees the result of their "load more" tap.
  const prevCandidateCountRef = useRef(candidates.length);
  useEffect(() => {
    if (candidates.length > prevCandidateCountRef.current) {
      setVisibleCount((current) => Math.min(current + LOAD_MORE_STEP, candidates.length));
    }
    prevCandidateCountRef.current = candidates.length;
  }, [candidates.length]);

  const handleSelect = (index: number) => {
    // Re-tapping the selected row is a no-op: it would re-send
    // scan_match_corrected for a pick that didn't change.
    if (index === selectedIndex) {
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    setPendingSelection(index);
    onSelectCandidate(index);
  };

  // Printings for the currently-selected candidate, cached per card id so
  // toggling between two rows doesn't refetch. Raw lane only — see `mode`.
  const selectedCardId = mode === 'raw' ? heroCandidate?.cardId ?? null : null;
  const [variantsByCardId, setVariantsByCardId] = useState<
    Record<string, RawPricingMatrixVariant[]>
  >({});

  useEffect(() => {
    if (!visible || !selectedCardId || variantsByCardId[selectedCardId]) {
      return undefined;
    }
    let isActive = true;
    void spotlightRepository
      .getRawPricingMatrix(selectedCardId)
      .then((matrix) => {
        if (isActive) {
          setVariantsByCardId((current) => ({ ...current, [selectedCardId]: matrix.variants }));
        }
      })
      .catch(() => {
        // No pricing matrix just means no printing chips; cache the empty
        // answer so a card without one isn't re-requested on every re-render.
        if (isActive) {
          setVariantsByCardId((current) => ({ ...current, [selectedCardId]: [] }));
        }
      });
    return () => {
      isActive = false;
    };
  }, [selectedCardId, spotlightRepository, variantsByCardId, visible]);

  const selectedVariants = selectedCardId ? variantsByCardId[selectedCardId] ?? [] : [];
  // With nothing explicitly chosen the first printing is what the tray price
  // already reflects, so it reads as the selected chip.
  const activeVariantKey = selectedVariantKey ?? selectedVariants[0]?.variantKey ?? null;

  const handleSelectVariant = (variant: RawPricingMatrixVariant) => {
    // Keep the condition the user already picked when it exists on the new
    // printing; otherwise fall back to NM, then to whatever the printing has.
    const condition = variant.conditions.find(
      (entry) => conditionCodeToDeckCondition[entry.code] === selectedConditionCode,
    )
      ?? variant.conditions.find((entry) => entry.code === 'NM')
      ?? variant.conditions[0];
    if (!condition) {
      return;
    }
    onSelectVariant?.(buildScanPriceSelection(variant, condition.code, condition.market ?? null));
  };

  const handleLoadMore = () => {
    if (isLoadingMore) {
      return;
    }
    if (hasMoreLocal) {
      setVisibleCount((current) => Math.min(current + LOAD_MORE_STEP, candidates.length));
      return;
    }
    if (hasMoreRemote) {
      onLoadMoreCandidates?.();
    }
  };

  // Rendered as an in-tree overlay (not a Modal): an RN Modal presents in a
  // separate iOS window, so a BlurView inside it has nothing behind it to
  // blur and renders as a flat black panel. Sitting in the scanner's own view
  // tree lets the BlurView frost the live camera behind it (Figma 726:4379).
  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  if (!visible) {
    return null;
  }

  return (
    <View style={styles.root} testID={testID}>
      {/* Per Figma 726:4379 — the change-card layer is a transparent dark
          wash (rgba(0,0,0,0.3)) over an 8px blur of the live camera behind
          it, not an opaque scrim. expo-blur uses an intensity scale rather
          than px; 24 is the scanner's established ~8px-equivalent value and
          pairs with the same 0.3 overlay used by the tray backdrop. */}
      <BlurView
        // Android no-ops BlurView without this method (flat overlay vs iOS frost).
        experimentalBlurMethod="dimezisBlurView"
        intensity={24}
        pointerEvents="none"
        style={styles.backdropBlur}
        tint="dark"
      />
        <Pressable
          accessibilityLabel="Close change card picker"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.backdrop}
          testID={`${testID}-backdrop`}
        />

        <SafeAreaView edges={['top']} style={styles.topBarSafe}>
          <View style={styles.topBar}>
            <ChromeBackButton
              accessibilityLabel="Close"
              onPress={onClose}
              surface="onDark"
              testID={`${testID}-back`}
            />
            <View style={styles.iconCircle}>
              <SearchIcon color={colors.gray0} height={20} width={20} />
            </View>
          </View>
        </SafeAreaView>

        <Animated.View
          pointerEvents="box-none"
          style={[styles.sheetWrap, { transform: [{ translateY }] }]}
        >
          <View style={styles.sheet}>
            <View
              {...panResponder.panHandlers}
              style={styles.dragRegion}
              testID={`${testID}-drag-region`}
            >
              <Pressable
                accessibilityLabel="Collapse"
                accessibilityRole="button"
                hitSlop={12}
                onPress={dismissWithAnimation}
                style={styles.handle}
              />
              <View style={styles.infoHeader}>
                <View style={styles.infoPill}>
                  <Text style={styles.infoPillTitle}>CHANGE</Text>
                </View>
                <View style={styles.infoPill}>
                  <Text style={styles.infoPillCount}>{`${resolvedTotal} SIMILAR`}</Text>
                </View>
              </View>
            </View>

            <View style={styles.heroBox}>
              <View style={styles.heroRow}>
                {capturedImageUri ? (
                  <View style={styles.heroColumn}>
                    <Image
                      source={{ uri: capturedImageUri }}
                      style={styles.heroImage}
                      resizeMode="cover"
                      testID={`${testID}-capture`}
                    />
                    <Text style={styles.heroCaption}>YOUR PHOTO</Text>
                  </View>
                ) : null}

                <View style={styles.heroColumn}>
                  <Pressable
                    accessibilityLabel={canOpenMatch ? 'Open card details' : undefined}
                    accessibilityRole={canOpenMatch ? 'button' : undefined}
                    disabled={!canOpenMatch}
                    onPress={canOpenMatch && heroCandidate
                      ? () => onOpenMatchedCard?.(heroCandidate)
                      : undefined}
                    style={({ pressed }) => [
                      styles.matchImageFrame,
                      pressed && canOpenMatch ? styles.matchImagePressed : null,
                    ]}
                    testID={`${testID}-hero-open`}
                  >
                    {heroImageUrl ? (
                      <CachedImage
                        cachePolicy={imageCachePolicy.thumbnail}
                        contentFit="contain"
                        style={styles.matchImage}
                        testID={`${testID}-hero`}
                        uri={heroImageUrl}
                      />
                    ) : (
                      <View style={[styles.matchImage, styles.heroPlaceholder]} />
                    )}
                  </Pressable>
                  {heroMatchPct != null ? (
                    <Text
                      style={[styles.heroCaption, { color: matchConfidenceColor(heroMatchPct) }]}
                    >
                      {`${heroMatchPct}% MATCH`}
                    </Text>
                  ) : null}
                </View>
              </View>
            </View>

            <ScrollView
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
              testID={`${testID}-list`}
            >
              {visibleCandidates.map((candidate, index) => {
                const isSelected = index === selectedIndex;
                // The capture's printing belongs to the selected row; every
                // other row is shown as it matched (its art version, if any).
                const rowPrintingLabel = isSelected ? selectedVariantLabel : null;
                const versionLabel = versionLabelForPrinting(candidate, rowPrintingLabel);
                const thumbUrl = candidateImageForPrinting(candidate, rowPrintingLabel, { preferSmall: true });
                const meta = [cardNumberWithVersion(candidate.cardNumber, versionLabel), candidate.setName]
                  .filter(Boolean)
                  .join(' · ');
                // Printings hang off the SELECTED row only: an always-on rail on
                // every candidate would bury the card names it exists to compare.
                const showVariants = isSelected && selectedVariants.length > 0;
                return (
                  <View
                    key={candidate.id ?? candidate.cardId ?? index}
                    style={[
                      styles.cardRow,
                      isSelected ? styles.cardRowSelected : styles.cardRowUnselected,
                    ]}
                    testID={isSelected ? `${testID}-row-${index}-selected` : undefined}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => handleSelect(index)}
                      style={({ pressed }) => [
                        styles.cardRowMain,
                        pressed ? styles.cardRowPressed : null,
                      ]}
                      testID={`${testID}-row-${index}`}
                    >
                      {thumbUrl ? (
                        <CachedImage
                          cachePolicy={imageCachePolicy.thumbnail}
                          contentFit="cover"
                          style={styles.thumb}
                          testID={`${testID}-row-${index}-thumb`}
                          uri={thumbUrl}
                        />
                      ) : (
                        <View style={[styles.thumb, styles.thumbPlaceholder]} />
                      )}
                      <View style={styles.rowText}>
                        <Text numberOfLines={1} style={styles.rowTitle}>
                          {candidate.name}
                        </Text>
                        {meta ? (
                          <Text numberOfLines={1} style={styles.rowMeta} testID={`${testID}-row-${index}-meta`}>
                            {meta}
                          </Text>
                        ) : null}
                      </View>
                      {isSelected ? (
                        <SelectionCheckCircle selected testID={`${testID}-row-${index}-check`} />
                      ) : null}
                    </Pressable>

                    {showVariants ? (
                      <ScrollView
                        contentContainerStyle={styles.variantRow}
                        horizontal
                        keyboardShouldPersistTaps="handled"
                        showsHorizontalScrollIndicator={false}
                        style={styles.variantScroll}
                        testID={`${testID}-variants-${index}`}
                      >
                        {selectedVariants.map((variant) => (
                          <PillButton
                            key={variant.variantKey}
                            label={variant.variant}
                            onPress={() => handleSelectVariant(variant)}
                            selected={variant.variantKey === activeVariantKey}
                            testID={`${testID}-variant-${variant.variantKey}`}
                            tone="option"
                          />
                        ))}
                      </ScrollView>
                    ) : null}
                  </View>
                );
              })}

              {canLoadMore ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: isLoadingMore, busy: isLoadingMore }}
                  disabled={isLoadingMore}
                  hitSlop={6}
                  onPress={handleLoadMore}
                  style={({ pressed }) => [
                    styles.loadMoreButton,
                    pressed && !isLoadingMore ? styles.loadMorePressed : null,
                    isLoadingMore ? styles.loadMoreLoading : null,
                  ]}
                  testID={`${testID}-load-more`}
                >
                  {isLoadingMore ? (
                    <ActivityIndicator
                      color={colors.purple300}
                      size="small"
                      testID={`${testID}-load-more-spinner`}
                    />
                  ) : (
                    <Text style={styles.loadMoreLabel}>LOAD MORE</Text>
                  )}
                </Pressable>
              ) : null}
            </ScrollView>

            {/* Pinned commit: Android users don't discover swipe-down or
                tap-outside, so the sheet needs an explicit way to finish. */}
            <View
              style={[
                styles.footer,
                { paddingBottom: spacing.xs + Math.max(bottomInset ?? insets.bottom, 0) },
              ]}
            >
              <Button
                label="Use this card"
                labelStyleVariant="control"
                onPress={dismissWithAnimation}
                size="lg"
                testID={`${testID}-use-card`}
                // The app's Ekalight purple (purple500), like ADD and the check above.
                variant="accent"
              />
            </View>
          </View>
        </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    elevation: 24,
    zIndex: 100,
  },
  backdropBlur: {
    ...StyleSheet.absoluteFillObject,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
  },
  topBarSafe: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  iconCircle: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    borderCurve: 'continuous',
    borderRadius: 999,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  sheetWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '85%',
  },
  sheet: {
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    flex: 1,
    overflow: 'hidden',
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  dragRegion: {
    paddingBottom: 8,
    paddingTop: 4,
  },
  handle: {
    alignSelf: 'center',
    backgroundColor: colors.gray100,
    borderCurve: 'continuous',
    borderRadius: 2,
    height: 4,
    width: 40,
  },
  infoHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  infoPill: {
    backgroundColor: colors.gray900,
    borderCurve: 'continuous',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  // Figma 5753:18117 sets the two header pills differently: "CHANGE" is the
  // Overline role, "12 SIMILAR" raw SemiBold 13; both white.
  infoPillTitle: {
    ...textStyles.overline,
    color: colors.gray0,
  },
  infoPillCount: {
    ...textStyles.labelStrong,
    color: colors.gray0,
  },
  heroBox: {
    backgroundColor: 'rgba(243, 235, 255, 0.15)',
    borderColor: colors.purple300,
    borderCurve: 'continuous',
    borderRadius: 8,
    borderWidth: 1.5,
    marginTop: 16,
    padding: 16,
  },
  heroRow: {
    flexDirection: 'row',
    gap: 16,
  },
  heroColumn: {
    flex: 1,
    gap: 8,
  },
  // Figma Overline (Regular 12) — "YOUR PHOTO" / "71% MATCH".
  heroCaption: {
    ...textStyles.overline,
    color: colors.gray0,
    textAlign: 'center',
  },
  heroImage: {
    borderCurve: 'continuous',
    borderRadius: 8,
    height: HERO_IMAGE_HEIGHT,
    width: '100%',
  },
  // Match Image Container (Figma 1177:758): translucent dark frame around the
  // matched product image. Fixed to HERO_IMAGE_HEIGHT so it stays aligned with
  // the "Your Photo" column.
  matchImageFrame: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.15)',
    borderCurve: 'continuous',
    borderRadius: 8,
    height: HERO_IMAGE_HEIGHT,
    justifyContent: 'center',
    padding: 12,
  },
  matchImagePressed: {
    opacity: 0.85,
  },
  matchImage: {
    flex: 1,
    width: '100%',
  },
  heroPlaceholder: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  listContent: {
    flexGrow: 1,
    gap: 12,
    paddingBottom: spacing.sm,
    // 16px between the Your Photo / match hero and the first candidate row
    // (Figma 1054:3285 card-info spacing).
    paddingTop: 16,
  },
  cardRow: {
    borderCurve: 'continuous',
    borderRadius: 8,
    padding: 12,
  },
  // Thumb + copy. Sits above the printing rail, which is why the row itself is
  // a column now (Figma 5085:10858 puts the Option List under the card info).
  cardRowMain: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  // Tinted fill + check (not just an outline) so a tap visibly lands.
  cardRowSelected: {
    backgroundColor: colors.scannerGlow,
    borderColor: colors.purple300,
    borderWidth: 1.5,
  },
  cardRowUnselected: {
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: 1,
  },
  cardRowPressed: {
    opacity: 0.88,
  },
  thumb: {
    borderCurve: 'continuous',
    borderRadius: 3,
    height: 80,
    width: 58,
  },
  thumbPlaceholder: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  rowText: {
    flex: 1,
    gap: 4,
  },
  // Figma Title-small / Label, matching the scan-tray row.
  rowTitle: {
    ...textStyles.titleSmall,
    color: colors.gray0,
  },
  rowMeta: {
    ...textStyles.label,
    color: colors.gray400,
  },
  // Figma 5085:10858 — the Option List starts 8px under the card thumb and
  // scrolls horizontally; four printings already overflow a 361pt row.
  variantScroll: {
    marginTop: 8,
  },
  variantRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  footer: {
    borderTopColor: colors.scannerOutline,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.xs,
  },
  loadMoreButton: {
    alignSelf: 'center',
    borderColor: colors.purple300,
    borderCurve: 'continuous',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 5,
  },
  loadMorePressed: {
    opacity: 0.7,
  },
  loadMoreLoading: {
    opacity: 0.6,
  },
  loadMoreLabel: {
    ...textStyles.label,
    color: colors.purple300,
  },
});
