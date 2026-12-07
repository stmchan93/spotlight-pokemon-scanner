import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Easing,
  Keyboard,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  type TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircleSolid, PlusCircle } from 'iconoir-react-native';

import type { Collection } from '@spotlight/api-client';
import { Switch, Text, Toast, colors, radii, spacing, textStyles } from '@spotlight/design-system';

import { CachedImage } from '@/components/cached-image';
import {
  CollectionNameForm,
  isCreatableCollectionName,
} from '@/features/portfolio/components/collection-name-form';
import { HIDDEN_VALUE_MASK, formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

const SCREEN_HEIGHT = Dimensions.get('window').height;
const CLOSE_ANIMATION_MS = 220;
const DISMISS_DRAG_DISTANCE = 80;
const DISMISS_DRAG_VELOCITY = 0.5;
// Figma 7108:40105 — 35×48 cover at radius 2, 20pt trailing glyph.
const THUMB_WIDTH = 35;
const THUMB_HEIGHT = 48;
const THUMB_RADIUS = 2;
const ICON_SIZE = 20;
// Figma 7108:40233: the header title/subtitle column.
const HEADER_TITLE_WIDTH = 132;
// Grabber: 36×4 like the Collection picker (the 60×4 glass grabber is iOS 26 follow-up).
const HANDLE_WIDTH = 36;
const HANDLE_HEIGHT = 4;

type Step = 'list' | 'create';

export type AddToCollectionsToast = {
  message: string;
  /** Tapping the toast undoes the add. */
  onUndo?: () => void;
};

type AddToCollectionsSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Fires once the modal is actually gone (safe to present another). */
  onDismissed?: () => void;
  /** "GENGAR · 193/162" under the ADD TO / NEW title. */
  subtitle: string;
  cardImageUrl: string | null;
  collections: Collection[];
  loading?: boolean;
  /** Collections that already hold this card: drawn with ✓. */
  containedCollectionIDs: ReadonlySet<string>;
  /** Adds in flight: the ⊕ shows a spinner and ignores taps. */
  pendingCollectionIDs: ReadonlySet<string>;
  onAddToCollection: (collection: Collection) => void;
  /** Tapping ✓: no-op by design (removal lives in the Collection screen). */
  onPressContained?: (collection: Collection) => void;
  /** Creates the collection AND adds the card. Rejects to keep the form open. */
  onCreateCollection: (name: string) => Promise<void>;
  /** Omit to hide the WATCHLIST section (e.g. guests). */
  watch?: {
    watched: boolean;
    /** Taps while a write is in flight are ignored by the host. */
    onToggle: () => void;
  };
  toast: AddToCollectionsToast | null;
  onToastDismiss: () => void;
  testID?: string;
};

function collectionMeta(collection: Collection) {
  const count = `${collection.cardCount.toLocaleString('en-US')} ${collection.cardCount === 1 ? 'CARD' : 'CARDS'}`;
  // A hidden collection withholds its value, same mask as the picker.
  const value = collection.hidden ? HIDDEN_VALUE_MASK : formatCurrency(collection.totalValue);
  return `${count} · ${value}`;
}

/**
 * The card page's ADD TO sheet (Figma 7108:40233 / 7108:39826): one row per
 * collection — ⊕ adds this card instantly, ✓ marks the ones that hold it —
 * plus the WATCH THIS CARD switch. ADD NEW swaps to the naming step
 * (7096:32574); CREATE makes the collection and drops the card in (7096:34487).
 */
export function AddToCollectionsSheet({
  visible,
  onClose,
  onDismissed,
  subtitle,
  cardImageUrl,
  collections,
  loading = false,
  containedCollectionIDs,
  pendingCollectionIDs,
  onAddToCollection,
  onPressContained,
  onCreateCollection,
  watch,
  toast,
  onToastDismiss,
  testID = 'add-to-collections-sheet',
}: AddToCollectionsSheetProps) {
  const insets = useSafeAreaInsets();
  const [isRendered, setIsRendered] = useState(visible);
  const [step, setStep] = useState<Step>('list');
  const [draftName, setDraftName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const inputRef = useRef<TextInput | null>(null);

  // Fire `onDismissed` once per close: iOS Modal.onDismiss or the close timer.
  const dismissNotifiedRef = useRef(true);
  const onDismissedRef = useRef(onDismissed);
  onDismissedRef.current = onDismissed;
  const notifyDismissed = useCallback(() => {
    if (dismissNotifiedRef.current) {
      return;
    }
    dismissNotifiedRef.current = true;
    onDismissedRef.current?.();
  }, []);

  const requestClose = useCallback(() => {
    Keyboard.dismiss();
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (visible) {
      setStep('list');
      setDraftName('');
      setCreateError(null);
      setCreating(false);
      dismissNotifiedRef.current = false;
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || step !== 'create') {
      return;
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(timer);
  }, [step, visible]);

  useEffect(() => {
    if (visible) {
      setIsRendered(true);
      translateY.setValue(SCREEN_HEIGHT);
      const animation = Animated.parallel([
        Animated.spring(translateY, { toValue: 0, damping: 30, mass: 1, stiffness: 210, useNativeDriver: false }),
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
      ]);
      animation.start();
      return () => animation.stop();
    }
    const animation = Animated.parallel([
      Animated.timing(translateY, {
        toValue: SCREEN_HEIGHT,
        duration: CLOSE_ANIMATION_MS,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false,
      }),
    ]);
    animation.start();
    // Timer, not the completion callback: non-iOS Modals drop children on hide.
    const closeTimer = setTimeout(() => {
      setIsRendered(false);
      notifyDismissed();
    }, CLOSE_ANIMATION_MS);
    return () => {
      animation.stop();
      clearTimeout(closeTimer);
    };
  }, [backdropOpacity, notifyDismissed, translateY, visible]);

  const dragResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          gesture.dy > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => Keyboard.dismiss(),
        onPanResponderMove: (_event, gesture) => {
          translateY.setValue(Math.max(0, gesture.dy));
        },
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dy > DISMISS_DRAG_DISTANCE || gesture.vy > DISMISS_DRAG_VELOCITY) {
            requestClose();
            return;
          }
          Animated.spring(translateY, {
            toValue: 0,
            damping: 34,
            mass: 1,
            stiffness: 320,
            useNativeDriver: false,
          }).start();
        },
      }),
    [requestClose, translateY],
  );

  const canCreate = isCreatableCollectionName(draftName) && !creating;

  const handleCreate = useCallback(() => {
    if (!canCreate) {
      return;
    }
    setCreating(true);
    setCreateError(null);
    void (async () => {
      try {
        await onCreateCollection(draftName.trim());
        // Back to the list: the new collection lands on top, already checked.
        setDraftName('');
        setStep('list');
        Keyboard.dismiss();
      } catch {
        // Keep the typed name so the author can retry.
        setCreateError('Could not create that collection. Try again.');
      } finally {
        setCreating(false);
      }
    })();
  }, [canCreate, draftName, onCreateCollection]);

  const handleCancelCreate = useCallback(() => {
    setStep('list');
    setDraftName('');
    setCreateError(null);
    Keyboard.dismiss();
  }, []);

  if (!isRendered) {
    return null;
  }

  const isList = step === 'list';

  const renderThumb = (uri: string | null | undefined, rowTestID: string) => (
    <View style={styles.thumb} testID={`${rowTestID}-thumb`}>
      {uri ? <CachedImage contentFit="cover" style={styles.thumbImage} uri={uri} /> : null}
    </View>
  );

  return (
    <Modal
      animationType="none"
      onDismiss={notifyDismissed}
      onRequestClose={requestClose}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            onPress={requestClose}
            style={StyleSheet.absoluteFill}
            testID={`${testID}-backdrop`}
          />
        </Animated.View>

        {/* The page's own toasts sit under this modal, so the add toast lives here. */}
        <View pointerEvents="box-none" style={styles.toastSlot}>
          <Toast
            actionAccessibilityLabel={toast?.onUndo ? 'Undo' : undefined}
            durationMs={4000}
            message={toast?.message ?? ''}
            onDismiss={onToastDismiss}
            onPress={toast?.onUndo}
            testID={`${testID}-toast`}
            visible={toast != null}
          />
        </View>

        <Animated.View
          style={[
            styles.sheet,
            {
              paddingBottom: keyboardHeight > 0 ? keyboardHeight + spacing.xs : Math.max(insets.bottom, spacing.sm),
              transform: [{ translateY }],
            },
          ]}
          testID={testID}
        >
          <View {...dragResponder.panHandlers}>
            <View style={styles.handle} />
            {/* Figma 7108:40144 — side actions at the gutter, title centred on the sheet. */}
            <View style={styles.headerRow}>
              <Pressable
                accessibilityLabel={isList ? 'Add a new collection' : 'Cancel new collection'}
                accessibilityRole="button"
                hitSlop={12}
                onPress={isList ? () => setStep('create') : handleCancelCreate}
                testID={isList ? `${testID}-add-new` : `${testID}-cancel`}
              >
                <Text style={styles.action}>{isList ? 'ADD NEW' : 'CANCEL'}</Text>
              </Pressable>

              <View pointerEvents="none" style={styles.headerTitleSlot}>
                {/* Figma 7108:40233: a 132-wide centred column, so a long name truncates before ADD NEW / DONE. */}
                <View style={styles.headerTitleColumn}>
                  <Text numberOfLines={1} style={styles.title}>{isList ? 'ADD TO' : 'NEW'}</Text>
                  <Text numberOfLines={1} style={styles.subtitle} testID={`${testID}-subtitle`}>
                    {subtitle}
                  </Text>
                </View>
              </View>

              {isList ? (
                <Pressable
                  accessibilityLabel="Done"
                  accessibilityRole="button"
                  hitSlop={12}
                  onPress={requestClose}
                  testID={`${testID}-done`}
                >
                  <Text style={styles.action}>DONE</Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityLabel="Create collection"
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !canCreate }}
                  disabled={!canCreate}
                  hitSlop={12}
                  onPress={handleCreate}
                  testID={`${testID}-create`}
                >
                  <Text style={[styles.action, canCreate ? null : styles.actionDisabled]}>CREATE</Text>
                </Pressable>
              )}
            </View>
          </View>

          {isList ? (
            <ScrollView keyboardShouldPersistTaps="handled" style={styles.list} testID={`${testID}-list`}>
              <Text style={styles.sectionLabel}>COLLECTIONS</Text>
              {loading && collections.length === 0 ? (
                <View style={styles.loading} testID={`${testID}-loading`}>
                  <ActivityIndicator color={colors.gray400} />
                </View>
              ) : (
                <View style={styles.rows}>
                  {collections.map((collection) => {
                    const rowTestID = `${testID}-row-${collection.id}`;
                    const contained = containedCollectionIDs.has(collection.id);
                    const pending = pendingCollectionIDs.has(collection.id);
                    const meta = collectionMeta(collection);
                    return (
                      <View key={collection.id} style={styles.row} testID={rowTestID}>
                        <View style={styles.rowLeading}>
                          {renderThumb(collection.coverImageUrl, rowTestID)}
                          <View style={styles.rowCopy}>
                            <Text numberOfLines={1} style={styles.rowTitle}>
                              {collection.name}
                            </Text>
                            <Text numberOfLines={1} style={styles.rowMeta} testID={`${rowTestID}-meta`}>
                              {meta}
                            </Text>
                          </View>
                        </View>
                        {pending ? (
                          <ActivityIndicator color={colors.gray400} testID={`${rowTestID}-pending`} />
                        ) : contained ? (
                          <Pressable
                            accessibilityLabel={`${collection.name}, already added`}
                            accessibilityRole="button"
                            accessibilityState={{ checked: true }}
                            hitSlop={12}
                            onPress={() => onPressContained?.(collection)}
                            testID={`${rowTestID}-added`}
                          >
                            <CheckCircleSolid color={colors.gray900} height={ICON_SIZE} width={ICON_SIZE} />
                          </Pressable>
                        ) : (
                          <Pressable
                            accessibilityLabel={`Add to ${collection.name}`}
                            accessibilityRole="button"
                            hitSlop={12}
                            onPress={() => onAddToCollection(collection)}
                            testID={`${rowTestID}-add`}
                          >
                            <PlusCircle color={colors.gray900} height={ICON_SIZE} width={ICON_SIZE} />
                          </Pressable>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}

              {watch ? (
                <>
                  <View style={styles.rule} />
                  <Text style={styles.sectionLabel}>WATCHLIST</Text>
                  <View style={[styles.row, styles.watchRow]} testID={`${testID}-watch-row`}>
                    <View style={styles.rowLeading}>
                      {renderThumb(cardImageUrl, `${testID}-watch`)}
                      <View style={styles.rowCopy}>
                        <Text style={styles.rowTitle}>WATCH THIS CARD</Text>
                        <Text style={styles.watchCaption}>PRICE ALERTS WHEN IT MOVES</Text>
                      </View>
                    </View>
                    <Switch
                      accessibilityLabel="Watch this card"
                      onValueChange={watch.onToggle}
                      testID={`${testID}-watch-switch`}
                      value={watch.watched}
                    />
                  </View>
                </>
              ) : null}
            </ScrollView>
          ) : (
            // Figma 7096:32574: the field starts 24 below the header row.
            <View style={styles.createStep}>
              <CollectionNameForm
              error={createError}
              floatingLabel="Name"
              onChangeText={(value) => {
                setDraftName(value);
                setCreateError(null);
              }}
              onSubmit={handleCreate}
              ref={inputRef}
              testID={testID}
              value={draftName}
            />
            </View>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  action: {
    ...textStyles.labelStrong,
    color: colors.gray700,
  },
  actionDisabled: {
    opacity: 0.4,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.sheetScrim,
  },
  handle: {
    alignSelf: 'center',
    backgroundColor: colors.gray200,
    borderCurve: 'continuous',
    borderRadius: HANDLE_HEIGHT / 2,
    height: HANDLE_HEIGHT,
    width: HANDLE_WIDTH,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    // 38pt row (title + subtitle) on the 16pt gutter.
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    minHeight: 38,
    paddingHorizontal: spacing.sm,
  },
  createStep: {
    paddingTop: spacing.lg,
  },
  headerTitleColumn: {
    alignItems: 'center',
    gap: spacing.xxxs,
    width: HEADER_TITLE_WIDTH,
  },
  headerTitleSlot: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    // Caps the sheet near half the screen; a long list scrolls.
    maxHeight: SCREEN_HEIGHT * 0.55,
  },
  loading: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
  },
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  rowCopy: {
    flexShrink: 1,
    gap: 6,
  },
  rowLeading: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: spacing.xxs,
    marginRight: spacing.xs,
  },
  rowMeta: {
    ...textStyles.caption,
    color: colors.gray600,
  },
  rowTitle: {
    ...textStyles.bodyMedium,
    color: colors.gray900,
  },
  rows: {
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  rule: {
    backgroundColor: colors.gray200,
    height: StyleSheet.hairlineWidth,
    marginHorizontal: spacing.sm,
    marginTop: spacing.sm,
  },
  sectionLabel: {
    ...textStyles.captionMedium,
    color: colors.gray600,
    paddingBottom: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.md,
  },
  sheet: {
    backgroundColor: colors.gray0,
    borderCurve: 'continuous',
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    overflow: 'hidden',
    paddingTop: 6,
  },
  subtitle: {
    ...textStyles.overline,
    color: colors.gray600,
  },
  thumb: {
    backgroundColor: colors.gray100,
    borderCurve: 'continuous',
    borderRadius: THUMB_RADIUS,
    height: THUMB_HEIGHT,
    overflow: 'hidden',
    width: THUMB_WIDTH,
  },
  thumbImage: {
    height: '100%',
    width: '100%',
  },
  title: {
    ...textStyles.bodyStrong,
    color: colors.gray900,
  },
  toastSlot: {
    marginBottom: spacing.xxs,
    paddingHorizontal: spacing.sm,
  },
  watchCaption: {
    ...textStyles.overline,
    color: colors.gray600,
  },
  watchRow: {
    paddingHorizontal: spacing.sm,
  },
});

export default AddToCollectionsSheet;
