import { Xmark } from 'iconoir-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  CardThumbnail,
  SheetHeader,
  SheetSurface,
  Text,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import {
  assistantPhotoSelectedCard,
  assistantPhotoTotalUsd,
  type AssistantPhotoCard,
} from '@/features/assistant/assistant-photo-scan';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

const PRESSED_OPACITY = 0.7;
const REMOVE_GLYPH_SIZE = 14;

type AssistantPhotoCardsSheetProps = {
  visible: boolean;
  cards: AssistantPhotoCard[];
  /** Tap a row: pick another match for that card. */
  onEditCard: (index: number) => void;
  onRemoveCard: (index: number) => void;
  onClose: () => void;
};

function priceLabel(card: AssistantPhotoCard): string {
  const selected = assistantPhotoSelectedCard(card);
  const currency = (selected.currencyCode ?? 'USD').toUpperCase();
  // USD only: a non-USD price is hidden, never shown in its own currency.
  if (selected.marketPrice == null || currency !== 'USD') {
    return 'No price';
  }
  const price = formatCurrency(selected.marketPrice);
  return selected.priceIsGradedReference && selected.gradedReferenceLabel
    ? `${price} ${selected.gradedReferenceLabel}`
    : price;
}

/** "Cards in your photo": every card the scanner found, its match and price; tap to fix, X to drop. */
export function AssistantPhotoCardsSheet({ visible, cards, onEditCard, onRemoveCard, onClose }: AssistantPhotoCardsSheetProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  if (!visible) {
    return null;
  }
  const total = assistantPhotoTotalUsd(cards);
  const subtitle = [
    `${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`,
    total != null ? `${formatCurrency(total)} total` : null,
  ].filter(Boolean).join(' · ');
  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible>
      <Pressable
        accessibilityLabel="Close"
        accessibilityRole="button"
        onPress={onClose}
        style={styles.backdrop}
        testID="assistant-photo-cards-backdrop"
      />
      <SheetSurface
        padding={0}
        style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}
        testID="assistant-photo-cards-sheet"
      >
        <SheetHeader style={styles.header} subtitle={subtitle} title="Cards in your photo" />
        <ScrollView contentContainerStyle={styles.list}>
          {cards.map((card, index) => {
            const selected = assistantPhotoSelectedCard(card);
            const number = (selected.cardNumber ?? '').replace(/^#/, '');
            return (
              <View key={`${index}-${selected.cardId}`} style={styles.row}>
                <Pressable
                  accessibilityHint="Pick another match for this card"
                  accessibilityRole="button"
                  onPress={() => onEditCard(index)}
                  style={({ pressed }) => [styles.rowMain, { opacity: pressed ? PRESSED_OPACITY : 1 }]}
                  testID={`assistant-photo-card-${index}`}
                >
                  <CardThumbnail
                    accessibilityLabel={selected.name}
                    size="sm"
                    source={selected.smallImageUrl || selected.imageUrl
                      ? { uri: selected.smallImageUrl || selected.imageUrl }
                      : null}
                  />
                  <View style={styles.rowText}>
                    <Text numberOfLines={1} style={[theme.typography.bodyStrong, { color: theme.colors.gray900 }]}>
                      {selected.name}
                    </Text>
                    <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
                      {[selected.setName, number].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Text style={[theme.typography.bodyStrong, { color: theme.colors.gray900 }]}>
                    {priceLabel(card)}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityLabel={`Remove ${selected.name}`}
                  accessibilityRole="button"
                  hitSlop={spacing.xxs}
                  onPress={() => onRemoveCard(index)}
                  style={({ pressed }) => [
                    styles.remove,
                    { backgroundColor: theme.colors.gray200, opacity: pressed ? PRESSED_OPACITY : 1 },
                  ]}
                  testID={`assistant-photo-card-remove-${index}`}
                >
                  <Xmark color={theme.colors.gray900} height={REMOVE_GLYPH_SIZE} strokeWidth={2} width={REMOVE_GLYPH_SIZE} />
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      </SheetSurface>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Same dim as the app's other modal sheets.
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
  },
  sheet: {
    bottom: 0,
    left: 0,
    maxHeight: '75%',
    position: 'absolute',
    right: 0,
  },
  header: {
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.md,
  },
  list: {
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.xs,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: spacing.xxs,
  },
  rowMain: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.xs,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  remove: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
});
