import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { NavArrowDown, NavArrowRight } from 'iconoir-react-native';

import {
  gradingCandidateKey,
  type GradingCollection,
  type GradingCollectionCard,
  type GradingCollectionPlan,
} from '@spotlight/api-client';
import { Button, CardThumbnail, Text, borderWidths, spacing, useSpotlightTheme } from '@spotlight/design-system';

import {
  cappedListLine,
  cardDollars,
  groupLabel,
  planSellLabel,
  planTableTitle,
} from '@/features/grading/collection-grade-format';
import { dollars } from '@/features/grading/grade-sheet-format';
import { candidateMeta } from '@/features/grading/grading-candidates-format';

const ROWS_AT_FIRST = 10;
const ARROW_SIZE = 16;
const TODAY_WIDTH = 68;
const NINE_WIDTH = 82;
const LINE_HEIGHT = 38;
const TAP_HEIGHT = 48;

type OpenCard = (card: GradingCollectionCard) => void;

function CardRow({ card, showVariant, opening, onOpen }: {
  card: GradingCollectionCard;
  showVariant: boolean;
  /** Asking the server before opening. */
  opening: boolean;
  onOpen: OpenCard;
}) {
  const { colors, typography } = useSpotlightTheme();
  const name = card.name || 'This card';
  const meta = [candidateMeta(card, showVariant), card.quantity > 1 ? `× ${card.quantity}` : null].filter(Boolean).join(' ');
  const { todayUsd, nineUsd } = cardDollars(card);
  return (
    <Pressable
      accessibilityHint="Opens this card's check"
      accessibilityLabel={[name, meta, `today ${dollars(todayUsd)}`, `as a PSA 9 ${dollars(nineUsd)}`].filter(Boolean).join(', ')}
      accessibilityRole="button"
      accessibilityState={{ busy: opening }}
      onPress={() => onOpen(card)}
      style={({ pressed }) => [styles.card, { borderTopColor: colors.gray200, opacity: pressed || opening ? 0.7 : 1 }]}
      testID={`grading-collection-card-${gradingCandidateKey(card)}`}
    >
      <CardThumbnail size="xs" source={card.imageUrl ? { uri: card.imageUrl } : null} />
      <View style={styles.cardCopy}>
        <Text numberOfLines={2} style={[typography.label, { color: colors.gray900 }]}>{name}</Text>
        {meta ? <Text numberOfLines={2} style={[typography.caption, { color: colors.gray600 }]}>{meta}</Text> : null}
      </View>
      <Text numberOfLines={1} style={[typography.body, styles.number, styles.today, { color: colors.gray900 }]}>
        {dollars(todayUsd)}
      </Text>
      <Text numberOfLines={1} style={[typography.titleXsmallBold, styles.number, styles.nine, { color: colors.gray900 }]}>
        {dollars(nineUsd)}
      </Text>
    </Pressable>
  );
}

/** Column names, the cards, and "Show all" when there are many. */
function CardRows({ title, cards, total, openingKey, onOpen, testID }: {
  title: string;
  cards: readonly GradingCollectionCard[];
  /** Copies in this group; the list itself can be capped. */
  total: number;
  openingKey: string | null;
  onOpen: OpenCard;
  testID: string;
}) {
  const { colors, typography } = useSpotlightTheme();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? cards : cards.slice(0, ROWS_AT_FIRST);
  const hasMore = shown.length < cards.length;
  const capped = hasMore ? null : cappedListLine(cards, total);
  const head = [typography.caption, { color: colors.gray600 }];
  return (
    <View testID={testID}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.head}>
        <Text style={[head, styles.grow]}>{title}</Text>
        <Text style={[head, styles.number, styles.today]}>Today</Text>
        <Text style={[head, styles.number, styles.nine]}>As a PSA 9</Text>
      </View>
      {shown.map((card) => {
        const key = gradingCandidateKey(card);
        return (
          <CardRow
            card={card}
            key={key}
            onOpen={onOpen}
            opening={openingKey === key}
            showVariant={cards.some((other) => other !== card && other.cardId === card.cardId)}
          />
        );
      })}
      {hasMore ? (
        <Button
          label="Show all"
          onPress={() => setShowAll(true)}
          shape="rounded"
          style={styles.showAll}
          testID={`${testID}-show-all`}
          variant="outline"
        />
      ) : null}
      {capped ? (
        <Text style={[typography.caption, styles.capped, { color: colors.gray600 }]} testID={`${testID}-capped`}>{capped}</Text>
      ) : null}
    </View>
  );
}

function TotalLine({ label, today, amount, kind = 'plain', testID }: {
  label: string;
  today?: number;
  amount: number;
  /** `first` sits under the strong rule; `keep` is the bottom line. */
  kind?: 'first' | 'plain' | 'keep';
  testID: string;
}) {
  const { colors, typography } = useSpotlightTheme();
  const keep = kind === 'keep';
  const text = [keep ? typography.titleXsmallBold : typography.body, { color: keep ? colors.gray900 : colors.gray700 }];
  return (
    <View
      accessibilityLabel={today == null
        ? `${label}: ${dollars(amount)}`
        : `${label}: today ${dollars(today)}, as a PSA 9 ${dollars(amount)}`}
      accessible
      style={[styles.line, kind === 'first'
        ? { borderTopColor: colors.gray900, borderTopWidth: 2 }
        : { borderTopColor: colors.gray200, borderTopWidth: borderWidths.ruleSnapped }]}
      testID={testID}
    >
      <Text style={[text, styles.grow]}>{label}</Text>
      {today == null ? null : <Text numberOfLines={1} style={[text, styles.number, styles.today]}>{dollars(today)}</Text>}
      <Text numberOfLines={1} style={[text, styles.number, styles.nine, keep ? { color: colors.green500 } : null]}>
        {dollars(amount)}
      </Text>
    </View>
  );
}

/** "11 only pay off at PSA 10 ›": opens to the same kind of rows. */
function Group({ kind, cards, total, openingKey, onOpen }: {
  kind: 'ten_only' | 'not_worth';
  cards: readonly GradingCollectionCard[];
  total: number;
  openingKey: string | null;
  onOpen: OpenCard;
}) {
  const { colors, typography } = useSpotlightTheme();
  const [open, setOpen] = useState(false);
  if (total <= 0) {
    return null;
  }
  const label = groupLabel(kind, total);
  const Arrow = open ? NavArrowDown : NavArrowRight;
  const testID = `grading-collection-${kind.replace('_', '-')}`;
  return (
    <View style={[styles.group, { borderTopColor: colors.gray200 }]}>
      <Pressable
        accessibilityHint={open ? 'Hides these cards' : 'Shows these cards'}
        accessibilityLabel={`${label.count} ${label.rest}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => [styles.groupTap, { opacity: pressed ? 0.7 : 1 }]}
        testID={testID}
      >
        <Text style={[typography.body, styles.grow, { color: colors.gray900 }]}>
          <Text style={[typography.titleXsmallBold, { color: colors.gray900 }]}>{label.count}</Text>
          {` ${label.rest}`}
        </Text>
        <Arrow color={colors.gray900} height={ARROW_SIZE} strokeWidth={1.5} width={ARROW_SIZE} />
      </Pressable>
      {open ? (
        <CardRows cards={cards} onOpen={onOpen} openingKey={openingKey} testID={`${testID}-cards`} title="Card" total={total} />
      ) : null}
    </View>
  );
}

type CollectionGradePlanProps = {
  collection: GradingCollection;
  plan: GradingCollectionPlan;
  /** The card being opened, by gradingCandidateKey. */
  openingKey: string | null;
  onOpenCard: OpenCard;
};

/** Which cards to grade and what that leaves, then the two groups not to. */
export function CollectionGradePlan({ collection, plan, openingKey, onOpenCard }: CollectionGradePlanProps) {
  const { worthCount, tenOnlyCount, notWorthCount } = collection;
  return (
    <>
      {worthCount > 0 ? (
        <View testID="grading-collection-table">
          <CardRows
            cards={plan.worth}
            onOpen={onOpenCard}
            openingKey={openingKey}
            testID="grading-collection-worth"
            title={planTableTitle(worthCount)}
            total={worthCount}
          />
          <View style={styles.totals}>
            <TotalLine
              amount={plan.sellForUsd}
              kind="first"
              label={planSellLabel(worthCount)}
              testID="grading-collection-sell-for"
              today={plan.todayUsd}
            />
            <TotalLine amount={-plan.feesUsd} label="PSA fees" testID="grading-collection-fees" />
            <TotalLine amount={-plan.shippingUsd} label="Shipping, one package" testID="grading-collection-shipping" />
            <TotalLine amount={plan.keepUsd} kind="keep" label="You keep" testID="grading-collection-keep" today={plan.todayUsd} />
          </View>
        </View>
      ) : null}
      {tenOnlyCount > 0 || notWorthCount > 0 ? (
        <View>
          <Group cards={plan.tenOnly} kind="ten_only" onOpen={onOpenCard} openingKey={openingKey} total={tenOnlyCount} />
          <Group cards={plan.notWorth} kind="not_worth" onOpen={onOpenCard} openingKey={openingKey} total={notWorthCount} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  capped: {
    paddingVertical: spacing.xs,
  },
  card: {
    alignItems: 'center',
    borderTopWidth: borderWidths.ruleSnapped,
    flexDirection: 'row',
    minHeight: TAP_HEIGHT,
    paddingVertical: spacing.xxs,
  },
  cardCopy: {
    flex: 1,
    gap: spacing.xxxs,
    paddingLeft: spacing.xs,
  },
  group: {
    borderTopWidth: borderWidths.ruleSnapped,
  },
  groupTap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: TAP_HEIGHT,
  },
  grow: {
    flex: 1,
  },
  head: {
    flexDirection: 'row',
    paddingBottom: spacing.xxs,
  },
  line: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: LINE_HEIGHT,
  },
  nine: {
    width: NINE_WIDTH,
  },
  number: {
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  showAll: {
    marginVertical: spacing.xs,
  },
  today: {
    width: TODAY_WIDTH,
  },
  totals: {
    marginTop: spacing.xxxs,
  },
});
