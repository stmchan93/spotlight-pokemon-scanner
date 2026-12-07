import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText, CardRailTile, spacing } from '@spotlight/design-system';
import type { SimilarCard, SimilarCards, SpotlightRepository } from '@spotlight/api-client';

import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

type SimilarRow = 'goes_with' | 'same_name' | 'cheaper';

/** Non-empty rows in a payload — the section renders exactly these. */
export function similarRowCount(similar: SimilarCards): number {
  return (similar.goesWith ? 1 : 0) + (similar.sameName.length > 0 ? 1 : 0);
}

type CardSimilarSectionProps = {
  cardId: string;
  /**
   * Fetch only once this is true. The PDP passes "main detail has landed" so
   * this read never competes with the page's first paint.
   */
  enabled: boolean;
  repository: Pick<SpotlightRepository, 'fetchSimilarCards'>;
  onPressCard: (card: SimilarCard) => void;
  /** Host surface style; skipped when the section renders nothing. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

function priceLabel(card: SimilarCard): string | null {
  return card.priceNow == null ? null : formatCurrency(card.priceNow, card.currencyCode);
}

function subtitle(card: SimilarCard): string {
  // Number first (Figma 6322:9018): the narrow tile truncates the set name.
  const parts = [card.number, card.language && card.language !== 'English' ? card.language : null, card.setName];
  return parts.filter(Boolean).join(' · ');
}

/**
 * "Similar cards" (docs/meta-feed-mockup/v2/SimilarV7): the same-set pair and
 * other cards of the same base name. The backend's "same look, lower price"
 * row is not shown (user call, 2026-09-30). Empty rows hide; the whole section,
 * heading included, hides when both are empty, the feature is off (null), or
 * the request fails.
 */
export function CardSimilarSection({ cardId, enabled, repository, onPressCard, style, testID }: CardSimilarSectionProps) {
  const [similar, setSimilar] = useState<SimilarCards | null>(null);

  useEffect(() => {
    setSimilar(null);
    if (!enabled || !cardId) {
      return undefined;
    }
    let cancelled = false;
    repository
      .fetchSimilarCards(cardId)
      .then((payload) => {
        if (!cancelled) {
          setSimilar(payload);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSimilar(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cardId, enabled, repository]);

  // Once per card page, and only when the section actually has content.
  const reportedShownForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!similar || similar.cardId !== cardId || reportedShownForRef.current === cardId) {
      return;
    }
    const rows = similarRowCount(similar);
    if (rows === 0) {
      return;
    }
    reportedShownForRef.current = cardId;
    capturePostHogEvent(AnalyticsEvent.similarCardsShown, {
      rows,
      has_goes_with: similar.goesWith != null,
    });
  }, [cardId, similar]);

  if (!similar || similar.cardId !== cardId) {
    return null;
  }
  const { goesWith, sameName } = similar;
  if (!goesWith && sameName.length === 0) {
    return null;
  }
  const openCard = (card: SimilarCard, row: SimilarRow, rank: number) => {
    capturePostHogEvent(AnalyticsEvent.similarCardOpened, { row, rank });
    onPressCard(card);
  };
  // Rails sit bare, directly under the section title.
  const renderRail = (
    key: string,
    row: SimilarRow,
    cards: SimilarCard[],
  ) =>
    cards.length === 0 ? null : (
      <View style={styles.row} testID={testID ? `${testID}-${key}` : undefined}>
        <ScrollView
          contentContainerStyle={styles.railContent}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.rail}
        >
          {cards.map((card, index) => (
            <CardRailTile
              imageUrl={card.imageUrl}
              key={card.cardId}
              name={card.name}
              onPress={() => openCard(card, row, index + 1)}
              priceLabel={priceLabel(card)}
              subtitle={subtitle(card)}
              testID={testID ? `${testID}-${key}-${card.cardId}` : undefined}
            />
          ))}
        </ScrollView>
      </View>
    );

  return (
    <View style={[styles.container, style]} testID={testID}>
      <AppText color="gray900" variant="headlineMedium">SIMILAR CARDS</AppText>

      {goesWith ? (
        <View style={styles.row} testID={testID ? `${testID}-goes-with` : undefined}>
          <View style={styles.rowHeader}>
            <AppText color="gray900" variant="titleSmall">Goes with</AppText>
            <AppText color="gray600" variant="captionMedium">Its matching pair from the same set</AppText>
          </View>
          <CardRailTile
            accentLabel="Complete the pair"
            imageUrl={goesWith.imageUrl}
            layout="feature"
            name={goesWith.name}
            onPress={() => openCard(goesWith, 'goes_with', 1)}
            priceLabel={priceLabel(goesWith)}
            subtitle={[goesWith.setName, goesWith.number].filter(Boolean).join(' · ')}
            testID={testID ? `${testID}-goes-with-${goesWith.cardId}` : undefined}
          />
        </View>
      ) : null}

      {renderRail('same-name', 'same_name', sameName)}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  row: {
    gap: spacing.xs,
  },
  rowHeader: {
    gap: 2,
  },
  // Rails run edge to edge: cancel the PDP's 16pt gutter, then pad it back
  // inside the scroll content so the first tile still lines up with the text.
  rail: {
    marginHorizontal: -spacing.sm,
  },
  railContent: {
    // Figma 7132:5146: tiles 16 apart.
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
});

export default CardSimilarSection;
