import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { Text, shadows, useSpotlightTheme } from '@spotlight/design-system';

import { CachedImage, imageCachePolicy } from '@/components/cached-image';
import { GridPlus, Plus } from 'iconoir-react-native';

type CardDetailHeroProps = {
  imageUrl: string | null;
  /**
   * The loaded card has no art upstream (e.g. a pre-release TCGplayer
   * listing): draw a "No image yet" card outline instead of an empty band.
   * Leave false while loading so the outline never flashes.
   */
  imageUnavailable?: boolean;
  name: string;
  /** The card is in the collection: the button shows the purple grid-plus (Figma 7174:11375). */
  owned?: boolean;
  /** Opens the ADD TO sheet (collections + watch). Omit to hide the button. */
  onPressAddTo?: () => void;
  /**
   * `card` frames portrait 5:7 art; `product` frames a sealed product shot
   * (square-ish, any aspect) contain-fit on a white square tile.
   */
  variant?: 'card' | 'product';
  testID?: string;
};

// Portrait trading-card aspect (5:7).
const CARD_ASPECT = 5 / 7;
// Card occupies ~46% of the panel width (Figma 6322:8760 — 182pt card art in
// a 393pt frame), centered inside the gray backdrop.
const CARD_WIDTH_RATIO = 0.463;
// Sealed product tile: square, a little wider than the card, with the shot
// inset so odd aspects (tins, packs, long boxes) letterbox cleanly.
const PRODUCT_WIDTH_RATIO = 0.6;
const PRODUCT_INSET = 12;
// Pinch-to-zoom ceiling for inspecting foil / text / centering.
const MAX_ZOOM = 4;

export function CardDetailHero({
  imageUrl,
  imageUnavailable = false,
  name,
  onPressAddTo,
  owned = false,
  variant = 'card',
  testID,
}: CardDetailHeroProps) {
  const theme = useSpotlightTheme();
  const isProduct = variant === 'product';

  // Focal-point pinch: zoom toward the pinch midpoint and let the user drag that
  // midpoint to move AROUND the magnified card (inspect a corner/edge), not just a
  // center blow-up. Scale + pan both snap back on release — the zoom is a transient
  // inspect gesture. The elevated zIndex lets the zoomed art render above the PDP
  // content mid-gesture. `frameW/H` are the wrapper's measured size so the focal
  // offset can be taken from its center.
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const frameW = useSharedValue(0);
  const frameH = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .onUpdate((event) => {
      'worklet';
      const nextScale = Math.min(Math.max(event.scale, 1), MAX_ZOOM);
      scale.value = nextScale;
      // Keep the focal point pinned under the fingers: scaling about the wrapper
      // center moves a point by (focal − center) × scale, so translate it back by
      // (focal − center) × (1 − scale). As the fingers move, the focal follows —
      // which is what makes the card pan around while zoomed.
      translateX.value = (event.focalX - frameW.value / 2) * (1 - nextScale);
      translateY.value = (event.focalY - frameH.value / 2) * (1 - nextScale);
    })
    .onEnd(() => {
      'worklet';
      scale.value = withTiming(1);
      translateX.value = withTiming(0);
      translateY.value = withTiming(0);
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
    zIndex: scale.value > 1 ? 10 : 0,
  }));

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.gray50 }]} testID={testID}>
      {/* Card centered inside a soft gray panel (Figma 1086:400 "Background" +
          1086:401 "Product Image"): a full-bleed gray/50 band with the card art
          shrunk to ~52% width and a soft drop shadow. Pinch to zoom in place. */}
      <GestureDetector gesture={pinch}>
        <Animated.View
          onLayout={(event) => {
            frameW.value = event.nativeEvent.layout.width;
            frameH.value = event.nativeEvent.layout.height;
          }}
          style={[
            styles.imageWrapper,
            { borderCurve: 'continuous', borderRadius: theme.layout.heroArtRadius },
            isProduct ? styles.productWrapper : null,
            isProduct ? { backgroundColor: theme.colors.canvasElevated } : null,
            animatedStyle,
          ]}
          testID={testID ? `${testID}-frame` : undefined}
        >
          {imageUrl || !imageUnavailable ? (
            <CachedImage
              accessibilityLabel={name}
              cachePolicy={imageCachePolicy.hero}
              contentFit="contain"
              style={[styles.image, isProduct ? null : { borderRadius: theme.layout.heroArtRadius }]}
              testID={testID ? `${testID}-image` : undefined}
              uri={imageUrl}
            />
          ) : (
            <View
              accessibilityLabel={`${name}, no image yet`}
              style={[
                styles.image,
                styles.placeholder,
                {
                  backgroundColor: theme.colors.gray100,
                  borderColor: theme.colors.gray300,
                  borderCurve: 'continuous',
                  borderRadius: theme.layout.heroArtRadius,
                },
              ]}
              testID={testID ? `${testID}-placeholder` : undefined}
            >
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>No image yet</Text>
            </View>
          )}
        </Animated.View>
      </GestureDetector>

      {onPressAddTo ? (
        // Figma 6977:10549 — grid-plus replaced the watch heart; watching moved into the sheet.
        <Pressable
          accessibilityLabel={owned ? 'In your collection. Add to another collection or watchlist' : 'Add to collection or watchlist'}
          accessibilityRole="button"
          hitSlop={8}
          onPress={onPressAddTo}
          style={({ pressed }) => [
            styles.addTo,
            {
              backgroundColor: theme.colors.canvasElevated,
              opacity: pressed ? 0.82 : 1,
            },
          ]}
          testID={testID ? `${testID}-add-to` : undefined}
        >
          {/* Not owned: black plus (Figma 7132:4909). Owned: purple grid-plus (Figma 7174:11375). */}
          {owned ? (
            <GridPlus color={theme.colors.purple500} height={20} testID={testID ? `${testID}-add-to-owned` : undefined} width={20} />
          ) : (
            <Plus color={theme.colors.gray900} height={20} width={20} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  addTo: {
    // Figma 7132:4909: drop shadow 0/0, blur 4 @ 6% (CALayer radius ≈ half the blur).
    ...shadows.halo,
    shadowOpacity: 0.06,
    shadowRadius: 2,
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: 999,
    // 36×36 to match the header's share/back IconButtons (size 36) — same right
    // inset (16) + same size keeps the button on the same vertical axis as share.
    height: 36,
    justifyContent: 'center',
    position: 'absolute',
    right: 16,
    top: 16,
    width: 36,
  },
  image: {
    height: '100%',
    width: '100%',
  },
  imageWrapper: {
    aspectRatio: CARD_ASPECT,
    // Shadow lives on the wrapper so it scales with the card during a pinch.
    elevation: 10,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 20,
    width: `${CARD_WIDTH_RATIO * 100}%`,
  },
  placeholder: {
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth * 2,
    justifyContent: 'center',
  },
  productWrapper: {
    aspectRatio: 1,
    padding: PRODUCT_INSET,
    width: `${PRODUCT_WIDTH_RATIO * 100}%`,
  },
  root: {
    alignItems: 'center',
    // Full-bleed gray band; 24px above/below the card (Figma 6322:8757 —
    // 254pt card in a 302pt band).
    paddingVertical: 24,
    position: 'relative',
  },
});

export default CardDetailHero;
